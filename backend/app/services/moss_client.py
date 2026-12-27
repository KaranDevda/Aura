"""Moss Inference client: POST {base}/responses with server-sent events.

Written against https://docs.moss.dev (Responses API, Streaming, Tool calling, Errors and limits), Dec 2026:
- Auth is one bearer token, PROJECT_ID:PROJECT_KEY.
- previous_response_id is not supported, so every request carries the whole conversation.
- The stream ends with exactly one of response.completed / response.incomplete / response.failed. There is no [DONE].
- Requests are only retried before the stream has started; replaying a started stream could repeat an action.
"""
import asyncio
import json
import logging
import random
import time
from datetime import datetime, timezone
from typing import AsyncIterator

import httpx

from ..config import Settings, get_settings
from .events import EngineError, RoundDone, TextDelta, ToolCall

log = logging.getLogger("aura.moss")
RETRYABLE = {408, 409, 429, 500, 502, 503, 504}
MAX_RETRY_WAIT_S = 3.0  # a caller is waiting on the line; beyond this it is better to say so
FRIENDLY = {
    "authentication_error": "Moss rejected the project credentials. Check MOSS_PROJECT_ID and MOSS_PROJECT_KEY.",
    "usage_limit_exceeded": "The Moss project is out of credits.",
    "rate_limit_exceeded": "Moss is rate limiting this project. Try again in a moment.",
    "context_length_exceeded": "This conversation is too long for the model. Start a new one.",
    "timeout": "Moss did not answer in time.",
    "connection_error": "Could not reach Moss Inference.",
    "unavailable": "Moss is unavailable or overloaded right now.",
}


async def parse_sse(lines: AsyncIterator[str]) -> AsyncIterator[dict]:
    """Yield the JSON payload of each SSE event. Handles multi-line data and comments."""
    data: list[str] = []
    event = ""
    async for line in lines:
        if line == "":
            if data:
                payload = json.loads("\n".join(data))
                payload.setdefault("type", event)
                yield payload
            data, event = [], ""
        elif line.startswith("data:"):
            data.append(line[5:].removeprefix(" "))
        elif line.startswith("event:"):
            event = line[6:].strip()
    if data:
        payload = json.loads("\n".join(data))
        payload.setdefault("type", event)
        yield payload


class MossClient:
    name = "moss"

    def __init__(self, settings: Settings | None = None, transport: httpx.AsyncBaseTransport | None = None):
        s = settings or get_settings()
        if not s.moss_configured:
            raise EngineError("not_configured", "Set MOSS_PROJECT_ID and MOSS_PROJECT_KEY.")
        self.model = s.moss_model
        self.last: dict | None = None  # outcome of the most recent real inference request: the only proof of a connection
        self._http = httpx.AsyncClient(
            base_url=s.moss_base_url.rstrip("/") + "/",
            headers={
                "Authorization": f"Bearer {s.moss_project_id}:{s.moss_project_key}",
                # AURA supplies its own prompt and knowledge. The reply cache is off so that no timing
                # shown anywhere in the product is a cached answer posing as inference.
                "X-Moss-System-Prompt": "off",
                "X-Moss-Retrieve": "off",
                "X-Moss-Cache": "off",
            },
            timeout=httpx.Timeout(s.moss_read_timeout_s, connect=s.moss_connect_timeout_s),
            limits=httpx.Limits(max_keepalive_connections=10, keepalive_expiry=120),
            transport=transport,
        )

    async def aclose(self):
        await self._http.aclose()

    def _note(self, ok: bool, message: str):
        self.last = {"ok": ok, "message": message, "at": datetime.now(timezone.utc).isoformat()}

    async def models(self) -> list[str]:
        """Keeps a warm connection in the pool. Moss lists models without checking the key, so this proves nothing about credentials."""
        try:
            r = await self._http.get("models")
        except httpx.HTTPError as e:
            raise EngineError("connection_error", FRIENDLY["connection_error"]) from e
        if r.status_code != 200:
            raise self._error(r.status_code, r.content, r.headers)
        return [m["id"] for m in r.json().get("data", [])]

    async def check(self) -> RoundDone:
        """Prove the credentials work with one tiny real inference request."""
        async for ev in self.stream(instructions="Reply with OK.", input=[{"role": "user", "content": "ping"}], max_output_tokens=16):
            if isinstance(ev, RoundDone):
                return ev
        raise EngineError("incomplete_stream", "The connection to Moss dropped mid-reply.")

    @staticmethod
    def _error(status: int, body: bytes, headers=None) -> EngineError:
        try:
            err = json.loads(body).get("error") or {}
        except (ValueError, AttributeError):
            err = {}
        code = err.get("code") or err.get("type") or f"http_{status}"
        if status == 401:
            code = "authentication_error"
        try:
            wait = float((headers or {}).get("retry-after"))
        except (TypeError, ValueError):
            wait = None
        return EngineError(code, FRIENDLY.get(code) or err.get("message") or f"Moss returned HTTP {status}.", wait, status)

    async def stream(self, *, instructions: str, input: list[dict], tools: list[dict] | None = None,
                     max_output_tokens: int = 400, model: str | None = None) -> AsyncIterator[TextDelta | ToolCall | RoundDone]:
        body = {"model": model or self.model, "instructions": instructions, "input": input, "stream": True, "max_output_tokens": max_output_tokens}
        if tools:
            # One call at a time: each result can change what the workflow allows next.
            body |= {"tools": tools, "tool_choice": "auto", "parallel_tool_calls": False}
        started = time.perf_counter()  # not reset on retry: the customer waits through retries too
        attempt = 0
        while True:
            response, error = None, None
            try:
                response = await self._http.send(self._http.build_request("POST", "responses", json=body), stream=True)
                if response.status_code != 200:
                    error = self._error(response.status_code, await response.aread(), response.headers)
                    await response.aclose()
            except httpx.TimeoutException:
                error = EngineError("timeout", FRIENDLY["timeout"], status=408)
            except httpx.HTTPError:
                error = EngineError("connection_error", FRIENDLY["connection_error"], status=503)
            if not error:
                break
            wait = error.retry_after if error.retry_after is not None else 0.25 * 2**attempt + random.random() * 0.1
            retryable = error.status in RETRYABLE and error.code != "usage_limit_exceeded"
            if not retryable or attempt >= 2 or wait > MAX_RETRY_WAIT_S:
                log.warning("moss request failed code=%s status=%s attempts=%d", error.code, error.status, attempt + 1)
                self._note(False, error.message)
                raise error
            attempt += 1
            await asyncio.sleep(wait)

        def since() -> float:
            return (time.perf_counter() - started) * 1000

        done = RoundDone(request_id=response.headers.get("x-moss-request-id", ""), status="")
        try:
            async for ev in parse_sse(response.aiter_lines()):
                kind = ev["type"]
                if kind == "response.output_text.delta":
                    if done.ttft_ms is None:
                        done.ttft_ms = since()
                        done.first_event_ms = done.first_event_ms or done.ttft_ms
                    yield TextDelta(ev["delta"])
                elif kind == "response.function_call_arguments.delta":
                    done.first_event_ms = done.first_event_ms or since()
                elif kind == "response.output_item.done":
                    item = ev.get("item") or {}
                    if item.get("type") == "function_call":
                        done.first_event_ms = done.first_event_ms or since()
                        yield ToolCall(item["call_id"], item["name"], item.get("arguments") or "{}", item)
                elif kind in ("response.completed", "response.incomplete"):
                    r = ev.get("response") or {}
                    usage = r.get("usage") or {}
                    done.status = kind.split(".")[1]
                    done.output = r.get("output") or []
                    done.input_tokens = usage.get("input_tokens")
                    done.output_tokens = usage.get("output_tokens")
                    done.cached_tokens = (usage.get("input_tokens_details") or {}).get("cached_tokens")
                    break
                elif kind == "response.failed":
                    err = (ev.get("response") or {}).get("error") or {}
                    raise EngineError(err.get("code") or "model_error", err.get("message") or "Moss could not finish the reply.")
                elif kind == "error":
                    err = ev.get("error") or ev
                    raise EngineError(err.get("code") or "model_error", err.get("message") or "Moss could not finish the reply.")
        except httpx.TimeoutException as e:
            raise EngineError("timeout", FRIENDLY["timeout"]) from e
        except (httpx.HTTPError, json.JSONDecodeError) as e:
            raise EngineError("incomplete_stream", "The connection to Moss dropped mid-reply.") from e
        finally:
            # Also runs when a barge-in cancels the turn: closing the response stops generation.
            await response.aclose()
        if not done.status:
            self._note(False, "The connection to Moss dropped mid-reply.")
            raise EngineError("incomplete_stream", "The connection to Moss dropped mid-reply.")
        done.total_ms = since()
        self._note(True, "")
        yield done


_client: MossClient | None = None


def get_moss() -> MossClient | None:
    """The one shared client (connection reuse matters for time to first token), or None without credentials."""
    global _client
    if _client is None and get_settings().moss_configured:
        _client = MossClient()
    return _client


def moss_status() -> dict:
    """not_configured | untested | connected | error. “Connected” means Moss answered a real request, not that a key exists."""
    client = get_moss()
    if not client:
        return {"state": "not_configured", "message": "MOSS_PROJECT_ID and MOSS_PROJECT_KEY are not set in backend/.env.", "at": None}
    if not client.last:
        return {"state": "untested", "message": "The key is set. No request has been answered yet.", "at": None}
    return {"state": "connected" if client.last["ok"] else "error", "message": client.last["message"], "at": client.last["at"]}


async def close_moss():
    global _client
    if _client:
        await _client.aclose()
        _client = None
