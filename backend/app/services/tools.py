"""Business tools: validated input, one short transaction each, structured output. No tool ever raises."""
import hashlib
import json
import logging
import time as clock
from typing import Any, Callable

from pydantic import Field, ValidationError, field_validator
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError

from ..database import SessionLocal
from ..models import Agent, Booking, Callback, Conversation, Service, Slot
from . import commerce, knowledge, nlu
from .toolkit import HORIZON_DAYS, Args, fail, now  # noqa: F401  (re-exported)

log = logging.getLogger("aura.tools")
PARTS = {"morning": ("00:00", "11:59"), "afternoon": ("12:00", "16:59"), "evening": ("17:00", "23:59")}


class FaqArgs(Args):
    query: str = Field(min_length=2, max_length=300, description="The customer's question, in English keywords")


class AvailabilityArgs(Args):
    service: str = Field(min_length=2, max_length=120)
    date: str = Field(description="YYYY-MM-DD")
    part_of_day: str | None = Field(None, description="morning, afternoon, evening, or null for the whole day")

    @field_validator("part_of_day")
    @classmethod
    def _part(cls, v):
        return v if v in PARTS else None


class BookingArgs(Args):
    service: str = Field(min_length=2, max_length=120)
    date: str = Field(description="YYYY-MM-DD")
    time: str = Field(description="24-hour HH:MM, exactly as returned by check_availability")
    customer_name: str = Field(min_length=2, max_length=80)
    customer_phone: str = Field("", description="10 digits, or empty if not given")


class FindArgs(Args):
    reference: str = Field("", max_length=12, description="Booking reference such as NW-AB23CD")
    customer_phone: str = Field("", description="Phone number on the booking")


class RescheduleArgs(Args):
    reference: str = Field(min_length=6, max_length=12)
    date: str = Field(description="New date, YYYY-MM-DD")
    time: str = Field(description="New time, 24-hour HH:MM")


class CancelArgs(Args):
    reference: str = Field(min_length=6, max_length=12)


class CallbackArgs(Args):
    customer_name: str = Field(min_length=2, max_length=80)
    customer_phone: str = Field(min_length=10, description="10-digit phone number")
    reason: str = Field("", max_length=400)


class HandoffArgs(Args):
    reason: str = Field(min_length=2, max_length=400)


def services(db, business_id: str | None = None) -> list[dict]:
    q = select(Service).order_by(Service.name)
    rows = db.scalars(q.where(Service.business_id == business_id) if business_id else q).all()
    return [{"id": s.id, "name": s.name, "aliases": s.aliases, "duration_min": s.duration_min, "price_inr": s.price_inr} for s in rows]


def _service(db, name: str) -> dict | None:
    everything = services(db)
    return next((s for s in everything if s["name"].lower() == name.lower()), None) or nlu.match_service(name, everything)


def _free_times(db, service_id: str, day: str) -> list[str]:
    offered = db.scalars(select(Slot.time).where(Slot.service_id == service_id, Slot.date == day).order_by(Slot.time)).all()
    taken = set(db.scalars(select(Booking.time).where(Booking.service_id == service_id, Booking.date == day, Booking.status == "confirmed")))
    local = now()
    cutoff = local.strftime("%H:%M") if day == local.date().isoformat() else ""
    return [t for t in offered if t not in taken and t > cutoff]


def _public(b: Booking) -> dict:
    return {"reference": b.reference, "service": b.service.name, "date": b.date, "time": b.time, "customer_name": b.customer_name, "status": b.status}


def search_support_knowledge(db, a: FaqArgs, conv_id: str) -> dict:
    conv = db.get(Conversation, conv_id)
    agent = db.get(Agent, conv.agent_id) if conv and conv.agent_id else None
    hits = knowledge.search(db, a.query, business_id=conv.business_id if conv else None, document_ids=(agent.config.get("document_ids") if agent else None) or None)
    if not hits:
        return {"ok": True, "found": False, "message": "Nothing in the knowledge base answers this. Say so and offer human help."}
    return {"ok": True, "found": True, "passages": [{"title": h["title"], "text": h["text"]} for h in hits]}


def check_availability(db, a: AvailabilityArgs, conv_id: str) -> dict:
    s = _service(db, a.service)
    if not s:
        return fail("unknown_service", "No such service.", services=[x["name"] for x in services(db)])
    free = _free_times(db, s["id"], a.date)
    slots, note = free, None
    if a.part_of_day:
        lo, hi = PARTS[a.part_of_day]
        slots = [t for t in free if lo <= t <= hi]
        if not slots and free:
            slots, note = free, f"Nothing free in the {a.part_of_day}; these are the other times that day."
    return {"ok": True, "service": s["name"], "date": a.date, "slots": slots, "price_inr": s["price_inr"], "duration_min": s["duration_min"],
            **({"note": note} if note else {}), **({} if slots else {"note": "Fully booked that day. Suggest another day."})}


def create_booking(db, a: BookingArgs, conv_id: str) -> dict:
    s = _service(db, a.service)
    if not s:
        return fail("unknown_service", "No such service.", services=[x["name"] for x in services(db)])
    key = hashlib.sha256("|".join([conv_id, s["id"], a.date, a.time, a.customer_name.lower()]).encode()).hexdigest()
    existing = db.scalar(select(Booking).where(Booking.idempotency_key == key, Booking.status == "confirmed"))
    if existing:
        return {"ok": True, "already_existed": True, "booking": _public(existing)}
    if a.time not in _free_times(db, s["id"], a.date):
        return fail("slot_unavailable", "That slot is not available any more.", slots=_free_times(db, s["id"], a.date))
    conv = db.get(Conversation, conv_id)
    b = Booking(idempotency_key=key, conversation_id=conv.id if conv else None, service_id=s["id"], customer_name=a.customer_name,
                customer_phone=a.customer_phone, date=a.date, time=a.time)
    db.add(b)
    try:
        db.commit()
    except IntegrityError:  # another caller took the slot between the check and the insert
        db.rollback()
        return fail("slot_unavailable", "Someone just took that slot.", slots=_free_times(db, s["id"], a.date))
    # Read it back: success is only reported for a row that is really there.
    saved = db.scalar(select(Booking).where(Booking.reference == b.reference))
    if conv:
        conv.booking_ref, conv.customer_name = saved.reference, saved.customer_name
        conv.customer_phone = saved.customer_phone or conv.customer_phone
        db.commit()
    return {"ok": True, "booking": _public(saved)}


def _live(db, reference: str) -> Booking | None:
    return db.scalar(select(Booking).where(Booking.reference == (nlu.parse_reference(reference) or reference.upper()), Booking.status == "confirmed"))


def find_booking(db, a: FindArgs, conv_id: str) -> dict:
    if not a.reference and not a.customer_phone:
        return fail("missing_details", "Ask for the booking reference or the phone number on the booking.")
    if a.reference:
        rows = [b] if (b := _live(db, a.reference)) else []
    else:
        rows = db.scalars(select(Booking).where(Booking.customer_phone == a.customer_phone, Booking.status == "confirmed",
                                                Booking.date >= now().date().isoformat()).order_by(Booking.date, Booking.time).limit(5)).all()
    return {"ok": True, "bookings": [_public(b) for b in rows]} if rows else fail("not_found", "No active booking matches that.")


def reschedule_booking(db, a: RescheduleArgs, conv_id: str) -> dict:
    b = _live(db, a.reference)
    if not b:
        return fail("not_found", "No active booking has that reference.")
    if (b.date, b.time) == (a.date, a.time):
        return {"ok": True, "already_existed": True, "booking": _public(b)}
    if a.time not in _free_times(db, b.service_id, a.date):
        return fail("slot_unavailable", "That slot is not available.", slots=_free_times(db, b.service_id, a.date))
    previous = {"date": b.date, "time": b.time}
    b.date, b.time = a.date, a.time
    try:
        db.commit()
    except IntegrityError:
        db.rollback()
        return fail("slot_unavailable", "Someone just took that slot.", slots=_free_times(db, b.service_id, a.date))
    if conv := db.get(Conversation, conv_id):
        conv.booking_ref = b.reference
        db.commit()
    return {"ok": True, "booking": _public(b), "previous": previous}


def cancel_booking(db, a: CancelArgs, conv_id: str) -> dict:
    b = _live(db, a.reference)
    if not b:
        return fail("not_found", "No active booking has that reference.")
    b.status = "cancelled"
    if conv := db.get(Conversation, conv_id):
        conv.booking_ref = b.reference
    db.commit()
    return {"ok": True, "booking": _public(b)}


def create_callback(db, a: CallbackArgs, conv_id: str) -> dict:
    row = db.scalar(select(Callback).where(Callback.conversation_id == conv_id, Callback.kind == "callback", Callback.customer_phone == a.customer_phone))
    if not row:
        conv = db.get(Conversation, conv_id)
        row = Callback(conversation_id=conv.id if conv else None, business_id=conv.business_id if conv else None, customer_name=a.customer_name, customer_phone=a.customer_phone, reason=a.reason)
        db.add(row)
        db.commit()
    return {"ok": True, "callback_id": row.id, "customer_phone": row.customer_phone}


def handoff_to_human(db, a: HandoffArgs, conv_id: str) -> dict:
    conv = db.get(Conversation, conv_id)
    db.add(Callback(conversation_id=conv.id if conv else None, business_id=conv.business_id if conv else None, kind="handoff", reason=nlu.redact(a.reason),
                    customer_name=conv.customer_name if conv else "", customer_phone=conv.customer_phone if conv else ""))
    db.commit()
    return {"ok": True, "message": "The request is in the team's queue. No live transfer is connected, so do not say you are transferring the call."}


REGISTRY: dict[str, tuple[type[Args], Callable, str]] = {
    "search_support_knowledge": (FaqArgs, search_support_knowledge, "Search the business knowledge base for policies, products, prices, hours and other general information."),
    **commerce.TOOLS,
    "check_availability": (AvailabilityArgs, check_availability, "Get the real open appointment slots for a service on a date. Always call it before offering a time, and again if the customer changes service, date or time."),
    "create_booking": (BookingArgs, create_booking, "Book an appointment. Call it as soon as you have service, date, time and name. The first call only prepares the booking and returns confirmation_required; read the details back, get a yes, then call it again with the same arguments to save it."),
    "find_booking": (FindArgs, find_booking, "Find an existing booking by reference or by phone number."),
    "reschedule_booking": (RescheduleArgs, reschedule_booking, "Move an existing booking to a new slot. Same two-step confirmation as create_booking."),
    "cancel_booking": (CancelArgs, cancel_booking, "Cancel an existing booking. Same two-step confirmation as create_booking."),
    "create_callback": (CallbackArgs, create_callback, "Ask the team to phone the customer back. Needs name and phone number."),
    "handoff_to_human": (HandoffArgs, handoff_to_human, "Put this conversation in the human team's queue."),
}


def definitions(enabled: set[str]) -> list[dict]:
    """Moss function tools (flat shape). Order is fixed so the prompt prefix stays cacheable."""
    out = []
    for name, (model, _, description) in REGISTRY.items():
        if name not in enabled:
            continue
        schema = model.model_json_schema()
        props = {}
        for key, spec in schema["properties"].items():
            nullable = "anyOf" in spec
            props[key] = {"type": ["string", "null"] if nullable else "string",
                          **({"description": spec["description"]} if "description" in spec else {})}
        out.append({"type": "function", "name": name, "description": description,
                    "parameters": {"type": "object", "properties": props, "required": schema.get("required", []), "additionalProperties": False}})
    return out


def parse_args(name: str, raw: str | dict) -> tuple[dict, dict | None]:
    """Validate model-supplied arguments. Returns (clean arguments, refusal or None)."""
    if name not in REGISTRY:
        return {}, fail("unknown_tool", "There is no such tool.")
    try:
        data: Any = json.loads(raw or "{}") if isinstance(raw, str) else raw
        return REGISTRY[name][0].model_validate(data).model_dump(), None
    except ValidationError as e:
        issues = "; ".join(f"{'.'.join(map(str, x['loc'])) or 'input'}: {x['msg']}" for x in e.errors())
        return {}, fail("invalid_arguments", issues)
    except ValueError:
        return {}, fail("invalid_arguments", "Arguments were not valid JSON.")


def execute(name: str, args: dict, conv_id: str) -> tuple[dict, float]:
    """Run a validated tool. Synchronous on purpose: a cancelled turn can never stop one halfway."""
    started = clock.perf_counter()
    try:
        with SessionLocal() as db:
            result = REGISTRY[name][1](db, REGISTRY[name][0].model_validate(args), conv_id)
    except Exception:
        log.exception("tool %s failed", name)  # arguments are left out: they hold customer details
        result = fail("tool_error", "The system had a problem. Nothing was changed. Apologise and offer to retry or a callback.")
    ms = (clock.perf_counter() - started) * 1000
    log.info("tool=%s ok=%s code=%s ms=%.1f", name, result.get("ok"), result.get("code", ""), ms)
    return result, ms
