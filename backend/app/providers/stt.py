"""Streaming speech-to-text adapters: Deepgram, Sarvam, and the browser's recognizer reporting over the call socket."""
import asyncio
import base64
import json
from urllib.parse import urlencode

from websockets.exceptions import ConnectionClosed

from ..config import Settings
from .base import STT_RATE, SpeechError, SttEvent, ws_connect


class DeepgramStt:
    name = "deepgram"

    def __init__(self, s: Settings, terms: list[str] | None = None):
        self.key, self.model, self.ws, self.terms = s.deepgram_api_key, s.deepgram_model, None, terms or []

    async def connect(self):
        q = [("model", self.model), ("language", "multi"), ("language_hint", "en"), ("language_hint", "hi"), ("encoding", "linear16"),
             ("sample_rate", STT_RATE), ("channels", 1), ("interim_results", "true"), ("smart_format", "true"),
             ("endpointing", 100), ("utterance_end_ms", 1000), *(("keyterm", t) for t in self.terms)]  # 100 ms: Deepgram's advice for mixed languages
        self.ws = await ws_connect(f"wss://api.deepgram.com/v1/listen?{urlencode(q)}", {"Authorization": f"Token {self.key}"}, "Deepgram")

    async def send(self, pcm: bytes):
        await self.ws.send(pcm)

    async def finalize(self):
        await self.ws.send('{"type":"Finalize"}')

    async def events(self):
        settled: list[str] = []
        lang = ""
        try:
            async for raw in self.ws:
                m = json.loads(raw)
                if m.get("type") == "Results":
                    alt = m["channel"]["alternatives"][0]
                    text = alt.get("transcript", "").strip()
                    lang = (alt.get("languages") or [lang])[0]
                    if m.get("is_final"):
                        if text:
                            settled.append(text)
                        if (m.get("speech_final") or m.get("from_finalize")) and settled:
                            yield SttEvent("final", " ".join(settled), lang)
                            settled = []
                        elif m.get("from_finalize"):
                            yield SttEvent("final", "", lang)  # the answer to finalize(): nothing was left
                    elif text:
                        yield SttEvent("partial", " ".join([*settled, text]), lang)
                elif m.get("type") == "UtteranceEnd" and settled:  # noisy line: speech_final never came
                    yield SttEvent("final", " ".join(settled), lang)
                    settled = []
                elif m.get("type") == "Error":
                    yield SttEvent("error", m.get("description") or "Deepgram reported an error.")
        except ConnectionClosed:
            pass

    async def close(self):
        if self.ws:
            try:
                await self.ws.send('{"type":"CloseStream"}')
            except ConnectionClosed:
                pass
            await self.ws.close()


class SarvamStt:
    name = "sarvam"

    def __init__(self, s: Settings, terms: list[str] | None = None):
        self.key, self.model, self.mode, self.ws, self.terms = s.sarvam_api_key, s.sarvam_stt_model, s.sarvam_stt_mode, None, terms or []

    async def connect(self):
        q = {"model": self.model, "language_code": "auto", "stream_type": "fast", "mode": self.mode, "endpointing": "vad",
             "encoding": "linear16", "sample_rate": STT_RATE, "silence_duration_ms": 150, "min_speech_duration_ms": 200,
             **({"keyterms": json.dumps(self.terms, ensure_ascii=False)} if self.terms and self.model == "saaras:v4" else {})}
        self.ws = await ws_connect(f"wss://api.sarvam.ai/speech-to-text-realtime/ws?{urlencode(q)}", {"API-SUBSCRIPTION-KEY": self.key}, "Sarvam")

    async def send(self, pcm: bytes):
        for i in range(0, len(pcm), 8000):  # frames are capped at 16,000 bytes in "fast" mode
            await self.ws.send(json.dumps({"event": "audio_input", "audio": base64.b64encode(pcm[i:i + 8000]).decode()}))

    async def finalize(self):
        """Nothing to send: “flush” exists only with manual endpointing. Sarvam's own detector settles the text after 150 ms."""

    async def verify(self):
        """Sarvam accepts the socket first and rejects a bad key in its first message, so opening proves nothing."""
        try:
            m = json.loads(await self.ws.recv())
        except ConnectionClosed as e:
            raise SpeechError(f"Sarvam closed the connection. {e.rcvd.reason if e.rcvd else ''}".strip()) from e
        if m.get("event") == "error":
            raise SpeechError(m.get("message") or "Sarvam reported an error.")

    async def events(self):
        try:
            async for raw in self.ws:
                m = json.loads(raw)
                kind, text = m.get("event"), (m.get("text") or "").strip()
                if kind == "transcript.partial" and text:
                    yield SttEvent("partial", text, m.get("language", ""))
                elif kind == "transcript.final" and text:
                    yield SttEvent("final", text, m.get("language", ""))
                elif kind == "error" and m.get("is_fatal"):
                    yield SttEvent("error", m.get("message") or "Sarvam reported an error.")
        except ConnectionClosed:
            pass

    async def close(self):
        if self.ws:
            await self.ws.close()


class BrowserStt:
    """The browser recognizes the speech and reports the text over the call socket. Same contract as the others."""
    name = "browser"
    ws = None

    def __init__(self, request_final):
        self._request_final, self.queue = request_final, asyncio.Queue()

    async def connect(self): ...
    async def send(self, pcm: bytes): ...

    async def finalize(self):
        await self._request_final()

    def push(self, kind: str, text: str):
        self.queue.put_nowait(SttEvent("final" if kind == "final" else "partial", text))

    async def events(self):
        while (e := await self.queue.get()) is not None:
            yield e

    async def close(self):
        self.queue.put_nowait(None)


def create_stt(s: Settings, terms: list[str] | None = None):
    provider = s.active_stt
    if provider == "browser":
        raise SpeechError("No speech-to-text provider is configured.")
    return {"deepgram": DeepgramStt, "sarvam": SarvamStt}[provider](s, terms)
