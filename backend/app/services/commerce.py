"""Order support tools for a commerce workspace.

Business rules live here, not in the prompt: what may be cancelled, what a caller may be told before they are
verified, and what a successful cancellation creates.
"""
from datetime import date, timedelta

from pydantic import Field, field_validator
from sqlalchemy import select, update

from ..models import Conversation, Order, Refund, Ticket, make_ref, utcnow
from . import nlu
from .toolkit import Args, fail, now

CANCELLABLE = ("placed", "packed")
RETURN_DAYS = 7
REFUND_DAYS = 5
CATEGORIES = ("delivery", "damaged", "wrong_item", "refund", "return", "payment", "product", "other")
STATUS_TEXT = {"placed": "placed and not packed yet", "packed": "packed and waiting for pickup", "shipped": "shipped and in transit",
               "out_for_delivery": "out for delivery", "delivered": "delivered", "cancelled": "cancelled"}


class OrderArgs(Args):
    order_id: str = Field(min_length=4, max_length=20, description="Order ID the customer said, such as ORD-1001")

    @field_validator("order_id")
    @classmethod
    def _order(cls, v):
        n = nlu.parse_order_number(v)
        if not n:
            raise ValueError("order ID must look like ORD-1001")
        return n


class LookupArgs(OrderArgs):
    phone_last4: str = Field("", description="Last four digits of the phone number on the order, only if the customer said them")

    @field_validator("phone_last4")
    @classmethod
    def _last4(cls, v):
        if v and not (len(v) == 4 and v.isdigit()):
            raise ValueError("must be exactly four digits")
        return v


class TicketArgs(Args):
    summary: str = Field(min_length=3, max_length=600, description="One or two sentences describing the problem")
    category: str = Field("other", description="One of: " + ", ".join(CATEGORIES))
    order_id: str = Field("", max_length=20, description="Order ID if the problem is about an order, otherwise empty")

    @field_validator("category")
    @classmethod
    def _category(cls, v):
        return v if v in CATEGORIES else "other"

    @field_validator("order_id")
    @classmethod
    def _order(cls, v):
        return nlu.parse_order_number(v) or ""


def _order(db, number: str, conv_id: str) -> Order | None:
    conv = db.get(Conversation, conv_id) if conv_id else None
    q = select(Order).where(Order.number == number)
    if conv:
        q = q.where(Order.business_id == conv.business_id)
    return db.scalar(q)


def _missing(number: str) -> dict:
    return fail("order_not_found", f"There is no order {number}. Ask the customer to check the order ID.", order_id=number)


def _delivery(o: Order) -> dict:
    out = {"order_id": o.number, "status": o.status, "status_text": STATUS_TEXT[o.status]}
    if o.status in ("shipped", "out_for_delivery"):
        out |= {"carrier": o.carrier, "last_location": o.last_location, "expected_on": o.expected_on}
    elif o.status in CANCELLABLE:
        out |= {"expected_on": o.expected_on}
    elif o.status == "delivered":
        out |= {"delivered_on": o.delivered_on}
    elif o.status == "cancelled":
        out |= {"cancel_reference": o.cancel_reference}
    return out


def lookup_order(db, a: LookupArgs, conv_id: str) -> dict:
    """Status is available with the order ID. Personal and payment details need the phone check."""
    o = _order(db, a.order_id, conv_id)
    if not o:
        return _missing(a.order_id)
    verified = bool(a.phone_last4) and o.customer_phone[-4:] == a.phone_last4
    if a.phone_last4 and not verified:
        return fail("verification_failed", "Those digits do not match the phone number on this order. Ask once more.", order_id=o.number)
    out = {"ok": True, **_delivery(o), "items": [i["name"] for i in o.items], "verified": verified}
    if verified:
        out |= {"customer_name": o.customer_name, "total_inr": o.total_inr, "payment": o.payment}
        if conv := db.get(Conversation, conv_id):
            conv.customer_name = o.customer_name
    if conv := db.get(Conversation, conv_id):
        conv.order_number = o.number
        db.commit()
    return out


def get_delivery_status(db, a: OrderArgs, conv_id: str) -> dict:
    o = _order(db, a.order_id, conv_id)
    return {"ok": True, **_delivery(o)} if o else _missing(a.order_id)


def _eligibility(o: Order) -> dict:
    today = now().date()
    if o.status in CANCELLABLE:
        prepaid = o.payment != "Cash on delivery"
        return {"eligible": True, "reason": "The order has not shipped yet.", "refund_inr": o.total_inr if prepaid else 0,
                "refund_note": f"Refunded to {o.payment} within {REFUND_DAYS} days." if prepaid else "Nothing was paid, so there is no refund."}
    if o.status == "cancelled":
        return {"eligible": False, "code_reason": "already_cancelled", "reason": f"It is already cancelled. The reference is {o.cancel_reference}."}
    if o.status == "delivered":
        left = RETURN_DAYS - (today - date.fromisoformat(o.delivered_on)).days
        return {"eligible": False, "code_reason": "delivered", "reason": "It has been delivered, so it can only be returned.", "return_window_open": left >= 0}
    return {"eligible": False, "code_reason": "in_transit", "reason": "It has already shipped. It can be refused at the door or returned after delivery."}


def get_cancellation_eligibility(db, a: OrderArgs, conv_id: str) -> dict:
    o = _order(db, a.order_id, conv_id)
    return {"ok": True, "order_id": o.number, "status": o.status, "items": [i["name"] for i in o.items], **_eligibility(o)} if o else _missing(a.order_id)


def cancel_order(db, a: OrderArgs, conv_id: str) -> dict:
    o = _order(db, a.order_id, conv_id)
    if not o:
        return _missing(a.order_id)
    if o.status == "cancelled":
        if o.cancelled_in == conv_id:  # the same request repeated
            return {"ok": True, "already_done": True, "order_id": o.number, "status": o.status, "cancel_reference": o.cancel_reference}
        return fail("not_eligible", _eligibility(o)["reason"], order_id=o.number)
    conv = db.get(Conversation, conv_id)
    reference = make_ref("CAN")
    # The status is checked again inside the write, so an order that ships in the meantime cannot be cancelled.
    changed = db.execute(update(Order).where(Order.id == o.id, Order.status.in_(CANCELLABLE)).values(
        status="cancelled", cancel_reference=reference, cancelled_at=utcnow(), cancelled_in=conv.id if conv else None)).rowcount
    if not changed:
        db.rollback()
        db.refresh(o)
        return fail("not_eligible", _eligibility(o)["reason"], order_id=o.number)
    refund = None
    if o.payment != "Cash on delivery":
        refund = Refund(order_id=o.id, status="initiated", amount_inr=o.total_inr, method=o.payment, expected_on=(now().date() + timedelta(REFUND_DAYS)).isoformat())
        db.add(refund)
    db.commit()
    db.refresh(o)  # report what the database now holds, not what was intended
    return {"ok": o.status == "cancelled", "order_id": o.number, "status": o.status, "cancel_reference": o.cancel_reference,
            "refund": {"reference": refund.reference, "amount_inr": refund.amount_inr, "method": refund.method, "expected_on": refund.expected_on} if refund else None}


def get_return_status(db, a: OrderArgs, conv_id: str) -> dict:
    o = _order(db, a.order_id, conv_id)
    if not o:
        return _missing(a.order_id)
    if not o.returns:
        open_ = o.status == "delivered" and (now().date() - date.fromisoformat(o.delivered_on)).days <= RETURN_DAYS
        return {"ok": True, "order_id": o.number, "found": False, "return_window_open": open_, "message": "No return has been requested for this order."}
    r = o.returns[-1]
    return {"ok": True, "order_id": o.number, "found": True, "reference": r.reference, "status": r.status, "item": r.item, "pickup_on": r.pickup_on}


def get_refund_status(db, a: OrderArgs, conv_id: str) -> dict:
    o = _order(db, a.order_id, conv_id)
    if not o:
        return _missing(a.order_id)
    if not o.refunds:
        return {"ok": True, "order_id": o.number, "found": False, "message": "There is no refund on this order."}
    r = o.refunds[-1]
    return {"ok": True, "order_id": o.number, "found": True, "reference": r.reference, "status": r.status, "amount_inr": r.amount_inr, "method": r.method,
            "expected_on": r.expected_on, "processed_on": r.processed_on}


def create_support_ticket(db, a: TicketArgs, conv_id: str) -> dict:
    conv = db.get(Conversation, conv_id)
    if not conv:
        return fail("no_conversation", "A ticket needs a conversation.")
    if a.order_id and not _order(db, a.order_id, conv_id):
        return _missing(a.order_id)
    t = db.scalar(select(Ticket).where(Ticket.conversation_id == conv_id, Ticket.category == a.category, Ticket.order_number == a.order_id, Ticket.status == "open"))
    if not t:
        t = Ticket(business_id=conv.business_id, conversation_id=conv_id, order_number=a.order_id, category=a.category, summary=nlu.redact(a.summary),
                   customer_name=conv.customer_name)
        db.add(t)
        db.commit()
    return {"ok": True, "ticket": t.reference, "category": t.category, "order_id": t.order_number}


TOOLS = {
    "lookup_order": (LookupArgs, lookup_order, "Find an order by the ID the customer said. Pass phone_last4 as well, once the customer has said it, to verify who they are."),
    "get_delivery_status": (OrderArgs, get_delivery_status, "Get where an order is now and when it is expected."),
    "get_cancellation_eligibility": (OrderArgs, get_cancellation_eligibility, "Check whether an order can still be cancelled. Always call it before offering to cancel. Needs a verified customer."),
    "cancel_order": (OrderArgs, cancel_order, "Cancel an order. The first call only prepares it and returns confirmation_required. Tell the customer what will happen, get a yes, then call it again."),
    "get_return_status": (OrderArgs, get_return_status, "Get the status of a return. Needs a verified customer."),
    "get_refund_status": (OrderArgs, get_refund_status, "Get the status and amount of a refund. Needs a verified customer."),
    "create_support_ticket": (TicketArgs, create_support_ticket, "Log a problem the support team must look at, such as a damaged or wrong item."),
}
