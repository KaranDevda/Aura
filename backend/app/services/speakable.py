"""Text for the ear. The transcript keeps the written form; only the voice gets this one."""
import re

_REF = re.compile(r"\b([A-Z]{2,4})-([A-Z0-9]{4,10})\b")
_RUPEES = re.compile(r"(?:₹|\bRs\.?|\bINR)\s?([\d,]+(?:\.\d+)?)")
_DEVANAGARI = re.compile(r"[\u0900-\u097F]")


def speakable(text: str, language: str = "en") -> str:
    """ORD-1004 is read letter by letter, ₹3,999 as an amount. Markdown never reaches the voice."""
    text = _REF.sub(lambda m: f"{' '.join(m[1])}, {' '.join(m[2])}", text)
    rupees = "रुपये" if _DEVANAGARI.search(text) else "rupaye" if language == "hinglish" else "rupees"
    text = _RUPEES.sub(lambda m: f"{m[1]} {rupees}", text)
    text = re.sub(rf"({rupees})\s+(?:rupees|rupaye|रुपये)(?=\W|$)", r"\1", text)
    return re.sub(r"\s+", " ", re.sub(r"[*_`#\[\]<>|]+", " ", text)).strip()
