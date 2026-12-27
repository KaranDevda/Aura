/** Pure state for a voice session: server events in, view state out. */
import { canMove, type Phase } from './callState'
import type { ModelCall, TurnMetric } from './types'

export type { Phase }
export interface ToolEvent {
  turn: number; name: string; status: string; result: Record<string, unknown>; arguments: Record<string, unknown>; duration_ms: number; requested_by: string
}
export type Item =
  | { kind: 'message'; role: 'customer' | 'agent'; text: string; turn: number; interrupted?: boolean; done?: boolean }
  | ({ kind: 'tool' } & ToolEvent)
export interface SessionInfo { conversation_id: string; token: string; engine: string; model: string; stt: string; tts: string; agent: string }
export interface NoticeInfo { code: string; message: string; retryText?: string; service?: string }
/** The one place that decides whether a state change counts. Kept apart from the view, so the audio code uses the same answer. */
export interface Call { phase: Phase; seq: number; session: string }
export interface VoiceState {
  phase: Phase; items: Item[]; partial: string; info: SessionInfo | null; position: { node: string; label: string; path: string[]; language?: string } | null
  metrics: Record<number, Partial<TurnMetric>>; calls: ModelCall[]; notice: NoticeInfo | null
  startedAt: number | null; endedId: string | null; runningTool: string | null
}
export const initial: VoiceState = {
  phase: 'idle', items: [], partial: '', info: null, position: null, metrics: {}, calls: [], notice: null, startedAt: null, endedId: null, runningTool: null,
}

/** Apply a state event from the server. Events for another call, out of order, or not possible from here change nothing. */
export function accept(c: Call, e: Record<string, any>): Call {
  if (e.type === 'ready') return { ...c, session: e.conversation_id, seq: e.seq ?? 0 }
  if (e.type !== 'state' || e.session !== c.session || !(e.seq > c.seq)) return c
  return canMove(c.phase, e.state) ? { ...c, phase: e.state, seq: e.seq } : { ...c, seq: e.seq }
}

export type Action =
  | { type: 'phase'; phase: Phase; notice?: NoticeInfo | null }
  | { type: 'notice'; notice: NoticeInfo | null }
  | { type: 'reset' }
  | { type: 'server'; event: Record<string, any> }

export function reducer(s: VoiceState, a: Action): VoiceState {
  if (a.type === 'reset') return initial
  if (a.type === 'notice') return { ...s, notice: a.notice }
  if (a.type === 'phase') return { ...s, phase: a.phase, notice: a.notice === undefined ? s.notice : a.notice, ...(a.phase === 'completed' || a.phase === 'failed' ? { partial: '', runningTool: null } : {}) }

  const e = a.event
  // Anything still arriving for a turn that was cut off is stale.
  const stale = e.turn != null && s.items.some((i) => i.kind === 'message' && i.role === 'agent' && i.turn === e.turn && i.interrupted)
  switch (e.type) {
    case 'ready':
      return { ...s, info: e as unknown as SessionInfo, startedAt: s.startedAt ?? Date.now(), notice: e.resumed ? null : s.notice }
    case 'providers':
      return { ...s, info: s.info && { ...s.info, stt: e.stt, tts: e.tts } }
    case 'partial':
      return { ...s, partial: e.text }
    case 'transcript':
      return {
        ...s, partial: '', notice: e.role === 'customer' ? null : s.notice,
        items: [...s.items, { kind: 'message', role: e.role, text: e.text, turn: e.turn, done: true }],
      }
    case 'delta': {
      if (stale) return s
      const last = s.items.at(-1)
      if (last?.kind === 'message' && last.role === 'agent' && last.turn === e.turn) {
        return { ...s, items: [...s.items.slice(0, -1), { ...last, text: last.text + e.text }] }
      }
      return { ...s, items: [...s.items, { kind: 'message', role: 'agent', text: e.text.trimStart(), turn: e.turn }] }
    }
    case 'tool_start':
      return { ...s, runningTool: e.name }
    case 'tool': {
      const { type: _, ...tool } = e
      return { ...s, runningTool: null, items: [...s.items, { kind: 'tool', ...(tool as ToolEvent) }] }
    }
    case 'position':
      return { ...s, position: { node: e.node, label: e.label, path: e.path, language: e.language } }
    case 'model':
      return { ...s, calls: [...s.calls, { ...(e as unknown as ModelCall), id: `${e.turn}-${s.calls.length}` }] }
    case 'metric': {
      const { type: _, turn, ...m } = e
      return { ...s, metrics: { ...s.metrics, [turn]: { ...s.metrics[turn], ...m } } }
    }
    case 'interrupted':
      return {
        ...s, runningTool: null, partial: '', metrics: { ...s.metrics, [e.turn]: { ...s.metrics[e.turn], interrupted: true, ...(e.barge_in_ms ? { barge_in_ms: e.barge_in_ms } : {}) } },
        items: s.items.map((i) => (i.kind === 'message' && i.role === 'agent' && i.turn === e.turn ? { ...i, interrupted: true, done: true } : i)),
      }
    case 'turn_done':
      return { ...s, runningTool: null, items: s.items.map((i) => (i.kind === 'message' && i.turn === e.turn ? { ...i, done: true } : i)) }
    case 'error':
      return { ...s, notice: { code: e.code, message: e.message, retryText: e.retry_text, service: e.service }, runningTool: null }
    case 'ended':
      return { ...s, endedId: e.conversation_id, partial: '', runningTool: null }
    default:
      return s
  }
}
