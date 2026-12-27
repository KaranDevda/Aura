"""Text-to-speech adapters: Sarvam Bulbul, Cartesia and ElevenLabs stream over the network. macOS renders locally."""
import asyncio
import base64
import json
import re
import subprocess
import tempfile
import time
import uuid
from pathlib import Path

import httpx
from websockets.exceptions import ConnectionClosed

from ..config import Settings
from .base import TTS_RATE, SpeechError, Voice, even, strip_wav, ws_connect

CARTESIA_VERSION = "2026-08-14"
# Bulbul v3 speakers. Sarvam's docs did not expose gender as text, so AURA does not state one.
SARVAM_SPEAKERS = ("shubh aditya ritu priya neha rahul pooja rohan simran kavya amit dev ishita shreya ratan varun manan sumit roopa kabir aayan "
                   "ashutosh advait anand tanya tarun sunny mani gokul vijay shruti suhani mohit kavitha rehan soham rupali").split()


def hindi_like(language: str) -> bool:
    return language in ("hi", "hinglish")


class SarvamTts:
    name = "sarvam"

    def __init__(self, s: Settings, voice: str, speed: float, language: str):
        self.key, self.model, self.ws = s.sarvam_api_key, s.sarvam_tts_model, None
        self.voice = voice if voice in SARVAM_SPEAKERS or not self.model.endswith("v3") else "priya"
        self.speed, self.language = min(max(speed, 0.5), 2.0), "hi-IN" if hindi_like(language) else "en-IN"

    async def connect(self):
        self.ws = await ws_connect(f"wss://api.sarvam.ai/text-to-speech/ws?model={self.model}&send_completion_event=true",
                                   {"Api-Subscription-Key": self.key}, "Sarvam")
        await self.ws.send(json.dumps({"type": "config", "data": {
            "language_code": self.language, "speaker": self.voice, "pace": self.speed, "speech_sample_rate": TTS_RATE,
            "output_audio_codec": "linear16", "enable_preprocessing": True, "min_buffer_size": 30}}))
        self.sent = self.completed = 0
        self.closing = False

    async def send(self, text: str):
        self.sent += 1
        await self.ws.send(json.dumps({"type": "text", "data": {"text": text[:2400]}}))
        await self.ws.send('{"type":"flush"}')  # speak each sentence now instead of waiting for more text

    async def finish(self):
        self.closing = True
        if self.completed >= self.sent:
            await self.ws.close()

    async def audio(self):
        carry = bytearray()
        try:
            async for raw in self.ws:
                m = json.loads(raw)
                if m["type"] == "audio":
                    if pcm := even(carry, strip_wav(base64.b64decode(m["data"]["audio"]))):
                        yield pcm
                elif m["type"] == "event" and m["data"].get("event_type") == "final":
                    self.completed += 1
                    if self.closing and self.completed >= self.sent:
                        return
                elif m["type"] == "error":
                    raise SpeechError(f"Sarvam speech failed: {m['data'].get('message', 'unknown error')}")
        except ConnectionClosed:
            pass

    async def close(self):
        if self.ws:
            await self.ws.close()


class CartesiaTts:
    name = "cartesia"

    def __init__(self, s: Settings, voice: str, speed: float, language: str):
        self.key, self.model, self.voice, self.ws = s.cartesia_api_key, s.cartesia_model, voice, None
        self.speed, self.language, self.context = min(max(speed, 0.6), 1.5), "hi" if hindi_like(language) else "en", uuid.uuid4().hex

    async def connect(self):
        if not self.voice:
            raise SpeechError("Choose a Cartesia voice in Agent Studio first.")
        self.ws = await ws_connect("wss://api.cartesia.ai/tts/websocket", {
            "Authorization": f"Bearer {self.key}", "X-API-Key": self.key, "Cartesia-Version": CARTESIA_VERSION}, "Cartesia")

    async def _send(self, text: str, more: bool):
        await self.ws.send(json.dumps({
            "model_id": self.model, "transcript": text, "voice": {"id": self.voice}, "language": self.language, "context_id": self.context,
            "output_format": {"container": "raw", "encoding": "pcm_s16le", "sample_rate": TTS_RATE}, "continue": more,
            "max_buffer_delay_ms": 0, "generation_config": {"speed": self.speed}}))

    async def send(self, text: str):
        await self._send(text + " ", True)

    async def finish(self):
        await self._send("", False)

    async def audio(self):
        carry = bytearray()
        try:
            async for raw in self.ws:
                m = json.loads(raw)
                if m["type"] == "chunk":
                    if pcm := even(carry, base64.b64decode(m["data"])):
                        yield pcm
                elif m["type"] == "done":
                    return
                elif m["type"] == "error":
                    raise SpeechError(f"Cartesia speech failed: {m.get('message') or m.get('title')}")
        except ConnectionClosed:
            pass

    async def close(self):
        if self.ws:
            try:
                await self.ws.send(json.dumps({"context_id": self.context, "cancel": True}))
            except ConnectionClosed:
                pass
            await self.ws.close()


_eleven: httpx.AsyncClient | None = None


def eleven_http() -> httpx.AsyncClient:
    global _eleven
    if _eleven is None:
        _eleven = httpx.AsyncClient(base_url="https://api.elevenlabs.io", timeout=httpx.Timeout(15, connect=5))
    return _eleven


class ElevenLabsTts:
    name = "elevenlabs"

    def __init__(self, s: Settings, voice: str, speed: float, language: str):
        self.key, self.model, self.voice = s.elevenlabs_api_key, s.elevenlabs_model, voice
        self.speed, self.language = min(max(speed, 0.7), 1.2), "hi" if hindi_like(language) else "en"
        self.queue: asyncio.Queue[str | None] = asyncio.Queue()

    async def connect(self):
        if not self.voice:
            raise SpeechError("Choose an ElevenLabs voice in Agent Studio first.")

    async def send(self, text: str):
        await self.queue.put(text)

    async def finish(self):
        await self.queue.put(None)

    async def audio(self):
        previous = ""
        while (text := await self.queue.get()) is not None:
            carry = bytearray()
            body = {"text": text, "model_id": self.model, "language_code": self.language, "voice_settings": {"speed": self.speed},
                    "apply_text_normalization": "auto", **({"previous_text": previous} if previous else {})}
            try:
                async with eleven_http().stream("POST", f"/v1/text-to-speech/{self.voice}/stream", params={"output_format": f"pcm_{TTS_RATE}"},
                                                headers={"xi-api-key": self.key}, json=body) as r:
                    if r.status_code != 200:
                        raise SpeechError("ElevenLabs rejected the API key." if r.status_code == 401 else f"ElevenLabs speech failed (HTTP {r.status_code}).")
                    async for data in r.aiter_bytes():
                        if pcm := even(carry, data):
                            yield pcm
            except httpx.HTTPError as e:
                raise SpeechError("Could not reach ElevenLabs.") from e
            previous = text

    async def close(self):
        await self.queue.put(None)


_mac_voices: list[Voice] | None = None


def mac_voices() -> list[Voice]:
    """The Indian voices installed on this Mac. Downloaded “Enhanced” or “Premium” versions come first."""
    global _mac_voices
    if _mac_voices is None:
        out = subprocess.run(["say", "-v", "?"], capture_output=True, text=True, timeout=5).stdout
        found = [Voice(m[1].strip(), m[1].strip(), m[2].replace("_", "-"), "", "macOS voice, rendered on this computer")
                 for m in re.finditer(r"^(.+?)\s+((?:hi|en)_IN)\s+#", out, re.M)]
        _mac_voices = sorted(found, key=lambda v: not re.search(r"premium|enhanced|siri", v.id, re.I))
    return _mac_voices


class MacTts:
    """macOS speech, rendered sentence by sentence. Runs locally: no key, no network."""
    name = "macos"

    def __init__(self, s: Settings, voice: str, speed: float, language: str):
        self.voice, self.rate = voice, str(round(175 * min(max(speed, 0.6), 1.5)))
        self.queue: asyncio.Queue[str | None] = asyncio.Queue()
        self.process: asyncio.subprocess.Process | None = None

    def pick(self, text: str) -> str:
        """A voice can only read its own script, so each sentence gets one that can."""
        lang = "hi-IN" if re.search(r"[\u0900-\u097F]", text) else "en-IN"
        able = [v.id for v in mac_voices() if v.language == lang]
        return self.voice if self.voice in able else able[0] if able else ""

    async def connect(self):
        if not mac_voices():
            raise SpeechError("No Indian voice is installed on this Mac.")

    async def send(self, text: str):
        await self.queue.put(text)

    async def finish(self):
        await self.queue.put(None)

    async def audio(self):
        while (text := await self.queue.get()) is not None:
            with tempfile.TemporaryDirectory() as d:
                out = Path(d) / "speech.wav"
                voice = self.pick(text)
                # The text goes through stdin, never the command line.
                self.process = await asyncio.create_subprocess_exec(
                    "say", *(("-v", voice) if voice else ()), "-r", self.rate, "-o", str(out), f"--data-format=LEI16@{TTS_RATE}", "-f", "-",
                    stdin=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.DEVNULL)
                try:
                    await self.process.communicate(text.encode())
                finally:
                    self._kill()
                if not out.exists():
                    raise SpeechError("The macOS voice could not speak.")
                pcm = strip_wav(out.read_bytes())
            for i in range(0, len(pcm), TTS_RATE // 5):  # 100 ms pieces
                yield pcm[i:i + TTS_RATE // 5]

    def _kill(self):
        if self.process and self.process.returncode is None:
            self.process.kill()

    async def close(self):
        self._kill()
        await self.queue.put(None)


def create_tts(s: Settings, config: dict, language: str):
    provider = s.active_tts
    if provider == "browser":
        raise SpeechError("No text-to-speech provider is configured.")
    # A voice id only makes sense for the provider it was picked from.
    voice = config.get("voice_id", "") if config.get("voice_provider") == provider else ""
    return {"sarvam": SarvamTts, "cartesia": CartesiaTts, "elevenlabs": ElevenLabsTts, "macos": MacTts}[provider](s, voice, float(config.get("voice_speed", 1)), language)


_voices: dict[str, tuple[float, list[Voice]]] = {}


async def list_voices(s: Settings) -> list[Voice]:
    provider = s.active_tts
    if provider == "browser":
        return []
    if provider == "macos":
        return await asyncio.to_thread(mac_voices)
    if provider in _voices and time.time() - _voices[provider][0] < 600:
        return _voices[provider][1]
    if provider == "sarvam":
        voices = [Voice(x, x.capitalize(), "Hindi, English and 9 other Indian languages", "", f"Sarvam {s.sarvam_tts_model}") for x in SARVAM_SPEAKERS]
    else:
        try:
            async with httpx.AsyncClient(timeout=10) as http:
                if provider == "cartesia":
                    voices = []
                    for lang in ("hi", "en"):
                        r = await http.get("https://api.cartesia.ai/voices", params={"limit": 30, "language": lang},
                                           headers={"Authorization": f"Bearer {s.cartesia_api_key}", "Cartesia-Version": CARTESIA_VERSION})
                        r.raise_for_status()
                        voices += [Voice(v["id"], v["name"], ", ".join(a["locale"] for a in v.get("accents") or []) or lang, v.get("gender") or "",
                                         v.get("tagline") or v.get("description") or "") for v in r.json()["data"]]
                    voices = list({v.id: v for v in voices}.values())
                else:
                    r = await http.get("https://api.elevenlabs.io/v2/voices", params={"page_size": 60}, headers={"xi-api-key": s.elevenlabs_api_key})
                    r.raise_for_status()
                    voices = [Voice(v["voice_id"], v["name"], (v.get("labels") or {}).get("language", ""), (v.get("labels") or {}).get("gender", ""),
                                    v.get("description") or (v.get("labels") or {}).get("accent", "")) for v in r.json()["voices"]]
        except httpx.HTTPStatusError as e:
            raise SpeechError(f"{provider.capitalize()} rejected the voice list request (HTTP {e.response.status_code}).") from e
        except httpx.HTTPError as e:
            raise SpeechError(f"Could not reach {provider.capitalize()}.") from e
    _voices[provider] = (time.time(), voices)
    return voices


_SENTENCE = re.compile(r"(.+?(?:[.!?।]+(?=\s)|\n))", re.S)
_ABBREVIATION = re.compile(r"(?:\b(?:Mr|Mrs|Ms|Dr|Rs|No|a\.m|p\.m)|\d)\.$", re.I)


class SentenceChunker:
    """Turns token deltas into speakable sentences, so audio starts before the reply is finished."""

    def __init__(self):
        self.buffer = ""

    def push(self, delta: str) -> list[str]:
        self.buffer += delta
        out, start = [], 0
        for m in _SENTENCE.finditer(self.buffer):
            piece = self.buffer[start:m.end()]
            if _ABBREVIATION.search(piece.strip()) or len(piece.strip()) < 4:
                continue
            out.append(piece.strip())
            start = m.end()
        self.buffer = self.buffer[start:]
        return out

    def flush(self) -> list[str]:
        rest, self.buffer = self.buffer.strip(), ""
        return [rest] if rest else []
