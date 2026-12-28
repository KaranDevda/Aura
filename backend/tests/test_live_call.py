"""The rules of a live call: when a turn is complete, who may change the state, and what an interruption does."""
import asyncio
import json
import re

import httpx
import pytest

from app.providers.base import SttEvent
from app.services import nlu, orchestrator
from app.services.call_state import ALLOWED, CallState
from app.services.turn_taking import TurnTaker, TurnTiming, completeness

from .conftest import FakeMoss, text_reply
from .test_api import FakeStt, api, played, says, shop, speech, start, until  # noqa: F401

FAST = TurnTiming(noise_ms=90, finalize_ms=30, settle_ms=30, complete_ms=60, unsure_ms=100, incomplete_ms=160, give_up_ms=60)


class Taker:
    def __init__(self):
        self.turns, self.nothing, self.finalized = [], 0, 0
        self.t = TurnTaker(lambda text, info: self.turns.append((text, info)), self._nothing, self._finalize, FAST)

    def _nothing(self):
        self.nothing += 1

    def _finalize(self):
        self.finalized += 1


# ---- end of turn
async def test_a_pause_does_not_split_a_sentence():
    x = Taker()
    x.t.speech_start()
    x.t.on_partial("mera order")
    x.t.speech_end(0)
    x.t.on_final("mera order")
    await asyncio.sleep(0.1)  # longer than the pause that ends a finished sentence
    assert not x.turns
    x.t.speech_start()
    x.t.speech_end(0)
    x.t.on_final("abhi tak deliver nahi hua hai")
    await asyncio.sleep(0.09)
    assert [t for t, _ in x.turns] == ["mera order abhi tak deliver nahi hua hai"] and x.turns[0][1]["pauses"] == 1


async def test_nothing_is_submitted_while_the_customer_is_still_talking():
    x = Taker()
    x.t.speech_start()
    x.t.on_final("Actually mujhe order cancel karna hai.")  # recognizers finish pieces mid-speech
    for more in ("kyunki", "kyunki wo", "kyunki wo late", "kyunki wo late hai"):  # and keep reporting the next one
        await asyncio.sleep(0.06)
        x.t.on_partial(more)
    assert not x.turns
    x.t.speech_end(0)
    await asyncio.sleep(0.04)
    assert x.finalized == 1
    x.t.on_final("")  # nothing more was said
    await asyncio.sleep(0.05)
    assert len(x.turns) == 1


async def test_one_utterance_is_one_turn_even_if_the_recognizer_is_late():
    x = Taker()
    x.t.speech_start()
    x.t.on_partial("where is my order now")
    x.t.speech_end(0)
    await asyncio.sleep(0.16)
    assert x.finalized == 1 and [t for t, _ in x.turns] == ["where is my order now"]  # it never answered, so the live text is used
    x.t.on_final("Where is my order now?")
    await asyncio.sleep(0.2)
    assert len(x.turns) == 1


async def test_words_after_a_pause_are_always_settled():
    """The recognizer had not shown anything of the last words yet. They must still be asked for, and waited for."""
    x = Taker()
    x.t.speech_start()
    x.t.on_partial("singing the")
    x.t.speech_end(0)
    await asyncio.sleep(0.05)
    assert x.finalized == 0  # an open sentence is not chopped at the first pause
    x.t.on_final("singing the")
    x.t.speech_start()
    x.t.speech_end(0)
    await asyncio.sleep(0.15)
    assert x.finalized == 1 and not x.turns
    await asyncio.sleep(0.03)
    x.t.on_final("songs please")
    await asyncio.sleep(0.12)
    assert [t for t, _ in x.turns] == ["singing the songs please"]


async def test_noise_ends_quietly_and_quiet_speech_still_counts():
    x = Taker()
    x.t.speech_start()
    x.t.speech_end(0)
    await asyncio.sleep(0.16)
    assert x.nothing == 1 and not x.turns
    x.t.on_partial("haan")  # the voice detector never fired
    x.t.on_final("haan")
    await asyncio.sleep(0.09)
    assert [t for t, _ in x.turns] == ["haan"]


@pytest.mark.parametrize("text,done", [
    ("mera order abhi tak deliver nahi hua hai", "finished"), ("mera order", "unfinished"), ("I want to cancel because", "unfinished"), ("yes", "finished"),
    ("haan ji", "finished"), ("3 2", "unfinished"), ("3210", "finished"), ("my order ID is ord 1004", "finished"), ("My order I D is O R D one zero zero four.", "finished"), ("Three two one zero.", "finished"), ("three two", "unfinished"), ("मेरा ऑर्डर नंबर", "unfinished"),
    ("मुझे ऑर्डर कैंसिल करना है", "finished"), ("please check,", "unfinished"), ("where is my order?", "finished"), ("I want to know", "unfinished"),
    ("can you check whether my refund has been processed", "finished"), ("my parcel arrived", "unfinished"), ("the parcel arrived with a broken corner", "unsure")])
def test_how_finished_a_sentence_sounds(text, done):
    assert completeness(text) == done


# ---- state machine
def test_only_valid_moves_are_accepted_and_numbered():
    s = CallState("c1")
    assert s.to("speaking", 0, "x")["seq"] == 1 and s.to("listening", 0, "x")["seq"] == 2
    assert s.to("listening", 0, "x") is None and s.to("speaking", 0, "x") is None and s.state == "listening"  # it cannot speak without a turn
    assert all(set(v) <= set(ALLOWED) for v in ALLOWED.values()) and not {"listening", "speaking"} & ALLOWED["completed"]


def states(seen):
    return [e["state"] for e in seen if e["type"] == "state"]


def test_a_silent_call_stays_open(api, agent_id):  # noqa: F811
    """A. Start a call and say nothing."""
    import time
    with api.websocket_connect("/ws/voice") as ws:
        start(ws, agent_id)
        time.sleep(1.5)
        ws.send_json({"type": "ping"})
        _, seen = until(ws, "pong")
        assert seen == [{"type": "pong"}]


def test_spoken_turn_walks_through_every_state(api, care_id):  # noqa: F811
    """B, H. One sentence: one transcript, one reply, a real order lookup."""
    with api.websocket_connect("/ws/voice") as ws:
        start(ws, care_id)
        ws.send_json({"type": "speech_start"})
        ws.send_json({"type": "stt", "kind": "partial", "text": "ORD 1002"})
        ws.send_json({"type": "speech_end", "silence_ms": 250})
        until(ws, "stt_finalize")
        ws.send_json({"type": "stt", "kind": "final", "text": "ORD 1002 kahan tak pahucha hai"})
        _, seen = until(ws, "turn_done", turn=1)
        assert states(seen) == ["generating"] and sum(e["type"] == "transcript" for e in seen) == 1
        assert any(e["type"] == "tool" and e["name"] == "lookup_order" and e["result"]["ok"] for e in seen)
        assert {e["session"] for e in seen if e["type"] == "state"} and [e["seq"] for e in seen if e["type"] == "state"] == [5]
        _, seen = played(ws, 1)
        assert states(seen) == ["speaking", "listening"]
        ws.send_json({"type": "end"})
        until(ws, "ended")


def test_leftover_words_while_the_agent_talks_are_not_a_turn(api, care_id):  # noqa: F811
    with api.websocket_connect("/ws/voice") as ws:
        ws.send_json({"type": "start", "agent_id": care_id, "channel": "voice", "demo": True})
        until(ws, "audio_end", turn=0)
        ws.send_json({"type": "playback", "turn": 0, "event": "started"})
        until(ws, "state", state="speaking")
        ws.send_json({"type": "stt", "kind": "final", "text": "this is Aura from Nivara Commerce"})  # the agent, heard by the microphone
        ws.send_json({"type": "playback", "turn": 0, "event": "ended"})
        _, seen = until(ws, "state", state="listening")
        assert not [e for e in seen if e["type"] in ("transcript", "partial", "interrupted")]
        ws.send_json({"type": "end"})


def hear(kind, text):
    FakeStt.instances[-1].queue.put_nowait(SttEvent(kind, text))


@pytest.mark.parametrize("sounds,stops", [
    ([], False),  # a cough, a door, a fan
    ([("partial", "haan"), ("final", "Haan, achha.")], False),  # listening along
    ([("partial", "the")], False),  # one stray word from a noisy room
    ([("partial", "ruko")], True), ([("partial", "but what about")], True), ([("final", "Tomorrow.")], True)])
def test_only_words_that_ask_for_the_floor_stop_the_agent(speech, api, agent_id, sounds, stops):  # noqa: F811
    """Seen on a real call: background sound cut off three replies in a row."""
    with api.websocket_connect("/ws/voice") as ws:
        start(ws, agent_id)
        ws.send_json({"type": "user_text", "text": "hello"})
        until(ws, "audio", turn=1)
        ws.send_json({"type": "playback", "turn": 1, "event": "started", "audible_ms": 500})
        ws.send_json({"type": "hold", "turn": 1, "played_ms": 100, "detect_ms": 96})
        ws.send_json({"type": "ping"})
        until(ws, "pong")
        for kind, text in sounds:
            hear(kind, text)
        if stops:
            assert until(ws, "interrupted")[0]["turn"] == 1
        else:
            ws.send_json({"type": "carry_on", "turn": 1})
            _, seen = until(ws, "turn_done", turn=1)
            ws.send_json({"type": "playback", "turn": 1, "event": "ended"})
            _, more = until(ws, "state", state="listening")
            assert not [e for e in seen + more if e["type"] in ("interrupted", "partial") or (e["type"] == "transcript" and e["role"] == "customer")]
        ws.send_json({"type": "end"})


def test_a_short_word_recognized_late_still_stops_the_agent(speech, api, agent_id):  # noqa: F811
    with api.websocket_connect("/ws/voice") as ws:
        start(ws, agent_id)
        ws.send_json({"type": "user_text", "text": "hello"})
        until(ws, "audio", turn=1)
        ws.send_json({"type": "playback", "turn": 1, "event": "started", "audible_ms": 500})
        ws.send_json({"type": "hold", "turn": 1, "played_ms": 100, "detect_ms": 96})
        ws.send_json({"type": "carry_on", "turn": 1})
        ws.send_json({"type": "ping"})
        until(ws, "pong")
        hear("final", "Ruko ruko.")
        until(ws, "interrupted")
        assert until(ws, "transcript", role="customer")[0]["text"] == "Ruko ruko."
        ws.send_json({"type": "end"})


@pytest.mark.parametrize("text,final,answering,floor", [
    ("haan", True, False, False), ("okay achha", True, False, False), ("haan", True, True, True), ("nahi", False, False, True), ("wait", False, False, True),
    ("my order", False, False, True), ("order", False, False, False), ("order", True, False, True), ("हाँ जी", True, False, False), ("रुको", False, False, True)])
def test_who_takes_the_floor(text, final, answering, floor):
    assert nlu.takes_the_floor(text, final, answering) is floor


async def test_a_noisy_room_does_not_keep_the_agent_waiting():
    """Seen on a real call: the detector heard “speech” for 22 seconds around two sentences."""
    x = Taker()
    x.t.speech_start()  # and it never ends
    x.t.on_partial("where is my")
    x.t.on_final("where is my order?")
    await asyncio.sleep(0.08)
    assert not x.turns  # they may be going on
    await asyncio.sleep(0.12)
    x.t.on_final("")
    await asyncio.sleep(0.03)
    assert [t for t, _ in x.turns] == ["where is my order?"]


def test_barge_in_twenty_times(speech, api, agent_id):  # noqa: F811
    """D. Every interruption stops that reply, keeps the new words, and answers them once."""
    with api.websocket_connect("/ws/voice") as ws:
        start(ws, agent_id)
        ws.send_json({"type": "user_text", "text": "hello"})
        for turn in range(1, 21):
            until(ws, "audio", turn=turn)
            ws.send_json({"type": "playback", "turn": turn, "event": "started", "audible_ms": 500})
            until(ws, "state", state="speaking")
            ws.send_json({"type": "barge_in", "turn": turn - 1, "played_ms": 5})  # late news about the previous reply: ignored
            ws.send_json({"type": "speech_end", "silence_ms": 0})
            ws.send_json({"type": "hold", "turn": turn, "played_ms": 100, "detect_ms": 96})
            ws.send_json({"type": "ping"})
            until(ws, "pong")
            hear("partial", "question number")
            cut, _ = until(ws, "interrupted")
            assert cut["turn"] == turn and cut["reason"] == "customer_spoke"
            ws.send_json({"type": "speech_end", "silence_ms": 600})
            hear("final", f"question number {turn} please?")
            said, seen = until(ws, "transcript", role="customer")
            assert said["turn"] == turn + 1 and str(turn) in said["text"]
            assert not [e for e in seen if e["type"] in ("audio", "delta") and e["turn"] <= turn]
        ws.send_json({"type": "end"})
        cid = until(ws, "ended")[0]["conversation_id"]
    c = api.get(f"/api/conversations/{cid}").json()
    turns = [m["turn"] for m in c["messages"] if m["role"] == "customer"]
    assert turns == sorted(set(turns)) and len(turns) == 21
    assert sum(t["interrupted"] for t in c["turns"]) >= 20 and c["turns"][1]["barge_in_ms"] == 96




# ---- Moss is the only engine unless the demo is chosen
def test_without_moss_the_call_says_so(api, agent_id):  # noqa: F811
    """I. No key: a clear error, no rules engine behind the customer's back."""
    with api.websocket_connect("/ws/voice") as ws:
        ws.send_json({"type": "start", "agent_id": agent_id, "channel": "voice"})
        e, seen = until(ws, "error")
        assert e["code"] == "moss_not_configured" and not e["recoverable"] and len(seen) == 1
    assert api.get("/api/integrations").json()["moss"]["state"] == "not_configured"


@pytest.mark.parametrize("failure,code,words", [
    (httpx.Response(401, json={"error": {"type": "authentication_error"}}), "authentication_error", "rejected"),
    (httpx.ConnectError("down"), "connection_error", "reach"), (httpx.ReadTimeout("slow"), "timeout", "in time")])
def test_moss_failing_mid_call_is_visible_and_retryable(api, agent_id, monkeypatch, failure, code, words):  # noqa: F811
    from app.services import moss_client
    moss = FakeMoss(*[failure] * 3, text_reply("Sure, tell me more."))
    if code == "authentication_error":
        moss.script = [failure, text_reply("Sure, tell me more.")]
    monkeypatch.setattr(orchestrator, "get_moss", lambda: moss.client)
    monkeypatch.setattr(moss_client, "_client", moss.client)
    with api.websocket_connect("/ws/voice") as ws:
        start(ws, agent_id, demo=False)
        ws.send_json({"type": "user_text", "text": "hello there"})
        e, seen = until(ws, "error")
        assert e["code"] == code and words in e["message"] and e["service"] == "moss" and e["retry_text"] == "hello there"
        assert not [x for x in seen if x["type"] in ("delta", "speak")]  # no invented answer
        until(ws, "state", state="listening")
        assert moss_client.moss_status()["state"] == "error"
        ws.send_json({"type": "user_text", "text": e["retry_text"]})
        _, seen = until(ws, "turn_done", turn=2)
        assert "".join(x["text"] for x in seen if x["type"] == "delta") == "Sure, tell me more." and moss_client.moss_status()["state"] == "connected"
        ws.send_json({"type": "end"})


def test_ending_a_call_leaves_nothing_running(speech, api, agent_id):  # noqa: F811
    """J. No session, timer or task survives."""
    from app.services.voice_session import SESSIONS
    with api.websocket_connect("/ws/voice") as ws:
        cid = start(ws, agent_id)["conversation_id"]
        session = SESSIONS[cid]
        ws.send_json({"type": "user_text", "text": "hello"})
        until(ws, "audio", turn=1)
        ws.send_json({"type": "end"})
        _, seen = until(ws, "ended")
        assert states(seen)[-1] == "completed"
    assert cid not in SESSIONS and session.stt is None and session.turn_task.done() and session.stt_task.done() and session.turns.timer is None
    assert session.settle is None or session.settle.cancelled()


async def test_small_talk_never_opens_a_ticket(care_id):
    o = orchestrator.Orchestrator(care_id, demo=True)
    o.greet()
    for _ in range(4):
        events = [e async for e in o.run_turn("Hey Hi how are you")]
        assert not [e for e in events if e["type"] == "tool"] and "doing well" in o.text


def test_a_new_key_works_without_a_restart(api, monkeypatch):  # noqa: F811
    assert api.post("/api/integrations/reload").json()["moss"]["state"] == "not_configured"
    monkeypatch.setenv("MOSS_PROJECT_ID", "p")
    monkeypatch.setenv("MOSS_PROJECT_KEY", "very-secret")
    monkeypatch.setenv("MOSS_BASE_URL", "http://127.0.0.1:9/v1")  # nothing listens there
    r = api.post("/api/integrations/reload")
    assert r.json()["moss"]["state"] == "error" and "very-secret" not in r.text


def test_browser_uses_the_same_state_table():
    from pathlib import Path
    ts = (Path(__file__).parents[2] / "frontend/src/lib/callState.ts").read_text()
    table = json.loads(re.sub(r",(\s*})", r"\1", re.sub(r"(\w+):", r'"\1":', ts.split("ALLOWED")[1].split("= ", 1)[1].split("\n}")[0] + "\n}").replace("'", '"')))
    assert {k: set(v) for k, v in table.items()} == ALLOWED
