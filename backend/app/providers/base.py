"""Speech provider contracts. Audio in: PCM s16le mono 16 kHz. Audio out: PCM s16le mono 24 kHz."""
import asyncio
from dataclasses import dataclass
from typing import AsyncIterator, Literal, Protocol

STT_RATE = 16000
TTS_RATE = 24000


class SpeechError(Exception):
    """The message is safe to show to a user."""


@dataclass
class SttEvent:
    kind: Literal["partial", "final", "error"]
    text: str = ""
    language: str = ""


class SttSession(Protocol):
    async def connect(self): ...
    async def send(self, pcm: bytes): ...
    async def finalize(self): ...  # the customer went quiet: settle the pending text now, if the provider can
    def events(self) -> AsyncIterator[SttEvent]: ...
    async def close(self): ...


class TtsSession(Protocol):
    """One agent reply. Text goes in sentence by sentence; audio comes out as soon as it exists."""

    async def connect(self): ...
    async def send(self, text: str): ...
    async def finish(self): ...
    def audio(self) -> AsyncIterator[bytes]: ...
    async def close(self): ...  # also cancels generation


@dataclass
class Voice:
    id: str
    name: str
    language: str = ""
    gender: str = ""  # only ever what the provider states
    description: str = ""


def even(chunks_carry: bytearray, data: bytes) -> bytes:
    """Network chunks can split a 16-bit sample. Hold back an odd trailing byte."""
    chunks_carry += data
    n = len(chunks_carry) // 2 * 2
    out = bytes(chunks_carry[:n])
    del chunks_carry[:n]
    return out


def strip_wav(data: bytes) -> bytes:
    if data[:4] == b"RIFF" and (i := data.find(b"data")) != -1:
        return data[i + 8:]
    return data


async def ws_connect(url: str, headers: dict, name: str):
    from websockets.asyncio.client import connect
    from websockets.exceptions import InvalidStatus, WebSocketException

    try:
        return await connect(url, additional_headers=headers, open_timeout=6, close_timeout=1, max_size=2**23)
    except InvalidStatus as e:
        status = e.response.status_code
        raise SpeechError(f"{name} rejected the API key." if status in (401, 403) else f"{name} is out of credits." if status == 402
                          else f"{name} refused the connection (HTTP {status}).") from e
    except (OSError, asyncio.TimeoutError, WebSocketException) as e:
        raise SpeechError(f"Could not reach {name}.") from e
