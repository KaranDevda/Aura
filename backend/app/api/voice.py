import asyncio
import hmac
import json

from fastapi import APIRouter, WebSocket, WebSocketDisconnect

from ..config import get_settings
from ..services.events import EngineError
from ..services.orchestrator import Orchestrator
from ..services.voice_session import SESSIONS, VoiceSession

router = APIRouter()
MAX_SESSIONS = 20


@router.websocket("/ws/voice")
async def voice(ws: WebSocket):
    s = get_settings()
    # CORS does not apply to WebSockets, so the origin is checked here. Non-browser clients send none.
    origin = (ws.headers.get("origin") or "").rstrip("/")
    if origin and origin not in s.origins and origin.split("://")[-1] != ws.headers.get("host"):
        return await ws.close(4403, "Origin not allowed")
    await ws.accept()

    async def refuse(code: str, message: str):
        await ws.send_json({"type": "error", "code": code, "message": message, "recoverable": False})
        await ws.close(4400)

    try:
        start = json.loads(await asyncio.wait_for(ws.receive_text(), 10))
        assert isinstance(start, dict) and start.get("type") == "start"
    except (WebSocketDisconnect, RuntimeError):
        return
    except (ValueError, AssertionError, KeyError, asyncio.TimeoutError):
        return await refuse("bad_start", "The first message must be “start”.")
    if s.app_access_token and not hmac.compare_digest(str(start.get("access_token", "")).encode(), s.app_access_token.encode()):
        return await refuse("unauthorized", "This workspace needs an access token.")

    resume = start.get("resume") or {}
    session = SESSIONS.get(str(resume.get("id", "")))
    if session and session.expiry and hmac.compare_digest(session.token, str(resume.get("token", ""))):
        return await session.run(ws, resumed=True)

    if len(SESSIONS) >= MAX_SESSIONS:
        return await refuse("busy", "All voice sessions are in use. Try again in a minute.")
    channel = start.get("channel") if start.get("channel") in ("voice", "text", "flow_test") else "voice"
    stt = s.active_stt if channel == "voice" and not start.get("browser_stt") else "browser"
    try:
        orch = Orchestrator(str(start.get("agent_id", "")), channel=channel, stt=stt if channel == "voice" else "typed",
                            tts=s.active_tts if channel == "voice" else "none", consent=bool(start.get("consent")) and channel == "voice",
                            workflow_id=start.get("workflow_id") or None, demo=bool(start.get("demo")))
    except EngineError as e:
        return await refuse(e.code, e.message)
    session = VoiceSession(orch, stt, s.active_tts if channel == "voice" else "browser")
    SESSIONS[orch.id] = session
    await session.run(ws, resumed=False)
