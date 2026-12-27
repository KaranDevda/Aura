import json
import os

for key in ("MOSS_PROJECT_ID", "MOSS_PROJECT_KEY", "SARVAM_API_KEY", "DEEPGRAM_API_KEY", "CARTESIA_API_KEY", "ELEVENLABS_API_KEY", "APP_ACCESS_TOKEN"):
    os.environ[key] = ""  # tests never touch real providers, whatever backend/.env holds
os.environ["STT_PROVIDER"] = os.environ["TTS_PROVIDER"] = "auto"

import httpx
import pytest

from app.config import Settings, get_settings
from app.database import init_engine
from app.seed import seed
from app.services import moss_client


@pytest.fixture(autouse=True)
def db(tmp_path, monkeypatch):
    monkeypatch.setenv("DATABASE_URL", f"sqlite:///{tmp_path}/test.db")
    monkeypatch.setenv("DATA_DIR", str(tmp_path / "data"))
    get_settings.cache_clear()
    monkeypatch.setattr(moss_client, "_client", None)
    monkeypatch.setattr(Settings, "local_tts", property(lambda _: "browser"))  # the same on every operating system
    init_engine()
    seed()
    yield
    get_settings.cache_clear()


@pytest.fixture
def agent_id():
    from sqlalchemy import select

    from app.database import SessionLocal
    from app.models import Agent
    with SessionLocal() as s:
        return s.scalar(select(Agent.id).where(Agent.name == "Aura"))


@pytest.fixture
def care_id():
    from sqlalchemy import select

    from app.database import SessionLocal
    from app.models import Agent
    with SessionLocal() as s:
        return s.scalar(select(Agent.id).where(Agent.name == "AURA Care"))


def sse(*events: dict) -> bytes:
    return b"".join(f"event: {e['type']}\ndata: {json.dumps(e)}\n\n".encode() for e in events)


def text_reply(*deltas: str) -> bytes:
    return sse({"type": "response.created", "response": {}}, *[{"type": "response.output_text.delta", "delta": d} for d in deltas],
               {"type": "response.completed", "response": {"status": "completed", "output": [], "usage": {
                   "input_tokens": 900, "output_tokens": 12, "input_tokens_details": {"cached_tokens": 800}}}})


def tool_reply(name: str, args: dict, call_id: str = "call_1") -> bytes:
    raw = json.dumps(args)
    item = {"type": "function_call", "id": "fc_1", "call_id": call_id, "name": name, "arguments": raw, "status": "completed", "extra": "keep-me"}
    return sse({"type": "response.output_item.added", "item": {**item, "arguments": ""}},
               {"type": "response.function_call_arguments.delta", "delta": raw}, {"type": "response.function_call_arguments.done", "arguments": raw},
               {"type": "response.output_item.done", "item": item}, {"type": "response.completed", "response": {"output": [item], "usage": {}}})


class FakeMoss:
    """Scripted Moss server. Each entry is SSE bytes, an httpx.Response, or an exception."""

    def __init__(self, *script):
        self.script, self.requests = list(script), []
        self.client = moss_client.MossClient(Settings(moss_project_id="proj", moss_project_key="secret"), httpx.MockTransport(self._handle))

    def _handle(self, request: httpx.Request):
        self.requests.append(request)
        reply = self.script.pop(0)
        if isinstance(reply, Exception):
            raise reply
        return reply if isinstance(reply, httpx.Response) else httpx.Response(200, content=reply, headers={"x-moss-request-id": "req_123"})

    def body(self, i: int) -> dict:
        return json.loads(self.requests[i].content)
