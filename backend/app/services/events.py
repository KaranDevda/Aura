"""What a reasoning engine (Moss or offline) yields for one model round."""
from dataclasses import dataclass, field


@dataclass
class TextDelta:
    text: str


@dataclass
class ToolCall:
    call_id: str
    name: str
    arguments: str
    item: dict  # the provider's own item, sent back unchanged


@dataclass
class RoundDone:
    request_id: str = ""
    status: str = "completed"
    ttft_ms: float | None = None
    first_event_ms: float | None = None
    total_ms: float | None = None
    input_tokens: int | None = None
    cached_tokens: int | None = None
    output_tokens: int | None = None
    output: list = field(default_factory=list)


class EngineError(Exception):
    def __init__(self, code: str, message: str, retry_after: float | None = None, status: int | None = None):
        super().__init__(message)
        self.code, self.message, self.retry_after, self.status = code, message, retry_after, status
