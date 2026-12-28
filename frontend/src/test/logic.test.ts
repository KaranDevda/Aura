import { expect, test } from 'vitest'
import { ALLOWED, canMove, type Phase } from '../lib/callState'
import { EchoGuard, NearVoice, TurnDetector, type Agent } from '../lib/turnDetector'
import { accept, initial, reducer, type Call, type VoiceState } from '../lib/voiceState'

const run = (s: VoiceState, ...events: Record<string, any>[]) => events.reduce<VoiceState>((x, event) => reducer(x, { type: 'server', event }), s)

test('the server state is applied once, in order, for this call only', () => {
  let c: Call = accept({ phase: 'connecting', seq: 0, session: '' }, { type: 'ready', conversation_id: 'c1', seq: 0 })
  const go = (state: Phase, seq: number, session = 'c1') => { c = accept(c, { type: 'state', state, seq, session }); return c.phase }
  expect(go('speaking', 1)).toBe('speaking')
  expect(go('listening', 1)).toBe('speaking') // repeated number
  expect(go('interrupted', 2, 'old call')).toBe('speaking')
  expect(go('interrupted', 3)).toBe('interrupted')
  expect(go('speaking', 2)).toBe('interrupted') // late
  expect(go('speaking', 4)).toBe('interrupted') // not possible without a new turn
  expect(go('processing', 5)).toBe('processing')
  expect(go('completed', 6)).toBe('completed')
  expect(go('listening', 7)).toBe('completed') // nothing revives a finished call
})

test('a call can always end or fail, and never restarts by itself', () => {
  for (const p of Object.keys(ALLOWED) as Phase[]) if (!['idle', 'requesting_microphone', 'completed', 'failed'].includes(p)) expect(canMove(p, 'completed') && canMove(p, 'failed')).toBe(true)
  expect(ALLOWED.completed).toEqual(['idle', 'requesting_microphone', 'connecting'])
})

test('deltas join per turn, tools split bubbles, late text of a cut-off turn is dropped', () => {
  let s = run(initial, { type: 'delta', turn: 1, text: 'Let me' }, { type: 'delta', turn: 1, text: ' check.' }, { type: 'tool', turn: 1, name: 'x', result: {} }, { type: 'delta', turn: 1, text: ' Done.' })
  expect(s.items.map((i) => (i.kind === 'message' ? i.text : i.name))).toEqual(['Let me check.', 'x', 'Done.'])
  s = run(s, { type: 'interrupted', turn: 1, barge_in_ms: 96 }, { type: 'delta', turn: 1, text: ' LATE' })
  expect(JSON.stringify(s.items)).not.toContain('LATE')
  expect(s.metrics[1]).toMatchObject({ interrupted: true, barge_in_ms: 96 })
  s = run(s, { type: 'error', code: 'timeout', message: 'm', recoverable: true, retry_text: 'again', service: 'moss' })
  expect(s.notice).toMatchObject({ retryText: 'again', service: 'moss' })
})

/** Feeds probabilities for so many ms and returns what the detector decided. */
const feed = (d: TurnDetector, p: number, ms: number, agent: Agent = 'silent') => { const out = []; for (let t = 0; t < ms; t += 32) { const e = d.push(p, agent); if (e) out.push(e) } return out }

test('quiet line: speech, silence, a click and a short pause', () => {
  const d = new TurnDetector()
  expect(feed(d, 0.02, 2000)).toEqual([])
  expect(feed(d, 0.9, 32)).toEqual([]) // a click
  expect(feed(d, 0.02, 200)).toEqual([])
  expect(feed(d, 0.9, 500)).toEqual(['start'])
  expect(feed(d, 0.05, 160)).toEqual([]) // between two words
  expect(feed(d, 0.9, 300)).toEqual([])
  expect(feed(d, 0.05, 400)).toEqual(['end'])
})

test('a voice over the agent pauses it, and only words from the server give the customer the floor', () => {
  const d = new TurnDetector()
  expect(feed(d, 0.95, 128, 'audible')).toEqual(['hold'])
  expect(feed(d, 0.95, 900, 'audible')).toEqual([]) // still waiting for words
  d.confirm()
  expect(feed(d, 0.95, 300)).toEqual([])
  expect(feed(d, 0.02, 400)).toEqual(['end'])
})

test('without words the agent carries on: soon after a cough, at the latest after two seconds of noise', () => {
  const until = (p: number, first: number) => { const d = new TurnDetector(); feed(d, 0.95, first, 'audible'); let t = 0; while (!d.push(p, 'audible')) t += 32; return t }
  expect(until(0.02, 128)).toBeLessThan(700)
  expect(until(0.95, 128)).toBeLessThan(2000)
})

test('three false alarms switch voice interruption off for that reply', () => {
  const d = new TurnDetector()
  for (let i = 0; i < 3; i++) {
    expect(feed(d, 0.98, 288, 'audible').at(0)).toBe('hold')
    expect(feed(d, 0.02, 1100, 'audible')).toEqual(['release'])
  }
  expect(feed(d, 0.98, 1000, 'audible')).toEqual([])
  d.newReply()
  expect(feed(d, 0.98, 128, 'audible')).toEqual(['hold'])
})

test('the loudest voice is the customer, a television is not', () => {
  const n = new NearVoice(), hear = (mic: number, frames: number) => { for (let i = 0; i < frames; i++) n.push(mic, 0.95, true) }
  hear(0.01, 60)
  expect([n.near(), n.near(true)]).toEqual([true, false]) // only the television so far: it may be a quiet customer, but it does not stop the greeting
  hear(0.12, 20)
  expect(n.near(true)).toBe(true)
  hear(0.01, 8)
  expect([n.near(), n.worth]).toEqual([false, true]) // 21 dB quieter, with half a second of grace for the recognizer
  hear(0.01, 12)
  expect(n.worth).toBe(false)
  hear(0.05, 5)
  expect([n.near(), n.near(true), n.worth]).toEqual([true, true, true]) // the customer again, softer than before
})

test('a quiet customer in a quiet room is heard', () => {
  const n = new NearVoice()
  for (let i = 0; i < 30; i++) n.push(0.007, 0.9, true)
  expect(n.near()).toBe(true)
  n.met = true
  expect(n.near(true)).toBe(true)
})

test('a voice that echo cancellation cannot remove never interrupts itself', () => {
  expect(feed(new TurnDetector(), 0.99, 5000, 'uncancelled')).toEqual([])
})

test('echo guard: quiet residue never counts, and one false alarm teaches it how loud the echo is', () => {
  const g = new EchoGuard()
  expect(g.clear(0.002, 0.2, false)).toBe(false)
  expect(g.clear(0.03, 0.2, false)).toBe(true) // unknown yet: could be a person
  g.held()
  expect(g.clear(0.005, 0, true)).toBe(false) // faded as soon as the agent was paused
  expect(g.clear(0.028, 0, true)).toBe(true)
  g.falseAlarm()
  expect(g.clear(0.03, 0.2, false)).toBe(false) // the same echo again
  expect(g.clear(0.1, 0.2, false)).toBe(true) // someone talking over it
})
