"""Knowledge retrieval: BM25 over stored chunks.

`search(db, query)` is the whole interface. A vector store or a Moss index can replace the body without
touching any caller.
"""
import io
import math
import re
from collections import Counter

from sqlalchemy import select
from sqlalchemy.orm import Session

from ..models import Chunk, Document

STOP = set("a an the is are was do does did you your i me my we our to of for in on at and or it this that can could will would "
           "what which how when where who there have has be with any if please tell about "
           "kya hai hain ka ki ke ko se mein waise accha acha theek toh phir kar sakte sakta wale pehen ek aap aapka mujhe main ho batao bataiye ji aur bhi koi hota hoti karte".split())
# Hinglish and near-synonyms mapped to the words the knowledge base uses.
SYNONYMS = {"kitna": "price", "kitne": "price", "kitni": "price", "cost": "price", "charge": "price", "charges": "price", "rate": "price",
            "fee": "price", "fees": "price", "much": "price", "kahan": "location", "address": "location", "located": "location",
            "timing": "hours", "timings": "hours", "open": "hours", "close": "hours", "khula": "hours", "opening": "hours",
            "radd": "cancel", "cancellation": "cancel", "cancelling": "cancel", "upi": "payment", "card": "payment", "cash": "payment",
            "pay": "payment", "gaadi": "parking", "car": "parking", "long": "duration", "minutes": "duration", "der": "duration",
            "कितना": "price", "कितने": "price", "कीमत": "price", "कहाँ": "location", "कहां": "location", "पता": "location", "समय": "hours",
            "पार्किंग": "parking", "मसाज": "massage", "maalish": "massage", "malish": "massage",
            "wapas": "return", "wapasi": "return", "वापस": "return", "रिटर्न": "return", "returned": "return", "returning": "return",
            "paisa": "refund", "paise": "refund", "रिफंड": "refund", "refunded": "refund", "money": "refund", "kaise": "how", "din": "day", "दिन": "day",
            "cancelled": "cancel", "कैंसल": "cancel", "कैंसिल": "cancel", "रद्द": "cancel", "shipping": "delivery", "shipped": "delivery", "deliver": "delivery",
            "delivered": "delivery", "डिलीवरी": "delivery", "guarantee": "warranty", "वारंटी": "warranty", "cod": "payment", "headphone": "earbud", "earphone": "earbud"}


def tokenize(text: str) -> list[str]:
    out = []
    for w in re.findall(r"[a-z0-9]+|[\u0900-\u097F]+", text.lower()):
        w = SYNONYMS.get(w, w)
        if w in STOP:
            continue
        out.append(w[:-1] if len(w) > 3 and w.endswith("s") and not w.endswith("ss") else w)
    return out


def search(db: Session, query: str, limit: int = 3, business_id: str | None = None, document_ids: list[str] | None = None) -> list[dict]:
    q = set(tokenize(query))
    if not q:
        return []
    stmt = select(Chunk, Document).join(Document)
    if business_id:
        stmt = stmt.where(Document.business_id == business_id)
    if document_ids:
        stmt = stmt.where(Document.id.in_(document_ids))
    rows = db.execute(stmt).all()
    docs = [(c, d, Counter(tokenize(f"{d.title} {c.text}"))) for c, d in rows]
    if not docs:
        return []
    avg = sum(sum(t.values()) for *_, t in docs) / len(docs) or 1
    df = Counter(w for *_, t in docs for w in q if w in t)
    idf = {w: math.log(1 + (len(docs) - df[w] + 0.5) / (df[w] + 0.5)) for w in q}
    scored = []
    for c, d, tf in docs:
        length = sum(tf.values())
        score = sum(idf[w] * tf[w] * 2.2 / (tf[w] + 1.2 * (0.25 + 0.75 * length / avg)) for w in q)
        coverage = sum(w in tf for w in q) / len(q)
        if coverage >= 0.34:  # one stray shared word is not an answer
            scored.append((score * (0.5 + coverage), c, d))
    scored.sort(key=lambda x: -x[0])
    top = scored[0][0] if scored else 0
    return [{"document_id": d.id, "title": d.title, "text": c.text, "score": round(s, 3)} for s, c, d in scored[:limit] if s >= top * 0.45]


def chunk_text(text: str, size: int = 700) -> list[str]:
    paragraphs = [re.sub(r"\s+", " ", p).strip() for p in re.split(r"\n\s*\n", text)]
    chunks, current = [], ""
    for p in filter(None, paragraphs):
        for piece in ([p] if len(p) <= size else re.findall(rf".{{1,{size}}}(?:\s|$)|.{{1,{size}}}", p)):
            if current and len(current) + len(piece) > size:
                chunks.append(current)
                current = ""
            current = f"{current} {piece.strip()}".strip()
    return chunks + [current] if current else chunks


def index(doc: Document):
    doc.chunks = [Chunk(position=i, text=t) for i, t in enumerate([doc.content] if doc.kind == "faq" else chunk_text(doc.content))]


def extract(filename: str, data: bytes) -> tuple[str, str]:
    """(kind, text). Raises ValueError with a message that is safe to show."""
    if filename.lower().endswith(".pdf"):
        from pypdf import PdfReader

        try:
            reader = PdfReader(io.BytesIO(data))
            if len(reader.pages) > 300:
                raise ValueError("PDFs are limited to 300 pages.")
            text = "\n\n".join(p.extract_text() or "" for p in reader.pages)
        except ValueError:
            raise
        except Exception as e:
            raise ValueError("This PDF could not be read. It may be damaged or password protected.") from e
        if not text.strip():
            raise ValueError("This PDF has no selectable text. It looks scanned, and OCR is not supported.")
        return "pdf", text
    if filename.lower().endswith((".txt", ".md", ".csv")):
        try:
            return "text", data.decode("utf-8")
        except UnicodeDecodeError as e:
            raise ValueError("Text files must be UTF-8.") from e
    raise ValueError("Only PDF, TXT, MD and CSV files are supported.")
