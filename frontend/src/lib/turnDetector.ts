/**
 * Turns speech probabilities into decisions: the customer started, stopped, or is talking over the agent.
 *
 * Talking over the agent is decided in two steps. First the agent is paused, within about a tenth of a second. Then the
 * detector listens in that silence: a customer keeps talking, while a cough, a knock or leftover echo of the agent does
 * not. If nobody is there, the agent carries on from the same word.
 */
export type Agent =
  | 'silent'
  | 'busy' // working on a reply, nothing audible yet
  | 'audible' // heard through this page, so echo cancellation knows the sound
  | 'uncancelled' // heard, but echo cancellation cannot remove it: voices cannot be told apart
export type DetectorEvent = 'start' | 'end' | 'hold' | 'release' | 'barge' | null

export interface DetectorConfig {
  frameMs: number
  start: number; startMs: number // quiet line: probability and length that count as speech
  stop: number; endMs: number // ... and as silence again
  overStart: number; holdMs: number // over the agent: needs more certainty before pausing it
  tailMs: number // the agent's last sound may still be in the room this long after the pause
  confirmMs: number; releaseMs: number // speech, or silence, after that
}
export const DEFAULTS: DetectorConfig = {
  frameMs: 32, start: 0.5, startMs: 96, stop: 0.35, endMs: 256, overStart: 0.7, holdMs: 64, tailMs: 160, confirmMs: 64, releaseMs: 256,
}

export class TurnDetector {
  state: 'quiet' | 'held' | 'speaking' = 'quiet'
  /** Milliseconds since the first frame of the current speech. */
  sinceOnset = 0
  silentMs = 0
  falseHolds = 0
  private voiced = 0
  private gap = 0
  private heldMs = 0
  private confirmed = 0
  private tail = 0
  private c: DetectorConfig
  constructor(config: Partial<DetectorConfig> = {}) { this.c = { ...DEFAULTS, ...config } }

  /** A new reply starts: earlier false alarms no longer count against the microphone. */
  newReply() { this.falseHolds = 0 }

  reset() { this.state = 'quiet'; this.voiced = this.gap = this.sinceOnset = this.silentMs = 0 }

  /** `clear`: louder than the agent's own echo would be, see EchoGuard. */
  push(probability: number, agent: Agent, clear = true): DetectorEvent {
    const { frameMs, ...c } = this.c
    if (this.state === 'speaking') {
      this.sinceOnset += frameMs
      this.silentMs = probability >= c.stop ? 0 : this.silentMs + frameMs
      if (this.silentMs < c.endMs) return null
      this.state = 'quiet'
      this.voiced = this.sinceOnset = 0
      return 'end'
    }
    if (this.state === 'held') {
      this.sinceOnset += frameMs
      this.heldMs += frameMs
      if (this.heldMs <= this.tail) return null
      if (probability >= c.start && clear) { this.confirmed += frameMs; this.gap = 0 } else this.gap += frameMs
      if (this.confirmed >= c.confirmMs) { this.state = 'speaking'; this.silentMs = 0; return 'barge' }
      if (this.gap < c.releaseMs) return null
      this.falseHolds++
      this.reset()
      return 'release'
    }
    // Each false alarm in a reply makes the next one harder. After three, only the button stops this reply.
    const over = agent === 'busy' || agent === 'audible'
    if (agent === 'uncancelled' || (over && this.falseHolds >= 3)) { this.reset(); return null }
    if ((clear || !over) && probability >= (over ? Math.min(0.92, c.overStart + this.falseHolds * 0.1) : c.start)) { this.voiced += frameMs; this.gap = 0 } else {
      this.gap += frameMs
      if (this.gap > frameMs) this.voiced = this.sinceOnset = 0 // one weak frame inside a word is normal, two are not
    }
    if (this.voiced || this.sinceOnset) this.sinceOnset += frameMs
    if (this.voiced < (over ? c.holdMs + this.falseHolds * 2 * frameMs : c.startMs)) return null
    this.voiced = this.gap = 0
    if (!over) { this.state = 'speaking'; this.silentMs = 0; return 'start' }
    this.state = 'held'
    this.heldMs = this.confirmed = 0
    this.tail = agent === 'audible' ? c.tailMs : 0
    return 'hold'
  }
}

/**
 * Second line of defence for rooms and devices where echo cancellation does little. The page knows how loud its own output
 * was a moment ago. After one false alarm it also knows how much of that comes back through the microphone, and from then
 * on a voice has to be clearly louder than that to count.
 */
export class EchoGuard {
  private static FLOOR = 0.004 // -48 dBFS. What good echo cancellation leaves behind is quieter
  private out = new Array<number>(14).fill(0) // the last 450 ms
  private mic = new Array<number>(4).fill(0)
  private onset = 0
  private ratio = 0
  private gain = 0

  /** Call for every frame with both levels (RMS, 0 to 1). True when the microphone holds more than echo. */
  clear(mic: number, out: number, held: boolean): boolean {
    this.out.push(out); this.out.shift()
    this.mic.push(mic); this.mic.shift()
    // The agent is paused: echo fades within moments, a person does not.
    if (held) return mic > Math.max(EchoGuard.FLOOR, this.onset * 0.35)
    return mic > Math.max(EchoGuard.FLOOR, 2 * this.gain * Math.max(...this.out))
  }

  /** The agent was just paused because of the last frames. */
  held() {
    const loudest = Math.max(...this.out)
    this.onset = Math.max(...this.mic)
    this.ratio = loudest > 0.01 ? Math.min(1, this.onset / loudest) : 0
  }

  /** Echo has been noticed in this call. */
  get heardEcho() { return this.gain > 0 }

  /** That was not a person. */
  falseAlarm() { this.gain = Math.max(this.gain, this.ratio) }
}
