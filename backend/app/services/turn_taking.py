"""Decides when the customer has finished speaking, and turns what they said into exactly one turn.

Speech recognizers finish a "sentence" at every short pause. Treating each of those as a turn cuts people off and makes
the agent answer half a question. Here pieces are collected until the voice detector has heard enough silence. Speech
that ends mid-phrase ("mera order…", "because", three of four digits) gets longer.
"""
import asyncio
import logging
import re
import time
from dataclasses import dataclass
from typing import Callable

from . import nlu

log = logging.getLogger("aura.turns")


@dataclass(frozen=True)
class TurnTiming:
    finalize_ms: int = 260  # silence before the recognizer is asked to settle a finished sentence
    settle_ms: int = 350  # time it needs for that. An open sentence is settled this long before its own deadline, not at every short pause:
    # each time the recognizer starts afresh it loses the context of the words before
    complete_ms: int = 500  # silence that ends a sentence that is clearly finished
    unsure_ms: int = 850  # ... that may go on
    incomplete_ms: int = 1400  # ... that sounds unfinished
    give_up_ms: int = 1000  # extra wait for a recognizer that has not answered
    late_final_s: float = 3.0
    noise_ms: int = 900  # in a noisy room the voice detector may never hear silence. Then the words decide: no new ones for this much longer


# Words that need something after them.
_TRAILING = set("""aur and but lekin magar par ya or phir then because kyunki kyonki if agar toh to so matlab um umm uh hmm the a an my your mera meri mere aapka is are was were
that whether which this these than ki ke ka ko se mein with for of in on at from about by i we you main hum mujhe ek number want need know wanted tell ask would could can will have has
been jo jab kyuki bhi sirf और लेकिन मगर या फिर क्योंकि अगर तो मतलब मेरा मेरी मेरे कि के का को से में मैं मुझे एक नंबर जो जब भी सिर्फ""".split())
_OPENING = set("mera meri mere my i main the woh wo it मेरा मेरी मेरे मैं".split())
# Hindi puts the verb last, so these usually close a sentence.
_CLOSING = set("""hai hain hoon hun ho tha thi hoga hogi gaya gayi gaye hua hui do dijiye dijie kijiye karo kardo dena batao bataiye sakte sakta sakti chahiye raha rahi rahe karna karni
aayega aayegi milega milegi kahan kab kya kyun kitna kitne thanks thank dhanyavaad shukriya bye nahi nahin please
है हैं हूँ हूं हो था थी होगा होगी गया गयी गई गए हुआ हुई दो दीजिए कीजिए करो देना बताओ बताइए सकते सकता सकती चाहिए रहा रही रहे करना करनी आएगा आएगी मिलेगा मिलेगी कहाँ कहां कब क्या क्यों कितना धन्यवाद शुक्रिया नहीं प्लीज""".split())
_ASKING = set("where what when why who how which is are can could will would do does did has have kya kahan kab kaise kyun क्या कहाँ कहां कब कैसे क्यों".split())


def completeness(text: str) -> str:
    """"finished", "unsure" or "unfinished": how likely it is that nothing more is coming."""
    words, end = nlu.words(text), text.rstrip()
    if not words or end.endswith((",", "…", "-")):
        return "unfinished"
    if end.endswith(("?", "।")):
        return "finished"
    if words[-1] in _TRAILING or (len(words) <= 3 and words[0] in _OPENING and not end.endswith(".")):  # “mera order…”
        return "unfinished"
    if len(words) <= 14 and (nlu.parse_order_number(text, bare=True) or nlu.parse_last4(text, bare=True)):  # “O R D one zero zero four”
        return "finished"
    if words[-1] in nlu.DIGIT_WORDS:
        return "unfinished"
    digits = re.sub(r"\D", "", re.split(r"[a-zA-Z\u0900-\u097F]", text.strip())[-1])
    if digits:
        if len(digits) < 4:
            return "unfinished" if len(words) <= 6 else "unsure"  # “3 2 1…” is still being dictated
        return "finished" if len(words) <= 4 or len(digits) >= 10 or {"ord", "order", "id", "number", "ऑर्डर", "नंबर", "आईडी"} & set(words) else "unsure"
    if nlu.is_affirmative(text) or nlu.is_small_talk(text) or words[-1] in _CLOSING or (words[0] in _ASKING and len(words) >= 5):
        return "finished"
    return "unsure"


class TurnTaker:
    """Synchronous and clock-driven, so its rules can be tested without audio.

    on_turn(text, info): one finished utterance. on_nothing(): a sound that was not speech. finalize(): ask the recognizer to settle.
    """

    def __init__(self, on_turn: Callable[[str, dict], None], on_nothing: Callable[[], None], finalize: Callable[[], None], timing: TurnTiming = TurnTiming()):
        self.on_turn, self.on_nothing, self.finalize, self.t = on_turn, on_nothing, finalize, timing
        self.timer: asyncio.TimerHandle | None = None
        self.committed_partial_at = 0.0
        self.reset()

    def reset(self):
        if self.timer:
            self.timer.cancel()
            self.timer = None
        self.speaking, self.ended_at, self.final_at, self.words_at = False, None, None, None
        self.settled: list[str] = []
        self.partial, self.asked, self.pauses = "", False, 0
        self.unsettled = False  # something was said that the recognizer has not finished with
        self.by_text = False  # the pause is timed from the words, because the voice detector heard nothing (very quiet speech)

    @property
    def text(self) -> str:
        return " ".join([*self.settled, self.partial]).strip()

    def speech_start(self):
        if self.ended_at is not None and self.text:
            self.pauses += 1  # the same sentence goes on after a pause
        self.speaking, self.ended_at, self.asked, self.by_text, self.unsettled = True, None, False, False, True
        self.committed_partial_at = 0.0
        self._kick()

    def speech_end(self, silence_ms: float):
        self.speaking, self.ended_at, self.by_text = False, time.monotonic() - silence_ms / 1000, False
        if self.final_at and self.final_at >= self.ended_at:
            self.unsettled = False  # the recognizer noticed the end first
        self._kick()

    def on_partial(self, text: str):
        if text.strip() != self.partial:
            self.words_at = time.monotonic()
        self.partial, self.unsettled = text.strip(), True
        self._words_arrived()
        self._kick()

    def _words_arrived(self):
        if not self.speaking and (self.ended_at is None or self.by_text):
            self.ended_at, self.by_text = time.monotonic(), True

    def on_final(self, text: str):
        now = time.monotonic()
        if self.committed_partial_at and now - self.committed_partial_at < self.t.late_final_s and not self.text:
            self.committed_partial_at = 0.0
            return log.info("late final dropped: this utterance already became a turn")
        text = " ".join(text.split()) or self.partial  # an empty final means: nothing more is coming
        self.partial = ""
        if text or not self.final_at:
            self.final_at = now
        if self.asked or not self.speaking:
            self.unsettled = False
        if text:
            self.words_at = now
            self.settled.append(text)
            self._words_arrived()
        self._kick()

    def _kick(self):
        if self.timer:
            self.timer.cancel()
            self.timer = None
        text, noise = self.text, self.speaking and self.words_at
        since = self.words_at if noise else None if self.speaking else self.ended_at
        if since is None or (noise and not text):
            return
        quiet = (time.monotonic() - since) * 1000 - (self.t.noise_ms if noise else 0)
        sounds = completeness(text) if text else "finished"
        hold = {"finished": self.t.complete_ms, "unsure": self.t.unsure_ms, "unfinished": self.t.incomplete_ms}[sounds]
        ask_at = self.t.finalize_ms if sounds == "finished" else max(self.t.finalize_ms, hold - self.t.settle_ms)
        if quiet >= ask_at and not self.asked:
            self.asked = True
            if self.unsettled:
                self.finalize()
        if quiet >= hold + (self.t.give_up_ms if self.unsettled else 0):
            info = {"ended_at": since, "final_at": self.final_at, "pauses": self.pauses, "from_partial": bool(self.partial)}
            self.reset()
            if not text:
                return self.on_nothing()
            self.committed_partial_at = time.monotonic() if info["from_partial"] else 0.0
            return self.on_turn(text, info)
        marks = [m for m in (None if self.asked else ask_at, hold, hold + self.t.give_up_ms) if m is not None and m > quiet]
        self.timer = asyncio.get_running_loop().call_later((min(marks) - quiet) / 1000 + 0.002, self._kick)
