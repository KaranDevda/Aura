"""Small deterministic language helpers for English, Hindi and Hinglish.

These never write replies for Moss. They exist because some decisions must not be left to a
model: whether the customer really said yes, and whether the details changed since the read-back.
The offline engine also uses them to fill slots.
"""
import re
from datetime import date, timedelta

DEVANAGARI = re.compile(r"[\u0900-\u097F]")
WORD = re.compile(r"[a-z']+|[\u0900-\u097F]+|\d+")

YES = set("yes yeah yep yup sure ok okay confirm confirmed correct right absolutely definitely perfect haan han haa ha "
          "haanji ji bilkul theek thik sahi pakka kardo kardijiye kijiye हाँ हां हा जी बिल्कुल बिलकुल ठीक सही पक्का कन्फर्म ओके यस".split())
YES_PHRASES = ("go ahead", "please do", "kar do", "kar dijiye", "kar dijie", "book it", "sounds good", "कर दो", "कर दीजिए", "कर दीजिये")
# Any of these means "not a clean yes": the action is not run and the agent must check again.
NOT_YES = set("no nope nah not don't dont wait actually instead change but nahi nahin nai mat ruko rukiye ruk lekin magar "
              "badal badlo hold stop maybe shayad नहीं नही मत रुको रुकिए लेकिन मगर बदल वेट शायद".split())

HINGLISH = set("mujhe mera meri mere aap aapka kya kab kaise kitna kitne hai hain ho kal aaj parso baje shaam subah dopahar raat "
               "chahiye karna karni karo kar kijiye haan nahi nahin ji ka ki ke ko se mein aur bhi liye wala abhi theek accha "
               "acha bilkul kahan kahaan kidhar gaya gayi aaya aayi mila mili naam batao bataiye kaunsa kaun sakte sakta".split())

_NUM = {"one": 1, "two": 2, "three": 3, "four": 4, "five": 5, "six": 6, "seven": 7, "eight": 8, "nine": 9, "ten": 10,
        "eleven": 11, "twelve": 12, "ek": 1, "do": 2, "teen": 3, "char": 4, "chaar": 4, "paanch": 5, "panch": 5, "chhe": 6,
        "che": 6, "cheh": 6, "saat": 7, "aath": 8, "nau": 9, "das": 10, "gyarah": 11, "barah": 12,
        "एक": 1, "दो": 2, "तीन": 3, "चार": 4, "पांच": 5, "पाँच": 5, "छह": 6, "छः": 6, "छे": 6, "सात": 7, "आठ": 8, "नौ": 9,
        "दस": 10, "ग्यारह": 11, "बारह": 12}
_NUM_RE = "|".join(sorted(map(re.escape, _NUM), key=len, reverse=True))
_WEEKDAYS = {"monday": 0, "somvar": 0, "somwar": 0, "सोमवार": 0, "tuesday": 1, "mangalvar": 1, "mangalwar": 1, "मंगलवार": 1,
             "wednesday": 2, "budhvar": 2, "budhwar": 2, "बुधवार": 2, "thursday": 3, "guruvar": 3, "guruwar": 3, "गुरुवार": 3,
             "friday": 4, "shukravar": 4, "shukrawar": 4, "शुक्रवार": 4, "saturday": 5, "shanivar": 5, "shaniwar": 5, "शनिवार": 5,
             "sunday": 6, "ravivar": 6, "raviwar": 6, "itvaar": 6, "रविवार": 6}
_MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"]


def words(text: str) -> list[str]:
    return WORD.findall(text.lower())


def detect_language(text: str, previous: str = "en") -> str:
    """en | hi | hinglish. Very short utterances ("6:30", "yes") keep the conversation's language."""
    if DEVANAGARI.search(text):
        return "hi"
    tokens = [w for w in words(text) if not w.isdigit()]
    hits = sum(w in HINGLISH for w in tokens)
    if hits >= 2 or (tokens and hits / len(tokens) >= 0.34):
        return "hinglish"
    if hits and previous != "en":
        return "hinglish"
    return previous if len(tokens) < 4 else "en"


_SMALL_TALK = set("hi hey hello hii namaste namaskar good morning evening afternoon how are you doing have been whats up what's kaise kaisi ho hain hai aap tum sab theek "
                  "badhiya nice to meet thanks thank thankyou shukriya dhanyavad aura there so much ji नमस्ते नमस्कार हेलो हैलो हाय कैसे कैसी हो हैं आप धन्यवाद शुक्रिया जी".split())


def is_small_talk(text: str) -> bool:
    """A greeting or thanks with no request in it. It must never count as something the agent failed to understand."""
    w = words(text)
    return bool(w) and len(w) <= 10 and all(x in _SMALL_TALK for x in w)


# Said while listening, not to take over: “haan”, “achha”, “okay”.
_BACKCHANNEL = set("hmm hm mhm mm hmmm haan han haa ha ji ok okay achha accha acha theek thik hai right yes yeah yep uh um oh aha huh हाँ हां हम्म जी अच्छा ठीक है ओके".split())
# One of these is enough to stop the agent at once.
_STOP_WORDS = set("wait stop hold ruko rukiye ruk suno suniye sorry excuse hello no nahi nahin nope actually listen cancel रुको रुकिए सुनो सुनिए नहीं हैलो हेलो सॉरी".split())


def takes_the_floor(text: str, final: bool = False, answering: bool = False) -> bool:
    """Do these words, spoken over the agent, mean “let me speak”? `answering`: the agent has a question open, so a plain yes counts too."""
    w = words(text)
    if answering and any(x in YES or x in NOT_YES for x in w):
        return True
    real = [x for x in w if x not in _BACKCHANNEL]
    return bool(set(real) & _STOP_WORDS) or len(real) >= (1 if final else 2)


def parse_date(text: str, today: date) -> date | None:
    t = text.lower()
    ws = set(words(t))
    if m := re.search(r"\b(20\d\d)-(\d\d)-(\d\d)\b", t):
        try:
            return date(int(m[1]), int(m[2]), int(m[3]))
        except ValueError:
            return None
    if "day after tomorrow" in t or ws & {"parso", "परसों"}:
        return today + timedelta(2)
    if ws & {"tomorrow", "kal", "कल"}:
        return today + timedelta(1)
    if ws & {"today", "aaj", "tonight", "आज"}:
        return today
    for w in ws:
        if w in _WEEKDAYS:
            return today + timedelta((_WEEKDAYS[w] - today.weekday()) % 7 or 7)
    for i, name in enumerate(_MONTHS, 1):
        short = rf"(?:{name}|{name[:3]})"
        m = re.search(rf"\b(\d{{1,2}})(?:st|nd|rd|th)?\s+(?:of\s+)?{short}\b", t) or re.search(rf"\b{short}\s+(\d{{1,2}})\b", t)
        if m:
            try:
                d = date(today.year, i, int(m[1]))
                return d if d >= today else date(today.year + 1, i, int(m[1]))
            except ValueError:
                return None
    return None


def parse_time(text: str) -> str | None:
    """24h HH:MM. A bare hour is read against the 09:00-20:00 business day (6 -> 18:00, 11 -> 11:00)."""
    t = re.sub(r"\d{4}-\d\d-\d\d", " ", text.lower()).replace(".", ":").replace("a:m", "am").replace("p:m", "pm")
    morning = bool(re.search(r"\bam\b|morning|subah|सुबह", t))
    evening = bool(re.search(r"\bpm\b|evening|afternoon|night|shaam|sham\b|dopahar|शाम|दोपहर|रात", t))
    hour = minute = None
    if m := re.search(rf"(?:half past|saadhe|sadhe|साढ़े|साढे)\s*(\d{{1,2}}|{_NUM_RE})", t):
        hour, minute = m[1], 30
    elif m := re.search(r"\b(\d{1,2}):(\d{2})\b", t):
        hour, minute = m[1], int(m[2])
    elif m := re.search(rf"(?<![\w\d])({_NUM_RE})\s+(thirty|fifteen|forty five)\b", t):
        hour, minute = m[1], {"thirty": 30, "fifteen": 15, "forty five": 45}[m[2]]
    elif m := re.search(rf"(?<![\w\d])(\d{{1,2}}|{_NUM_RE})\s*(?:am\b|pm\b|baje|o'?clock|बजे)", t):
        hour, minute = m[1], 0
    elif m := re.search(r"\bat\s+(\d{1,2})\b", t):
        hour, minute = m[1], 0
    elif m := re.fullmatch(r"\s*(\d{1,2})\W*", t):
        hour, minute = m[1], 0
    if hour is None:
        return None
    h = int(hour) if str(hour).isdigit() else _NUM[hour]
    if h > 23 or minute > 59:
        return None
    if h < 12 and not morning and (evening or h < 9):
        h += 12
    elif h == 12 and morning:
        h = 0
    return f"{h:02d}:{minute:02d}"


def day_part(text: str) -> str | None:
    t = text.lower()
    if re.search(r"morning|subah|सुबह", t):
        return "morning"
    if re.search(r"afternoon|dopahar|दोपहर", t):
        return "afternoon"
    if re.search(r"evening|shaam|\bsham\b|शाम|इवनिंग", t):
        return "evening"
    return None


def is_affirmative(text: str) -> bool:
    tokens = words(text)
    if not tokens or len(tokens) > 14 or set(tokens) & NOT_YES or "?" in text:
        return False
    return bool(set(tokens) & YES) or any(p in text.lower() for p in YES_PHRASES)


def confirms(text: str, staged: dict, today: date) -> bool:
    """True only for a clean yes that does not also mention a different date or time."""
    if not is_affirmative(text):
        return False
    said_time, said_date = parse_time(text), parse_date(text, today)
    if said_time and staged.get("time") and said_time != staged["time"]:
        return False
    if said_date and staged.get("date") and said_date.isoformat() != staged["date"]:
        return False
    if staged.get("order_id") and (parse_order_number(text, bare=True) or staged["order_id"]) != staged["order_id"]:
        return False
    return True


_SUPPORT = [  # order support. First match wins.
    ("human", r"\bhuman\b|real person|manager|representative|customer care|insaan|kisi se baat|talk to (?:a |some)|speak to (?:a |some)|मैनेजर|इंसान"),
    ("faq", r"polic(?:y|ies)|पॉलिसी|how (?:do|can|to).{0,12}(?:return|cancel|exchange)|(?:return|exchange|wapas).{0,20}(?:kaise|process|allowed|possible|window|days|\bdin\b)|"
            r"(?:how (?:long|many days)|kitne din).{0,40}(?:return|refund|deliver|ship|wapas)|(?:return|refund|deliver\w*|shipping).{0,25}(?:how long|kitne din)|"
            r"(?:shipping|delivery) (?:charge|cost|fee)|free (?:shipping|delivery)|warranty|guarantee|payment (?:method|option)|cash on delivery|\bcod\b|"
            r"\bprice|battery|waterproof|material|colou?rs?\b|वारंटी|कितने दिन"),
    ("ticket", r"complain|shikayat|damag|broken|toot[ai]|tut[ai]\b|defect|kharab|not working|kaam nahi|wrong (?:item|product|size|order|one)|galat|missing|"
               r"support ticket|raise a ticket|शिकायत|टूट|खराब|गलत"),
    ("refund_status", r"refund.{0,25}(?:status|kab|when|kahan|where|nahi|\bnot\b|aaya|mila)|(?:status|where|when|kab).{0,25}refund"),
    ("cancel_order", r"\bcancel\b|cancellation|radd|कैंसल|कैंसिल|रद्द"),
    ("refund_status", r"refund|money back|paisa|paise|रिफंड|पैसे"),
    ("return_status", r"\breturn|wapas|pick ?up|exchange|रिटर्न|वापस"),
    ("track", r"track|deliver|\bord[\s-]*\d.{0,30}(?:kahan|kidhar|kab)|where.{0,20}(?:order|parcel|package)|(?:order|parcel|package).{0,30}(?:kahan|kab|status|where|arriv|reach)|kab (?:aayega|tak|milega)|"
              r"\bstatus\b|not (?:arrived|received|come)|nahi (?:aaya|mila|pahunch)|डिलीवर|ट्रैक|कहाँ|कहां|कब"),
    ("track?", r"\border\b|parcel|package|shipment|ऑर्डर|पार्सल"),  # a passing mention: enough to start, never enough to change task
]
SUPPORT_INTENTS = {name for name, _ in _SUPPORT} - {"track?", "human", "faq"}

_INTENTS = [  # appointments. First match wins, so the more specific intents come first
    ("faq", r"polic(?:y|ies)|cancellation (?:fee|charge)|पॉलिसी"),
    ("human", r"\bhuman\b|real person|manager|representative|insaan|kisi se baat|talk to (?:a |some)|speak to (?:a |some)|मैनेजर|इंसान"),
    ("callback", r"call ?back|call me|phone kar(?:na|o|ke)|कॉल बैक"),
    ("reschedule", r"reschedul|(?:change|move|shift|badal\w*).{0,25}(?:appointment|booking)|(?:appointment|booking).{0,25}(?:change|move|shift|badal)|रीशेड्यूल"),
    ("cancel", r"cancel|radd|कैंसल|कैंसिल|रद्द"),
    ("faq", r"price|cost|charge|kitn[ae]|how much|fees?\b|timing|open|close|address|location|kahan|parking|policy|refund|payment|\bupi\b|"
            r"what (?:services|do you)|kaun ?si services|package|duration|how long|gift|कितन|कीमत|पता|समय|कहाँ|कहां"),
    ("booking", r"\bbook|appointment|slot|available|availability|reserve|schedule|अपॉइंटमेंट|बुक"),
]


BOOKING_ALLOWED = {name for name, _ in _INTENTS}


def detect_intent(text: str, allowed: set[str] | None = None, weak: bool = True) -> str | None:
    """`allowed` comes from the workflow, so an order line never hears a booking request and the reverse."""
    t = text.lower()
    allowed = allowed or BOOKING_ALLOWED
    patterns = _SUPPORT + _INTENTS if allowed & SUPPORT_INTENTS else _INTENTS
    for name, pattern in patterns:
        if name.rstrip("?") in allowed and (weak or not name.endswith("?")) and re.search(pattern, t):
            return name.rstrip("?")
    return None


# ---- numbers said aloud
_DIGIT = {**{k: str(v) for k, v in _NUM.items()}, "zero": "0", "oh": "0", "shunya": "0", "sifar": "0", "jeero": "0", "ज़ीरो": "0", "जीरो": "0", "शून्य": "0"}

DIGIT_WORDS = set(_DIGIT) - {"do"}  # “do” is also “give” and “please do”


def spoken_digits(text: str) -> str:
    """'ORD one zero zero four' -> 'ord 1004'. Number words are joined only in runs of three or more digits, so 'do' stays a verb."""
    t = re.sub(r"(?<=\d),(?=\d{3}\b)", "", text.lower())
    t = re.sub(r"\b(?:one|ek|1) (?:thousand|hazaa?r)(?: and)?(?: (\w+))?", lambda m: str(1000 + int(_DIGIT.get(m[1] or "", m[1] if (m[1] or "").isdigit() else 0) or 0)), t)
    out, run, raw, repeat = [], "", [], 1

    def close():
        nonlocal run, raw, repeat
        if raw:
            out.append(run if len(run) >= 3 else " ".join(raw))
        run, raw, repeat = "", [], 1
    for w in re.findall(r"[a-z']+|[\u0900-\u097F]+|\d+|[^\sa-z\d\u0900-\u097F]", t):
        if w in ("double", "triple"):
            repeat = 2 if w == "double" else 3
            raw.append(w)
        elif w.isdigit() or w in _DIGIT:
            run += (w if w.isdigit() else _DIGIT[w]) * repeat
            raw.append(w)
            repeat = 1
        elif w == "-" and raw:
            raw.append(w)
        else:
            close()
            out.append(w)
    close()
    return " ".join(out)


_LAST4 = r"(?:last|aakhri|akhri|ending|आखिरी|आख़िरी)\D{0,40}?(\d{4,5})(?!\d)"


def parse_order_number(text: str, bare: bool = False) -> str | None:
    """`bare` also accepts four digits without the word order."""
    t = re.sub(_LAST4, " ", spoken_digits(text))
    m = re.search(r"(?:\bo ?r ?d\b|\border\b|ऑर्डर)\D{0,30}?(?<!\d)(\d{4})(?!\d)", t) or (re.search(r"(?<!\d)(\d{4})(?!\d)", t) if bare else None)
    return f"ORD-{m[1]}" if m else None


def parse_last4(text: str, bare: bool = False) -> str | None:
    """Last four digits of a phone number: said as such, as a whole number, or on their own when the agent just asked."""
    t = spoken_digits(text)
    if m := re.search(_LAST4, t):
        return m[1][-4:]
    # "digits 8901" or "8901 digits". "order ke digits 1004" is the order, not the phone.
    for m in re.finditer(r"(?:\bdigits?\b|अंक)\D{0,20}?(?<!\d)(\d{4})(?!\d)|(?<!\d)(\d{4})(?!\d)(?= (?:(?:hain?|are|my|the|phone) )*digits?\b)", t):
        if not re.search(r"(?:\border|\bo ?r ?d|\bid|ऑर्डर)(?: (?:ke|ka|number|no))* ?$", t[:m.start()]):
            return m[1] or m[2]
    if phone := parse_phone(t):
        return phone[-4:]
    if bare and not re.search(r"\bo ?r ?d\b|\border\b|ऑर्डर", t) and (m := re.search(r"(?<!\d)(\d{4})(?!\d)", t)):
        return m[1]
    return None


def redact(text: str, *secrets: str | None) -> str:
    """Remove phone numbers, card numbers and verification digits before anything is stored."""
    hidden = [s for s in secrets if s]
    if hidden and any(s in (spoken := spoken_digits(text)) and s not in text for s in hidden):
        text = spoken  # the digits were said as words
    text = re.sub(r"(?<!\d)(?:\d[ -]?){12,18}\d(?!\d)", "[card number]", text)
    text = re.sub(r"(?:\+?91[\s-]?)?(?<!\d)[6-9](?:[\s-]?\d){9}(?!\d)", "[phone number]", text)
    for s in hidden:
        text = re.sub(rf"(?<!\d)4?{r'[\s-]?'.join(s)}(?!\d)", "••••", text)
    return text


def match_service(text: str, services: list[dict]) -> dict | None:
    t = " ".join(words(text))
    best = None
    for s in services:
        for alias in [s["name"].lower(), *s.get("aliases", [])]:
            if re.search(rf"(?<!\w){re.escape(alias)}(?!\w)", t) and (best is None or len(alias) > best[0]):
                best = (len(alias), s)
    return best[1] if best else None


def parse_phone(text: str) -> str | None:
    m = re.search(r"(?:\+?91[\s-]?)?([6-9](?:[\s-]?\d){9})(?!\d)", text)
    return re.sub(r"\D", "", m[1]) if m else None


def parse_reference(text: str) -> str | None:
    t = re.sub(r"[\s-]", "", text.upper())
    m = re.search(r"NW([2-9A-HJ-NP-Z]{6})", t)
    return f"NW-{m[1]}" if m else None


def parse_name(text: str) -> str | None:
    m = re.search(r"(?:my name is|this is|i am|i'm|mera naam|naam|name is|मेरा नाम|नाम)\s+([A-Za-z\u0900-\u097F]+(?:\s+[A-Za-z\u0900-\u097F]+)?)", text, re.I)
    raw = m[1] if m else text.strip(" .!,।")
    parts = [p for p in raw.split() if p.lower() not in {"hai", "है", "hoon", "here", "ji", "speaking", "it's", "its"}]
    if not 1 <= len(parts) <= 3 or not all(re.fullmatch(r"[A-Za-z\u0900-\u097F.'-]{2,30}", p) for p in parts):
        return None
    if any(p.lower() in YES | NOT_YES | HINGLISH for p in parts) or detect_intent(raw):
        return None
    return " ".join(p.capitalize() for p in parts)


def speak_time(hhmm: str) -> str:
    h, m = map(int, hhmm.split(":"))
    return f"{h % 12 or 12}{f':{m:02d}' if m else ''} {'AM' if h < 12 else 'PM'}"
