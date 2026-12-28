"""Workflow validation and runtime.

A workflow is a graph stored as data. The runtime never keeps a "current node" pointer: it re-walks the
graph from Start against the conversation state every time. When a customer changes their mind and a slot
is invalidated, the position moves back by itself.

`authorize` is the gate every tool call passes. The model can ask for anything; a booking, reschedule or
cancellation only runs when the walk has reached that exact node AND the customer has said a clean yes to
the staged details.
"""
from dataclasses import dataclass, field
from datetime import date
from typing import Any, Literal

from pydantic import BaseModel, Field

from . import nlu

NodeType = Literal["start", "greeting", "collect", "intent", "knowledge", "condition", "tool", "availability",
                   "confirmation", "handoff", "end", "language", "route", "verification", "eligibility", "explain"]
Tool = Literal["find_booking", "create_booking", "reschedule_booking", "cancel_booking", "create_callback",
               "lookup_order", "get_delivery_status", "cancel_order", "get_return_status", "get_refund_status", "create_support_ticket"]
SlotField = Literal["service", "date", "time", "customer_name", "customer_phone", "reference", "order_id"]
INTENTS = ["faq", "booking", "reschedule", "cancel", "callback", "track", "cancel_order", "return_status", "refund_status", "ticket", "human", "unknown"]
ORDER_INTENTS = {"track", "cancel_order", "return_status", "refund_status"}
CONFIRMED_ACTIONS = {"create_booking", "reschedule_booking", "cancel_booking", "cancel_order"}
ORDER_TOOLS = {"lookup_order": None, "get_delivery_status": "track", "get_cancellation_eligibility": "cancel_order", "cancel_order": "cancel_order",
               "get_return_status": "return_status", "get_refund_status": "refund_status"}
VERIFIED_TOOLS = {"get_cancellation_eligibility", "cancel_order", "get_return_status", "get_refund_status"}
FINAL_TOOLS = CONFIRMED_ACTIONS | {"create_callback", "handoff_to_human", "create_support_ticket", "get_delivery_status", "get_return_status", "get_refund_status"}
MAX_VERIFY_ATTEMPTS = 3


class NodeConfig(BaseModel):
    instructions: str = Field("", max_length=2000)
    field: SlotField | None = None
    required: bool = True
    tool: Tool | None = None
    phase: Literal["ask", "announce"] = "ask"
    level: Literal["order", "phone"] = "phone"  # verification: a real order ID, or also the phone number on it
    variable: SlotField | Literal["intent", "language"] | None = None
    operator: Literal["is_set", "equals", "contains"] = "is_set"
    value: str = Field("", max_length=200)


class Node(BaseModel):
    id: str = Field(min_length=1, max_length=60)
    type: NodeType
    label: str = Field(min_length=1, max_length=80)
    position: dict[str, float] = {"x": 0, "y": 0}
    config: NodeConfig = NodeConfig()


class Edge(BaseModel):
    id: str = Field(min_length=1, max_length=130)
    source: str
    target: str
    branch: str | None = None  # an intent name after an intent node; "true"/"false" after a condition


class Definition(BaseModel):
    nodes: list[Node] = Field(max_length=80)
    edges: list[Edge] = Field(max_length=200)

    def node(self, node_id: str) -> Node:
        return next(n for n in self.nodes if n.id == node_id)

    def out(self, node_id: str) -> list[Edge]:
        return [e for e in self.edges if e.source == node_id]


def _reachable(d: Definition, start: str, blocked: set[str] = frozenset()) -> set[str]:
    seen, stack = set(), [start]
    while stack:
        n = stack.pop()
        if n in seen or n in blocked:
            continue
        seen.add(n)
        stack += [e.target for e in d.out(n)]
    return seen


def validate(d: Definition) -> list[str]:
    """Human-readable problems; an empty list means the workflow may be saved and run."""
    problems = []
    ids = [n.id for n in d.nodes]
    if len(ids) != len(set(ids)):
        return ["Two nodes share the same id."]
    if any(e.source not in ids or e.target not in ids for e in d.edges):
        return ["A connection points to a node that no longer exists."]
    starts = [n for n in d.nodes if n.type == "start"]
    if len(starts) != 1:
        return ["The workflow needs exactly one Start node."]
    start = starts[0].id
    reach = _reachable(d, start)
    if not any(n.type == "end" and n.id in reach for n in d.nodes):
        problems.append("No End node can be reached from Start.")
    for n in d.nodes:
        out = d.out(n.id)
        branches = [e.branch for e in out]
        if n.id not in reach:
            problems.append(f"“{n.label}” is not connected to Start.")
        if n.type == "end":
            if out:
                problems.append(f"“{n.label}” is an End node, so nothing can follow it.")
            continue
        if not out:
            problems.append(f"“{n.label}” has no next step.")
        if n.type == "intent" and branches == [None]:
            if not any(x.type == "route" and x.id in reach for x in d.nodes):
                problems.append(f"“{n.label}” has one next step, so a Route step is needed later to split the requests.")
        elif n.type in ("intent", "route"):
            if bad := [b for b in branches if b not in INTENTS]:
                problems.append(f"“{n.label}” has a connection without a valid intent ({bad[0] or 'none set'}).")
            if "unknown" not in branches:
                problems.append(f"“{n.label}” needs an “unknown” branch so no request hits a dead end.")
        elif n.type in ("condition", "eligibility"):
            if sorted(map(str, branches)) != ["false", "true"]:
                problems.append(f"“{n.label}” needs exactly one true and one false branch.")
            if n.type == "condition" and not n.config.variable:
                problems.append(f"“{n.label}” has no variable to check.")
        elif len(out) > 1:
            problems.append(f"“{n.label}” can only have one next step. Use a branch node to split.")
        if len(branches) != len(set(branches)):
            problems.append(f"“{n.label}” has two connections for the same branch.")
        if n.type == "collect" and not n.config.field:
            problems.append(f"“{n.label}” does not say which detail to collect.")
        if n.type == "tool" and not n.config.tool:
            problems.append(f"“{n.label}” has no tool selected.")
        # Safety: remove every confirmation (or availability) node. If the action is still reachable, some path skips it.
        if n.type == "tool" and n.config.tool in CONFIRMED_ACTIONS:
            asks = {x.id for x in d.nodes if x.type == "confirmation" and x.config.phase == "ask"}
            if n.id in _reachable(d, start, asks):
                problems.append(f"“{n.label}” can be reached without a customer confirmation step.")
            checks = {x.id for x in d.nodes if x.type == "availability"}
            if n.config.tool in ("create_booking", "reschedule_booking") and n.id in _reachable(d, start, checks):
                problems.append(f"“{n.label}” can be reached without checking availability.")
            if n.config.tool == "cancel_order" and n.id in _reachable(d, start, {x.id for x in d.nodes if x.type == "eligibility"}):
                problems.append(f"“{n.label}” can be reached without a cancellation check.")
        if (n.type == "tool" and n.config.tool in VERIFIED_TOOLS) or n.type == "eligibility":
            if n.id in _reachable(d, start, {x.id for x in d.nodes if x.type == "verification" and x.config.level == "phone"}):
                problems.append(f"“{n.label}” can be reached without verifying the customer’s phone number.")
    return problems


@dataclass
class State:
    intent: str | None = None
    slots: dict[str, Any] = field(default_factory=dict)
    day_part: str | None = None
    language: str = "en"
    languages: list[str] = field(default_factory=list)  # one per customer turn
    greeted: bool = False
    offered: dict[tuple[str, str], list[str]] = field(default_factory=dict)  # (service, date) -> times the DB returned
    staged: dict | None = None  # {"action", "args", "confirmed", "asked"}. A yes counts only once the customer was asked
    done: set[str] = field(default_factory=set)
    faq_done: bool = False
    misses: int = 0
    heard: bool = False
    # Order support. Everything is kept per order, so a second order starts unverified.
    said_orders: set[str] = field(default_factory=set)  # order IDs that came from the customer, never from the model
    orders: dict[str, dict] = field(default_factory=dict)  # order ID -> last result the database returned
    verified: set[str] = field(default_factory=set)
    eligible: dict[str, dict] = field(default_factory=dict)
    changed: set[str] = field(default_factory=set)  # cancelled just now and not read back yet
    last4: str | None = None
    attempts: int = 0


class Runtime:
    def __init__(self, definition: Definition, services: list[dict], today: date):
        self.d = definition
        self.services = services
        self.today = today
        self.s = State()
        self.intents = {e.branch for n in definition.nodes if n.type in ("intent", "route") for e in definition.out(n.id) if e.branch}

    @property
    def order_id(self) -> str:
        return self.s.slots.get("order_id", "")

    @property
    def locked(self) -> bool:
        return self.s.attempts >= MAX_VERIFY_ATTEMPTS

    # ---- graph walk -------------------------------------------------------
    def _satisfied(self, n: Node) -> tuple[bool, str | None]:
        """(is this node finished?, which branch to take)"""
        s, c = self.s, n.config
        if n.type == "greeting":
            return s.greeted, None
        if n.type == "language":
            return s.heard, None
        if n.type == "intent":
            return s.intent is not None, s.intent if any(e.branch for e in self.d.out(n.id)) else None
        if n.type == "route":
            return True, s.intent
        if n.type == "verification":
            if s.intent not in ORDER_INTENTS:
                return True, None  # a policy question needs no order
            return self.order_id in (s.orders if c.level == "order" else s.verified), None
        if n.type == "eligibility":
            r = s.eligible.get(self.order_id)
            return r is not None, "true" if r and r["eligible"] else "false"
        if n.type == "collect":
            if not c.required:
                return True, None
            if c.field == "time":
                return s.slots.get("time") in self.offered_times(), None
            return bool(s.slots.get(c.field)), None
        if n.type == "knowledge":
            return s.faq_done, None
        if n.type == "condition":
            value = str({"intent": s.intent, "language": s.language}.get(c.variable, s.slots.get(c.variable)) or "")
            ok = bool(value) if c.operator == "is_set" else (
                value.lower() == c.value.lower() if c.operator == "equals" else c.value.lower() in value.lower())
            return True, "true" if ok else "false"
        if n.type == "availability":
            return self._key() in s.offered, None
        if n.type == "confirmation":
            return c.phase == "announce" or bool(s.staged and s.staged["confirmed"]) or bool(s.done & CONFIRMED_ACTIONS), None
        if n.type == "tool":
            if c.tool == "lookup_order":
                return self.order_id in s.orders and self.order_id not in s.changed, None
            return c.tool in s.done, None
        if n.type == "handoff":
            return "handoff_to_human" in s.done, None
        return True, None  # start, explain

    def locate(self) -> tuple[Node, list[str]]:
        node = next(n for n in self.d.nodes if n.type == "start")
        path = [node.id]
        while node.type != "end":
            ok, branch = self._satisfied(node)
            if not ok:
                break
            out = self.d.out(node.id)
            edge = next((e for e in out if e.branch == branch), None) if branch else (out[0] if out else None)
            if edge is None and node.type in ("intent", "route"):
                edge = next((e for e in out if e.branch == "unknown"), None)
            # An intent node reached again (e.g. after an FAQ) waits for the next request.
            if edge is None or edge.target in path:
                if edge:
                    node = self.d.node(edge.target)
                break
            node = self.d.node(edge.target)
            path.append(node.id)
        return node, path

    def enabled_tools(self) -> set[str]:
        types = {n.type for n in self.d.nodes}
        tools = {n.config.tool for n in self.d.nodes if n.type == "tool"}
        if "knowledge" in types:
            tools.add("search_support_knowledge")
        if "availability" in types:
            tools.add("check_availability")
        if "handoff" in types:
            tools.add("handoff_to_human")
        if "verification" in types:
            tools.add("lookup_order")
        if "eligibility" in types:
            tools.add("get_cancellation_eligibility")
        if tools & {"reschedule_booking", "cancel_booking"}:
            tools.add("find_booking")
        return tools

    # ---- state updates ----------------------------------------------------
    def _key(self) -> tuple[str, str]:
        return self.s.slots.get("service", ""), self.s.slots.get("date", "")

    def offered_times(self) -> list[str]:
        return self.s.offered.get(self._key(), [])

    def set_slot(self, name: str, value: Any):
        s = self.s
        if value is None or s.slots.get(name) == value:
            return
        s.slots[name] = value
        if name in ("service", "date", "time") and s.staged:
            # The customer changed something after the read-back: check again and ask again.
            s.staged = None
            s.offered.clear()
        elif name == "customer_name" and s.staged:
            s.staged = None
        elif name == "order_id":
            s.staged = s.last4 = None  # digits given for one order are never tried on another
            s.done.clear()

    def set_intent(self, intent: str):
        s = self.s
        if intent == s.intent and not self.finished and intent != "faq":
            return
        if self.finished or s.done:
            for k in ("service", "date", "time", "reference"):
                s.slots.pop(k, None)
            s.day_part = None
        s.intent, s.staged, s.faq_done, s.misses = intent, None, False, 0
        s.offered.clear()
        s.eligible.clear()
        s.done.clear()

    @property
    def finished(self) -> bool:
        refused = self.s.intent == "cancel_order" and self.s.eligible.get(self.order_id, {}).get("eligible") is False
        return bool(self.s.done & FINAL_TOOLS) or refused

    @property
    def busy(self) -> bool:
        return self.s.intent in ({"booking", "reschedule", "cancel", "callback", "ticket"} | ORDER_INTENTS) and not self.finished

    def on_user(self, text: str):
        """Update state from what the customer said, before any model call."""
        s = self.s
        # The agent's own language is only a starting guess: the customer's first real sentence decides.
        first = not s.heard and len(nlu.words(text)) >= 2
        s.language = nlu.detect_language(text, "en" if first else s.language)
        s.heard = True
        s.languages.append(s.language)
        intent = nlu.detect_intent(text, self.intents)
        busy = self.busy

        if s.staged and not s.staged["confirmed"] and s.staged["asked"]:
            action = s.staged["action"]
            other = intent if intent in ("human", "callback", "faq", "ticket", "return_status", "refund_status") or (intent == "cancel" and action != "cancel_booking") else None
            clean = text
            if action == "reschedule_booking":  # "yes, change it" is a yes here
                clean = " ".join(w for w in text.split() if not w.lower().startswith(("chang", "badal")))
            if not other and nlu.confirms(clean, s.staged["args"], self.today):
                s.staged["confirmed"] = True
                return

        switch = nlu.detect_intent(text, self.intents, weak=False) in nlu.SUPPORT_INTENTS
        if intent in ("human", "callback") or (intent and not busy) or (intent and switch):
            self.set_intent(intent)
        self._hear_order(text)
        if self.order_id and s.intent is None and "track" in self.intents:
            self.set_intent("track")  # an order ID on its own: tell them where it is
        if not intent and not busy and not self.finished and not self.order_id and not nlu.is_small_talk(text):
            s.misses += 1
            if s.misses >= 3 and s.intent is None:
                s.intent = "unknown"

        found = nlu.match_service(text, self.services)
        if found and s.intent != "reschedule":
            self.set_slot("service", found["name"])
        if d := nlu.parse_date(text, self.today):
            self.set_slot("date", d.isoformat())
        s.day_part = nlu.day_part(text) or s.day_part
        if t := nlu.parse_time(text):
            self.set_slot("time", t)
        if ref := nlu.parse_reference(text):
            self.set_slot("reference", ref)
        if phone := nlu.parse_phone(text):
            self.set_slot("customer_phone", phone)

    def _hear_order(self, text: str):
        if not self.intents & ORDER_INTENTS:
            return
        s = self.s
        node = self.locate()[0]
        asked = node.type == "verification" and node.config.level == "phone"
        # With an order already open, a lone number may be a price or a year: it needs "order", or a correction word, to replace it.
        bare = not asked and (not self.order_id or bool(set(nlu.words(text)) & nlu.NOT_YES))
        if number := nlu.parse_order_number(text, bare=bare):
            s.said_orders.add(number)
            self.set_slot("order_id", number)
        s.last4 = nlu.parse_last4(text, bare=asked) or s.last4

    def on_tool_result(self, name: str, args: dict, result: dict):
        s = self.s
        order = args.get("order_id", "")
        if not result.get("ok"):
            if result.get("code") == "order_not_found":
                s.said_orders.discard(order)
                if self.order_id == order:
                    s.slots.pop("order_id")
            elif result.get("code") == "verification_failed":
                s.attempts, s.last4 = s.attempts + 1, None
            elif result.get("code") == "not_eligible":
                s.staged = None
                s.eligible.pop(order, None)
            if result.get("code") == "slot_unavailable":
                s.staged = None
                s.offered.clear()
            return
        if name == "check_availability":
            s.offered[(result["service"], result["date"])] = result["slots"]
        elif name == "find_booking" and result.get("bookings"):
            if len(result["bookings"]) == 1:
                b = result["bookings"][0]
                s.slots.update(reference=b["reference"], service=b["service"], customer_name=b["customer_name"])
                s.done.add(name)
        elif name == "search_support_knowledge":
            s.faq_done = True
        elif name == "lookup_order":
            s.orders[order] = result
            s.changed.discard(order)
            if result.get("verified"):
                s.verified.add(order)
                s.slots["customer_name"] = result["customer_name"]
        elif name == "get_cancellation_eligibility":
            s.eligible[order] = result
        elif name != "find_booking":
            s.done.add(name)
            if name == "cancel_order":
                s.changed.add(order)

    def prepare(self) -> tuple[str, dict, dict] | None:
        """An order was found eligible: hold its cancellation for a yes now. Models tend to ask the customer first and call the tool later,
        and the yes would then have nothing to confirm."""
        s, order, node = self.s, self.order_id, self.locate()[0]
        if s.intent != "cancel_order" or s.staged or not s.eligible.get(order, {}).get("eligible") or not (node.type == "confirmation" and node.config.phase == "ask"):
            return None
        s.staged = {"action": "cancel_order", "args": {"order_id": order}, "confirmed": False, "asked": False}
        return "cancel_order", {"order_id": order}, {"ok": False, "code": "confirmation_required", "details": {"order_id": order}, "message": "Prepared by the server. Nothing has been changed yet."}

    def agent_said(self, text: str):
        """The reply is complete. If it put the question, the customer's next yes counts."""
        if self.s.staged and "?" in text:
            self.s.staged["asked"] = True

    def read_back(self) -> tuple[str, dict] | None:
        """A “verify result” step after a change: the server reads the order again itself, without waiting for the model to ask."""
        node = self.locate()[0]
        if node.type == "tool" and node.config.tool == "lookup_order" and self.order_id in self.s.changed:
            return "lookup_order", {"order_id": self.order_id, "phone_last4": ""}
        return None

    # ---- the gate ---------------------------------------------------------
    def authorize(self, name: str, args: dict) -> dict | None:
        """None = run it. Otherwise a structured refusal that goes back to the model."""
        s = self.s
        if name not in self.enabled_tools():
            return {"ok": False, "code": "not_in_workflow", "message": "This workflow does not allow that action. Offer human help."}
        if name in ORDER_TOOLS and (refusal := self._authorize_order(name, args)):
            return refusal
        implied = {"create_booking": "booking", "cancel_order": "cancel_order", "get_cancellation_eligibility": "cancel_order", "reschedule_booking": "reschedule", "cancel_booking": "cancel", "create_callback": "callback",
                   "handoff_to_human": "human"}.get(name)
        if name == "check_availability" and s.intent not in ("booking", "reschedule"):
            implied = "booking"
        # A confirmed action that already ran must not restart the task just because the model repeats the call.
        if implied and s.intent != implied and name not in s.done:
            self.set_intent(implied)
        if name in ("check_availability", "create_booking", "reschedule_booking", "cancel_booking"):
            for k in ("service", "date", "time", "customer_name", "reference"):
                if args.get(k):
                    self.set_slot(k, args[k])
        if name not in CONFIRMED_ACTIONS or name in s.done:
            return None  # a repeat of a finished action is answered idempotently by the tool itself

        node, _ = self.locate()
        if node.type == "tool" and node.config.tool == name and s.staged and s.staged["action"] == name and s.staged["confirmed"]:
            return None
        if node.type == "confirmation" and node.config.phase == "ask":
            details = {k: v for k, v in args.items() if v}
            if name in ("reschedule_booking", "cancel_booking"):
                details.setdefault("service", s.slots.get("service"))
            s.staged = {"action": name, "args": details, "confirmed": False, "asked": False}
            return {"ok": False, "code": "confirmation_required", "details": details,
                    "message": "Nothing has been saved yet. Read these details back in one short sentence, ask for a clear yes, and stop. "
                               "After the customer says yes, call this tool again with the same arguments."}
        if node.type == "availability" or (node.type == "collect" and node.config.field == "time"):
            offered = self.offered_times()
            return {"ok": False, "code": "availability_check_required", "offered": offered,
                    "message": "Call check_availability for this service and date now, then continue." if not offered else
                               "That time was not among the available slots. Offer one of the offered times."}
        return {"ok": False, "code": "step_required", "step": node.label, "needs": node.config.field,
                "message": f"The workflow is at “{node.label}”. Complete that step before this action."}

    def _authorize_order(self, name: str, args: dict) -> dict | None:
        s, order = self.s, args["order_id"]
        if order not in s.said_orders:
            return {"ok": False, "code": "order_id_not_given", "message": "The customer has not said that order ID. Ask them for it. Never guess one."}
        self.set_slot("order_id", order)
        if s.intent not in ORDER_INTENTS and ORDER_TOOLS[name]:
            self.set_intent(ORDER_TOOLS[name])
        if name == "lookup_order":
            if args.get("phone_last4") and args["phone_last4"] != s.last4:
                return {"ok": False, "code": "digits_not_given", "message": "The customer has not said those digits. Ask for the last four digits of the phone number on the order."}
            if self.locked and s.last4:
                return self._locked()
            args["phone_last4"] = s.last4 or ""
            return None
        if name in VERIFIED_TOOLS and order not in s.verified:
            if self.locked:
                return self._locked()
            return {"ok": False, "code": "verification_required",
                    "message": "Verify the customer first: ask for the last four digits of the phone number on the order, then call lookup_order with them."}
        if name == "cancel_order" and name not in s.done:
            check = s.eligible.get(order)
            if check is None:
                return {"ok": False, "code": "eligibility_check_required", "message": "Call get_cancellation_eligibility for this order first."}
            if not check["eligible"]:
                return {"ok": False, "code": "not_eligible", "message": f"This order cannot be cancelled. {check['reason']}"}
        return None

    @staticmethod
    def _locked() -> dict:
        return {"ok": False, "code": "verification_locked", "message": "Too many wrong attempts. Do not try again. Offer to connect the support team."}
