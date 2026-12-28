import asyncio
import io
import struct

import httpx
import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select

from app.config import get_settings
from app.database import SessionLocal
from app.main import app
from app.models import TurnMetric
from app.providers import stt as stt_mod
from app.providers import tts as tts_mod
from app.providers.base import SttEvent
from app.providers.tts import SentenceChunker
from app.services import benchmark, voice_session

from .conftest import FakeMoss, text_reply


@pytest.fixture
def api():
    with TestClient(app) as c:
        c.headers["x-aura-workspace"] = next(w["id"] for w in c.get("/api/workspaces").json() if w["kind"] == "appointments")
        yield c


@pytest.fixture
def shop(api):
    api.headers["x-aura-workspace"] = next(w["id"] for w in api.get("/api/workspaces").json() if w["kind"] == "commerce")
    return api


def until(ws, kind, **match):
    """Read events until one matches. Audio frames come back as {"type": "audio"}."""
    seen = []
    while True:
        assert len(seen) < 400, f"no {kind} in {[e['type'] for e in seen][-30:]}"
        m = ws.receive()
        if m.get("bytes"):
            e = {"type": "audio", "turn": struct.unpack("<I", m["bytes"][:4])[0]}
        elif m.get("text"):
            import json
            e = json.loads(m["text"])
        else:
            raise AssertionError(f"socket closed before {kind}: {seen}")
        seen.append(e)
        if e["type"] == kind and all(e.get(k) == v for k, v in match.items()):
            return e, seen


def start(ws, agent_id, **kw):
    ws.send_json({"type": "start", "agent_id": agent_id, "channel": "voice", "demo": True, **kw})
    ready, _ = until(ws, "ready")
    until(ws, "audio_end", turn=0)
    played(ws, 0)
    return ready


def played(ws, turn):
    """What a browser reports when a reply has been heard in full."""
    ws.send_json({"type": "playback", "turn": turn, "event": "started", "audible_ms": 900 if turn else None})
    ws.send_json({"type": "playback", "turn": turn, "event": "ended"})
    return until(ws, "state", state="listening")


def speak(ws, text):
    """A whole spoken utterance, transcribed by the browser."""
    ws.send_json({"type": "speech_start"})
    ws.send_json({"type": "stt", "kind": "final", "text": text})
    ws.send_json({"type": "speech_end", "silence_ms": 600})


def says(ws, silence_ms=600):
    """The voice detector hears someone speak and stop. The words come from the speech provider."""
    ws.send_json({"type": "speech_start"})
    ws.send_json({"type": "speech_end", "silence_ms": silence_ms})


def test_crud_and_validation(api, agent_id):
    a = api.get(f"/api/agents/{agent_id}").json()
    a["name"], a["config"]["voice_speed"] = "Tara", 1.1
    assert api.put(f"/api/agents/{agent_id}", json=a).json()["name"] == "Tara"
    assert api.get(f"/api/agents/{agent_id}").json()["config"]["voice_speed"] == 1.1
    a["config"]["voice_speed"] = 9
    assert api.put(f"/api/agents/{agent_id}", json=a).status_code == 422
    assert api.delete(f"/api/agents/{agent_id}").status_code == 409
    w = api.get("/api/workflows").json()[0]
    assert w["problems"] == []
    assert api.put(f"/api/workflows/{w['id']}", json=w).json()["version"] == 1  # nothing changed
    w["description"] = "Edited"
    assert api.put(f"/api/workflows/{w['id']}", json=w).json()["version"] == 2
    w["definition"]["edges"] = [e for e in w["definition"]["edges"] if e["source"] != "name"]
    r = api.put(f"/api/workflows/{w['id']}", json=w)
    assert r.status_code == 422 and r.json()["detail"]["problems"]


def test_knowledge(api):
    assert "2,400" in api.get("/api/knowledge/search", params={"q": "deep tissue ka price kitna hai"}).json()[0]["text"]
    assert "basement" in api.get("/api/knowledge/search", params={"q": "gaadi parking hai kya"}).json()[0]["text"]
    assert api.get("/api/knowledge/search", params={"q": "quantum physics lecture"}).json() == []
    up = api.post("/api/knowledge/upload", files={"file": ("gift.txt", io.BytesIO(b"Gift vouchers are valid for six months."))})
    assert up.status_code == 201
    assert "six months" in api.get("/api/knowledge/search", params={"q": "gift voucher validity"}).json()[0]["text"]
    assert api.delete(f"/api/knowledge/{up.json()['id']}").status_code == 204
    assert api.post("/api/knowledge/upload", files={"file": ("x.exe", b"MZ")}).status_code == 422
    assert api.post("/api/knowledge/upload", files={"file": ("x.pdf", b"nope")}).status_code == 422


def test_booking_over_websocket_persists(api, agent_id):
    with api.websocket_connect("/ws/voice") as ws:
        ready = start(ws, agent_id)
        assert (ready["engine"], ready["stt"], ready["tts"]) == ("offline", "browser", "browser")
        for text in ("mujhe kal shaam deep tissue massage book karna hai", "6 baje", "Karan", "haan kar do"):
            ws.send_json({"type": "user_text", "text": text})
            _, seen = until(ws, "turn_done")
        assert any(e["type"] == "tool" and e["name"] == "create_booking" and e["status"] == "ok" for e in seen)
        ws.send_json({"type": "end"})
        cid = until(ws, "ended")[0]["conversation_id"]
    c = api.get(f"/api/conversations/{cid}").json()
    assert c["outcome"] == "booked" and c["booking"]["reference"] == c["booking_ref"] and len(c["messages"]) == 9
    assert c["booking_ref"] in api.get(f"/api/conversations/{cid}/export").text
    a = api.get("/api/analytics").json()
    assert (a["sessions"], a["bookings"], a["conversion"]) == (1, 1, 1.0)
    assert a["latency"]["moss_ttft"] == {"n": 0, "avg": None, "p50": None, "p95": None}  # offline replies are never Moss latency
    assert api.get("/api/conversations", params={"q": "Karan"}).json()["total"] == 1


def test_blank_text_makes_no_turn(api, agent_id):
    with api.websocket_connect("/ws/voice") as ws:
        start(ws, agent_id)
        ws.send_json({"type": "user_text", "text": "   "})
        ws.send_text("not json")
        until(ws, "error", code="bad_message")
        ws.send_json({"type": "end"})
        assert until(ws, "ended")[0]["conversation_id"] is None


def test_resume_after_disconnect(api, agent_id):
    with api.websocket_connect("/ws/voice") as ws:
        ready = start(ws, agent_id)
        ws.send_json({"type": "user_text", "text": "I want to book deep tissue massage"})
        until(ws, "turn_done")
    with api.websocket_connect("/ws/voice") as ws:
        ws.send_json({"type": "start", "agent_id": agent_id, "demo": True, "resume": {"id": ready["conversation_id"], "token": "wrong"}})
        assert until(ws, "ready")[0]["conversation_id"] != ready["conversation_id"]
    with api.websocket_connect("/ws/voice") as ws:
        ws.send_json({"type": "start", "agent_id": agent_id, "demo": True, "resume": {"id": ready["conversation_id"], "token": ready["token"]}})
        again = until(ws, "ready")[0]
        assert again["resumed"] and again["conversation_id"] == ready["conversation_id"]
        ws.send_json({"type": "user_text", "text": "tomorrow"})
        _, seen = until(ws, "turn_done")
        assert any(e.get("name") == "check_availability" for e in seen)  # remembered the service


def test_origin_and_token(api, agent_id, monkeypatch):
    with pytest.raises(Exception):
        with api.websocket_connect("/ws/voice", headers={"origin": "https://evil.example"}) as ws:
            ws.receive_json()
    monkeypatch.setenv("APP_ACCESS_TOKEN", "s3cret")
    get_settings.cache_clear()
    assert api.get("/api/agents").status_code == 401
    assert api.get("/api/agents", headers={"x-aura-token": "s3cret"}).status_code == 200
    with api.websocket_connect("/ws/voice") as ws:
        ws.send_json({"type": "start", "agent_id": agent_id})
        assert until(ws, "error")[0]["code"] == "unauthorized"


def test_recording_needs_consent(api, agent_id):
    for consent, status in ((False, 403), (True, 201)):
        with api.websocket_connect("/ws/voice") as ws:
            cid = start(ws, agent_id, consent=consent)["conversation_id"]
            ws.send_json({"type": "user_text", "text": "hello"})
            until(ws, "turn_done")
            ws.send_json({"type": "end"})
            until(ws, "ended")
        assert api.post(f"/api/conversations/{cid}/recording", content=b"\x1aE\xdf\xa3data").status_code == status


# ---- server speech with fake providers
class FakeStt:
    instances = []

    def __init__(self, *_):
        self.ws, self.queue, self.received, self.finalized = object(), asyncio.Queue(), 0, 0
        FakeStt.instances.append(self)

    async def connect(self): ...
    async def send(self, pcm):
        self.received += len(pcm)
        if self.received == 640:
            await self.queue.put(SttEvent("partial", "parking"))
            await self.queue.put(SttEvent("final", "Is parking available? And what are the opening hours?"))

    async def finalize(self):
        self.finalized += 1

    async def events(self):
        while (e := await self.queue.get()) is not None:
            yield e

    async def close(self): ...


class FakeTts:
    closed = 0

    def __init__(self, *_, **__):
        self.queue = asyncio.Queue()

    async def connect(self): ...
    async def send(self, text):
        await self.queue.put(text)

    async def finish(self):
        await self.queue.put(None)

    async def audio(self):
        while await self.queue.get() is not None:
            for _ in range(5):
                await asyncio.sleep(0.02)
                yield b"\x00\x01" * 2400  # 100 ms

    async def close(self):
        FakeTts.closed += 1


@pytest.fixture
def speech(monkeypatch):
    monkeypatch.setenv("SARVAM_API_KEY", "k")
    get_settings.cache_clear()
    FakeStt.instances, FakeTts.closed = [], 0
    monkeypatch.setattr(voice_session, "create_stt", FakeStt)
    monkeypatch.setattr(voice_session, "create_tts", FakeTts)


def test_audio_in_audio_out_and_barge_in(speech, api, agent_id):
    with api.websocket_connect("/ws/voice") as ws:
        ready = start(ws, agent_id)
        assert (ready["stt"], ready["tts"]) == ("sarvam", "sarvam")
        says(ws)
        ws.send_bytes(b"\x00" * 640)
        assert until(ws, "partial")[0]["text"] == "parking"
        until(ws, "audio", turn=1)
        ws.send_json({"type": "barge_in", "turn": 1, "played_ms": 100})
        cut, seen = until(ws, "interrupted")
        assert cut["turn"] == 1
        _, after = until(ws, "state", state="interrupted")
        assert not any(e["type"] == "audio" for e in after)  # not one frame after the interruption
        ws.send_json({"type": "user_text", "text": "Actually, book deep tissue tomorrow"})
        _, seen = until(ws, "turn_done", turn=2)
        assert any(e.get("name") == "check_availability" for e in seen)
        ws.send_json({"type": "end"})
        cid = until(ws, "ended")[0]["conversation_id"]
    assert FakeTts.closed == 3
    c = api.get(f"/api/conversations/{cid}").json()
    agent = [m for m in c["messages"] if m["role"] == "agent" and m["turn"] == 1][0]
    assert agent["interrupted"]
    with SessionLocal() as db:
        t1, t2 = db.scalars(select(TurnMetric).order_by(TurnMetric.turn)).all()
        assert t1.interrupted and not t2.interrupted and t2.tts_first_audio_ms > 0


def test_each_stage_is_measured_from_the_last_word(speech, api, agent_id):
    with api.websocket_connect("/ws/voice") as ws:
        start(ws, agent_id)
        says(ws, silence_ms=300)
        ws.send_bytes(b"\x00" * 640)
        m, _ = until(ws, "metric", turn=1)
        assert 300 <= m["stt_final_ms"] < 480 <= m["endpoint_ms"] < 900  # text settled first, the turn was accepted after the pause
        ws.send_json({"type": "end"})


def test_barge_in_cancels_moss_generation(api, agent_id, monkeypatch):
    """The customer speaks while Moss is still generating: the HTTP stream is closed and the next turn is clean."""
    import httpx

    closed = []

    class Slow(httpx.AsyncByteStream):
        async def __aiter__(self):
            yield text_reply("One moment. ").split(b"event: response.completed")[0]
            await asyncio.sleep(30)

        async def aclose(self):
            closed.append(True)

    moss = FakeMoss(httpx.Response(200, stream=Slow()), text_reply("Sure."))
    from app.services import orchestrator
    monkeypatch.setattr(orchestrator, "get_moss", lambda: moss.client)
    with api.websocket_connect("/ws/voice") as ws:
        assert start(ws, agent_id, demo=False)["engine"] == "moss"
        ws.send_json({"type": "user_text", "text": "hello"})
        until(ws, "delta")
        ws.send_json({"type": "barge_in", "turn": 1, "heard_text": "One", "by": "button"})
        until(ws, "interrupted")
        assert closed
        ws.send_json({"type": "user_text", "text": "never mind"})
        until(ws, "turn_done", turn=2)
        ws.send_json({"type": "end"})
        until(ws, "ended")
    history = [i.get("content", "") for i in moss.body(1)["input"]]
    assert any("They heard only: “One”" in h for h in history)


def test_tts_failure_keeps_the_reply(speech, api, agent_id, monkeypatch):
    from app.providers.base import SpeechError

    def broken(*_):
        raise SpeechError("Sarvam is out of credits.")
    monkeypatch.setattr(voice_session, "create_tts", broken)
    with api.websocket_connect("/ws/voice") as ws:
        ws.send_json({"type": "start", "agent_id": agent_id, "channel": "voice", "demo": True})
        _, seen = until(ws, "audio_end", turn=0)
        assert any(e.get("code") == "tts_failed" for e in seen) and any(e["type"] == "speak" for e in seen)


def test_provider_factories_and_setup_state(api):
    i = api.get("/api/integrations").json()
    assert (i["engine"], i["stt"], i["tts"]) == ("offline", "browser", "browser")
    assert not i["categories"][0]["items"][0]["configured"]
    assert api.get("/api/voices").json() == {"provider": "browser", "voices": []}
    assert api.post("/api/voices/preview", json={"voice_id": "x"}).status_code == 409
    assert api.post("/api/benchmarks", json={"n": 30}).status_code == 409
    s = get_settings().model_copy(update={"sarvam_api_key": "k", "elevenlabs_api_key": "k", "tts_provider": "elevenlabs"})
    assert isinstance(tts_mod.create_tts(s, {}, "hi"), tts_mod.ElevenLabsTts) and isinstance(stt_mod.create_stt(s), stt_mod.SarvamStt)


def test_sentence_chunker():
    c = SentenceChunker()
    out = []
    for d in ["Sure", ". That is Rs. 2,400", ".50 at 6 p.m. to", "day! Aur", " kuch? Ok"]:
        out += c.push(d)
    assert out + c.flush() == ["Sure.", "That is Rs. 2,400.50 at 6 p.m. today!", "Aur kuch?", "Ok"]


async def test_benchmark_reports_real_samples():
    moss = FakeMoss(*[text_reply("hi")] * 8)
    run_id = benchmark.create(moss.client, 6)
    await benchmark.run(run_id, moss.client, 6, spacing_s=0)
    from app.models import BenchmarkRun
    with SessionLocal() as db:
        r = db.get(BenchmarkRun, run_id)
    assert r.status == "completed" and r.summary["n"] == 6 == len(r.samples) and r.summary["p95"] >= r.summary["p50"] > 0
    assert benchmark.percentile([1, 2, 3, 4], 50) == 2.5 and benchmark.percentile([], 50) is None


def test_moss_check_needs_a_real_inference_reply(api, monkeypatch):
    """Moss lists its models for any key, so only an answered /responses request may count as connected."""
    from app.api import routes
    denied = httpx.Response(401, json={"error": {"type": "authentication_error"}})
    moss = FakeMoss(denied, text_reply("OK"))
    monkeypatch.setattr(routes, "get_moss", lambda: moss.client)
    bad, good = (api.post("/api/integrations/moss/check").json() for _ in range(2))
    assert not bad["ok"] and "rejected" in bad["message"]
    assert good["ok"] and "answered in" in good["message"]
    assert all(r.url.path.endswith("/responses") for r in moss.requests)


def test_cancel_over_websocket_shows_everywhere(shop, care_id):
    with shop.websocket_connect("/ws/voice") as ws:
        start(ws, care_id)
        for turn, text in enumerate(("mera order abhi tak deliver nahi hua", "ORD-1004", "actually cancel karna hai", "3210"), 1):
            speak(ws, text)
            until(ws, "turn_done")
            if turn < 4:
                played(ws, turn)
        ws.send_json({"type": "playback", "turn": 4, "event": "started", "audible_ms": 900})
        ws.send_json({"type": "barge_in", "turn": 4, "heard_text": "ORD-1004 ko"})
        until(ws, "interrupted")
        speak(ws, "haan cancel kar do")
        until(ws, "turn_done", turn=5)
        ws.send_json({"type": "end"})
        cid = until(ws, "ended")[0]["conversation_id"]
    c = shop.get(f"/api/conversations/{cid}").json()
    assert c["outcome"] == "order_cancelled" and c["order"]["status"] == "cancelled" and c["order"]["cancel_reference"] in c["summary"]
    kinds = {e["kind"] for e in c["events"]}
    assert kinds >= {"customer_spoke", "stt_completed", "model_started", "first_token", "tool_called", "tool_returned", "tts_started", "audio_played", "interrupted"}
    row = next(o for o in shop.get("/api/orders").json() if o["number"] == "ORD-1004")
    assert row["cancelled_in"] == cid and row["refunds"][0]["amount_inr"] == 3999 and "98765" not in str(row)
    a = shop.get("/api/analytics").json()
    assert (a["sessions"], a["successful"], a["resolution_rate"], a["languages"]) == (1, 1, 1.0, {"hinglish": 1})
    assert next(t for t in a["tools"] if t["name"] == "cancel_order") == {"name": "cancel_order", "ok": 1, "failed": 0, "held": 1}
    assert next(o for o in shop.post("/api/orders/reset").json() if o["number"] == "ORD-1004")["status"] == "placed"


def test_conversation_views_agree_with_analytics(shop, care_id):
    def call(*texts):
        with shop.websocket_connect("/ws/voice") as ws:
            start(ws, care_id)
            for t in texts:
                ws.send_json({"type": "user_text", "text": t})
                until(ws, "turn_done")
            ws.send_json({"type": "end"})
            return until(ws, "ended")[0]["conversation_id"]

    solved = call("where is my order ORD-1001")
    handed = call("where is my order ORD-1001", "I want to talk to a manager")
    ids = lambda view: {c["id"] for c in shop.get("/api/conversations", params={"view": view}).json()["items"] if not c["is_sample"]}
    assert ids("resolved") == {solved} and ids("follow_up") == {handed} and ids("live") == ids("failed") == set()
    r = shop.get("/api/conversations").json()
    assert r["total"] == r["counts"]["all"] == len(r["items"]) and shop.get("/api/analytics").json()["successful"] == 1
    assert shop.get("/api/conversations", params={"view": "nonsense"}).status_code == 422


def test_workspaces_are_separate(api, care_id):
    assert [a["name"] for a in api.get("/api/agents").json()] == ["Aura"] and api.get("/api/orders").json() == []
    assert api.get(f"/api/agents/{care_id}").status_code == 404
    assert api.post("/api/orders/reset").status_code == 409
    assert api.get("/api/agents", headers={"x-aura-workspace": "nope"}).status_code == 404
    flows = api.get("/api/workflows").json()
    assert len(flows) == 1 and all(not api.post("/api/workflows/validate", json=t["definition"]).json()["problems"] for t in api.get("/api/workflow-templates").json())


def test_versions_and_activation(shop, care_id):
    a = shop.get(f"/api/agents/{care_id}").json()
    old = a["config"]["personality"]
    a["config"]["personality"] = "Brisk"
    assert shop.put(f"/api/agents/{care_id}", json=a).json()["version"] == 2
    assert shop.get(f"/api/agents/{care_id}/versions").json()[0]["changed"] == ["personality"]
    back = shop.post(f"/api/agents/{care_id}/versions/1/restore").json()
    assert back["version"] == 3 and back["config"]["personality"] == old
    assert shop.put(f"/api/agents/{care_id}/active", json={"active": False}).json()["active"] is False
    with shop.websocket_connect("/ws/voice") as ws:
        ws.send_json({"type": "start", "agent_id": care_id})
        assert until(ws, "error")[0]["code"] == "agent_inactive"


def test_queue_and_notifications(shop, care_id):
    with shop.websocket_connect("/ws/voice") as ws:
        start(ws, care_id)
        ws.send_json({"type": "user_text", "text": "talk to a manager"})
        until(ws, "turn_done")
        ws.send_json({"type": "end"})
        until(ws, "ended")
    stats = shop.get("/api/analytics").json()
    assert (stats["handoffs"], stats["successful"], stats["agents"][0]["handoffs"]) == (1, 0, 1)
    items = shop.get("/api/queue").json()
    assert {i["kind"] for i in items} == {"ticket", "handoff"} and len(shop.get("/api/notifications").json()) == 2
    for i in items:
        assert shop.put(f"/api/queue/{i['kind']}/{i['id']}", json={"status": "resolved"}).status_code == 200
    assert shop.get("/api/notifications").json() == []


def test_costly_calls_are_rate_limited(api, monkeypatch):
    from app import main
    main._hits.clear()
    monkeypatch.setenv("COSTLY_REQUESTS_PER_MINUTE", "2")
    get_settings.cache_clear()
    codes = [api.post("/api/integrations/moss/check").status_code for _ in range(3)]
    main._hits.clear()
    assert codes == [409, 409, 429]
