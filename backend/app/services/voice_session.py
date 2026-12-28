"""Real-time voice session: binds a WebSocket to speech providers and an Orchestrator.

The server owns the conversation state (call_state.py) and decides when a turn is complete (turn_taking.py). The client
reports what happened to its microphone and speakers; it never sets the state itself.

Client -> server
  binary            PCM s16le 16 kHz mono microphone audio (server speech-to-text only). Silent while only the agent talks.
  start             {agent_id, workflow_id?, channel, consent, demo?, browser_stt?, resume?: {id, token}, access_token?}
  speech_start                             the voice detector heard the customer begin
  speech_end        {silence_ms}           ... and stop. The turn is not over yet: a pause may follow
  hold              {turn, played_ms, detect_ms}   a voice-like sound over the agent: playback is paused, is somebody speaking?
  carry_on          {turn}                 nobody did, playback goes on
  barge_in          {turn, played_ms? | heard_text?}   the Stop button, or typing over the agent
  stt               {kind: "partial" | "final", text}   the browser's recognizer, when it is the one in use
  user_text         {text}                 typed
  playback          {turn, event: "started" | "ended", audible_ms?}
  diag              {event, ...numbers}    logged for troubleshooting, never interpreted
  end | ping
Server -> client
  binary            uint32 LE turn number, then PCM s16le 24 kHz
  state             {state, seq, session, turn, reason}
  ready partial transcript delta speak audio_end stt_finalize providers tool_start tool position model metric
  interrupted turn_done error ended pong
"""
import asyncio
import json
import logging
import re
import secrets
import struct
import time
from collections import deque
from contextlib import aclosing

from fastapi import WebSocket, WebSocketDisconnect
from websockets.exceptions import ConnectionClosed

from ..config import get_settings
from ..providers.base import STT_RATE, TTS_RATE, SpeechError
from ..providers.stt import BrowserStt, create_stt
from ..providers.tts import SentenceChunker, create_tts
from . import nlu
from .call_state import CallState
from .events import EngineError
from .orchestrator import Orchestrator
from .speakable import speakable
from .turn_taking import TurnTaker, TurnTiming

log = logging.getLogger("aura.voice")
SESSIONS: dict[str, "VoiceSession"] = {}
RESUME_GRACE_S = 45
LATE_WORDS_S = 1.5  # a recognizer may report a short “ruko” after the agent has already carried on
SHOW_INTERRUPTED_S = 0.9  # after the Stop button nobody is talking, so the state returns to listening by itself
_background: set[asyncio.Task] = set()


def in_background(coro):
    """For clean-up that a waiting customer must not pay for, such as a closing handshake."""
    task = asyncio.create_task(coro)
    _background.add(task)
    task.add_done_callback(_background.discard)
    return task


class Speaker:
    """The voice of one reply: opens the provider, sends sentences in order, forwards audio as it arrives."""

    def __init__(self, session: "VoiceSession", turn: int, clock: dict):
        self.s, self.turn, self.clock = session, turn, clock
        self.tts = self.pump = None
        # Connect while Moss is still thinking, so the handshake costs nothing.
        self.opening = asyncio.create_task(session._open_tts()) if session.tts_name != "browser" else None

    async def say(self, sentence: str):
        s = self.s
        s.spoken.append(sentence)
        s.playing_turn = self.turn
        spoken = speakable(sentence, s.orch.runtime.s.language)
        if "first_sentence" not in self.clock and s.voice:
            self.clock["first_sentence"] = time.monotonic()
            s.orch.event("tts_started", s.tts_name)
        while s.tts_name != "browser":
            try:
                if self.pump and self.pump.done():
                    self.pump.result()  # raises what stopped the audio
                    raise SpeechError("The voice provider disconnected.")
                if not self.pump:
                    self.tts = await (self.opening or s._open_tts())
                    self.pump = asyncio.create_task(self._forward(self.tts))
                return await self.tts.send(spoken)
            except (SpeechError, ConnectionClosed, OSError) as e:
                # Losing the voice must not lose the reply: this sentence goes to the next voice in line.
                self.close()
                self.tts = self.pump = self.opening = None
                await s._tts_down(e)
        await s.send("speak", text=spoken, turn=self.turn, language=s.orch.runtime.s.language)

    async def _forward(self, tts):
        s = self.s
        async with aclosing(tts.audio()) as chunks:
            async for pcm in chunks:
                if "first_audio" not in self.clock:
                    self.clock["first_audio"] = time.monotonic()
                    s.orch.event("audio_received", "First chunk from the voice provider", turn=self.turn)
                s.audio_ms += len(pcm) / 2 / TTS_RATE * 1000
                await s._raw(lambda ws: ws.send_bytes(struct.pack("<I", self.turn) + pcm))

    async def finish(self):
        if self.pump:
            await self.tts.finish()
            await self.pump

    def close(self):
        if self.pump:
            self.pump.cancel()
        opening, tts = self.opening, self.tts

        async def close():
            t = tts
            if not t and opening:
                try:
                    t = await opening
                except (SpeechError, ConnectionClosed, OSError):
                    return
            if t:
                await t.close()
        if tts or opening:
            in_background(close())


class VoiceSession:
    def __init__(self, orch: Orchestrator, stt: str, tts: str):
        self.orch, self.stt_name, self.tts_name = orch, stt, tts
        self.voice = orch.channel == "voice"
        self.token = secrets.token_urlsafe(18)
        self.ws: WebSocket | None = None
        self.lock = asyncio.Lock()
        self.floor = asyncio.Lock()  # one change of speaker at a time
        self.state = CallState(orch.id)
        s = get_settings()
        self.turns = TurnTaker(self._turn_ready, self._heard_nothing, self._finalize,
                               TurnTiming(complete_ms=s.turn_silence_ms, unsure_ms=s.turn_silence_unsure_ms, incomplete_ms=s.turn_silence_unfinished_ms))
        self.stt = None
        self.stt_task: asyncio.Task | None = None
        self.turn_task: asyncio.Task | None = None
        self.expiry: asyncio.Task | None = None
        self.stopping: asyncio.Task | None = None
        self.settle: asyncio.TimerHandle | None = None
        self.playing_turn: int | None = None  # audio for this turn is (or will be) playing on the client
        self.generated = False
        self.held: dict | None = None  # {"turn", "played", "detect", "released"}: the agent is paused, waiting for words
        self.spoken: list[str] = []
        self.audio_ms = 0.0
        self.recent: deque[float] = deque()
        self.started = time.monotonic()
        self.greeting = ""

    # ---- transport --------------------------------------------------------
    async def send(self, type_: str, **data):
        await self._raw(lambda ws: ws.send_json({"type": type_, **data}))

    async def _raw(self, fn):
        async with self.lock:
            if self.ws:
                try:
                    await fn(self.ws)
                except (RuntimeError, WebSocketDisconnect):
                    self.ws = None  # the receive loop handles the disconnect

    async def move(self, state: str, reason: str, turn: int | None = None):
        if ev := self.state.to(state, self.orch.turn if turn is None else turn, reason):
            await self.send("state", **ev)

    # ---- speech to text ---------------------------------------------------
    def _browser_stt(self):
        return BrowserStt(lambda: self.send("stt_finalize"))

    async def start_stt(self):
        if not self.voice:
            return
        try:
            self.stt = self._browser_stt() if self.stt_name == "browser" else create_stt(get_settings(), self.terms())
            await self.stt.connect()
        except SpeechError as e:
            await self._stt_down(str(e))
        self.stt_task = asyncio.create_task(self._stt_loop())

    def terms(self) -> list[str]:
        """Words a recognizer would otherwise misspell."""
        return ["ORD", self.orch.agent["name"], self.orch.business][:50]

    async def _stt_down(self, reason: str):
        self.stt_name, self.stt = "browser", self._browser_stt()
        await self.send("error", code="stt_failed", message=f"{reason} Switched to browser speech recognition.", recoverable=True)
        await self.send("providers", stt=self.stt_name, tts=self.tts_name)

    async def _stt_loop(self):
        failures = 0
        while not self.orch.ended:
            async for ev in self.stt.events():
                failures = 0
                if ev.kind == "error":
                    await self.send("error", code="stt_error", message=ev.text, recoverable=True)
                elif self.state.is_("speaking", "generating", "connecting") and not await self._words_over_agent(ev):
                    # Spoken over the agent, but not to stop it, or a leftover from before.
                    log.info("ignored transcript session=%s state=%s kind=%s chars=%d", self.orch.id, self.state.state, ev.kind, len(ev.text))
                elif ev.kind == "partial":
                    self.turns.on_partial(ev.text)
                    await self.send("partial", text=self.turns.text, language=ev.language)
                else:
                    self.turns.on_final(ev.text)
                    if self.turns.text:
                        await self.send("partial", text=self.turns.text, language=ev.language)
            if self.orch.ended or self.stt_name == "browser":
                return
            failures += 1
            await asyncio.sleep(0.3 * 2**failures)
            try:
                if failures > 3:
                    raise SpeechError("Speech recognition disconnected.")
                self.stt = create_stt(get_settings(), self.terms())
                await self.stt.connect()
            except SpeechError as e:
                log.warning("stt reconnect failed: %s", e)
                await self._stt_down(str(e))

    def _finalize(self):
        async def ask():
            try:
                await self.stt.finalize()
            except (ConnectionClosed, OSError, AttributeError):
                pass  # the STT loop is already reconnecting
        if self.stt:
            in_background(ask())

    def _heard_nothing(self):
        in_background(self.move("listening", "no_words"))

    def _turn_ready(self, text: str, info: dict):
        in_background(self.on_user_text(text, info))

    # ---- turns ------------------------------------------------------------
    async def on_user_text(self, text: str, heard: dict | None = None):
        """One finished utterance, spoken (`heard` holds its timing) or typed."""
        text = " ".join(str(text).split())[:1000]
        if not text or self.orch.ended:
            return
        async with self.floor:
            now = time.monotonic()
            while self.recent and now - self.recent[0] > 60:
                self.recent.popleft()
            if len(self.recent) >= get_settings().max_turns_per_minute:
                await self.send("error", code="rate_limited", message="Too many messages in a minute. Pause for a moment.", recoverable=True)
                return await self.move("listening", "rate_limited")
            self.recent.append(now)
            self.turns.reset()
            self.held = None
            await self._interrupt("new_message")
            turn = self.orch.turn + 1
            timing = {}
            if heard:
                timing["endpoint_ms"] = (now - heard["ended_at"]) * 1000
                if heard["final_at"]:
                    timing["stt_final_ms"] = max(0.0, (heard["final_at"] - heard["ended_at"]) * 1000)
                self.orch.event("customer_spoke", "Stopped speaking" + (f", after {heard['pauses']} pause{'s'[:heard['pauses'] > 1]}" if heard["pauses"] else ""),
                                ago_ms=timing["endpoint_ms"], turn=turn)
                self.orch.event("stt_completed", self.stt_name, ago_ms=(now - (heard["final_at"] or now)) * 1000, turn=turn)
                self.orch.event("turn_accepted", f"{timing['endpoint_ms']:.0f} ms after the last word", turn=turn)
            else:
                self.orch.event("customer_typed", turn=turn)
            await self.send("transcript", role="customer", text=text, turn=turn)
            await self.move("generating", "turn_accepted", turn)
            self.turn_task = asyncio.create_task(self._turn(text, timing))

    async def _tts_down(self, e: Exception):
        log.warning("tts failed provider=%s: %s", self.tts_name, e)
        failed, local = self.tts_name, get_settings().local_tts
        self.tts_name = local if failed != local else "browser"
        reason = str(e) if isinstance(e, SpeechError) else "The voice provider disconnected."
        await self.send("error", code="tts_failed", message=f"{reason} Switched to the {'macOS voice' if self.tts_name == 'macos' else 'browser voice'}.", recoverable=True)
        await self.send("providers", stt=self.stt_name, tts=self.tts_name)

    async def _open_tts(self):
        s = get_settings()
        tts = create_tts(s if s.active_tts == self.tts_name else s.model_copy(update={"tts_provider": self.tts_name}), self.orch.agent["config"], self.orch.runtime.s.language)
        await tts.connect()
        return tts

    async def _reply_sent(self, turn: int):
        """All audio is on its way. The client says when it has been heard."""
        await self.send("audio_end", turn=turn)
        if not self.voice or not self.spoken:
            self.playing_turn = None
            return await self.move("listening", "reply_done", turn)
        # If the client never reports the end (a sleeping tab, a broken voice), the call must not stay stuck.
        limit = self.audio_ms / 1000 + 10 if self.audio_ms else len(" ".join(self.spoken)) * 0.13 + 12
        self._later(limit, lambda: self.playing_turn == turn, "playback_not_reported", turn)

    def _later(self, seconds: float, still, reason: str, turn: int):
        if self.settle:
            self.settle.cancel()

        def check():
            if still():
                self.playing_turn = None
                in_background(self.move("listening", reason, turn))
        self.settle = asyncio.get_running_loop().call_later(seconds, check)

    async def _turn(self, text: str, timing: dict):
        started = time.monotonic()
        clock: dict[str, float] = {}
        self.generated, self.spoken, self.audio_ms = False, [], 0.0
        turn = self.orch.turn + 1
        chunker = SentenceChunker()
        speaker = Speaker(self, turn, clock)

        async def say(sentences: list[str]):
            for sentence in sentences:
                await speaker.say(sentence)
                if not self.voice:
                    await self.move("speaking", "text_shown", turn)

        async def failed(code: str, message: str, retry_after=None, service=""):
            self.orch.failed_turns += 1
            await self.send("error", code=code, message=message, retry_after=retry_after, recoverable=True, retry_text=text, service=service)
            await self._reply_sent(turn)

        try:
            async with aclosing(self.orch.run_turn(text)) as events:
                async for ev in events:
                    kind = ev.pop("type")
                    if kind == "delta":
                        clock.setdefault("first_text", time.monotonic())
                        await self.send("delta", text=ev["text"], turn=turn)
                        await say(chunker.push(ev["text"]))
                    else:
                        if kind == "tool_start":
                            await say(chunker.flush())  # "let me check" is spoken while the tool runs
                        await self.send(kind, turn=turn, **ev)
            await say(chunker.flush())
            self.generated = True
            try:
                await speaker.finish()
            except (SpeechError, ConnectionClosed) as e:  # the audio died after the text was complete; the text is on screen
                await self._tts_down(e)
            await self._reply_sent(turn)
        except asyncio.CancelledError:
            self.orch.save_metric(turn, interrupted=True, **timing)
            raise
        except EngineError as e:
            log.warning("turn failed session=%s turn=%d code=%s", self.orch.id, turn, e.code)
            await failed(e.code, e.message, e.retry_after, "moss")
        except Exception:
            log.exception("turn failed")
            await failed("internal", "Something went wrong on our side. Please try again.")
        finally:
            speaker.close()
        metric = {
            **timing,
            "first_text_ms": (clock["first_text"] - started) * 1000 if "first_text" in clock else None,
            "tts_first_audio_ms": (clock["first_audio"] - clock["first_sentence"]) * 1000 if "first_audio" in clock else None,
            "total_ms": (time.monotonic() - started) * 1000,
        }
        self.orch.save_metric(turn, **metric)
        self.orch.flush_events()
        await self.send("metric", turn=turn, **metric)
        await self.send("turn_done", turn=turn)

    async def _interrupt(self, reason: str, played_ms: float | None = None, heard_text: str | None = None, detect_ms: float | None = None) -> bool:
        """Stop generation and speech for the current turn, and record what the customer really heard."""
        running = bool(self.turn_task and not self.turn_task.done())
        if not running and self.playing_turn is None:
            return False
        began = time.monotonic()
        turn, finished = self.playing_turn if self.playing_turn is not None else self.orch.turn, self.generated or not running
        if running:
            self.turn_task.cancel()
            await asyncio.gather(self.turn_task, return_exceptions=True)
        said = " ".join(self.spoken)
        if heard_text is not None:
            heard = heard_text[:2000]
        elif played_ms and self.audio_ms:
            # Speech runs at a near constant rate, so the played share of audio maps to a share of the text.
            heard = said[: int(len(said) * min(1.0, played_ms / self.audio_ms))].rsplit(" ", 1)[0]
        else:
            heard = ""
        self.playing_turn = None
        self.orch.interrupt(heard, finished)
        if turn:
            self.orch.save_metric(turn, interrupted=True, **({"barge_in_ms": detect_ms} if detect_ms else {}))
        self.orch.event("interrupted", ("Speech and generation stopped" if running else "Playback stopped") + (f", {detect_ms:.0f} ms after the customer began" if detect_ms else ""), turn=turn)
        self.orch.flush_events()
        log.info("interrupted session=%s turn=%s reason=%s generating=%s played_ms=%s detect_ms=%s cancel_ms=%.0f", self.orch.id, turn, reason, running,
                 played_ms and round(played_ms), detect_ms and round(detect_ms), (time.monotonic() - began) * 1000)
        await self.send("interrupted", turn=turn, heard=heard, barge_in_ms=detect_ms, reason=reason)
        await self.move("interrupted", reason, turn)
        return True

    async def _words_over_agent(self, ev) -> bool:
        """The agent is paused because of a sound. Words that ask for the floor stop it; anything else lets it carry on."""
        h = self.held
        if not h or (h["released"] and time.monotonic() - h["released"] > LATE_WORDS_S):
            self.held = None
            return False
        if not nlu.takes_the_floor(ev.text, ev.kind == "final", bool(self.orch.runtime.s.staged)):
            return False
        async with self.floor:
            self.held = None
            played = h["played"] + ((time.monotonic() - h["released"]) * 1000 if h["released"] else 0)
            if not await self._interrupt("customer_spoke", played, None, h["detect"]):
                return False
            self.turns.reset()
            if not h["released"]:
                self.turns.speech_start()  # the voice detector will report the end
        return True

    async def _hold(self, m: dict):
        turn = self.playing_turn if self.playing_turn is not None else self.orch.turn
        if int(m.get("turn", turn)) >= turn and (self.playing_turn is not None or (self.turn_task and not self.turn_task.done())):
            self.held = {"turn": turn, "played": float(m.get("played_ms") or 0), "detect": min(float(m.get("detect_ms") or 0), 10000.0) or None, "released": 0.0}

    async def _barge_in(self, m: dict):
        turn, now = m.get("turn"), self.playing_turn if self.playing_turn is not None else self.orch.turn
        async with self.floor:
            if turn is not None and int(turn) < now:
                return log.info("stale barge_in session=%s for=%s current=%s", self.orch.id, turn, now)  # that reply is already gone
            self.held = None
            played = m.get("played_ms")
            if await self._interrupt("stop_button", float(played) if played is not None else None, m.get("heard_text")):
                self._later(SHOW_INTERRUPTED_S, lambda: self.state == "interrupted", "ready_again", now)

    async def _greet(self):
        self.greeting = self.orch.greet()
        self.generated, self.spoken, self.audio_ms = True, [], 0.0
        await self.send("transcript", role="agent", text=self.greeting, turn=0)
        await self.send("position", turn=0, **self.orch.position())
        self.orch.text = self.greeting
        speaker = Speaker(self, 0, {})
        try:
            await speaker.say(self.greeting)
            try:
                await speaker.finish()
            except (SpeechError, ConnectionClosed) as e:
                await self._tts_down(e)
        finally:
            speaker.close()
        await self._reply_sent(0)

    # ---- lifecycle --------------------------------------------------------
    async def run(self, ws: WebSocket, resumed: bool):
        self.ws = ws
        if self.expiry:
            self.expiry.cancel()
            self.expiry = None
            await self.stopping
        await self.send("ready", conversation_id=self.orch.id, token=self.token, engine=self.orch.engine.name, model=self.orch.engine.model,
                        stt=self.stt_name, tts=self.tts_name, agent=self.orch.agent["name"], resumed=resumed, stt_rate=STT_RATE, tts_rate=TTS_RATE, seq=self.state.seq)
        await self.send("position", turn=self.orch.turn, **self.orch.position())
        await self.start_stt()
        if resumed:
            await self.move("listening", "reconnected")
        else:
            self.turn_task = asyncio.create_task(self._greet())
        limit = get_settings().max_session_minutes * 60
        try:
            while True:
                if time.monotonic() - self.started > limit:
                    await self.send("error", code="session_limit", message="This test session reached its time limit.", recoverable=False)
                    return await self.finish("time_limit")
                m = await ws.receive()
                if m["type"] == "websocket.disconnect":
                    raise WebSocketDisconnect(m.get("code", 1006))
                if (pcm := m.get("bytes")) is not None:
                    if self.stt and len(pcm) <= 64000 and len(pcm) % 2 == 0:
                        try:
                            await self.stt.send(pcm)
                        except Exception:
                            pass  # the STT loop is already reconnecting
                    continue
                if await self._on_message(m.get("text") or ""):
                    return
        except WebSocketDisconnect:
            self.ws = None
            self.state.to("reconnecting", self.orch.turn, "socket_closed")
            # Both run on their own: the server may cancel this handler as soon as the socket is gone.
            self.stopping = in_background(self._stop_io())
            self.expiry = in_background(self._expire())

    async def _on_message(self, raw: str) -> bool:
        try:
            m = json.loads(raw) if len(raw) < 16000 else {}
            kind = m.get("type") if isinstance(m, dict) else None
            if kind == "stt":
                if isinstance(self.stt, BrowserStt):
                    self.stt.push(m.get("kind"), str(m.get("text", ""))[:1000])
            elif kind == "speech_start":
                if not self.state.is_("generating", "speaking"):  # then the client is about to pause the agent and send “hold”
                    self.turns.speech_start()
                    await self.move("speech_detected", "voice_detected")
            elif kind == "speech_end":
                self.turns.speech_end(min(max(float(m.get("silence_ms", 0)), 0), 5000))
                if self.state.is_("speech_detected", "interrupted"):
                    await self.move("processing", "silence")
            elif kind == "hold":
                await self._hold(m)
            elif kind == "carry_on":
                if self.held:
                    self.held["released"] = time.monotonic()
            elif kind == "barge_in":
                await self._barge_in(m)
            elif kind == "user_text":
                await self.on_user_text(m.get("text", ""))
            elif kind == "playback":
                await self._playback(int(m.get("turn", 0)), m.get("event"), m.get("audible_ms"))
            elif kind == "diag":
                facts = " ".join(f"{k}={round(v, 3) if isinstance(v, float) else v}" for k, v in list(m.items())[:14] if k not in ("type", "event") and isinstance(v, (int, float, bool)) and re.fullmatch(r"\w{1,24}", k))
                log.info("client session=%s event=%s %s", self.orch.id, re.sub(r"\W", "", str(m.get("event", "")))[:32], facts)
            elif kind == "end":
                await self.finish("customer_ended")
                return True
            elif kind == "ping":
                await self.send("pong")
        except (ValueError, TypeError, KeyError):
            await self.send("error", code="bad_message", message="The server could not read that message.", recoverable=True)
        return False

    async def _playback(self, turn: int, event: str | None, audible_ms):
        if not self.voice or turn != self.playing_turn:
            return  # about a reply that is already gone
        if event == "started":
            self.orch.event("audio_played", "Playback started in the browser", turn=turn)
            await self.move("speaking", "audio_started", turn)
            if turn and audible_ms is not None and 0 < (audible := float(audible_ms)) < 60000:
                self.orch.save_metric(turn, audible_ms=audible)
                await self.send("metric", turn=turn, audible_ms=audible)
        elif event == "ended":
            self.playing_turn = None
            self.orch.flush_events()
            await self.move("listening", "audio_ended", turn)

    async def _stop_io(self):
        self.turns.reset()
        if self.settle:
            self.settle.cancel()
        for task in (self.turn_task, self.stt_task):
            if task and not task.done():
                task.cancel()
                await asyncio.gather(task, return_exceptions=True)
        if self.stt:
            try:
                await asyncio.wait_for(self.stt.close(), 2)
            except Exception:
                pass
            self.stt = None
        self.playing_turn = None

    async def _expire(self):
        await asyncio.sleep(RESUME_GRACE_S)
        self.state.to("completed", self.orch.turn, "not_resumed")
        self._close()

    def _close(self):
        SESSIONS.pop(self.orch.id, None)
        self.orch.finish(failed=self.orch.failed_turns > 0 and self.orch.failed_turns >= self.orch.turn)

    async def finish(self, reason: str):
        await self._stop_io()
        self._close()
        await self.move("completed", reason)
        await self.send("ended", conversation_id=self.orch.id if self.orch.turn else None)
