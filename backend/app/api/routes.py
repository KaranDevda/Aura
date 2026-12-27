"""REST API. Thin: validation and queries here, behaviour in services."""
import asyncio
import re
from collections import Counter
from datetime import date, datetime, time, timedelta
from typing import Annotated, Literal
from zoneinfo import ZoneInfo

from fastapi import APIRouter, Depends, Header, HTTPException, Query, Request, UploadFile
from fastapi.responses import FileResponse, PlainTextResponse, Response
from pydantic import BaseModel, Field
from sqlalchemy import and_, func, or_, select, true
from sqlalchemy.orm import Session, selectinload

from ..config import get_settings, reload_settings
from ..database import get_db
from ..models import (Agent, BenchmarkRun, Booking, Business, Callback, Conversation, Document, Message, ModelCall, Order, Service, Ticket,
                      ToolRun, TurnMetric, Version, Workflow, utcnow)
from ..providers.base import TTS_RATE, SpeechError
from ..providers.tts import create_tts, list_voices
from ..seed import receptionist_flow, save_version, snapshot
from ..seed_commerce import seed_orders, support_flow
from ..services import benchmark, knowledge
from ..services.benchmark import percentile
from ..services.events import EngineError
from ..services.moss_client import close_moss, get_moss, moss_status
from ..services.workflow import Definition, validate

router = APIRouter(prefix="/api")
DB = Annotated[Session, Depends(get_db)]


def _workspace(db: DB, x_aura_workspace: Annotated[str, Header()] = "") -> Business:
    """The business this request is about. Without the header, the commerce demo comes first."""
    if x_aura_workspace:
        if b := db.get(Business, x_aura_workspace):
            return b
        raise HTTPException(404, "That workspace does not exist.")
    return db.scalar(select(Business).order_by(Business.kind.desc(), Business.name))


WS = Annotated[Business, Depends(_workspace)]


@router.get("/workspaces")
def workspaces(db: DB):
    return [{"id": b.id, "name": b.name, "description": b.description, "kind": b.kind, "is_demo": b.is_demo}
            for b in db.scalars(select(Business).order_by(Business.kind.desc(), Business.name))]


def found(row, ws: Business | None = None):
    if row is None or (ws and row.business_id != ws.id):
        raise HTTPException(404, "Not found")
    return row


# ---------------------------------------------------------------- agents
class AgentConfig(BaseModel):
    avatar: Literal["cyan", "mint", "amber", "ivory"] = "cyan"
    tone: str = Field("", max_length=120)
    formality: Literal["", "casual", "formal"] = ""
    response_length: Literal["", "brief", "detailed"] = ""
    escalation: str = Field("", max_length=1000)
    blocked_tools: list[str] = Field([], max_length=30)
    document_ids: list[str] = Field([], max_length=200)  # empty = everything in the workspace
    model: str = Field("", max_length=80)  # empty = MOSS_MODEL
    personality: str = Field("", max_length=1000)
    speaking_style: str = Field("", max_length=1000)
    system_instructions: str = Field("", max_length=6000)
    business_context: str = Field("", max_length=4000)
    objectives: str = Field("", max_length=2000)
    guardrails: str = Field("", max_length=2000)
    fallback: str = Field("", max_length=1000)
    primary_language: Literal["en", "hi", "hinglish"] = "en"
    languages: list[Literal["en", "hi", "hinglish"]] = Field(["en"], min_length=1)
    greeting: str = Field("", max_length=400)
    voice_provider: str = Field("", max_length=20)
    voice_id: str = Field("", max_length=200)
    voice_speed: float = Field(1.0, ge=0.6, le=1.5)
    handoff_enabled: bool = True


class AgentIn(BaseModel):
    name: str = Field(min_length=1, max_length=80)
    description: str = Field("", max_length=400)
    workflow_id: str | None = None
    config: AgentConfig = AgentConfig()


def agent_out(a: Agent) -> dict:
    return {"id": a.id, "name": a.name, "description": a.description, "workflow_id": a.workflow_id, "config": AgentConfig.model_validate(a.config).model_dump(),
            "active": a.active, "version": a.version, "created_at": a.created_at, "updated_at": a.updated_at}


def _check_workflow(db: Session, workflow_id: str | None, ws: Business):
    if workflow_id and ((w := db.get(Workflow, workflow_id)) is None or w.business_id != ws.id):
        raise HTTPException(422, "That workflow does not exist.")


@router.get("/agents")
def agents(db: DB, ws: WS):
    counts = dict(db.execute(select(Conversation.agent_id, func.count()).where(Conversation.is_sample.is_(False)).group_by(Conversation.agent_id)).all())
    return [{**agent_out(a), "conversations": counts.get(a.id, 0)} for a in db.scalars(select(Agent).where(Agent.business_id == ws.id).order_by(Agent.created_at))]


@router.post("/agents", status_code=201)
def create_agent(body: AgentIn, db: DB, ws: WS):
    _check_workflow(db, body.workflow_id, ws)
    a = Agent(business_id=ws.id, **body.model_dump())
    db.add(a)
    save_version(db, a)
    db.commit()
    return agent_out(a)


@router.get("/agents/{agent_id}")
def get_agent(agent_id: str, db: DB, ws: WS):
    return agent_out(found(db.get(Agent, agent_id), ws))


def _flat(snap: dict) -> dict:
    """One level deep, with the defaults of settings that were added later, so versions can be compared field by field."""
    config = AgentConfig.model_validate(snap["config"]).model_dump() if "config" in snap else {}
    return {**{k: v for k, v in snap.items() if k != "config"}, **config}


def _change(db: Session, row: Agent | Workflow, values: dict):
    """Apply an edit and keep a snapshot of it. Saving without changes makes no new version."""
    before = _flat(snapshot(row))
    for k, v in values.items():
        setattr(row, k, v)
    if _flat(snapshot(row)) != before:
        row.version += 1
        save_version(db, row)
    db.commit()


@router.put("/agents/{agent_id}")
def update_agent(agent_id: str, body: AgentIn, db: DB, ws: WS):
    a = found(db.get(Agent, agent_id), ws)
    _check_workflow(db, body.workflow_id, ws)
    _change(db, a, body.model_dump())
    return agent_out(a)


class ActiveIn(BaseModel):
    active: bool


@router.put("/agents/{agent_id}/active")
def set_active(agent_id: str, body: ActiveIn, db: DB, ws: WS):
    a = found(db.get(Agent, agent_id), ws)
    a.active = body.active
    db.commit()
    return agent_out(a)


@router.delete("/agents/{agent_id}", status_code=204)
def delete_agent(agent_id: str, db: DB, ws: WS):
    a = found(db.get(Agent, agent_id), ws)
    if db.scalar(select(func.count()).select_from(Agent).where(Agent.business_id == ws.id)) == 1:
        raise HTTPException(409, "This is your only agent. Create another one before deleting it.")
    db.delete(a)
    db.commit()


@router.get("/{kind}s/{item_id}/versions")
def versions(kind: Literal["agent", "workflow"], item_id: str, db: DB, ws: WS):
    found(db.get(Agent if kind == "agent" else Workflow, item_id), ws)
    rows = db.scalars(select(Version).where(Version.kind == kind, Version.item_id == item_id).order_by(Version.version.desc()).limit(50)).all()
    out = []
    for i, v in enumerate(rows):
        new, old = _flat(v.snapshot), _flat(rows[i + 1].snapshot) if i + 1 < len(rows) else None
        out.append({"version": v.version, "created_at": v.created_at, "changed": [] if old is None else [k for k in new if new[k] != old.get(k)]})
    return out


@router.post("/{kind}s/{item_id}/versions/{version}/restore")
def restore(kind: Literal["agent", "workflow"], item_id: str, version: int, db: DB, ws: WS):
    """Bring an old version back as a new one, so nothing in the history is lost."""
    row = found(db.get(Agent if kind == "agent" else Workflow, item_id), ws)
    v = found(db.scalar(select(Version).where(Version.kind == kind, Version.item_id == item_id, Version.version == version)))
    values = dict(v.snapshot)
    if kind == "agent" and values["workflow_id"] and not db.get(Workflow, values["workflow_id"]):
        values["workflow_id"] = row.workflow_id  # that workflow has been deleted since
    _change(db, row, values)
    return agent_out(row) if kind == "agent" else workflow_out(row)


@router.get("/models")
async def models():
    """Models the agent may use. Asked from Moss when it is configured; never a made-up list."""
    s = get_settings()
    client = get_moss()
    try:
        return {"default": s.moss_model, "models": await client.models() if client else []}
    except EngineError as e:
        return {"default": s.moss_model, "models": [], "error": str(e)}


# ---------------------------------------------------------------- voices
@router.get("/voices")
async def voices():
    s = get_settings()
    try:
        return {"provider": s.active_tts, "voices": await list_voices(s)}
    except SpeechError as e:
        return {"provider": s.active_tts, "voices": [], "error": str(e)}


class PreviewIn(BaseModel):
    voice_id: str = Field(max_length=200)
    speed: float = Field(1.0, ge=0.6, le=1.5)
    language: Literal["en", "hi", "hinglish"] = "en"
    text: str = Field("Namaste! This is a short preview of how I sound on a call.", min_length=1, max_length=200)


@router.post("/voices/preview")
async def preview_voice(body: PreviewIn):
    """Real synthesis with the configured provider, returned as a WAV file."""
    s = get_settings()
    if s.active_tts == "browser":
        raise HTTPException(409, "No text-to-speech provider is configured.")
    tts = create_tts(s, {"voice_provider": s.active_tts, "voice_id": body.voice_id, "voice_speed": body.speed}, body.language)
    try:
        async with asyncio.timeout(20):
            await tts.connect()
            await tts.send(body.text)
            await tts.finish()
            pcm = b"".join([c async for c in tts.audio()])
    except (SpeechError, TimeoutError) as e:
        raise HTTPException(502, str(e) or "The voice provider took too long.") from e
    finally:
        await tts.close()
    if not pcm:
        raise HTTPException(502, "The voice provider returned no audio.")
    n = len(pcm)
    header = (b"RIFF" + (36 + n).to_bytes(4, "little") + b"WAVEfmt " + (16).to_bytes(4, "little") + b"\x01\x00\x01\x00" + TTS_RATE.to_bytes(4, "little")
              + (TTS_RATE * 2).to_bytes(4, "little") + b"\x02\x00\x10\x00data" + n.to_bytes(4, "little"))
    return Response(header + pcm, media_type="audio/wav")


# ---------------------------------------------------------------- workflows
class WorkflowIn(BaseModel):
    name: str = Field(min_length=1, max_length=120)
    description: str = Field("", max_length=400)
    definition: Definition


def workflow_out(w: Workflow) -> dict:
    return {"id": w.id, "name": w.name, "description": w.description, "definition": w.definition, "version": w.version, "updated_at": w.updated_at,
            "problems": validate(Definition.model_validate(w.definition))}


def _valid(d: Definition):
    if problems := validate(d):
        raise HTTPException(422, {"message": "Fix these before saving.", "problems": problems})


@router.get("/workflows")
def workflows(db: DB, ws: WS):
    return [workflow_out(w) for w in db.scalars(select(Workflow).where(Workflow.business_id == ws.id).order_by(Workflow.name))]


@router.get("/workflow-templates")
def templates(ws: WS):
    from ..seed import _e, _n
    simple = {"nodes": [_n("start", "start", "Start", 0, 0), _n("greeting", "greeting", "Greeting", 0, 120, "Greet the customer and ask how you can help."),
                        _n("intent", "intent", "Identify intent", 0, 240, "Find out what the customer needs."),
                        _n("faq", "knowledge", "Search knowledge", -170, 400, "Answer from the knowledge base only."),
                        _n("human", "handoff", "Human handoff", 170, 400, "Say the team will follow up."), _n("end", "end", "End", 170, 520)],
              "edges": [_e("start", "greeting"), _e("greeting", "intent"), _e("intent", "faq", "faq"), _e("intent", "human", "human"), _e("intent", "human", "unknown"),
                        _e("faq", "intent"), _e("human", "end")]}
    main = {"commerce": ("Order support", "Track, cancel, returns, refunds, tickets and handoff.", support_flow),
            "appointments": ("Reception", "Book, move and cancel appointments.", receptionist_flow)}[ws.kind]
    return [{"name": main[0], "description": main[1], "definition": main[2]()},
            {"name": "Questions and handoff", "description": "Answers from the knowledge base and passes on everything else.", "definition": simple}]


@router.post("/workflows/validate")
def validate_workflow(body: Definition):
    return {"problems": validate(body)}


@router.post("/workflows", status_code=201)
def create_workflow(body: WorkflowIn, db: DB, ws: WS):
    _valid(body.definition)
    w = Workflow(business_id=ws.id, name=body.name, description=body.description, definition=body.definition.model_dump())
    db.add(w)
    save_version(db, w)
    db.commit()
    return workflow_out(w)


@router.get("/workflows/{workflow_id}")
def get_workflow(workflow_id: str, db: DB, ws: WS):
    return workflow_out(found(db.get(Workflow, workflow_id), ws))


@router.put("/workflows/{workflow_id}")
def update_workflow(workflow_id: str, body: WorkflowIn, db: DB, ws: WS):
    w = found(db.get(Workflow, workflow_id), ws)
    _valid(body.definition)
    _change(db, w, {"name": body.name, "description": body.description, "definition": body.definition.model_dump()})
    return workflow_out(w)


@router.delete("/workflows/{workflow_id}", status_code=204)
def delete_workflow(workflow_id: str, db: DB, ws: WS):
    w = found(db.get(Workflow, workflow_id), ws)
    if used := db.scalar(select(Agent.name).where(Agent.workflow_id == workflow_id)):
        raise HTTPException(409, f"{used} uses this workflow. Give that agent another workflow first.")
    db.delete(w)
    db.commit()


# ---------------------------------------------------------------- knowledge
class FaqIn(BaseModel):
    title: str = Field(min_length=3, max_length=300)
    content: str = Field(min_length=1, max_length=4000)


def doc_out(d: Document) -> dict:
    return {"id": d.id, "kind": d.kind, "title": d.title, "content": d.content if d.kind == "faq" else d.content[:4000], "characters": len(d.content),
            "chunks": len(d.chunks), "is_demo": d.is_demo, "created_at": d.created_at}


@router.get("/knowledge")
def documents(db: DB, ws: WS):
    return [doc_out(d) for d in db.scalars(select(Document).where(Document.business_id == ws.id).options(selectinload(Document.chunks)).order_by(Document.created_at.desc(), Document.title))]


@router.get("/knowledge/search")
def search_knowledge(db: DB, ws: WS, q: str = Query(min_length=2, max_length=300)):
    return knowledge.search(db, q, limit=5, business_id=ws.id)


@router.get("/knowledge/gaps")
def knowledge_gaps(db: DB, ws: WS):
    """Real customer questions that found no answer and still would not."""
    rows = db.scalars(select(ToolRun).join(Conversation, Conversation.id == ToolRun.conversation_id).where(Conversation.business_id == ws.id, ToolRun.name == "search_support_knowledge").order_by(ToolRun.created_at.desc()).limit(300))
    gaps: dict[str, dict] = {}
    for r in rows:
        q = (r.arguments or {}).get("query", "")
        if r.result.get("found") is False and q and not knowledge.search(db, q, 1, ws.id):
            gap = gaps.setdefault(q.lower().strip(" ?.!"), {"question": q, "count": 0, "conversation_id": r.conversation_id, "last_asked": r.created_at})
            gap["count"] += 1
    return list(gaps.values())[:10]


@router.post("/knowledge/faq", status_code=201)
def create_faq(body: FaqIn, db: DB, ws: WS):
    d = Document(business_id=ws.id, kind="faq", title=body.title.strip(), content=body.content.strip())
    knowledge.index(d)
    db.add(d)
    db.commit()
    return doc_out(d)


@router.put("/knowledge/faq/{doc_id}")
def update_faq(doc_id: str, body: FaqIn, db: DB, ws: WS):
    d = found(db.get(Document, doc_id), ws)
    if d.kind != "faq":
        raise HTTPException(409, "Uploaded files cannot be edited. Upload a new version instead.")
    d.title, d.content, d.is_demo = body.title.strip(), body.content.strip(), False
    knowledge.index(d)
    db.commit()
    return doc_out(d)


@router.post("/knowledge/upload", status_code=201)
async def upload(file: UploadFile, db: DB, ws: WS):
    limit = get_settings().max_upload_mb
    data = await file.read(limit * 1024 * 1024 + 1)
    if len(data) > limit * 1024 * 1024:
        raise HTTPException(413, f"Files are limited to {limit} MB.")
    name = re.split(r"[\\/]", file.filename or "file")[-1][:200]
    try:
        kind, text = await asyncio.to_thread(knowledge.extract, name, data)
    except ValueError as e:
        raise HTTPException(422, str(e)) from e
    if not text.strip():
        raise HTTPException(422, "This file is empty.")
    d = Document(business_id=ws.id, kind=kind, title=name, content=text[:1_000_000])
    knowledge.index(d)
    db.add(d)
    db.commit()
    return doc_out(d)


@router.delete("/knowledge/{doc_id}", status_code=204)
def delete_document(doc_id: str, db: DB, ws: WS):
    db.delete(found(db.get(Document, doc_id), ws))
    db.commit()


# ---------------------------------------------------------------- conversations
def conv_out(c: Conversation) -> dict:
    keys = ("id", "agent_id", "agent_name", "channel", "engine", "stt", "tts", "language", "customer_name", "customer_phone", "status", "outcome",
            "booking_ref", "order_number", "summary", "is_sample", "recording_consent", "started_at", "ended_at")
    return {**{k: getattr(c, k) for k in keys}, "has_recording": bool(c.recording_path),
            "duration_s": (c.ended_at - c.started_at).total_seconds() if c.ended_at else None}


def _day_start(d: date) -> datetime:
    return datetime.combine(d, time.min, ZoneInfo(get_settings().timezone))


@router.get("/conversations")
def conversations(db: DB, ws: WS, q: str = Query("", max_length=100), view: Literal["all", "resolved", "follow_up", "live", "failed"] = "all", outcome: str = "", language: str = "", agent_id: str = "", date_from: date | None = None,
                  date_to: date | None = None, limit: int = Query(50, ge=1, le=200), offset: int = Query(0, ge=0)):
    stmt = select(Conversation).where(Conversation.business_id == ws.id)
    if q:
        like = f"%{q.replace('%', '').replace('_', '')}%"
        stmt = stmt.where(or_(Conversation.customer_name.ilike(like), Conversation.booking_ref.ilike(like), Conversation.order_number.ilike(like), Conversation.id.ilike(like),
                              Conversation.id.in_(select(Message.conversation_id).where(Message.text.ilike(like)))))
    for column, value in ((Conversation.outcome, outcome), (Conversation.language, language), (Conversation.agent_id, agent_id)):
        if value:
            stmt = stmt.where(column == value)
    if date_from:
        stmt = stmt.where(Conversation.started_at >= _day_start(date_from))
    if date_to:
        stmt = stmt.where(Conversation.started_at < _day_start(date_to + timedelta(1)))
    # The same meaning of "resolved" as in analytics: solved on the call, and nobody was asked to take over.
    handed = Conversation.id.in_(select(ToolRun.conversation_id).where(ToolRun.name == "handoff_to_human", ToolRun.status == "ok"))
    solved = and_(Conversation.status == "completed", Conversation.outcome.in_(RESOLVED), ~handed)
    views = {
        "all": true(), "resolved": solved, "follow_up": and_(Conversation.status == "completed", or_(Conversation.outcome.in_(FOLLOW_UP), handed)),
        "live": Conversation.status == "active", "failed": Conversation.status == "failed",
    }
    counts = {name: db.scalar(select(func.count()).select_from(stmt.where(rule).subquery())) for name, rule in views.items()}
    rows = db.scalars(stmt.where(views[view]).order_by(Conversation.started_at.desc()).limit(limit).offset(offset))
    return {"total": counts[view], "counts": counts, "items": [conv_out(c) for c in rows]}


def _columns(row) -> dict:
    return {c.name: getattr(row, c.name) for c in row.__table__.columns}


@router.get("/conversations/{conv_id}")
def conversation(conv_id: str, db: DB, ws: WS):
    c = found(db.get(Conversation, conv_id), ws)
    booking = db.scalar(select(Booking).where(Booking.reference == c.booking_ref)) if c.booking_ref else None
    order = db.scalar(select(Order).where(Order.number == c.order_number, Order.business_id == ws.id)) if c.order_number else None
    return {**conv_out(c), "messages": [_columns(m) for m in c.messages], "tools": [_columns(t) for t in c.tools],
            "turns": [_columns(t) for t in c.turns], "model_calls": [_columns(m) for m in c.model_calls],
            "events": [{"turn": e.turn, "kind": e.kind, "detail": e.detail, "at": e.at} for e in c.events],
            "booking": booking_out(booking) if booking else None, "order": order_out(order) if order else None,
            "tickets": [_columns(t) for t in db.scalars(select(Ticket).where(Ticket.conversation_id == c.id))]}


@router.get("/conversations/{conv_id}/export", response_class=PlainTextResponse)
def export(conv_id: str, db: DB, ws: WS):
    c = found(db.get(Conversation, conv_id), ws)
    tz = ZoneInfo(get_settings().timezone)
    lines = [f"Conversation {c.id}", f"Agent: {c.agent_name}", f"Started: {c.started_at.astimezone(tz):%d %b %Y, %H:%M}", f"Outcome: {c.outcome or 'in progress'}",
             *([f"Booking: {c.booking_ref}"] if c.booking_ref else []), *([f"Order: {c.order_number}"] if c.order_number else []), *([f"Summary: {c.summary}"] if c.summary else []), *(["SAMPLE DATA"] if c.is_sample else []), ""]
    lines += [f"[{m.created_at.astimezone(tz):%H:%M:%S}] {'Customer' if m.role == 'customer' else c.agent_name}: {m.text}{' [interrupted]' if m.interrupted else ''}"
              for m in c.messages]
    return PlainTextResponse("\n".join(lines), headers={"Content-Disposition": f'attachment; filename="conversation-{c.id}.txt"'})


@router.post("/conversations/{conv_id}/recording", status_code=201)
async def save_recording(conv_id: str, request: Request, db: DB, ws: WS):
    c = found(db.get(Conversation, conv_id), ws)
    if not c.recording_consent:
        raise HTTPException(403, "Recording was not consented to for this conversation.")
    limit = get_settings().max_recording_mb * 1024 * 1024
    data = bytearray()
    async for part in request.stream():
        data += part
        if len(data) > limit:
            raise HTTPException(413, "The recording is too large.")
    if data[:4] != b"\x1aE\xdf\xa3" and data[4:8] != b"ftyp":
        raise HTTPException(422, "Unsupported recording format.")
    folder = get_settings().data_dir / "recordings"
    folder.mkdir(parents=True, exist_ok=True)
    path = folder / f"{c.id}{'.webm' if data[:1] == bytes([0x1A]) else '.mp4'}"  # name built from our own id only
    path.write_bytes(data)
    c.recording_path = str(path)
    db.commit()
    return {"ok": True}


@router.get("/conversations/{conv_id}/recording")
def get_recording(conv_id: str, db: DB, ws: WS):
    c = found(db.get(Conversation, conv_id), ws)
    if not c.recording_path:
        raise HTTPException(404, "This conversation has no recording.")
    return FileResponse(c.recording_path, media_type="audio/webm" if c.recording_path.endswith("webm") else "audio/mp4")


@router.delete("/conversations/{conv_id}", status_code=204)
def delete_conversation(conv_id: str, db: DB, ws: WS):
    remove_conversation(db, found(db.get(Conversation, conv_id), ws))
    db.commit()


def remove_conversation(db: Session, c: Conversation):
    if c.recording_path:
        from pathlib import Path

        Path(c.recording_path).unlink(missing_ok=True)
    db.delete(c)


# ---------------------------------------------------------------- bookings
def booking_out(b: Booking) -> dict:
    return {"reference": b.reference, "service": b.service.name, "date": b.date, "time": b.time, "customer_name": b.customer_name,
            "customer_phone": b.customer_phone, "status": b.status, "conversation_id": b.conversation_id, "created_at": b.created_at}


@router.get("/bookings")
def bookings(db: DB, ws: WS):
    return [booking_out(b) for b in db.scalars(select(Booking).join(Service).where(Service.business_id == ws.id).options(selectinload(Booking.service)).order_by(Booking.created_at.desc()).limit(200))]


def order_out(o: Order) -> dict:
    return {**{k: getattr(o, k) for k in ("number", "customer_name", "items", "total_inr", "payment", "status", "carrier", "tracking_number", "last_location", "placed_on",
                                          "expected_on", "delivered_on", "cancel_reference", "cancelled_at", "cancelled_in", "is_demo", "updated_at")},
            "customer_phone": f"••••••{o.customer_phone[-4:]}",
            "returns": [{"reference": x.reference, "status": x.status, "item": x.item, "pickup_on": x.pickup_on} for x in o.returns],
            "refunds": [{"reference": x.reference, "status": x.status, "amount_inr": x.amount_inr, "method": x.method, "expected_on": x.expected_on,
                         "processed_on": x.processed_on} for x in o.refunds]}


@router.get("/orders")
def orders(db: DB, ws: WS):
    return [order_out(o) for o in db.scalars(select(Order).where(Order.business_id == ws.id).options(selectinload(Order.returns), selectinload(Order.refunds)).order_by(Order.number))]


@router.post("/orders/reset")
def reset_orders(db: DB, ws: WS):
    """Put the sample orders back as they were, so a demo can be repeated. Orders that are not sample data are left alone."""
    if ws.kind != "commerce" or not ws.is_demo:
        raise HTTPException(409, "Only the demo store has sample orders to restore.")
    seed_orders(db, ws.id)
    db.commit()
    return orders(db, ws)


# ---------------------------------------------------------------- support queue
@router.get("/queue")
def queue(db: DB, ws: WS):
    """Everything an agent passed to people: tickets, handoffs and callbacks, open items first."""
    items = [{"id": t.id, "kind": "ticket", "reference": t.reference, "customer_name": t.customer_name, "customer_phone": "", "order_number": t.order_number,
              "category": t.category, "text": t.summary, "status": t.status, "conversation_id": t.conversation_id, "created_at": t.created_at, "resolved_at": t.resolved_at}
             for t in db.scalars(select(Ticket).where(Ticket.business_id == ws.id).order_by(Ticket.created_at.desc()).limit(200))]
    items += [{"id": c.id, "kind": c.kind, "reference": "", "customer_name": c.customer_name, "customer_phone": c.customer_phone, "order_number": "", "category": "",
               "text": c.reason, "status": c.status, "conversation_id": c.conversation_id, "created_at": c.created_at, "resolved_at": c.resolved_at}
              for c in db.scalars(select(Callback).where(Callback.business_id == ws.id).order_by(Callback.created_at.desc()).limit(200))]
    items.sort(key=lambda x: x["created_at"], reverse=True)
    return sorted(items, key=lambda x: x["status"] != "open")


class StatusIn(BaseModel):
    status: Literal["open", "resolved"]


@router.put("/queue/{kind}/{item_id}")
def update_queue(kind: Literal["ticket", "handoff", "callback"], item_id: str, body: StatusIn, db: DB, ws: WS):
    row = found(db.get(Ticket if kind == "ticket" else Callback, item_id), ws)
    row.status, row.resolved_at = body.status, utcnow() if body.status == "resolved" else None
    db.commit()
    return {"ok": True}


@router.get("/notifications")
def notifications(db: DB, ws: WS):
    """Things that need attention, read straight from the records. Nothing is stored just to be shown here."""
    out = [{"id": f"{q['kind']}-{q['id']}", "tone": "amber", "to": "/queue", "at": q["created_at"], "text": q["text"],
            "title": {"ticket": f"Ticket {q['reference']}", "handoff": "A customer asked for a person", "callback": "Callback requested"}[q["kind"]]}
           for q in queue(db, ws) if q["status"] == "open"]
    out += [{"id": f"conv-{c.id}", "tone": "red", "to": f"/conversations/{c.id}", "at": c.started_at, "title": "A conversation failed", "text": c.summary or f"With {c.agent_name}"}
            for c in db.scalars(select(Conversation).where(Conversation.business_id == ws.id, Conversation.status == "failed").order_by(Conversation.started_at.desc()).limit(10))]
    return sorted(out, key=lambda n: n["at"], reverse=True)[:20]


@router.get("/services")
def list_services(db: DB, ws: WS):
    return [{"name": s.name, "duration_min": s.duration_min, "price_inr": s.price_inr} for s in db.scalars(select(Service).where(Service.business_id == ws.id).order_by(Service.name))]


# ---------------------------------------------------------------- analytics
# Solved on the call, without a person. Tickets, handoffs and callbacks are not counted.
RESOLVED = {"order_cancelled", "status_given", "answered", "booked", "rescheduled", "cancelled"}
FOLLOW_UP = {"ticket", "handoff", "callback", "unanswered"}  # a person still has something to do


@router.get("/analytics")
def analytics(db: DB, ws: WS, days: int = Query(14, ge=1, le=90)):
    """Every number is computed from stored sessions. Samples and workflow tests are excluded; empty data gives nulls, not zeros."""
    tz = ZoneInfo(get_settings().timezone)
    first = datetime.now(tz).date() - timedelta(days - 1)
    since = _day_start(first)
    convs = db.scalars(select(Conversation).where(Conversation.business_id == ws.id, Conversation.is_sample.is_(False), Conversation.channel != "flow_test",
                                                 Conversation.started_at >= since)).all()
    ids = {c.id for c in convs}
    ended = [c for c in convs if c.ended_at]
    runs = [r for r in db.scalars(select(ToolRun).where(ToolRun.created_at >= since)) if r.conversation_id in ids]
    calls = [m for m in db.scalars(select(ModelCall).where(ModelCall.created_at >= since)) if m.conversation_id in ids]
    turns = [t for t in db.scalars(select(TurnMetric).where(TurnMetric.created_at >= since)) if t.conversation_id in ids]
    ttft = [m.ttft_ms for m in calls if m.ttft_ms is not None]
    booked = {r.conversation_id for r in runs if r.name == "create_booking" and r.status == "ok"}
    executed = [r for r in runs if r.status != "blocked"]
    handed = {r.conversation_id for r in runs if r.name == "handoff_to_human" and r.status == "ok"}  # also when something else was solved first
    resolved = {c.id for c in ended if c.status == "completed" and c.outcome in RESOLVED} - handed

    def stats(values: list[float]) -> dict:
        v = [x for x in values if x is not None]
        return {"n": len(v), "avg": sum(v) / len(v) if v else None, "p50": percentile(v, 50), "p95": percentile(v, 95)}

    def share(n: int, total: int):
        return n / total if total else None

    per_day = []
    for i in range(days):
        d = first + timedelta(i)
        todays = [c for c in convs if c.started_at.astimezone(tz).date() == d]
        per_day.append({"date": d.isoformat(), "sessions": len(todays), "resolved": sum(c.id in resolved for c in todays),
                        "ttft_p50": percentile([m.ttft_ms for m in calls if m.ttft_ms is not None and m.created_at.astimezone(tz).date() == d], 50)})
    outcomes: dict[str, int] = {}
    for c in ended:
        outcomes[c.outcome] = outcomes.get(c.outcome, 0) + 1
    return {
        "days": days, "sessions": len(convs), "completed": sum(c.status == "completed" for c in convs), "failed": sum(c.status == "failed" for c in convs),
        "active": sum(c.status == "active" for c in convs), "successful": len(resolved), "resolution_rate": share(len(resolved), len(ended)),
        "bookings": len(booked), "conversion": share(len(booked), len(convs)), "handoffs": len(handed), "handoff_rate": share(sum(c.id in handed for c in ended), len(ended)),
        "tool_success": share(sum(r.status == "ok" for r in executed), len(executed)), "tool_runs": len(executed), "tools_blocked": len(runs) - len(executed),
        "avg_duration_s": sum((c.ended_at - c.started_at).total_seconds() for c in ended) / len(ended) if ended else None,
        "interruptions": sum(t.interrupted for t in turns), "offline_sessions": sum(c.engine == "offline" for c in convs),
        "latency": {"moss_ttft": stats(ttft), "stt_final": stats([t.stt_final_ms for t in turns]), "endpoint": stats([t.endpoint_ms for t in turns]),
                    "barge_in": stats([t.barge_in_ms for t in turns]), "tts_first_audio": stats([t.tts_first_audio_ms for t in turns]),
                    "audible": stats([t.audible_ms for t in turns if t.engine == "moss"]), "audible_offline": stats([t.audible_ms for t in turns if t.engine == "offline"]),
                    "total": stats([t.total_ms for t in turns if t.engine == "moss" and not t.interrupted])},
        "moss": {"calls": len(calls), "input_tokens": sum(m.input_tokens or 0 for m in calls), "cached_tokens": sum(m.cached_tokens or 0 for m in calls),
                 "output_tokens": sum(m.output_tokens or 0 for m in calls), "errors": sum(m.status not in ("completed", "incomplete") for m in calls)},
        "outcomes": outcomes, "per_day": per_day,
        "languages": dict(Counter(c.language for c in convs if c.language)),
        "tools": [{"name": n, "ok": sum(r.status == "ok" for r in rs), "failed": sum(r.status == "error" for r in rs), "held": sum(r.status == "blocked" for r in rs)}
                  for n in sorted({r.name for r in runs}) if (rs := [r for r in runs if r.name == n])],
        "agents": [{"name": name, "sessions": len(cs), "resolved": sum(c.id in resolved for c in cs), "handoffs": sum(c.id in handed for c in cs),
                    "ttft_p50": percentile([m.ttft_ms for m in calls if m.ttft_ms is not None and m.conversation_id in {c.id for c in cs}], 50)}
                   for name in sorted({c.agent_name for c in convs}) if (cs := [c for c in convs if c.agent_name == name])],
        "ttft_histogram": [{"from": lo, "to": lo + 50 if lo < 500 else None, "n": sum(lo <= x < (lo + 50 if lo < 500 else 1e9) for x in ttft)} for lo in range(0, 501, 50)] if ttft else [],
    }


# ---------------------------------------------------------------- benchmark
class BenchmarkIn(BaseModel):
    n: int = Field(30, ge=5, le=100)


_benchmarks: set[asyncio.Task] = set()


@router.get("/benchmarks")
def benchmarks(db: DB):
    return [_columns(r) for r in db.scalars(select(BenchmarkRun).order_by(BenchmarkRun.created_at.desc()).limit(10))]


@router.post("/benchmarks", status_code=202)
async def start_benchmark(body: BenchmarkIn):
    client = get_moss()
    if not client:
        raise HTTPException(409, "Moss is not configured. Set MOSS_PROJECT_ID and MOSS_PROJECT_KEY in backend/.env.")
    if _benchmarks:
        raise HTTPException(409, "A benchmark is already running.")
    run_id = benchmark.create(client, body.n)
    task = asyncio.create_task(benchmark.run(run_id, client, body.n))
    _benchmarks.add(task)
    task.add_done_callback(_benchmarks.discard)
    return {"id": run_id}


# ---------------------------------------------------------------- integrations and settings
@router.get("/integrations")
def integrations():
    """Configuration only. "configured" means a key is present; use the check endpoint to prove it works."""
    s = get_settings()
    stt, tts = s.active_stt, s.active_tts

    def item(id, name, env, configured, active=False, note="", checkable=False):
        return {"id": id, "name": name, "env": env, "configured": configured, "active": active, "note": note, "checkable": checkable and configured,
                "last_check": _checks.get(id)}

    return {
        "engine": "moss" if s.moss_configured else "offline", "moss": moss_status(), "stt": stt, "tts": tts, "model": s.moss_model, "endpoint": s.moss_base_url,
        "categories": [
            {"name": "Moss Inference", "items": [item("moss", "Moss Inference", ["MOSS_PROJECT_ID", "MOSS_PROJECT_KEY"], s.moss_configured, s.moss_configured, f"{s.moss_model}, streaming with tool calls", True)]},
            {"name": "Speech-to-Text", "items": [
                item("sarvam_stt", "Sarvam Saaras", ["SARVAM_API_KEY"], bool(s.sarvam_api_key), stt == "sarvam", "Streaming, built for Hindi and English code-mixing", True),
                item("deepgram", "Deepgram Nova-3", ["DEEPGRAM_API_KEY"], bool(s.deepgram_api_key), stt == "deepgram", "Streaming, multilingual", True),
                item("browser_stt", "Browser speech recognition", [], True, stt == "browser", "Works in Chrome and Edge. Audio is processed by the browser vendor.")]},
            {"name": "Text-to-Speech", "items": [
                item("sarvam_tts", "Sarvam Bulbul", ["SARVAM_API_KEY"], bool(s.sarvam_api_key), tts == "sarvam", "Streaming Indian-language voices", True),
                item("cartesia", "Cartesia Sonic", ["CARTESIA_API_KEY"], bool(s.cartesia_api_key), tts == "cartesia", "Streaming, low latency", True),
                item("elevenlabs", "ElevenLabs Flash", ["ELEVENLABS_API_KEY"], bool(s.elevenlabs_api_key), tts == "elevenlabs", "Streaming, multilingual", True),
                *([item("macos", "macOS voice", [], True, tts == "macos", "Rendered on this computer, no key needed. A basic voice, not a premium one.")] if s.local_tts == "macos" else []),
                item("browser_tts", "Browser voice", [], True, tts == "browser", "Last resort. Echo cancellation cannot remove it, so it can only be stopped with the button.")]},
            {"name": "Telephony", "items": [item("telephony", "Twilio or Exotel", [], False, note="Not built. Calls run in the browser.")]},
            {"name": "Business data", "items": [item("orders", "Orders and calendar", [], True, True, "Orders, tickets, slots and bookings live in the AURA database. Shopify and Google Calendar sync are not built.")]},
            {"name": "CRM", "items": [item("crm", "CRM sync", [], False, note="Not built. Export transcripts from Conversations.")]},
            {"name": "Automation", "items": [item("automation", "Webhooks", [], False, note="Not built.")]},
        ],
    }


_checks: dict[str, dict] = {}  # last result per provider since the backend started


@router.post("/integrations/reload")
async def reload_integrations():
    """Pick up keys that were added to backend/.env since the server started. Returns no secrets."""
    before = get_settings()
    after = reload_settings()
    if (before.moss_project_id, before.moss_project_key, before.moss_model, before.moss_base_url) != (after.moss_project_id, after.moss_project_key, after.moss_model, after.moss_base_url):
        await close_moss()
    if client := get_moss():
        try:
            async with asyncio.timeout(12):
                await client.check()
        except (EngineError, TimeoutError):
            pass  # moss_status() says what went wrong
    return {"moss": moss_status(), "stt": after.active_stt, "tts": after.active_tts}


@router.post("/integrations/{provider}/check")
async def check_and_remember(provider: str):
    result = await check_integration(provider)
    _checks[provider] = {**result, "at": utcnow()}
    return result


async def check_integration(provider: str):
    """Makes a real authenticated request to the provider."""
    from ..providers.stt import DeepgramStt, SarvamStt

    s = get_settings()
    try:
        async with asyncio.timeout(12):
            if provider == "moss":
                client = get_moss()
                if not client:
                    raise HTTPException(409, "Not configured.")
                done = await client.check()
                return {"ok": True, "message": f"Connected. {client.model} answered in {done.total_ms:.0f} ms."}
            if provider in ("deepgram", "sarvam_stt"):
                stt = (DeepgramStt if provider == "deepgram" else SarvamStt)(s)
                if not stt.key:
                    raise HTTPException(409, "Not configured.")
                await stt.connect()
                try:
                    if provider == "sarvam_stt":
                        await stt.verify()
                finally:
                    await stt.close()
                return {"ok": True, "message": "Connected. The streaming session opened."}
            tts_name = {"sarvam_tts": "sarvam", "cartesia": "cartesia", "elevenlabs": "elevenlabs"}.get(provider)
            if not tts_name or not getattr(s, f"{tts_name}_api_key"):
                raise HTTPException(409, "Not configured.")
            one = s.model_copy(update={"tts_provider": tts_name})
            if tts_name == "sarvam":
                tts = create_tts(one, {}, "en")
                await tts.connect()
                await tts.close()
                return {"ok": True, "message": "Connected. The streaming session opened."}
            return {"ok": True, "message": f"Connected. {len(await list_voices(one))} voices available."}
    except (EngineError, SpeechError) as e:
        return {"ok": False, "message": str(e)}
    except TimeoutError:
        return {"ok": False, "message": "The provider did not answer in 12 seconds."}


@router.get("/settings")
def app_settings(b: WS):
    s = get_settings()
    return {"business": {"name": b.name, "description": b.description, "is_demo": b.is_demo}, "timezone": s.timezone,
            "access_protected": bool(s.app_access_token), "retention_days": s.transcript_retention_days, "max_session_minutes": s.max_session_minutes,
            "max_turns_per_minute": s.max_turns_per_minute, "allowed_origins": s.origins}


class BusinessIn(BaseModel):
    name: str = Field(min_length=1, max_length=120)
    description: str = Field("", max_length=1000)


@router.put("/settings/business")
def update_business(body: BusinessIn, db: DB, b: WS):
    b.name, b.description = body.name, body.description
    db.commit()
    return {"ok": True}


@router.delete("/settings/conversations")
def clear_conversations(db: DB, ws: WS):
    """Delete every transcript and recording. Bookings, orders and tickets stay."""
    rows = db.scalars(select(Conversation).where(Conversation.business_id == ws.id, Conversation.status != "active")).all()
    for c in rows:
        remove_conversation(db, c)
    db.commit()
    return {"deleted": len(rows)}
