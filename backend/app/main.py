import asyncio
import hmac
import logging
import re
import time
from collections import defaultdict, deque
from contextlib import asynccontextmanager
from datetime import timedelta
from pathlib import Path

from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse
from sqlalchemy import select, update

from .api import routes, voice
from .config import get_settings
from .database import SessionLocal, init_engine
from .models import BenchmarkRun, Conversation, utcnow
from .seed import ensure_slots, seed
from .services.events import EngineError
from .services.moss_client import close_moss, get_moss
from .services.voice_session import SESSIONS

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s %(message)s")
logging.getLogger("httpx").setLevel(logging.WARNING)
log = logging.getLogger("aura")


def housekeeping():
    s = get_settings()
    with SessionLocal() as db:
        ensure_slots(db)
        if s.transcript_retention_days > 0:
            old = db.scalars(select(Conversation).where(Conversation.started_at < utcnow() - timedelta(s.transcript_retention_days))).all()
            for c in old:
                routes.remove_conversation(db, c)
            db.commit()


async def _daily():
    while True:
        await asyncio.sleep(6 * 3600)
        await asyncio.to_thread(housekeeping)


async def _keep_warm():
    """A live connection to Moss saves a TLS handshake on the first turn of a call."""
    if client := get_moss():
        try:
            await client.check()  # one tiny request at startup, so the app states a tested fact and not a guess
        except EngineError as e:
            log.warning("moss check failed: %s", e.code)
    while True:
        await asyncio.sleep(90)
        if client := get_moss():  # looked up each time: the key may be added while the server runs
            try:
                await client.models()
            except EngineError as e:
                log.warning("moss is unreachable: %s", e.code)


@asynccontextmanager
async def lifespan(_: FastAPI):
    init_engine()
    seed()
    housekeeping()
    with SessionLocal() as db:  # nothing can still be running from a previous process
        db.execute(update(Conversation).where(Conversation.status == "active").values(status="failed", outcome="no_action", ended_at=utcnow()))
        db.execute(update(BenchmarkRun).where(BenchmarkRun.status == "running").values(status="failed"))
        db.commit()
    s = get_settings()
    log.info("engine=%s stt=%s tts=%s", "moss" if s.moss_configured else "offline", s.active_stt, s.active_tts)
    tasks = [asyncio.create_task(_daily()), asyncio.create_task(_keep_warm())]
    yield
    for t in tasks:
        t.cancel()
    for session in list(SESSIONS.values()):
        session._close()
    await close_moss()


app = FastAPI(title="AURA Voice Studio API", version="1.0.0", lifespan=lifespan)


@app.middleware("http")
async def access_token(request: Request, call_next):
    token = get_settings().app_access_token
    if token and request.url.path.startswith("/api") and request.method != "OPTIONS":
        given = request.headers.get("x-aura-token", "")
        if not hmac.compare_digest(given.encode(), token.encode()):
            return JSONResponse({"detail": "This workspace needs an access token."}, 401)
    return await call_next(request)


_hits: dict[tuple[str, str], deque[float]] = defaultdict(deque)
COSTLY = re.compile(r"/api/(?:voices/preview|benchmarks|integrations/(?:\w+/check|reload)|knowledge/upload)$")


@app.middleware("http")
async def rate_limit(request: Request, call_next):
    """Per client, per minute. Calls that spend provider credit get a much smaller allowance."""
    if request.url.path.startswith("/api") and request.method != "OPTIONS":
        s = get_settings()
        costly = request.method == "POST" and bool(COSTLY.search(request.url.path))
        now, hits = time.monotonic(), _hits[(request.client.host if request.client else "", "costly" if costly else "all")]
        while hits and now - hits[0] > 60:
            hits.popleft()
        if len(hits) >= (s.costly_requests_per_minute if costly else s.requests_per_minute):
            return JSONResponse({"detail": "Too many requests. Wait a minute and try again."}, 429, headers={"Retry-After": "60"})
        hits.append(now)
        if len(_hits) > 5000:
            _hits.clear()
    return await call_next(request)


# Added last, so it wraps the check above and its 401s stay readable by the browser.
app.add_middleware(CORSMiddleware, allow_origins=get_settings().origins, allow_methods=["GET", "POST", "PUT", "DELETE"],
                   allow_headers=["Content-Type", "X-Aura-Token", "X-Aura-Workspace"])
app.include_router(routes.router)
app.include_router(voice.router)


@app.get("/health")
def health():
    return {"status": "ok"}


# When the frontend has been built, serve it from here so one process and one origin is enough.
DIST = Path(__file__).resolve().parents[2] / "frontend" / "dist"
if DIST.is_dir():

    @app.get("/{path:path}", include_in_schema=False)
    def spa(path: str):
        if path.startswith(("api/", "ws/")):
            return JSONResponse({"detail": "Not found"}, 404)
        file = (DIST / path).resolve()
        return FileResponse(file if path and file.is_file() and file.is_relative_to(DIST) else DIST / "index.html")
