import httpx
import pytest

from app.services.events import EngineError, RoundDone, TextDelta, ToolCall
from app.services.moss_client import parse_sse

from .conftest import FakeMoss, sse, text_reply, tool_reply


async def collect(client, **kw):
    return [e async for e in client.stream(instructions="sys", input=[{"role": "user", "content": "hi"}], **kw)]


async def test_auth_and_request_shape():
    moss = FakeMoss(text_reply("Hi"))
    await collect(moss.client, tools=[{"type": "function", "name": "x"}])
    r = moss.requests[0]
    assert str(r.url) == "https://inference.moss.dev/v1/responses"
    assert r.headers["authorization"] == "Bearer proj:secret"
    assert r.headers["x-moss-cache"] == "off"  # a cached reply must never count as inference latency
    body = moss.body(0)
    assert body["model"] == "moss/fastlane-1" and body["stream"] is True
    # Moss returns 400 for unlisted fields.
    assert set(body) <= {"model", "input", "instructions", "stream", "tools", "tool_choice", "parallel_tool_calls", "max_output_tokens"}


async def test_streams_text_and_usage():
    events = await collect(FakeMoss(text_reply("Hel", "lo")).client)
    assert [e.text for e in events[:-1]] == ["Hel", "lo"]
    done = events[-1]
    assert isinstance(done, RoundDone) and done.request_id == "req_123"
    assert done.ttft_ms is not None and done.total_ms >= done.ttft_ms
    assert (done.input_tokens, done.cached_tokens, done.output_tokens) == (900, 800, 12)


async def test_tool_only_reply_has_no_text_ttft():
    call, done = await collect(FakeMoss(tool_reply("check_availability", {"service": "x"})).client)
    assert isinstance(call, ToolCall) and call.item["extra"] == "keep-me"
    assert done.ttft_ms is None and done.first_event_ms is not None


async def test_parser_multiline_comments_and_missing_final_blank():
    async def lines():
        for x in [": ping", "event: a", 'data: {"x":', "data: 1}", "", 'data: {"type":"b"}']:
            yield x
    assert [e async for e in parse_sse(lines())] == [{"x": 1, "type": "a"}, {"type": "b"}]


async def test_retries_429_then_succeeds():
    limited = httpx.Response(429, json={"error": {"code": "rate_limit_exceeded", "message": "slow"}}, headers={"retry-after": "0"})
    moss = FakeMoss(limited, text_reply("ok"))
    assert isinstance((await collect(moss.client))[0], TextDelta)
    assert len(moss.requests) == 2


@pytest.mark.parametrize("reply,code,attempts", [
    (httpx.Response(401, json={"error": {"type": "authentication_error"}}), "authentication_error", 1),
    (httpx.Response(429, json={"error": {"code": "usage_limit_exceeded"}}), "usage_limit_exceeded", 1),
    (httpx.Response(429, json={"error": {"code": "rate_limit_exceeded"}}, headers={"retry-after": "30"}), "rate_limit_exceeded", 1),
    (httpx.ReadTimeout("t"), "timeout", 3),
])
async def test_errors(reply, code, attempts):
    moss = FakeMoss(*[reply] * attempts)
    with pytest.raises(EngineError) as e:
        await collect(moss.client)
    assert e.value.code == code and len(moss.requests) == attempts
    assert "secret" not in str(e.value)


async def test_never_retries_a_started_stream():
    cut = sse({"type": "response.output_text.delta", "delta": "par"})
    moss = FakeMoss(cut)
    with pytest.raises(EngineError) as e:
        await collect(moss.client)
    assert e.value.code == "incomplete_stream" and len(moss.requests) == 1


async def test_failed_event():
    moss = FakeMoss(sse({"type": "response.failed", "response": {"error": {"code": "server_overloaded", "message": "busy"}}}))
    with pytest.raises(EngineError, match="busy"):
        await collect(moss.client)
