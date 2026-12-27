/** The conversation states. The same table as backend/app/services/call_states.json; a backend test compares them. */
export type Phase = 'idle' | 'requesting_microphone' | 'connecting' | 'listening' | 'speech_detected' | 'processing' | 'generating' | 'speaking'
  | 'interrupted' | 'reconnecting' | 'completed' | 'failed'
export const ALLOWED: Record<Phase, Phase[]> = {
  idle: ['requesting_microphone', 'connecting'],
  requesting_microphone: ['connecting', 'idle', 'failed'],
  connecting: ['speaking', 'listening', 'speech_detected', 'interrupted', 'reconnecting', 'completed', 'failed', 'idle'],
  listening: ['speech_detected', 'processing', 'generating', 'reconnecting', 'completed', 'failed', 'idle'],
  speech_detected: ['processing', 'listening', 'generating', 'reconnecting', 'completed', 'failed', 'idle'],
  processing: ['generating', 'speech_detected', 'listening', 'reconnecting', 'completed', 'failed', 'idle'],
  generating: ['speaking', 'interrupted', 'listening', 'reconnecting', 'completed', 'failed', 'idle'],
  speaking: ['interrupted', 'listening', 'reconnecting', 'completed', 'failed', 'idle'],
  interrupted: ['speech_detected', 'processing', 'generating', 'listening', 'reconnecting', 'completed', 'failed', 'idle'],
  reconnecting: ['listening', 'completed', 'failed', 'idle'],
  completed: ['idle', 'requesting_microphone', 'connecting'],
  failed: ['idle', 'requesting_microphone', 'connecting'],
}
export const canMove = (from: Phase, to: Phase) => ALLOWED[from].includes(to)
/** A call is in progress. */
export const LIVE: Phase[] = ['requesting_microphone', 'connecting', 'listening', 'speech_detected', 'processing', 'generating', 'speaking', 'interrupted', 'reconnecting']
