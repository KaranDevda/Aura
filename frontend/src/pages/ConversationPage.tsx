import { ArrowLeft, Download, Trash2 } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { Person } from '../components/Avatar'
import { Bubble, ToolLine } from '../components/Session'
import { Page } from '../components/Shell'
import { Badge, Button, buttonClass, cardClass, Confirm, cx, DataTable, Facts, IconButton, LoadError, OUTCOME_TONE, Panel, Segmented, Skeleton, useToast } from '../components/ui'
import { api, request, useApi } from '../lib/api'
import { clock, duration, EVENT, inr, LANG, longDay, ms, ORDER_STATUS, OUTCOME, PROVIDER, TOOL, when, words } from '../lib/format'
import type { ConversationDetail } from '../lib/types'
import { ORDER_TONE } from './Orders'

function Recording({ id }: { id: string }) {
  const [url, setUrl] = useState('')
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    let made = ''
    request(`/conversations/${id}/recording`).then((r) => r.blob()).then((b) => { made = URL.createObjectURL(b); setUrl(made) }, () => setFailed(true))
    return () => { if (made) URL.revokeObjectURL(made) }
  }, [id])
  return failed ? <p className="text-soft">The recording could not be loaded.</p> : <audio controls src={url || undefined} className="h-10 w-full" />
}

const DOT: Record<string, string> = { customer_spoke: 'bg-text', customer_typed: 'bg-text', stt_completed: 'bg-text', model_started: 'bg-accent', first_token: 'bg-accent', tool_called: 'bg-[#e6a23c]', tool_returned: 'bg-[#e6a23c]', tool_blocked: 'bg-[#dc5a68]', interrupted: 'bg-[#dc5a68]' }

/** What happened, in order, with the time from the start of each turn. */
function Timeline({ events, offline }: { events: ConversationDetail['events']; offline: boolean }) {
  const label = (kind: string) => (offline ? { model_started: 'Rules engine started', first_token: 'First words' }[kind] : undefined) ?? EVENT[kind] ?? words(kind)
  const turns = [...new Set(events.map((e) => e.turn))]
  return (
    <ol className="space-y-6">
      {turns.map((t) => {
        const list = events.filter((e) => e.turn === t).sort((a, b) => a.at.localeCompare(b.at))
        const zero = new Date(list[0].at).getTime()
        return (
          <li key={t}>
            <p className="mb-2 text-[13px] font-semibold">{t === 0 ? 'Greeting' : `Turn ${t}`}</p>
            <ol>{list.map((e, i) => {
              const [name, code] = e.kind.startsWith('tool_') ? e.detail.split(': ') : []
              return (
                <li key={i} className="grid grid-cols-[62px_9px_minmax(0,1fr)] items-start gap-3 text-[13.5px]">
                  <span className="num pt-0.5 text-right text-[12px] text-soft">+{ms(new Date(e.at).getTime() - zero)}</span>
                  <span className="flex h-full flex-col items-center"><span className={cx('mt-[7px] size-[9px] shrink-0 rounded-full', DOT[e.kind] ?? 'bg-[#2a9d7c]')} />{i < list.length - 1 && <span className="mt-1 w-px flex-1 bg-line-strong" />}</span>
                  <span className="pb-2.5">{label(e.kind)}<span className="text-soft">{name ? ` ${TOOL[name] ?? name}${code && code !== 'ok' ? `, ${words(code).toLowerCase()}` : ''}` : e.detail && !(offline && ['model_started', 'first_token'].includes(e.kind)) && ` ${e.detail}`}</span></span>
                </li>
              )
            })}</ol>
          </li>
        )
      })}
    </ol>
  )
}

export default function ConversationPage() {
  const { id } = useParams()
  const { data: c, error, reload } = useApi<ConversationDetail>(`/conversations/${id}`)
  const [removing, setRemoving] = useState(false)
  const [view, setView] = useState<'transcript' | 'timeline'>('transcript')
  const toast = useToast()
  const navigate = useNavigate()
  if (error) return <Page><LoadError message={error === 'Not found' ? 'This conversation does not exist. It may have been deleted, or belong to another workspace.' : error} retry={reload} /></Page>
  if (!c) return <Page><Skeleton className="h-96" /></Page>
  const download = async () => {
    try {
      const url = URL.createObjectURL(await (await request(`/conversations/${id}/export`)).blob())
      Object.assign(document.createElement('a'), { href: url, download: `conversation-${id}.txt` }).click()
      URL.revokeObjectURL(url)
    } catch (e) { toast((e as Error).message, true) }
  }
  // Tools ran between the customer's words and the agent's reply, so sort by turn, then role.
  const timeline = [
    ...c.messages.map((m, i) => ({ key: m.id, turn: m.turn, order: m.role === 'customer' ? 0 : 2, i, node: <Bubble role={m.role} text={m.text} interrupted={m.interrupted} agent={c.agent_name} /> })),
    ...c.tools.map((t, i) => ({ key: t.id, turn: t.turn, order: 1, i, node: <ToolLine name={t.name} status={t.status} result={t.result} duration={t.duration_ms} by={t.requested_by} /> })),
  ].sort((a, b) => (c.is_sample ? a.i - b.i : a.turn - b.turn || a.order - b.order || a.i - b.i))
  const facts: [string, string][] = [
    ['Agent', c.agent_name], ['Language', LANG[c.language] ?? c.language], ['Length', duration(c.duration_s)],
    ['Engine', c.engine === 'moss' ? 'Moss Inference' : c.engine === 'offline' ? 'Offline rules, not AI' : 'Sample data'],
    ['Channel', { voice: 'Browser voice', text: 'Typed', flow_test: 'Workflow test' }[c.channel] ?? c.channel],
    ...(c.channel === 'voice' ? [['Speech', `${PROVIDER[c.stt] ?? c.stt} in, ${PROVIDER[c.tts] ?? c.tts} out`] as [string, string]] : []),
    ...(c.customer_phone ? [['Phone', c.customer_phone] as [string, string]] : []), ['ID', c.id],
  ]
  return (
    <Page wide>
      <Link to="/conversations" className="mb-5 inline-flex items-center gap-1.5 text-[13.5px] font-medium text-soft transition-colors hover:text-text"><ArrowLeft size={15} />All conversations</Link>
      <div className="mb-8 flex flex-wrap items-center gap-x-4 gap-y-4">
        <span className="[&>span]:size-14 [&>span]:text-[18px]"><Person name={c.customer_name} /></span>
        <div className="min-w-0">
          <h1 className="text-[32px] font-semibold leading-tight tracking-[-0.035em]">{c.customer_name || 'Unknown caller'}</h1>
          <p className="mt-0.5 flex flex-wrap items-center gap-2 text-soft">{when(c.started_at)}
            <Badge dot tone={c.status === 'failed' ? 'red' : c.status === 'active' ? 'violet' : OUTCOME_TONE[c.outcome]}>{c.status === 'active' ? 'Live now' : c.status === 'failed' ? 'Failed' : OUTCOME[c.outcome]}</Badge>{c.is_sample && <Badge>Sample data</Badge>}</p>
        </div>
        <div className="ml-auto flex items-center gap-1.5"><Button onClick={download}><Download size={15} />Export transcript</Button><IconButton label="Delete conversation" className="!size-10" onClick={() => setRemoving(true)}><Trash2 size={17} /></IconButton></div>
      </div>
      <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_350px]">
        <Panel title="What happened" action={<Segmented tabs small label="View" value={view} onChange={setView} options={[['transcript', 'Transcript'], ['timeline', 'Timeline']]} />}>
          {view === 'transcript' ? <div className="space-y-4">{timeline.map((t) => <div key={t.key}>{t.node}</div>)}</div>
            : c.events.length ? <Timeline events={c.events} offline={c.engine === 'offline'} /> : <p className="text-soft">{c.is_sample ? 'Sample conversations have no recorded timings.' : 'This conversation was saved before timelines were recorded.'}</p>}
        </Panel>
        <div className="space-y-5">
          {c.summary && <Panel title="Summary"><p>{c.summary}</p><p className="mt-2 text-[12.5px] text-soft">{c.is_sample ? 'Written for the sample.' : 'Built from the recorded actions, not written by a model.'}</p></Panel>}
          {c.order && <section className={cx(cardClass, 'p-6')}>
            <div className="flex items-center justify-between gap-3"><p className="text-[18px] font-semibold tabular-nums">{c.order.number}</p><Badge tone={ORDER_TONE[c.order.status]}>{ORDER_STATUS[c.order.status]}</Badge></div>
            <p className="mt-1 text-soft">{c.order.items.map((i) => i.name).join(', ')}, {inr(c.order.total_inr)}</p>
            {c.order.cancelled_in === c.id && <p className="mt-2">Cancelled on this call. <span className="num font-medium text-mint-ink">{c.order.cancel_reference}</span></p>}
            <Link to="/orders" className={`${buttonClass('secondary', true)} mt-3`}>Open orders</Link>
          </section>}
          {c.tickets.map((t) => <section key={t.id} className={cx(cardClass, 'p-6')}><div className="flex items-center justify-between gap-3"><p className="text-[16px] font-semibold tabular-nums">{t.reference}</p><Badge tone={t.status === 'open' ? 'amber' : 'neutral'}>{words(t.status)}</Badge></div><p className="mt-1 text-soft">{t.summary}</p><Link to="/queue" className={`${buttonClass('secondary', true)} mt-3`}>Open queue</Link></section>)}
          {c.booking && <section className="rounded-card border border-[#cfeee1] bg-[linear-gradient(150deg,#f3fbf7,#ddf5ec)] p-6">
            <p className="text-[13px] text-soft">Booking {c.booking.status}</p>
            <p className="mt-0.5 text-[22px] font-semibold tabular-nums text-mint-ink">{c.booking.reference}</p>
            <p className="mt-1">{c.booking.service}</p><p className="text-soft">{longDay(c.booking.date)} at {clock(c.booking.time)}</p>
            <Link to="/bookings" className={`${buttonClass('secondary', true)} mt-3`}>All bookings</Link>
          </section>}
          {c.has_recording && <Panel title="Recording"><Recording id={c.id} /></Panel>}
          <Panel title="Details"><Facts rows={facts} /></Panel>
        </div>
      </div>
      {c.turns.length > 0 && <Panel className="mt-5 overflow-hidden" title="Latency by turn" flush><DataTable rows={c.turns} id={(t) => t.turn} columns={[
        { head: 'Turn', cell: (t) => t.turn }, ...([
          ['Speech to text', (t) => t.stt_final_ms], ['Turn accepted', (t) => t.endpoint_ms], [c.engine === 'moss' ? 'Moss first token' : 'First text (offline)', (t) => (c.engine === 'moss' ? c.model_calls.find((m) => m.turn === t.turn && m.ttft_ms != null)?.ttft_ms : t.first_text_ms)],
          ['First audio', (t) => t.tts_first_audio_ms], ['End to end', (t) => t.audible_ms], ['Full reply', (t) => t.total_ms], ['Interruption', (t) => t.barge_in_ms],
        ] as [string, (t: ConversationDetail['turns'][number]) => number | null | undefined][]).map(([head, get]) => ({ head, right: true, className: 'tabular-nums', cell: (t: ConversationDetail['turns'][number]) => ms(get(t)) })),
        { head: '', right: true, cell: (t) => t.interrupted && <Badge tone="amber">Interrupted</Badge> },
      ]} /></Panel>}
      {c.model_calls.length > 0 && <Panel className="mt-5 overflow-hidden" title="Moss requests" flush><DataTable rows={c.model_calls} id={(m) => m.id} columns={[
        { head: 'Turn', cell: (m) => m.turn }, { head: 'Request id', cell: (m) => m.request_id || '–', className: 'num text-[13px]' }, { head: 'First token', right: true, cell: (m) => (m.ttft_ms == null ? 'tool call' : ms(m.ttft_ms)) }, { head: 'Total', right: true, cell: (m) => ms(m.total_ms) },
        { head: 'Input', right: true, cell: (m) => m.input_tokens ?? '–' }, { head: 'Cached', right: true, cell: (m) => m.cached_tokens ?? '–' }, { head: 'Output', right: true, cell: (m) => m.output_tokens ?? '–' }, { head: 'Status', cell: (m) => words(m.status) },
      ]} /></Panel>}
      <Confirm open={removing} onClose={() => setRemoving(false)} title="Delete this conversation?" body="The transcript, timings and any recording are removed. Bookings, orders and tickets from the call are kept." action="Delete"
        onConfirm={async () => { try { await api(`/conversations/${id}`, 'DELETE'); navigate('/conversations') } catch (e) { toast((e as Error).message, true) } }} />
    </Page>
  )
}
