"""Offline rules engine. NOT an AI model and never presented as one.

It lets the product run end to end without Moss credentials: same workflow, same gates, same tools, same
database. Replies come from fixed templates in three languages, driven by the workflow position. Its timings
are kept out of every Moss metric.
"""
import json
from datetime import date

from . import nlu
from .events import RoundDone, TextDelta, ToolCall
from .workflow import ORDER_INTENTS, Runtime

T = {
    "ask_service": ("Which service would you like? We have {services}.", "Bilkul! Aap kaunsi service lena chahenge? {services} available hain.", "ज़रूर! आप कौन सी सर्विस लेना चाहेंगे? {services} उपलब्ध हैं।"),
    "ask_date": ("Which day works for you?", "Aap kis din aana chahenge?", "आप किस दिन आना चाहेंगे?"),
    "offer": ("For {day}, {times} {is_are} open. Which one suits you?", "{day} {times} available hai. Aapko kaunsa time theek rahega?", "{day} {times} उपलब्ध है। आपको कौन सा समय ठीक रहेगा?"),
    "not_offered": ("{time} isn't open {day}. I can offer {times}.", "{day} {time} available nahi hai. {times} mil sakta hai.", "{day} {time} उपलब्ध नहीं है। {times} मिल सकता है।"),
    "full": ("There is nothing open that day. Would another day work?", "Us din koi slot khaali nahi hai. Koi aur din chalega?", "उस दिन कोई स्लॉट खाली नहीं है। कोई और दिन चलेगा?"),
    "ask_name": ("Great. May I have your name?", "Perfect. Aapka naam bata dijiye?", "बढ़िया। आपका नाम बता दीजिए?"),
    "ask_phone": ("What is your ten digit phone number?", "Aapka das digit ka phone number bata dijiye?", "आपका दस अंकों का फ़ोन नंबर बता दीजिए?"),
    "ask_ref": ("What is your booking reference, or the phone number on the booking?", "Aapka booking reference ya phone number bata dijiye?", "आपका बुकिंग रेफ़रेंस या फ़ोन नंबर बता दीजिए?"),
    "confirm_create": ("Thank you, {name}. {service}, {day} at {time}. Shall I confirm?", "Thank you, {name}. {service}, {day} {time}. Main confirm kar doon?", "धन्यवाद, {name}। {service}, {day} {time}। क्या मैं कन्फर्म कर दूँ?"),
    "confirm_reschedule": ("Move your {service} booking to {day} at {time}. Shall I confirm?", "Aapki {service} booking {day} {time} par shift kar doon?", "आपकी {service} बुकिंग {day} {time} पर बदल दूँ?"),
    "confirm_cancel": ("Your {service} booking {ref} will be cancelled. Shall I go ahead?", "Aapki {service} booking {ref} cancel ho jayegi. Kar doon?", "आपकी {service} बुकिंग {ref} रद्द हो जाएगी। कर दूँ?"),
    "booked": ("Your appointment is confirmed: {service}, {day} at {time}. Your booking reference is {ref}.", "Aapka appointment confirm ho gaya! {service}, {day} {time}. Booking reference hai {ref}.", "आपका अपॉइंटमेंट कन्फर्म हो गया! {service}, {day} {time}। बुकिंग रेफ़रेंस है {ref}।"),
    "moved": ("Done. Your booking {ref} is now {day} at {time}.", "Ho gaya. Aapki booking {ref} ab {day} {time} par hai.", "हो गया। आपकी बुकिंग {ref} अब {day} {time} पर है।"),
    "cancelled": ("Your booking {ref} has been cancelled.", "Aapki booking {ref} cancel ho gayi hai.", "आपकी बुकिंग {ref} रद्द हो गई है।"),
    "not_found": ("I can't find an active booking with that. Could you check the reference or phone number?", "Is detail se koi booking nahi mili. Reference ya phone number ek baar check karenge?", "इस जानकारी से कोई बुकिंग नहीं मिली। रेफ़रेंस या फ़ोन नंबर एक बार देखेंगे?"),
    "callback": ("I have asked the team to call you back on {phone}.", "Maine team ko bol diya hai, woh aapko {phone} par call karenge.", "मैंने टीम को बता दिया है, वे आपको {phone} पर कॉल करेंगे।"),
    "handoff": ("I have passed this to our team and they will follow up.", "Maine yeh hamari team ko bhej diya hai, woh aapse contact karenge.", "मैंने यह हमारी टीम को भेज दिया है, वे आपसे संपर्क करेंगे।"),
    "no_answer": ("I don't have that information. Would you like me to ask the team?", "Mere paas yeh information nahi hai. Team se puchh loon?", "मेरे पास यह जानकारी नहीं है। क्या मैं टीम से पूछूँ?"),
    "well": ("I'm doing well, thank you.", "Main theek hoon, shukriya.", "मैं ठीक हूँ, शुक्रिया।"),
    "help": ("I can answer questions, or book, change or cancel an appointment. What would you like?", "Main sawaalon ke jawab de sakti hoon, ya appointment book, change ya cancel kar sakti hoon. Aap kya chahenge?", "मैं सवालों के जवाब दे सकती हूँ, या अपॉइंटमेंट बुक, बदल या रद्द कर सकती हूँ। आप क्या चाहेंगे?"),
    "bye": ("You're welcome. Have a lovely day!", "Aapka swagat hai. Aapka din shubh ho!", "आपका स्वागत है। आपका दिन शुभ हो!"),
    "ask_order": ("Of course, let me check. Could you tell me your order ID?", "Bilkul! Main check karti hoon. Aapka order ID bata sakte hain?", "ज़रूर! मैं देखती हूँ। आपका ऑर्डर आईडी बता सकते हैं?"),
    "no_order": ("I can't find {order}. Could you check the order ID once more?", "{order} nahi mil raha. Order ID ek baar phir check karenge?", "{order} नहीं मिल रहा। ऑर्डर आईडी एक बार फिर देखेंगे?"),
    "ask_last4": ("For your security, please tell me the last four digits of the phone number on this order.", "Aapki security ke liye, is order ke phone number ke last four digits bata dijiye.", "आपकी सुरक्षा के लिए, इस ऑर्डर के फ़ोन नंबर के आखिरी चार अंक बता दीजिए।"),
    "bad_last4": ("Those digits don't match this order. Could you try once more?", "Yeh digits is order se match nahi kar rahe. Ek baar phir bataiye?", "ये अंक इस ऑर्डर से मेल नहीं खाते। एक बार फिर बताइए?"),
    "locked": ("I couldn't verify you after three tries, so I can't open this order. Would you like me to connect the support team?", "Teen baar mein verify nahi ho paya, isliye main yeh order nahi khol sakti. Support team se connect karoon?", "तीन बार में पुष्टि नहीं हो पाई, इसलिए मैं यह ऑर्डर नहीं खोल सकती। क्या सपोर्ट टीम से जोड़ूँ?"),
    "at_placed": ("{order} is confirmed and not packed yet. It should reach you by {on}.", "{order} confirm hai, abhi pack nahi hua. {on} tak pahunch jayega.", "{order} कन्फर्म है, अभी पैक नहीं हुआ। {on} तक पहुँच जाएगा।"),
    "at_packed": ("{order} is packed and waiting for pickup. It should reach you by {on}.", "{order} pack ho gaya hai aur pickup ka wait kar raha hai. {on} tak pahunch jayega.", "{order} पैक हो गया है और पिकअप बाकी है। {on} तक पहुँच जाएगा।"),
    "at_shipped": ("{order} has shipped with {carrier}. It was last seen at {place} and should arrive by {on}.", "{order} {carrier} se ship ho chuka hai. Abhi {place} mein hai, aur {on} tak aa jayega.", "{order} {carrier} से भेजा जा चुका है। अभी {place} में है, और {on} तक आ जाएगा।"),
    "at_out_for_delivery": ("Good news, {order} is out for delivery with {carrier} and should reach you {on}.", "Good news, {order} delivery ke liye nikal chuka hai. {on} aapko mil jayega.", "अच्छी खबर, {order} डिलीवरी के लिए निकल चुका है। {on} आपको मिल जाएगा।"),
    "at_delivered": ("Our records show {order} was delivered on {on}. If you did not get it, I can raise a ticket.", "Record ke hisaab se {order} {on} ko deliver ho chuka hai. Nahi mila ho to main ticket bana sakti hoon.", "रिकॉर्ड के अनुसार {order} {on} को डिलीवर हो चुका है। न मिला हो तो मैं टिकट बना सकती हूँ।"),
    "at_cancelled": ("{order} is cancelled. The reference is {ref}.", "{order} cancel ho chuka hai. Reference hai {ref}.", "{order} रद्द हो चुका है। रेफ़रेंस है {ref}।"),
    "confirm_cancel_order": ("{order} can be cancelled. {refund} Shall I go ahead and cancel it?", "{order} ko cancel kiya ja sakta hai. {refund} Kya main cancellation confirm kar doon?", "{order} को रद्द किया जा सकता है। {refund} क्या मैं रद्द कर दूँ?"),
    "refund_back": ("You will get {amount} rupees back on your {method} within 5 days.", "{amount} rupaye 5 din mein aapke {method} par wapas aa jayenge.", "{amount} रुपये 5 दिन में आपके {method} पर वापस आ जाएँगे।"),
    "refund_none": ("Nothing was paid, so there is no refund.", "Payment nahi hua tha, isliye refund nahi hoga.", "भुगतान नहीं हुआ था, इसलिए रिफंड नहीं होगा।"),
    "no_cancel_in_transit": ("{order} has already shipped, so I can't cancel it. You can refuse it at the door, or return it within 7 days of delivery.", "{order} ship ho chuka hai, isliye cancel nahi ho sakta. Aap delivery par mana kar sakte hain, ya 7 din mein return kar sakte hain.", "{order} भेजा जा चुका है, इसलिए रद्द नहीं हो सकता। आप डिलीवरी पर मना कर सकते हैं, या 7 दिन में लौटा सकते हैं।"),
    "no_cancel_delivered": ("{order} was already delivered, so it can't be cancelled, only returned.", "{order} deliver ho chuka hai, isliye cancel nahi, sirf return ho sakta hai.", "{order} डिलीवर हो चुका है, इसलिए रद्द नहीं, सिर्फ़ वापस हो सकता है।"),
    "no_cancel_already_cancelled": ("{order} is already cancelled.", "{order} pehle hi cancel ho chuka hai.", "{order} पहले ही रद्द हो चुका है।"),
    "order_cancelled": ("Your order has been successfully cancelled. Your cancellation reference is {ref}.", "Aapka order successfully cancel ho gaya hai. Cancellation reference hai {ref}.", "आपका ऑर्डर रद्द हो गया है। कैंसलेशन रेफ़रेंस है {ref}।"),
    "return_requested": ("Your return {ref} is registered and pickup is being arranged.", "Aapka return {ref} register ho gaya hai, pickup arrange ho raha hai.", "आपका रिटर्न {ref} दर्ज हो गया है, पिकअप की व्यवस्था हो रही है।"),
    "return_pickup_scheduled": ("Your return {ref} is approved. Pickup is planned for {on}.", "Aapka return {ref} approve ho gaya hai. Pickup {on} ko hoga.", "आपका रिटर्न {ref} मंज़ूर हो गया है। पिकअप {on} को होगा।"),
    "return_picked_up": ("Your return {ref} has been picked up and is on its way to us.", "Aapka return {ref} pick up ho gaya hai aur humare paas aa raha hai.", "आपका रिटर्न {ref} पिकअप हो गया है और हमारे पास आ रहा है।"),
    "return_received": ("We have received your return {ref}.", "Aapka return {ref} humein mil gaya hai.", "आपका रिटर्न {ref} हमें मिल गया है।"),
    "no_return": ("There is no return on {order} yet.", "{order} par abhi koi return nahi hai.", "{order} पर अभी कोई रिटर्न नहीं है।"),
    "refund_initiated": ("Your refund of {amount} rupees has started. It should reach your {method} by {on}.", "Aapka {amount} rupaye ka refund start ho gaya hai. {on} tak {method} par aa jayega.", "आपका {amount} रुपये का रिफंड शुरू हो गया है। {on} तक {method} पर आ जाएगा।"),
    "refund_processed": ("Your refund of {amount} rupees was sent to your {method} on {on}.", "Aapka {amount} rupaye ka refund {on} ko {method} par bhej diya gaya tha.", "आपका {amount} रुपये का रिफंड {on} को {method} पर भेज दिया गया था।"),
    "no_refund": ("There is no refund on {order}.", "{order} par koi refund nahi hai.", "{order} पर कोई रिफंड नहीं है।"),
    "ticket": ("I'm sorry about that. I have opened ticket {ref} and our support team will look into it.", "Iske liye sorry. Maine ticket {ref} bana diya hai, support team ise dekhegi.", "इसके लिए माफ़ी। मैंने टिकट {ref} बना दिया है, सपोर्ट टीम इसे देखेगी।"),
    "help_orders": ("I can track an order, cancel it, check a return or refund, or answer a question. What would you like?", "Main order track ya cancel kar sakti hoon, return ya refund check kar sakti hoon, ya sawaal ka jawab de sakti hoon. Aap kya chahenge?", "मैं ऑर्डर ट्रैक या रद्द कर सकती हूँ, रिटर्न या रिफंड देख सकती हूँ, या सवाल का जवाब दे सकती हूँ। आप क्या चाहेंगे?"),
    "error": ("Sorry, something went wrong and nothing was changed. Shall I ask the team to call you?", "Sorry, kuch problem ho gayi aur kuch change nahi hua. Team se call karwa doon?", "माफ़ कीजिए, कुछ समस्या हुई और कुछ बदला नहीं गया। क्या टीम से कॉल करवा दूँ?"),
    "invalid": ("I can't use that: {why}. Could you give me another?", "Yeh nahi chalega: {why}. Kuch aur bataiye?", "यह नहीं चलेगा: {why}। कुछ और बताइए?"),
}


class OfflineEngine:
    name = "offline"
    model = "offline-rules"

    async def respond(self, rt: Runtime, text: str, results: list[tuple[str, dict]], knowledge: list[dict] | None):
        out = self._next(rt, text, results, knowledge)
        if isinstance(out, tuple):
            name, args = out
            call_id = f"offline_{len(results)}"
            raw = json.dumps(args)
            yield ToolCall(call_id, name, raw, {"type": "function_call", "call_id": call_id, "name": name, "arguments": raw})
        else:
            out = out[:1].upper() + out[1:]
            for i, word in enumerate(out.split(" ")):
                yield TextDelta(word if i == 0 else " " + word)
        yield RoundDone()

    def _next(self, rt: Runtime, text: str, results: list, knowledge: list[dict] | None) -> str | tuple[str, dict]:
        s = rt.s
        idx = {"en": 0, "hinglish": 1, "hi": 2}[s.language]
        slots = s.slots

        def say(key: str, **kw) -> str:
            d = slots.get("date")
            base = {"service": slots.get("service", ""), "name": slots.get("customer_name", ""), "ref": slots.get("reference", ""),
                    "day": self._day(d, rt.today, idx) if d else "", "time": self._time(slots["time"], idx) if slots.get("time") else ""}
            return T[key][idx].format(**{**base, **kw})

        if rt.intents & ORDER_INTENTS:
            return self._orders(rt, text, results, knowledge, say, idx)

        if results:
            name, r = results[-1]
            code = r.get("code")
            if name == "handoff_to_human" and r.get("ok"):
                return say("handoff")
            if name == "create_callback" and r.get("ok"):
                return say("callback", phone=" ".join(r["customer_phone"]))
            if name in ("create_booking", "reschedule_booking", "cancel_booking") and r.get("ok"):
                b = r["booking"]
                slots["reference"] = b["reference"]
                return say({"create_booking": "booked", "reschedule_booking": "moved", "cancel_booking": "cancelled"}[name], ref=b["reference"])
            if code == "confirmation_required":
                return say("confirm_" + name.split("_")[0])
            if name == "find_booking" and code:
                slots.pop("reference", None)
                return say("not_found")
            if code == "invalid_arguments":
                slots.pop("date", None)
                return say("invalid", why=r["message"].split(": ")[-1].replace("Value error, ", ""))
            if code and code not in ("availability_check_required", "slot_unavailable") or len(results) > 4:
                return say("error")
            if name == "check_availability" and not r.get("slots"):
                slots.pop("date", None)
                return say("full")

        if knowledge is not None and not results:
            return knowledge[0]["text"] if knowledge else say("no_answer")
        if rt.finished and not results:
            return say("bye")

        # A name is only taken when the workflow is actually asking for one.
        node, _ = rt.locate()
        if node.type == "collect" and node.config.field == "customer_name" and not results and (n := nlu.parse_name(text)):
            rt.set_slot("customer_name", n)
            node, _ = rt.locate()

        action = {"booking": "create_booking", "reschedule": "reschedule_booking", "cancel": "cancel_booking"}.get(s.intent)
        if node.type == "collect":
            f = node.config.field
            if f == "service":
                return say("ask_service", services=self._join([x["name"] for x in rt.services], idx))
            if f == "time":
                times = rt.offered_times()
                part = {"morning": ("00", "12"), "afternoon": ("12", "17"), "evening": ("17", "24")}.get(s.day_part)
                pick = [t for t in times if not part or part[0] <= t[:2] < part[1]] or times
                spoken = self._join([self._time(t, idx) for t in pick[:3]], idx)
                if slots.get("time"):
                    wrong = say("not_offered", times=spoken)
                    slots.pop("time")
                    return wrong
                return say("offer", times=spoken, is_are="is" if len(pick) == 1 else "are")
            if f == "reference" and slots.get("customer_phone") and not results:
                return "find_booking", {"customer_phone": slots["customer_phone"]}
            return say({"date": "ask_date", "customer_name": "ask_name", "customer_phone": "ask_phone", "reference": "ask_ref"}[f])
        if node.type == "availability":
            return "check_availability", {"service": slots["service"], "date": slots["date"]}
        if node.type in ("confirmation", "tool") and action:
            if node.type == "tool" and node.config.tool == "find_booking":
                return "find_booking", {"reference": slots.get("reference", "")}
            if node.type == "confirmation" and s.staged:  # asked already and the answer was not a clean yes
                return say("confirm_" + action.split("_")[0])
            wanted = {"create_booking": ("service", "date", "time", "customer_name", "customer_phone"),
                      "reschedule_booking": ("reference", "date", "time"), "cancel_booking": ("reference",)}[action]
            return action, {k: slots[k] for k in wanted if slots.get(k)}
        if node.type == "tool" and node.config.tool == "create_callback":
            return "create_callback", {"customer_name": slots["customer_name"], "customer_phone": slots["customer_phone"], "reason": text[:300]}
        if node.type == "handoff":
            return "handoff_to_human", {"reason": text[:300]}
        return self._hello(text, say) + say("help")

    def _orders(self, rt: Runtime, text: str, results: list, knowledge: list[dict] | None, say, idx: int) -> str | tuple[str, dict]:
        s = rt.s
        order = rt.order_id

        def on(iso: str) -> str:
            return self._day(iso, rt.today, idx) if iso else ""

        def status(r: dict) -> str:
            return say(f"at_{r['status']}", order=r["order_id"], carrier=r.get("carrier"), place=r.get("last_location"), ref=r.get("cancel_reference"),
                       on=on(r.get("delivered_on") or r.get("expected_on", "")))

        def confirm(r: dict) -> str:
            refund = say("refund_back", amount=f"{r['refund_inr']:,}", method=r["refund_note"].split(" within")[0].removeprefix("Refunded to ")) if r["refund_inr"] else say("refund_none")
            return say("confirm_cancel_order", order=r["order_id"], refund=refund)

        node = rt.locate()[0]
        if results:
            name, r = results[-1]
            code = r.get("code")
            if code == "order_not_found":
                return say("no_order", order=r["order_id"])
            if code == "verification_failed":
                return say("locked" if rt.locked else "bad_last4")
            if code == "verification_locked":
                return say("locked")
            if code == "confirmation_required":
                return confirm(s.eligible[order])
            if name == "cancel_order" and r.get("ok"):
                return say("order_cancelled", ref=r["cancel_reference"])
            if name == "get_delivery_status" and r.get("ok"):
                return status(r)
            if name == "get_cancellation_eligibility" and r.get("ok") and not r["eligible"]:
                return say(f"no_cancel_{r['code_reason']}", order=order)
            if name in ("get_return_status", "get_refund_status") and r.get("ok"):
                kind = name.split("_")[1]
                if not r["found"]:
                    return say(f"no_{kind}", order=order)
                return say(f"{kind}_{r['status']}", ref=r["reference"], amount=f"{r.get('amount_inr', 0):,}", method=r.get("method"),
                           on=on(r.get("processed_on") or r.get("expected_on") or r.get("pickup_on", "")))
            if name == "create_support_ticket" and r.get("ok") and node.type != "handoff":
                return say("ticket", ref=r["ticket"])
            if name == "handoff_to_human" and r.get("ok"):
                return say("handoff")
            if code or len(results) > 5:
                return say("error")
        elif knowledge is not None:
            return knowledge[0]["text"] if knowledge else say("no_answer")
        elif rt.finished and s.done:
            return say("bye")

        if rt.locked and node.type == "verification" and node.config.level == "phone":
            return ("handoff_to_human", {"reason": f"Could not verify the caller on {order}"}) if nlu.is_affirmative(text) else say("locked")
        if node.type == "verification":
            if not order:
                return say("ask_order")
            if node.config.level == "order" or s.last4:
                return "lookup_order", {"order_id": order, "phone_last4": s.last4 or ""}
            return say("ask_last4")
        if node.type == "eligibility":
            return "get_cancellation_eligibility", {"order_id": order}
        if node.type == "confirmation":
            return confirm(s.eligible[order]) if s.staged else ("cancel_order", {"order_id": order})
        if node.type == "tool":
            if node.config.tool == "create_support_ticket":
                broken = any(w in text.lower() for w in ("damag", "broken", "toot", "kharab", "defect"))
                return "create_support_ticket", {"summary": text[:500], "category": "damaged" if broken else "other", "order_id": order}
            return node.config.tool, {"order_id": order}
        if node.type == "handoff":
            return "handoff_to_human", {"reason": text[:300]}
        return self._hello(text, say) + say("help_orders")

    @staticmethod
    def _hello(text: str, say) -> str:
        return say("well") + " " if nlu.is_small_talk(text) and set(nlu.words(text)) & {"how", "kaise", "kaisi", "कैसे", "कैसी"} else ""

    @staticmethod
    def _join(items: list[str], idx: int) -> str:
        if len(items) < 2:
            return "".join(items)
        return f"{', '.join(items[:-1])} {('and', 'aur', 'और')[idx]} {items[-1]}"

    @staticmethod
    def _time(t: str, idx: int) -> str:
        if idx == 0:
            return nlu.speak_time(t)
        h, m = map(int, t.split(":"))
        part = ("subah", "dopahar", "shaam") if idx == 1 else ("सुबह", "दोपहर", "शाम")
        return f"{part[0 if h < 12 else 1 if h < 17 else 2]} {h % 12 or 12}{f':{m:02d}' if m else ''} {'baje' if idx == 1 else 'बजे'}"

    @staticmethod
    def _day(iso: str, today: date, idx: int) -> str:
        d = date.fromisoformat(iso)
        delta = (d - today).days
        if delta in (0, 1):
            return (("today", "aaj", "आज"), ("tomorrow", "kal", "कल"))[delta][idx]
        return f"{d.day} {d:%B}" if idx else f"{d:%A}, {d.day} {d:%B}"
