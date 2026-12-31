"""One conversation: history, workflow state, the reason -> tool -> reason loop, and persistence.

Knows nothing about sockets or audio. Voice, typed and flow-test sessions all drive this same class.
"""
import json
import logging
import re

from datetime import datetime, timedelta

from sqlalchemy import select

from ..database import SessionLocal
from ..models import Agent, Business, Conversation, ConversationEvent, Message, ModelCall, ToolRun, TurnMetric, Workflow, utcnow
from . import knowledge, nlu, prompts, tools
from .events import EngineError, RoundDone, TextDelta, ToolCall
from .moss_client import get_moss
from .offline_engine import OfflineEngine
from .workflow import Definition, Runtime, validate

log = logging.getLogger("aura.orchestrator")
MAX_ROUNDS = 6
# Policy topics, looked up by name as well as by the whole sentence: (search word, what the customer may say)
POLICY_TOPICS = (("warranty", r"warranty|guarantee|वारंटी"), ("exchange", r"exchange|\bsize\b.*\bbadal|badal.*\bsize\b|एक्सचेंज"))
HISTORY_LIMIT, HISTORY_KEEP = 80, 40


class Orchestrator:
    def __init__(self, agent_id: str, *, channel: str = "voice", stt: str = "", tts: str = "", consent: bool = False,
                 workflow_id: str | None = None, engine=None, demo: bool = False):
        with SessionLocal() as db:
            agent = db.get(Agent, agent_id)
            if not agent:
                raise EngineError("agent_not_found", "This agent no longer exists.")
            if not agent.active and channel != "flow_test":
                raise EngineError("agent_inactive", f"{agent.name} is switched off. Activate it on the Agents page to take calls.")
            wf = db.get(Workflow, workflow_id or agent.workflow_id or "")
            if not wf:
                raise EngineError("no_workflow", "This agent has no workflow. Choose one in Agent Studio.")
            definition = Definition.model_validate(wf.definition)
            if problems := validate(definition):
                raise EngineError("invalid_workflow", f"The workflow cannot run: {problems[0]}")
            business = self.business = db.get(Business, agent.business_id).name
            services = tools.services(db, agent.business_id)
            # Moss does the reasoning. The fixed-rules demo only runs when it was asked for by name, never as a quiet stand-in.
            self.engine = OfflineEngine() if demo else engine or get_moss()
            if not self.engine:
                raise EngineError("moss_not_configured", "Moss Inference is not connected, so the agent cannot reply.")
            self.model = (self.engine.name == "moss" and agent.config.get("model")) or self.engine.model
            self.business_id = agent.business_id
            self.agent = {"id": agent.id, "name": agent.name, "config": agent.config}
            conv = Conversation(business_id=agent.business_id, agent_id=agent.id, agent_name=agent.name, channel=channel, engine=self.engine.name, stt=stt, tts=tts,
                                recording_consent=consent, language=agent.config.get("primary_language", "en"))
            db.add(conv)
            db.commit()
            self.id = conv.id
        local = tools.now()
        self.runtime = Runtime(definition, services, local.date())
        self.runtime.s.language = agent.config.get("primary_language", "en")
        enabled = self.runtime.enabled_tools()
        if not agent.config.get("handoff_enabled", True):
            enabled.discard("handoff_to_human")
        enabled -= set(agent.config.get("blocked_tools") or [])
        self.enabled = enabled
        self.tool_defs = tools.definitions(enabled)
        self.instructions = prompts.instructions(self.agent, business, services, f"Today is {local:%A, %d %B %Y} ({local.date().isoformat()}), Indian time.")
        self.channel = channel
        self.history: list[dict] = []
        self.events: list[ConversationEvent] = []  # written in one go at the end of a turn, so logging never slows a reply
        self.turn = 0
        self.seq = 0
        self.partial = ""  # text of the round in progress, kept if the turn is cut off
        self.text = ""  # everything said this turn
        self.ended = False
        self.failed_turns = 0
        self.secrets: set[str] = set()  # verification digits: used on the call, never stored

    # ---- persistence ------------------------------------------------------
    def _save(self, *rows, **conv_fields):
        with SessionLocal() as db:
            db.add_all(rows)
            if conv_fields:
                conv = db.get(Conversation, self.id)
                for k, v in conv_fields.items():
                    setattr(conv, k, v)
            db.commit()

    def event(self, kind: str, detail: str = "", ago_ms: float = 0, turn: int | None = None):
        """Timeline entry. `ago_ms` places it in the past, for steps that are only reported afterwards."""
        self.events.append(ConversationEvent(conversation_id=self.id, turn=self.turn if turn is None else turn, kind=kind, detail=detail[:200],
                                             at=utcnow() - timedelta(milliseconds=ago_ms)))

    def flush_events(self):
        rows, self.events = self.events, []
        if rows:
            self._save(*rows)

    def _message(self, role: str, text: str, interrupted: bool = False):
        self.seq += 1
        text = nlu.redact(text, *self.secrets)
        node, _ = self.runtime.locate()
        self._save(Message(conversation_id=self.id, seq=self.seq, turn=self.turn, role=role, text=text, interrupted=interrupted, node=node.id),
                   language=max(heard, key=heard.count) if (heard := self.runtime.s.languages) else self.runtime.s.language)  # the one used most

    def position(self) -> dict:
        node, path = self.runtime.locate()
        return {"node": node.id, "label": node.label, "path": path, "language": self.runtime.s.language}

    # ---- turns ------------------------------------------------------------
    def greet(self) -> str:
        """The greeting is fixed text, so it costs no model call."""
        text = self.agent["config"].get("greeting", "").strip() or f"Hello, this is {self.agent['name']}. How can I help?"
        self.runtime.s.greeted = True
        self.history.append({"role": "assistant", "content": text})
        self._message("agent", text)
        return text

    async def run_turn(self, user_text: str):
        """Yield {"type": "delta"|"tool_start"|"tool"|"position"|"model", ...} for one customer utterance."""
        self.turn += 1
        self.text = self.partial = ""
        self.runtime.today = tools.now().date()
        self.runtime.on_user(user_text)
        if self.runtime.s.last4:
            self.secrets.add(self.runtime.s.last4)
        self._message("customer", user_text)
        self._trim()
        self.history.append({"role": "user", "content": user_text})
        yield {"type": "position", **self.position()}

        found = None
        topics = [name for name, pattern in POLICY_TOPICS if re.search(pattern, user_text.lower())]
        if "search_support_knowledge" in self.enabled and (self._is_question(user_text) or topics):
            # Look the answer up front: it saves a model round trip, and greetings never trigger retrieval.
            result, ms = tools.execute("search_support_knowledge", {"query": user_text[:300]}, self.id)
            self.runtime.on_tool_result("search_support_knowledge", {}, result)
            found = result.get("passages", [])
            # A topic named inside a long sentence, or as a second question, is too few of its words to be found above.
            for topic in topics:
                extra = tools.execute("search_support_knowledge", {"query": topic}, self.id)[0].get("passages", [])
                found += [p for p in extra if p not in found]
            yield self._tool_event("search_support_knowledge", {"query": user_text[:300]}, result, ms, "orchestrator")
            yield {"type": "position", **self.position()}

        results: list[tuple[str, dict]] = []
        for round_no in range(MAX_ROUNDS):
            self.partial = ""
            calls: list[ToolCall] = []
            self.event("model_started", self.engine.model)
            asked, first = datetime.now(), True
            if isinstance(self.engine, OfflineEngine):
                stream = self.engine.respond(self.runtime, user_text, results, found)
            else:
                stream = self.engine.stream(
                    instructions=self.instructions,
                    input=[*self.history, prompts.state_note(self.runtime, found)],
                    # The last round gets no tools, so the customer always hears an answer.
                    tools=self.tool_defs if round_no < MAX_ROUNDS - 1 else None,
                    model=self.model,
                )
            try:
                async for ev in stream:
                    if first and not isinstance(ev, RoundDone):
                        first = False
                        self.event("first_token", f"{(datetime.now() - asked).total_seconds() * 1000:.0f} ms after the request" + (" (tool call)" if isinstance(ev, ToolCall) else ""))
                    if isinstance(ev, TextDelta):
                        delta = ev.text
                        if not self.partial and self.text and not self.text[-1].isspace():
                            self.text += " "
                            delta_out = " " + delta
                        else:
                            delta_out = delta
                        self.partial += delta
                        self.text += delta
                        yield {"type": "delta", "text": delta_out}
                    elif isinstance(ev, ToolCall):
                        calls.append(ev)
                    elif isinstance(ev, RoundDone) and self.engine.name == "moss":
                        yield self._model_event(ev)
            except EngineError as e:
                if self.engine.name == "moss":
                    self._save(ModelCall(conversation_id=self.id, turn=self.turn, model=self.model, status=e.code[:20]))
                raise
            finally:
                await stream.aclose()
            if self.partial:
                self.history.append({"role": "assistant", "content": self.partial})
                self.partial = ""
            if not calls:
                break
            for call in calls:
                yield {"type": "tool_start", "name": call.name}
                event = self._run_tool(call)  # no await between the action and its history entry
                results.append((call.name, event["result"]))
                yield event
                if self.engine.name == "moss" and (held := self.runtime.prepare()):
                    yield self._tool_event(*held, 0.0, "orchestrator", blocked=True)
                if check := self.runtime.read_back():
                    result, ms = tools.execute(*check, self.id)
                    self.runtime.on_tool_result(*check, result)
                    results.insert(-1, (check[0], result))
                    yield self._tool_event(check[0], check[1], result, ms, "orchestrator")
                yield {"type": "position", **self.position()}
        if self.text.strip():
            self.runtime.agent_said(self.text)
            self._message("agent", self.text.strip())

    def _is_question(self, text: str) -> bool:
        intent = nlu.detect_intent(text, self.runtime.intents)
        if intent or self.runtime.busy or len(nlu.words(text)) < 3:
            return intent == "faq"
        # No keyword matched. If the knowledge base clearly covers it, it was a question.
        with SessionLocal() as db:
            hits = knowledge.search(db, text, 1, self.business_id, self.agent["config"].get("document_ids") or None)
        if hits and hits[0]["score"] > 2:
            self.runtime.set_intent("faq")
            return True
        return False

    def _run_tool(self, call: ToolCall) -> dict:
        args, refusal = tools.parse_args(call.name, call.arguments)
        if not refusal and call.name not in self.enabled:
            refusal = tools.fail("not_in_workflow", "That action is not available on this agent.")
        refusal = refusal or self.runtime.authorize(call.name, args)
        if refusal:
            result, ms = refusal, 0.0
        else:
            self.event("tool_called", call.name)
            result, ms = tools.execute(call.name, args, self.id)
            self.runtime.on_tool_result(call.name, args, result)
        self.history += [call.item, {"type": "function_call_output", "call_id": call.call_id, "output": json.dumps(result, ensure_ascii=False)}]
        return self._tool_event(call.name, args, result, ms, "model", blocked=bool(refusal))

    def _tool_event(self, name, args, result, ms, by, blocked=False) -> dict:
        status = "blocked" if blocked else "ok" if result.get("ok") else "error"
        self.event("tool_blocked" if blocked else "tool_returned", f"{name}: {result.get('code') or 'ok'}")
        args = {k: "••••" if k == "phone_last4" and v else nlu.redact(v, *self.secrets) if k in ("query", "summary", "reason") else v for k, v in args.items()}
        row = ToolRun(conversation_id=self.id, turn=self.turn, name=name, requested_by=by, arguments=args, result=result, status=status, duration_ms=ms)
        self._save(row)
        return {"type": "tool", "name": name, "arguments": args, "result": result, "status": status, "duration_ms": round(ms, 1), "requested_by": by}

    def _model_event(self, d: RoundDone) -> dict:
        self._save(ModelCall(conversation_id=self.id, turn=self.turn, model=self.model, request_id=d.request_id, status=d.status,
                             ttft_ms=d.ttft_ms, first_event_ms=d.first_event_ms, total_ms=d.total_ms, input_tokens=d.input_tokens,
                             cached_tokens=d.cached_tokens, output_tokens=d.output_tokens))
        return {"type": "model", "model": self.model, "request_id": d.request_id, "status": d.status, "ttft_ms": d.ttft_ms,
                "first_event_ms": d.first_event_ms, "total_ms": d.total_ms, "input_tokens": d.input_tokens,
                "cached_tokens": d.cached_tokens, "output_tokens": d.output_tokens}

    def interrupt(self, heard: str, finished: bool):
        """The customer spoke over the agent. Keep what was really heard, so context stays true.

        `finished`: generation had already completed and only playback was cut.
        """
        if self.partial:
            self.history.append({"role": "assistant", "content": self.partial})
            self.partial = ""
        if not self.text.strip():
            return
        heard = heard.strip()
        self.runtime.agent_said(heard)
        if finished:
            with SessionLocal() as db:
                m = db.scalar(select(Message).where(Message.conversation_id == self.id, Message.role == "agent").order_by(Message.seq.desc()).limit(1))
                if m:
                    m.text, m.interrupted = heard or m.text, True
                    db.commit()
        else:
            self._message("agent", heard or self.text.strip(), interrupted=True)
        self.history.append({"role": "developer", "content": f"The customer interrupted you. They heard only: “{heard}”" if heard
                             else "The customer interrupted you before hearing your last reply."})

    def save_metric(self, turn: int, **fields):
        with SessionLocal() as db:
            row = db.scalar(select(TurnMetric).where(TurnMetric.conversation_id == self.id, TurnMetric.turn == turn))
            if not row:
                row = TurnMetric(conversation_id=self.id, turn=turn, engine=self.engine.name)
                db.add(row)
            for k, v in fields.items():
                setattr(row, k, v)
            db.commit()

    def _trim(self):
        """Drop old turns rarely and in one block, so the cached prefix survives most turns."""
        if len(self.history) <= HISTORY_LIMIT:
            return
        cut = len(self.history) - HISTORY_KEEP
        while cut < len(self.history) and self.history[cut].get("role") != "user":
            cut += 1
        self.history = self.history[cut:]

    def finish(self, failed: bool = False):
        if self.ended:
            return
        self.ended = True
        self.flush_events()
        with SessionLocal() as db:
            conv = db.get(Conversation, self.id)
            if not conv:
                return
            if self.turn == 0:  # nobody spoke: not a conversation
                db.delete(conv)
                db.commit()
                return
            ran = set(db.scalars(select(ToolRun.name).where(ToolRun.conversation_id == self.id, ToolRun.status == "ok")))
            unanswered = any(not r.get("found", True) for r in db.scalars(
                select(ToolRun.result).where(ToolRun.conversation_id == self.id, ToolRun.name == "search_support_knowledge")))
            conv.outcome = next((label for tool, label in (
                ("cancel_order", "order_cancelled"), ("handoff_to_human", "handoff"), ("create_support_ticket", "ticket"), ("get_refund_status", "status_given"),
                ("get_return_status", "status_given"), ("get_delivery_status", "status_given"), ("get_cancellation_eligibility", "status_given"),
                ("cancel_booking", "cancelled"), ("reschedule_booking", "rescheduled"), ("create_booking", "booked"),
                ("create_callback", "callback")) if tool in ran), None) or (
                "unanswered" if unanswered else "answered" if "search_support_knowledge" in ran else "no_action")
            conv.status = "failed" if failed else "completed"
            conv.ended_at = utcnow()
            conv.customer_name = conv.customer_name or self.runtime.s.slots.get("customer_name", "")
            conv.customer_phone = conv.customer_phone or self.runtime.s.slots.get("customer_phone", "")
            conv.summary = summarize(db, conv)
            db.commit()


def summarize(db, conv: Conversation) -> str:
    """Plain summary assembled from what the tools recorded. No model writes it, so it cannot claim something that did not happen."""
    lines = []
    for t in db.scalars(select(ToolRun).where(ToolRun.conversation_id == conv.id, ToolRun.status == "ok").order_by(ToolRun.created_at)):
        r = t.result
        b = r.get("booking") or {}
        line = {
            "lookup_order": lambda: f"Verified the customer on {r['order_id']}." if r.get("verified") else f"Looked up {r['order_id']}." if t.requested_by == "model" else None,
            "get_delivery_status": lambda: f"{r['order_id']} is {r['status_text']}.",
            "get_cancellation_eligibility": lambda: f"{r['order_id']} {'can' if r['eligible'] else 'cannot'} be cancelled. {r['reason']}",
            "cancel_order": lambda: f"Cancelled {r['order_id']}, reference {r['cancel_reference']}.",
            "get_return_status": lambda: f"Return {r['reference']} on {r['order_id']}: {r['status'].replace('_', ' ')}." if r["found"] else f"No return exists on {r['order_id']}.",
            "get_refund_status": lambda: f"Refund {r['reference']} on {r['order_id']}: {r['status']}." if r["found"] else f"No refund exists on {r['order_id']}.",
            "create_support_ticket": lambda: f"Opened ticket {r['ticket']}.",
            "search_support_knowledge": lambda: f"Answered from “{r['passages'][0]['title']}”." if r.get("found") else "Asked a question the knowledge base does not cover.",
            "create_booking": lambda: f"Booked {b['service']} on {b['date']} at {b['time']}, reference {b['reference']}.",
            "reschedule_booking": lambda: f"Moved booking {b['reference']} to {b['date']} at {b['time']}.",
            "cancel_booking": lambda: f"Cancelled booking {b['reference']}.",
            "create_callback": lambda: "Asked for a callback.", "handoff_to_human": lambda: "Passed to the support team.",
        }.get(t.name, lambda: None)()
        if line and line not in lines:
            lines.append(line)
    return " ".join(lines)
