"""The one conversation state machine.

The server owns the state while a call is connected. The browser uses the same table (call_states.json) for the phases
only it can see: before the socket opens, while it reconnects, and after the call. Every change carries the session id
and a rising number, so an old or repeated event can never move a call backwards.
"""
import json
import logging
import time
from pathlib import Path

log = logging.getLogger("aura.call")
ALLOWED: dict[str, set[str]] = {k: set(v) for k, v in json.loads(Path(__file__).with_name("call_states.json").read_text()).items()}


class CallState:
    def __init__(self, session: str, state: str = "connecting"):
        self.session, self.state, self.seq, self.since = session, state, 0, time.monotonic()

    def __eq__(self, other):
        return self.state == other

    def is_(self, *states: str) -> bool:
        return self.state in states

    def to(self, new: str, turn: int, reason: str) -> dict | None:
        """Move, and return the event to send. None when nothing changed or the move is not allowed."""
        if new == self.state:
            return None
        if new not in ALLOWED[self.state]:
            log.warning("refused session=%s turn=%d %s->%s reason=%s", self.session, turn, self.state, new, reason)
            return None
        now = time.monotonic()
        self.seq += 1
        log.info("state session=%s seq=%d turn=%d %s->%s reason=%s after_ms=%.0f", self.session, self.seq, turn, self.state, new, reason, (now - self.since) * 1000)
        self.state, self.since = new, now
        return {"state": new, "seq": self.seq, "session": self.session, "turn": turn, "reason": reason}
