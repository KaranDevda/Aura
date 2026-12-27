"""Speech adapters against a local WebSocket server that speaks each provider's documented messages."""
import base64
import json
import sys

import pytest
from websockets.asyncio.server import serve

from app.config import Settings
from app.providers import stt, tts
from app.providers.base import SpeechError, even, strip_wav, ws_connect
from app.services.speakable import speakable

S = Settings(sarvam_api_key="k", deepgram_api_key="k", cartesia_api_key="k")
PCM = b"\x01\x02" * 600


@pytest.fixture
async def provider(monkeypatch):
    """provider(module, handler) routes that module's connections to a local server and returns what it received."""
    servers = []

    async def make(module, handler):
        got = {"messages": []}

        async def on(ws):
            got["path"], got["headers"] = ws.request.path, ws.request.headers
            await handler(ws, got["messages"])
        server = await serve(on, "127.0.0.1", 0)
        servers.append(server)
        port = server.sockets[0].getsockname()[1]

        async def local(url, headers, name):
            return await ws_connect(f"ws://127.0.0.1:{port}/{url.split('/', 3)[3]}", headers, name)
        monkeypatch.setattr(module, "ws_connect", local)
        return got
    yield make
    for s in servers:
        s.close()


async def test_deepgram(provider):
    def result(text, final, end):
        return json.dumps({"type": "Results", "is_final": final, "speech_final": end, "channel": {"alternatives": [{"transcript": text, "languages": ["hi", "en"]}]}})

    async def handler(ws, seen):
        seen.append(await ws.recv())
        for m in (result("mujhe", False, False), result("mujhe kal", True, False), result("appointment chahiye", True, True), result("", True, True)):
            await ws.send(m)
        await ws.send(result("haan", True, False))
        await ws.send(json.dumps({"type": "UtteranceEnd", "last_word_end": 3.1}))
    got = await provider(stt, handler)
    d = stt.DeepgramStt(S)
    await d.connect()
    await d.send(PCM)
    events = [(e.kind, e.text) async for e in d.events()]
    assert events == [("partial", "mujhe"), ("final", "mujhe kal appointment chahiye"), ("final", "haan")]
    assert got["headers"]["authorization"] == "Token k" and "language=multi" in got["path"] and got["messages"] == [PCM]


async def test_sarvam_stt(provider):
    async def handler(ws, seen):
        seen.append(json.loads(await ws.recv()))
        for m in ({"event": "session.begin"}, {"event": "vad.speech_start"}, {"event": "transcript.partial", "text": "kal"},
                  {"event": "transcript.final", "text": "kal shaam", "language": "hi-IN"}, {"event": "error", "is_fatal": True, "message": "quota"}):
            await ws.send(json.dumps(m))
    got = await provider(stt, handler)
    s = stt.SarvamStt(S)
    await s.connect()
    await s.send(PCM)
    assert [(e.kind, e.text) async for e in s.events()] == [("partial", "kal"), ("final", "kal shaam"), ("error", "quota")]
    assert base64.b64decode(got["messages"][0]["audio"]) == PCM and "mode=translit" in got["path"]


async def test_sarvam_tts(provider):
    async def handler(ws, seen):
        async for raw in ws:
            m = json.loads(raw)
            seen.append(m)
            if m["type"] == "flush":
                await ws.send(json.dumps({"type": "audio", "data": {"audio": base64.b64encode(PCM).decode()}}))
                await ws.send(json.dumps({"type": "event", "data": {"event_type": "final"}}))
    got = await provider(tts, handler)
    t = tts.SarvamTts(S, "priya", 1.0, "hinglish")
    await t.connect()
    await t.send("Namaste.")
    await t.send("Kaise hain?")
    await t.finish()
    assert b"".join([c async for c in t.audio()]) == PCM * 2
    await t.close()
    assert got["messages"][0]["data"] | {"language_code": "hi-IN", "speaker": "priya", "output_audio_codec": "linear16", "speech_sample_rate": 24000} == got["messages"][0]["data"]


async def test_cartesia_streams_and_reports_errors(provider):
    async def handler(ws, seen):
        async for raw in ws:
            m = json.loads(raw)
            seen.append(m)
            if m.get("cancel"):
                return
            if not m["continue"]:
                await ws.send(json.dumps({"type": "chunk", "data": base64.b64encode(PCM[:301]).decode()}))
                await ws.send(json.dumps({"type": "chunk", "data": base64.b64encode(PCM[301:]).decode()}))
                await ws.send(json.dumps({"type": "error", "title": "Bad", "message": "no such voice"}))
    got = await provider(tts, handler)
    t = tts.CartesiaTts(S, "v1", 1.0, "en")
    await t.connect()
    await t.send("Hello.")
    await t.finish()
    heard = b""
    with pytest.raises(SpeechError, match="no such voice"):
        async for c in t.audio():
            assert len(c) % 2 == 0
            heard += c
    assert heard == PCM
    await t.close()
    assert [m["continue"] for m in got["messages"][:2]] == [True, False]


async def test_bad_key_message(monkeypatch):
    async with serve(lambda ws: None, "127.0.0.1", 0, process_request=lambda c, r: c.respond(403, "no")) as server:
        with pytest.raises(SpeechError, match="rejected the API key"):
            await ws_connect(f"ws://127.0.0.1:{server.sockets[0].getsockname()[1]}", {}, "Sarvam")


def test_pcm_helpers():
    carry = bytearray()
    assert even(carry, b"abc") == b"ab" and even(carry, b"d") == b"cd"
    assert strip_wav(b"RIFF\0\0\0\0WAVEdata\4\0\0\0abcd") == b"abcd" and strip_wav(b"abcd") == b"abcd"


async def test_sarvam_rejects_key_after_opening(provider):
    """Real behaviour, seen against api.sarvam.ai with an invalid key."""
    async def handler(ws, _):
        await ws.send(json.dumps({"event": "error", "code": "invalid_subscription_key", "message": "Invalid subscription key.", "is_fatal": True, "status_code": 401}))
        await ws.close(1003, "Invalid subscription key.")
    await provider(stt, handler)
    s = stt.SarvamStt(S)
    await s.connect()
    with pytest.raises(SpeechError, match="Invalid subscription key"):
        await s.verify()


async def test_deepgram_finalize_settles_the_text(provider):
    async def handler(ws, seen):
        seen.append(await ws.recv())
        await ws.send(json.dumps({"type": "Results", "is_final": True, "speech_final": False, "from_finalize": True, "channel": {"alternatives": [{"transcript": "haan ji"}]}}))
    got = await provider(stt, handler)
    d = stt.DeepgramStt(S, ["ORD", "Nivara Commerce"])
    await d.connect()
    await d.finalize()
    assert [(e.kind, e.text) async for e in d.events()] == [("final", "haan ji")]
    assert json.loads(got["messages"][0]) == {"type": "Finalize"} and "keyterm=ORD&keyterm=Nivara+Commerce" in got["path"]


@pytest.mark.skipif(sys.platform != "darwin", reason="macOS only")
async def test_macos_voice_renders_real_audio():
    t = tts.MacTts(S, "", 1.0, "hinglish")
    await t.connect()
    for text in ("Bilkul.", "जी, बताइए।"):
        await t.send(text)
    await t.finish()
    pcm = b"".join([c async for c in t.audio()])
    assert len(pcm) > 24000 and max(pcm) > 0  # over half a second, not silence
    by_script = {v.language: v.id for v in reversed(tts.mac_voices())}
    assert t.pick("Bilkul") == by_script.get("en-IN", "") and t.pick("जी") == by_script.get("hi-IN", "")
    await t.close()


def test_text_for_the_ear():
    assert speakable("Order ORD-1004 cancelled, ₹3,999 refund.") == "Order O R D, 1 0 0 4 cancelled, 3,999 rupees refund."
    assert speakable("**CAN-6J29TP**", "hinglish") == "C A N, 6 J 2 9 T P" and "रुपये" in speakable("रिफंड ₹500")
