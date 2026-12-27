"""Seeds two fictional businesses: Nivara Commerce (order support, see seed_commerce.py) and Nivara Wellness (appointments).

Each is created only if it is missing, so an older database gains the new one and keeps everything it had.
"""
from datetime import timedelta

from sqlalchemy import select, update

from . import seed_commerce
from .database import SessionLocal
from .services.workflow import Definition
from .models import Agent, Business, Callback, Conversation, Document, Message, Service, Slot, ToolRun, Version, Workflow, utcnow
from .services import knowledge
from .services.toolkit import HORIZON_DAYS, now

SERVICES = [
    ("Relaxation therapy", 60, 1800, ["relaxation", "relaxation massage", "relaxing massage", "रिलैक्सेशन", "रिलैक्सेशन थेरेपी"],
     ["10:00", "11:30", "13:00", "15:00", "17:00", "18:00", "19:00"]),
    ("Deep tissue massage", 60, 2400, ["deep tissue", "deep tissue massage", "डीप टिश्यू", "डीप टिशू", "डीप टिश्यू मसाज", "डीप टिशू मसाज"],
     ["10:30", "12:00", "14:30", "16:00", "18:00", "18:30"]),
    ("Consultation", 30, 500, ["consult", "consultation", "कंसल्टेशन", "परामर्श"],
     ["10:00", "10:30", "11:00", "12:00", "15:00", "16:00", "17:30"]),
    ("Wellness package", 120, 4500, ["package", "wellness package", "wellness packages", "पैकेज", "वेलनेस पैकेज"],
     ["10:00", "14:00", "17:00"]),
]
FAQS = [
    ("What services do you offer?", "We offer relaxation therapy, deep tissue massage, consultations and wellness packages."),
    ("What is the price of relaxation therapy?", "Relaxation therapy is 1,800 rupees for 60 minutes."),
    ("What is the price of a deep tissue massage?", "A deep tissue massage is 2,400 rupees for 60 minutes."),
    ("What is the price of a consultation?", "A consultation is 500 rupees for 30 minutes. It is adjusted against your first treatment."),
    ("What is the price of the wellness package?", "The wellness package is 4,500 rupees for 120 minutes. It combines relaxation therapy with a consultation."),
    ("What are your opening hours?", "We are open every day from 10 AM to 8 PM."),
    ("What is the location?", "We are at 12 Lotus Lane, Indiranagar, Bengaluru."),
    ("Is parking available?", "Yes, there is free parking for customers in the basement."),
    ("What is your cancellation policy?", "You can cancel or reschedule free of charge up to 4 hours before your appointment."),
    ("Which payment methods do you accept?", "We accept UPI, cards and cash. You pay at the centre after your appointment."),
    ("What should I bring or wear?", "Just wear something comfortable. We provide robes, towels and lockers."),
]


def _n(id, type, label, x, y, instructions="", **config):
    return {"id": id, "type": type, "label": label, "position": {"x": x, "y": y}, "config": {"instructions": instructions, **config}}


def _e(source, target, branch=None):
    return {"id": f"{source}-{branch or 'next'}-{target}", "source": source, "target": target, "branch": branch}


def receptionist_flow() -> dict:
    nodes = [
        _n("start", "start", "Start", 0, 0),
        _n("greeting", "greeting", "Greeting", 0, 120, "Greet the customer and ask how you can help."),
        _n("intent", "intent", "Identify intent", 0, 240, "Find out what the customer needs."),
        _n("faq", "knowledge", "Answer FAQ", -660, 400, "Answer from the knowledge base only, then ask if there is anything else."),
        _n("service", "collect", "Collect service", 0, 400, "Ask which service they want.", field="service"),
        _n("date", "collect", "Collect date", 0, 520, "Ask which day they want.", field="date"),
        _n("availability", "availability", "Check availability", 0, 640, "Say you are checking, then call check_availability."),
        _n("offer", "collect", "Offer available slots", 0, 760, "Offer up to three open times and let them pick.", field="time"),
        _n("name", "collect", "Collect name", 0, 880, "Ask for their name.", field="customer_name"),
        _n("confirm", "confirmation", "Customer confirmation", 0, 1000, "Read back service, day and time. Ask for a clear yes.", phase="ask"),
        _n("book", "tool", "Create booking", 0, 1120, "Save the booking.", tool="create_booking"),
        _n("announce", "confirmation", "Confirm booking", 0, 1240, "Give the booking reference returned by the system.", phase="announce"),
        _n("r_ref", "collect", "Which booking?", 330, 400, "Ask for the booking reference or phone number.", field="reference"),
        _n("r_find", "tool", "Find booking", 330, 520, "Look the booking up.", tool="find_booking"),
        _n("r_date", "collect", "New date", 330, 640, "Ask which day they want instead.", field="date"),
        _n("r_avail", "availability", "Check new date", 330, 760, "Check open times for the new date."),
        _n("r_time", "collect", "New time", 330, 880, "Offer up to three open times.", field="time"),
        _n("r_confirm", "confirmation", "Confirm the change", 330, 1000, "Read back the new day and time. Ask for a clear yes.", phase="ask"),
        _n("r_do", "tool", "Reschedule", 330, 1120, "Move the booking.", tool="reschedule_booking"),
        _n("c_ref", "collect", "Which booking?", 620, 400, "Ask for the booking reference or phone number.", field="reference"),
        _n("c_find", "tool", "Find booking", 620, 520, "Look the booking up.", tool="find_booking"),
        _n("c_confirm", "confirmation", "Confirm cancellation", 620, 640, "Say which booking will be cancelled. Ask for a clear yes.", phase="ask"),
        _n("c_do", "tool", "Cancel booking", 620, 760, "Cancel it.", tool="cancel_booking"),
        _n("cb_name", "collect", "Callback name", 910, 400, "Ask for their name.", field="customer_name"),
        _n("cb_phone", "collect", "Callback number", 910, 520, "Ask for a ten digit phone number.", field="customer_phone"),
        _n("cb_do", "tool", "Request callback", 910, 640, "Log the callback request.", tool="create_callback"),
        _n("human", "handoff", "Human assistance", -330, 400, "Say the team will follow up and log the request."),
        _n("unknown", "handoff", "Unknown request", -990, 400, "Say you may not have understood, and offer to pass the request to the team."),
        _n("end", "end", "End", 0, 1360),
        _n("r_end", "end", "End", 330, 1240),
        _n("c_end", "end", "End", 620, 880),
        _n("cb_end", "end", "End", 910, 760),
        _n("h_end", "end", "End", -330, 520),
        _n("u_end", "end", "End", -990, 520),
    ]
    chain = [("start", "greeting"), ("greeting", "intent"), ("faq", "intent"), ("service", "date"), ("date", "availability"), ("availability", "offer"),
             ("offer", "name"), ("name", "confirm"), ("confirm", "book"), ("book", "announce"), ("announce", "end"), ("r_ref", "r_find"),
             ("r_find", "r_date"), ("r_date", "r_avail"), ("r_avail", "r_time"), ("r_time", "r_confirm"), ("r_confirm", "r_do"), ("r_do", "r_end"),
             ("c_ref", "c_find"), ("c_find", "c_confirm"), ("c_confirm", "c_do"), ("c_do", "c_end"), ("cb_name", "cb_phone"), ("cb_phone", "cb_do"),
             ("cb_do", "cb_end"), ("human", "h_end"), ("unknown", "u_end")]
    branches = {"faq": "faq", "booking": "service", "reschedule": "r_ref", "cancel": "c_ref", "callback": "cb_name", "human": "human", "unknown": "unknown"}
    return {"nodes": nodes, "edges": [_e(a, b) for a, b in chain] + [_e("intent", t, b) for b, t in branches.items()]}


AGENT_CONFIG = {
    "personality": "Warm, calm and quick. Sounds like an experienced front desk colleague.",
    "speaking_style": "Short, natural sentences. Mirrors the customer's mix of Hindi and English.",
    "system_instructions": "You are AURA, the intelligent receptionist for Nivara Wellness. You communicate naturally, warmly, professionally and concisely.",
    "business_context": "Nivara Wellness is a wellness centre in Bengaluru.",
    "objectives": "Answer questions from the knowledge base. Book, reschedule or cancel appointments. Take callback requests.",
    "guardrails": "Do not give medical advice. For pain, injury or pregnancy questions, suggest a consultation.",
    "fallback": "Say you do not have that information and offer to connect the team.",
    "primary_language": "en",
    "languages": ["en", "hi", "hinglish"],
    "greeting": "Namaste! This is Aura from Nivara Wellness. How can I help you today?",
    "voice_provider": "", "voice_id": "", "voice_speed": 1.0,
    "handoff_enabled": True,
}


def ensure_slots(db):
    """Keep a rolling window of opening slots. Runs at startup and once a day."""
    today = now().date()
    have = set(db.execute(select(Slot.service_id, Slot.date).distinct()).all())
    by_name = {s.name: s.id for s in db.scalars(select(Service))}
    for name, _, _, _, times in SERVICES:
        if sid := by_name.get(name):
            for offset in range(HORIZON_DAYS + 1):
                day = (today + timedelta(offset)).isoformat()
                if (sid, day) not in have:
                    db.add_all(Slot(service_id=sid, date=day, time=t) for t in times)
    db.commit()


def snapshot(row: Agent | Workflow) -> dict:
    keys = ("name", "description", "workflow_id", "config") if isinstance(row, Agent) else ("name", "description", "definition")
    out = {k: getattr(row, k) for k in keys}
    if "definition" in out:  # with every default filled in, so that equal workflows compare equal
        out["definition"] = Definition.model_validate(out["definition"]).model_dump()
    return out


def save_version(db, row: Agent | Workflow):
    db.flush()
    db.add(Version(kind="agent" if isinstance(row, Agent) else "workflow", item_id=row.id, version=row.version, snapshot=snapshot(row)))


def _business(db, biz: Business, flow: Workflow, agent: Agent, faqs: list[tuple[str, str]]):
    db.add(biz)
    db.flush()
    flow.business_id = agent.business_id = biz.id
    db.add(flow)
    db.flush()
    agent.workflow_id = flow.id
    db.add(agent)
    save_version(db, flow)
    save_version(db, agent)
    for q, a in faqs:
        doc = Document(business_id=biz.id, kind="faq", title=q, content=a, is_demo=True)
        knowledge.index(doc)
        db.add(doc)


def seed():
    with SessionLocal() as db:
        if not db.scalar(select(Business).where(Business.kind == "commerce")):
            biz = Business(name="Nivara Commerce", description="Fictional online store used for the demo.", kind="commerce", is_demo=True)
            _business(db, biz, Workflow(name="AURA Care support", description="Tracks and cancels orders, checks returns and refunds, and logs problems.", definition=seed_commerce.support_flow()),
                      Agent(name="AURA Care", description="Customer support for Nivara Commerce.", config=seed_commerce.AGENT_CONFIG), seed_commerce.FAQS)
            doc = Document(business_id=biz.id, kind="text", title=seed_commerce.POLICY_TITLE, content=seed_commerce.POLICY, is_demo=True)
            knowledge.index(doc)
            db.add(doc)
            seed_commerce.seed_orders(db, biz.id)
            _sample(db, biz, "AURA Care", 20, "hinglish", "status_given", "ORD-1002 is out for delivery.", [
                ("agent", "Namaste! This is Aura from Nivara Commerce. How can I help you today?"), ("customer", "Mera order kahan hai?"),
                ("agent", "Bilkul! Main check karti hoon. Aapka order ID bata sakte hain?"), ("customer", "Order 1002."),
                ("agent", "Good news, ORD-1002 delivery ke liye nikal chuka hai. Aaj aapko mil jayega.")])
            db.commit()
        if not db.scalar(select(Business).where(Business.kind == "appointments")):
            biz = Business(name="Nivara Wellness", description="Fictional wellness centre used for the demo.", kind="appointments", is_demo=True)
            _business(db, biz, Workflow(name="Nivara reception", description="Answers questions and books, moves or cancels appointments.", definition=receptionist_flow()),
                      Agent(name="Aura", description="Front desk receptionist for Nivara Wellness.", config=AGENT_CONFIG), FAQS)
            db.add_all(Service(business_id=biz.id, name=n, duration_min=d, price_inr=p, aliases=a) for n, d, p, a, _ in SERVICES)
            _sample(db, biz, "Aura", 26, "en", "answered", "Answered from “Is parking available?”.", [
                ("agent", "Namaste! This is Aura from Nivara Wellness. How can I help you today?"),
                ("customer", "Hi, is there parking?"), ("agent", "Yes, there is free parking for customers in the basement."),
                ("customer", "Great, thanks."), ("agent", "You're welcome. Have a lovely day!")])
            db.commit()
        _upgrade(db)
        ensure_slots(db)
        seed_commerce.keep_dates_current(db)


def _upgrade(db):
    """Databases from before workspaces existed held only the appointments business."""
    old = db.scalar(select(Business.id).where(Business.kind == "appointments"))
    for model in (Workflow, Conversation, Callback):
        db.execute(update(model).where(model.business_id.is_(None)).values(business_id=old))
    db.execute(update(ToolRun).where(ToolRun.name == "get_business_faq").values(name="search_support_knowledge"))
    known = set(db.scalars(select(Version.item_id)))
    for row in [*db.scalars(select(Agent)), *db.scalars(select(Workflow))]:
        if row.id not in known:
            save_version(db, row)
    db.commit()


def _sample(db, biz, agent, hours_ago, language, outcome, summary, lines):
    """An example transcript. is_sample keeps it out of every metric."""
    start = utcnow() - timedelta(hours=hours_ago)
    conv = Conversation(business_id=biz.id, agent_name=agent, channel="text", engine="sample", language=language, status="completed", outcome=outcome, is_sample=True,
                        summary=summary, started_at=start, ended_at=start + timedelta(seconds=20 * len(lines)))
    conv.messages = [Message(seq=i + 1, turn=(i + 1) // 2, role=r, text=t, created_at=start + timedelta(seconds=20 * i)) for i, (r, t) in enumerate(lines)]
    db.add(conv)
