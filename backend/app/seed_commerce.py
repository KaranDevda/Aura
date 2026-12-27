"""Demo data for Nivara Commerce, a fictional online store. Everything here is labelled as sample data in the UI."""
from datetime import timedelta

from sqlalchemy import select

from .models import Order, Refund, ReturnRequest
from .services.toolkit import now

PLACES = "Bengaluru sorting centre"
# number, customer, phone, items, payment, status, carrier, location, placed/expected/delivered as day offsets
ORDERS = [
    ("ORD-1001", "Riya Sharma", "9820011234", [("Nivara Air earbuds", 1, 2499)], "UPI", "shipped", "Delhivery", PLACES, -3, 2, None),
    ("ORD-1002", "Arjun Mehta", "9845022345", [("Nivara Glow desk lamp", 1, 1799), ("USB-C cable", 2, 299)], "Card", "out_for_delivery", "Blue Dart", "Indiranagar hub", -4, 0, None),
    ("ORD-1003", "Sana Khan", "9900033456", [("Nivara Brew coffee maker", 1, 4999)], "UPI", "delivered", "Delhivery", "", -8, -3, -3),
    ("ORD-1004", "Karan Verma", "9876543210", [("Nivara Fit smartwatch", 1, 3999)], "UPI", "placed", "", "", -1, 4, None),
    ("ORD-1005", "Neha Iyer", "9765045678", [("Nivara Trail backpack", 1, 2199)], "Card", "cancelled", "", "", -6, None, None),
    ("ORD-1006", "Dev Patel", "9811056789", [("Nivara Run shoes, size 9", 1, 3299)], "UPI", "delivered", "Blue Dart", "", -9, -4, -4),
    ("ORD-1007", "Meera Nair", "9731067890", [("Nivara Home bedsheet set", 1, 1499)], "Cash on delivery", "packed", "Delhivery", "Nivara warehouse", -2, 3, None),
    ("ORD-1008", "Farhan Ali", "9654078901", [("Nivara Air earbuds", 1, 2499)], "Card", "delivered", "Delhivery", "", -20, -15, -15),
]
FAQS = [
    ("What is your shipping policy?", "Orders ship within 1 to 2 days and usually arrive in 3 to 6 days. Shipping is free above 499 rupees. Below that it costs 49 rupees."),
    ("What is your return policy?", "You can return most items within 7 days of delivery if they are unused and in the original packing. Pickup is free."),
    ("How do I return an item?", "Ask for a return within 7 days of delivery. We arrange a free pickup, check the item, and then start your refund."),
    ("What is your refund policy?", "Refunds start as soon as an order is cancelled, or once a returned item has been checked. The money reaches your original payment method within 5 days."),
    ("What is your cancellation policy?", "You can cancel for free until the order ships. After that you can refuse it at the door, or return it within 7 days of delivery."),
    ("Which payment methods do you accept?", "We accept UPI, credit and debit cards, and cash on delivery for orders up to 5,000 rupees."),
    ("How long does the Nivara Air earbuds battery last?", "Nivara Air earbuds last up to 6 hours on one charge, and up to 24 hours with the case."),
    ("Is the Nivara Fit smartwatch waterproof?", "The Nivara Fit smartwatch is water resistant to 50 metres, so swimming is fine. Avoid hot showers and saunas."),
    ("What warranty do your products have?", "Electronics have a 1 year warranty. Bags, shoes and home items have a 6 month warranty against manufacturing defects."),
    ("What are your support hours?", "Our support team is available every day from 9 AM to 9 PM. Aura can help you at any time."),
]
POLICY_TITLE = "Nivara Commerce store policies (sample).txt"
POLICY = """Exchanges. We do not offer direct exchanges. Return the item for a refund and place a new order for the size or colour you want.

Damaged or wrong items. Report a damaged, defective or wrong item within 48 hours of delivery. Our support team opens a ticket and arranges a free replacement or a full refund.

Items that cannot be returned. Earbuds that have been opened, innerwear and personalised items cannot be returned unless they are faulty.

Missed deliveries. The courier tries to deliver three times. After that the order comes back to our warehouse and is refunded.

Changing an address. The delivery address can be changed only until the order is packed. Please ask the support team."""

AGENT_CONFIG = {
    "avatar": "cyan",
    "personality": "Warm, capable and calm, even when the customer is upset. Takes ownership of the problem.",
    "tone": "warm and reassuring", "formality": "", "response_length": "brief",
    "speaking_style": "Short, natural sentences. Mirrors the customer's mix of Hindi and English.",
    "system_instructions": "You are AURA Care, the customer support voice agent for Nivara Commerce, an online store. You solve problems with your tools instead of just talking about them.",
    "business_context": "Nivara Commerce sells electronics, bags, shoes and home items across India.",
    "objectives": "Track orders, explain delivery status, cancel eligible orders, check returns and refunds, answer product and policy questions, and log anything you cannot solve.",
    "guardrails": "Never promise a refund date, discount or exception that a tool did not return. Do not discuss other customers' orders.",
    "escalation": "Hand off when the customer asks for a person, is very upset, or cannot be verified.",
    "fallback": "Say you do not have that information and offer to open a support ticket.",
    "primary_language": "hinglish", "languages": ["en", "hi", "hinglish"],
    "greeting": "Namaste! This is Aura from Nivara Commerce. How can I help you today?",
    "voice_provider": "", "voice_id": "", "voice_speed": 1.0, "handoff_enabled": True, "blocked_tools": [], "document_ids": [], "model": "",
}


def support_flow() -> dict:
    from .seed import _e, _n

    nodes = [
        _n("start", "start", "Start", 0, 0),
        _n("greeting", "greeting", "Greeting", 0, 110, "Greet the customer and ask how you can help."),
        _n("language", "language", "Detect language", 0, 220, "Reply in the language the customer is using."),
        _n("intent", "intent", "Identify intent", 0, 330, "Find out what the customer needs."),
        _n("verify", "verification", "Verify customer", 0, 440, "Ask for the order ID and look it up.", level="order"),
        _n("route", "route", "Route request", 0, 550),
        # tracking
        _n("t_lookup", "tool", "Lookup order", -300, 700, "Look the order up.", tool="lookup_order"),
        _n("t_status", "tool", "Get delivery status", -300, 810, "Get the latest delivery status.", tool="get_delivery_status"),
        _n("t_explain", "explain", "Explain result", -300, 920, "Say where the order is and when to expect it."),
        _n("t_end", "end", "End", -300, 1030),
        # cancellation
        _n("c_identity", "verification", "Confirm identity", 0, 700, "Ask for the last four digits of the phone number on the order.", level="phone"),
        _n("c_check", "eligibility", "Check eligibility", 0, 810, "Check whether the order can still be cancelled."),
        _n("c_policy", "explain", "Explain policy", 0, 940, "Explain that it can be cancelled and what happens to the payment."),
        _n("c_confirm", "confirmation", "Ask confirmation", 0, 1050, "Ask for a clear yes before cancelling.", phase="ask"),
        _n("c_cancel", "tool", "Cancel order", 0, 1160, "Cancel the order.", tool="cancel_order"),
        _n("c_verify", "tool", "Verify result", 0, 1270, "Read the order again to be sure it is cancelled.", tool="lookup_order"),
        _n("c_done", "explain", "Confirm to customer", 0, 1380, "Say it is cancelled and give the reference."),
        _n("c_end", "end", "End", 0, 1490),
        _n("c_refuse", "explain", "Explain why not", 270, 940, "Explain why it cannot be cancelled and what the customer can do instead."),
        _n("c_refuse_end", "end", "End", 270, 1050),
        # returns and refunds
        _n("ret_identity", "verification", "Confirm identity", 540, 700, "Ask for the last four digits of the phone number on the order.", level="phone"),
        _n("ret_lookup", "tool", "Lookup return", 540, 810, "Get the return status.", tool="get_return_status"),
        _n("ret_explain", "explain", "Explain return", 540, 920, "Say what the return status means and what happens next."),
        _n("ret_end", "end", "End", 540, 1030),
        _n("ref_identity", "verification", "Confirm identity", 810, 700, "Ask for the last four digits of the phone number on the order.", level="phone"),
        _n("ref_lookup", "tool", "Lookup refund", 810, 810, "Get the refund status.", tool="get_refund_status"),
        _n("ref_explain", "explain", "Explain actual status", 810, 920, "Give the amount, method and date exactly as returned."),
        _n("ref_end", "end", "End", 810, 1030),
        # everything else
        _n("faq", "knowledge", "Search knowledge", -570, 700, "Answer from the knowledge base only, then ask if there is anything else."),
        _n("problem", "tool", "Create ticket", -840, 700, "Log the problem in one or two sentences.", tool="create_support_ticket"),
        _n("problem_done", "explain", "Give ticket number", -840, 810, "Apologise and give the ticket reference."),
        _n("problem_end", "end", "End", -840, 920),
        _n("u_ticket", "tool", "Create support ticket", -1110, 700, "Log what the customer needs.", tool="create_support_ticket"),
        _n("u_handoff", "handoff", "Human handoff", -1110, 810, "Say the support team will follow up."),
        _n("u_end", "end", "End", -1110, 920),
    ]
    chains = [("start", "greeting", "language", "intent", "verify", "route"), ("t_lookup", "t_status", "t_explain", "t_end"), ("c_identity", "c_check"),
              ("c_policy", "c_confirm", "c_cancel", "c_verify", "c_done", "c_end"), ("c_refuse", "c_refuse_end"), ("ret_identity", "ret_lookup", "ret_explain", "ret_end"),
              ("ref_identity", "ref_lookup", "ref_explain", "ref_end"), ("faq", "intent"), ("problem", "problem_done", "problem_end"), ("u_ticket", "u_handoff", "u_end")]
    routes = {"track": "t_lookup", "cancel_order": "c_identity", "return_status": "ret_identity", "refund_status": "ref_identity", "faq": "faq", "ticket": "problem",
              "human": "u_ticket", "unknown": "u_ticket"}
    edges = [_e(a, b) for chain in chains for a, b in zip(chain, chain[1:])]
    return {"nodes": nodes, "edges": edges + [_e("c_check", "c_policy", "true"), _e("c_check", "c_refuse", "false")] + [_e("route", t, b) for b, t in routes.items()]}


def seed_orders(db, business_id: str):
    """Create or restore the demo orders. Only rows marked as demo data are touched."""
    today = now().date()

    def day(offset):
        return "" if offset is None else (today + timedelta(offset)).isoformat()
    for o in db.scalars(select(Order).where(Order.business_id == business_id, Order.is_demo.is_(True))):
        db.delete(o)
    db.flush()
    for number, name, phone, items, payment, status, carrier, place, placed, expected, delivered in ORDERS:
        o = Order(business_id=business_id, number=number, customer_name=name, customer_phone=phone, payment=payment, status=status, carrier=carrier,
                  items=[{"name": n, "qty": q, "price_inr": p} for n, q, p in items], total_inr=sum(q * p for _, q, p in items), last_location=place,
                  tracking_number=f"NV{number[4:]}{phone[-4:]}IN" if carrier else "", placed_on=day(placed), expected_on=day(expected), delivered_on=day(delivered), is_demo=True)
        if number == "ORD-1005":
            o.cancel_reference = "CAN-DEMQ55"
            o.refunds = [Refund(status="initiated", amount_inr=2199, method="Card", expected_on=day(2))]
        if number == "ORD-1006":
            o.returns = [ReturnRequest(status="pickup_scheduled", item="Nivara Run shoes, size 9", pickup_on=day(1))]
        if number == "ORD-1008":
            o.returns = [ReturnRequest(status="received", item="Nivara Air earbuds")]
            o.refunds = [Refund(status="processed", amount_inr=2499, method="Card", processed_on=day(-6))]
        db.add(o)


def keep_dates_current(db):
    """Demo parcels still on the way never show an arrival date in the past."""
    today = now().date()
    for o in db.scalars(select(Order).where(Order.is_demo.is_(True), Order.status.in_(("placed", "packed", "shipped", "out_for_delivery")), Order.expected_on < today.isoformat())):
        o.expected_on = (today + timedelta(0 if o.status == "out_for_delivery" else 2)).isoformat()
    db.commit()
