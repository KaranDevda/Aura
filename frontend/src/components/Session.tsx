/** Pieces shared by the live console, the flow test panel and saved conversations. */
import { motion } from 'framer-motion'
import { Ban, Check, CircleAlert, Hand, Loader2 } from 'lucide-react'
import { useEffect, useRef } from 'react'
import { ms, TOOL, toolSummary } from '../lib/format'
import type { Item, Phase } from '../lib/voiceState'
import { cx } from './ui'

export const PHASE: Record<Phase, { label: string; hint: string; color: string }> = {
  idle: { label: 'Ready when you are', hint: 'The microphone is off until you start.', color: 'var(--color-text)' },
  requesting_microphone: { label: 'Microphone', hint: 'Allow the microphone in your browser.', color: 'var(--color-soft)' },
  connecting: { label: 'Connecting', hint: 'Opening the call.', color: 'var(--color-soft)' },
  listening: { label: 'Listening', hint: 'Go ahead, speak naturally.', color: 'var(--color-blue-ink)' },
  speech_detected: { label: 'Listening', hint: 'I can hear you.', color: 'var(--color-blue-ink)' },
  processing: { label: 'Processing', hint: 'Checking that you have finished.', color: 'var(--color-action-deep)' },
  generating: { label: 'Thinking', hint: 'Working out the reply.', color: 'var(--color-action-deep)' },
  speaking: { label: 'Speaking', hint: 'Talk over the agent to interrupt it.', color: 'var(--color-action)' },
  interrupted: { label: 'Interrupted', hint: 'The agent stopped and is listening.', color: 'var(--color-warn-ink)' },
  reconnecting: { label: 'Reconnecting', hint: 'Your conversation is kept.', color: 'var(--color-warn-ink)' },
  completed: { label: 'Call ended', hint: 'The conversation has been saved.', color: 'var(--color-text)' },
  failed: { label: 'Call stopped', hint: '', color: 'var(--color-danger-ink)' },
}

export function ToolLine({ name, status, result, duration, by }: { name: string; status: string; result: Record<string, unknown>; duration?: number; by?: string }) {
  const held = result.code === 'confirmation_required'
  const Icon = held ? Hand : status === 'ok' ? Check : status === 'blocked' ? Ban : CircleAlert
  return (
    <div className="flex items-start gap-2.5 rounded-xl border border-line bg-canvas px-3 py-2.5 text-[13px]">
      <span className={cx('grid size-6 shrink-0 place-items-center rounded-full', status === 'ok' ? 'bg-mint text-mint-ink' : held || status === 'blocked' ? 'bg-warn text-warn-ink' : 'bg-danger text-danger-ink')}><Icon size={13} strokeWidth={2.2} /></span>
      <div className="min-w-0 flex-1 leading-snug">
        <p className="flex min-h-6 items-center justify-between gap-2"><span className="font-medium">{TOOL[name] ?? name}</span>
          {duration != null && status !== 'blocked' && <span className="num shrink-0 text-[11.5px] text-soft" title={by === 'orchestrator' ? 'Looked up before the model was called' : 'Requested by the model'}>{duration < 1 ? '<1 ms' : ms(duration)}</span>}</p>
        <p className="break-words text-soft">{toolSummary(name, status, result)}</p>
      </div>
    </div>
  )
}

export function Bubble({ role, text, interrupted, streaming, agent }: { role: 'customer' | 'agent'; text: string; interrupted?: boolean; streaming?: boolean; agent: string }) {
  const customer = role === 'customer'
  return (
    <div className={cx('max-w-[88%]', customer && 'ml-auto text-right')}>
      <p className="mb-1 px-1 text-[12px] text-soft">{customer ? 'Customer' : agent}{interrupted && <span className="font-medium text-warn-ink"> · interrupted</span>}</p>
      <p className={cx('inline-block whitespace-pre-wrap break-words rounded-[18px] px-4 py-2.5 text-left text-[14.5px] leading-relaxed', customer ? 'rounded-tr-md bg-accent-soft' : 'rounded-tl-md bg-sunk', interrupted && 'text-soft')}>
        {text}
        {streaming && <motion.span aria-hidden className="ml-0.5 inline-block h-[1em] w-[2px] translate-y-[2px] bg-accent" animate={{ opacity: [1, 0] }} transition={{ repeat: Infinity, duration: 0.5, repeatType: 'reverse' }} />}
      </p>
    </div>
  )
}

export function LiveTranscript({ items, partial, runningTool, agent, empty }: { items: Item[]; partial: string; runningTool: string | null; agent: string; empty: string }) {
  const box = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const b = box.current
    if (b && b.scrollHeight - b.scrollTop - b.clientHeight < 240) b.scrollTop = b.scrollHeight // only follow if the reader is at the bottom
  }, [items, partial, runningTool])
  return (
    <div ref={box} role="log" aria-label="Transcript" tabIndex={0} className="h-full space-y-4 overflow-y-auto px-5 py-4">
      {!items.length && !partial && <p className="max-w-[40ch] text-soft">{empty}</p>}
      {items.map((i, n) => (
        <motion.div key={n} initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.2, ease: [0.2, 0, 0, 1] }}>
          {i.kind === 'message' ? <Bubble role={i.role} text={i.text} interrupted={i.interrupted} streaming={i.role === 'agent' && !i.done} agent={agent} />
            : <ToolLine name={i.name} status={i.status} result={i.result} duration={i.duration_ms} by={i.requested_by} />}
        </motion.div>
      ))}
      {runningTool && <p className="flex items-center gap-2 px-1 text-[13px] font-medium text-action"><Loader2 size={14} className="animate-spin" />{TOOL[runningTool] ?? runningTool}…</p>}
      {partial && <div className="ml-auto max-w-[88%] text-right"><p className="mb-1 px-1 text-[12px] text-soft">Customer</p><p className="inline-block rounded-[18px] rounded-tr-md border border-dashed border-lilac px-4 py-2.5 text-left text-[14.5px] text-soft">{partial}</p></div>}
    </div>
  )
}
