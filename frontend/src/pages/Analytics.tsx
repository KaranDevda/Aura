import { AudioLines, CheckCheck, Clock3, Download, Gauge, Hand, Headset, MessagesSquare, Wrench } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { BarList, LanguageSplit, ResolutionChart, Ring, SessionsChart, Spark, ToolsChart, TtftChart, TtftHistogram } from '../components/charts'
import { MetricCard, WeekTrend } from '../components/Metrics'
import { Page, useStatus } from '../components/Shell'
import { Badge, Button, buttonClass, cx, DataTable, Empty, Facts, LoadError, PageHeader, Panel, Segmented, Skeleton, useToast } from '../components/ui'
import { api, useApi } from '../lib/api'
import { duration, LANG, ms, OUTCOME, pct, TOOL, when } from '../lib/format'
import type { Analytics as A, Benchmark } from '../lib/types'

const LATENCY: [keyof A['latency'], string, string][] = [
  ['stt_final', 'Speech to text', 'Customer stops speaking to final transcript'],
  ['endpoint', 'Turn accepted', 'Customer stops speaking to the turn being taken. Includes the pause that tells an ended sentence from a short break.'],
  ['moss_ttft', 'Moss first token', 'Request sent to first text delta. Model latency only.'],
  ['tts_first_audio', 'First audio chunk', 'First sentence sent to first audio received'],
  ['audible', 'End to end', 'Customer stops speaking to first audible reply, measured in the browser'],
  ['total', 'Full reply', 'Transcript received to reply fully generated and sent'],
  ['barge_in', 'Interruption', 'Customer begins talking over the agent to the agent falling silent'],
]

function BenchmarkPanel() {
  const { data, reload } = useApi<Benchmark[]>('/benchmarks')
  const status = useStatus()
  const toast = useToast()
  const [busy, setBusy] = useState(false)
  const latest = data?.[0]
  const running = latest?.status === 'running'
  useEffect(() => { if (!running) return; const t = setInterval(reload, 1200); return () => clearInterval(t) }, [running, reload])
  const start = async () => { setBusy(true); try { await api('/benchmarks', 'POST', { n: 30 }); await reload() } catch (e) { toast((e as Error).message, true) } finally { setBusy(false) } }
  const s = latest?.summary
  const values = latest?.samples.map((x) => x.ttft_ms).filter((x): x is number => x != null) ?? []
  const top = Math.max(250, ...values)
  return (
    <Panel title="Moss benchmark" action={<Button small onClick={start} busy={busy || running} disabled={status?.engine !== 'moss'}><Gauge size={14} />{running ? `Running ${s?.n ?? 0} of ${latest.config.n}` : 'Run 30 prompts'}</Button>}>
      {!latest ? <p className="max-w-[64ch] text-soft">{status?.engine === 'moss' ? 'Sends 30 short English, Hindi and Hinglish prompts to Moss one after another and reports time to first token. Uses a small amount of Moss credit.' : <>Needs Moss credentials. <Link to="/integrations" className="link">Set up Moss</Link>, then run it here or with the command in the README.</>}</p> : <div>
        <dl className="flex flex-wrap gap-x-8 gap-y-3">
          {([['Median (p50)', ms(s?.p50)], ['p95', ms(s?.p95)], ['Fastest', ms(s?.min)], ['Slowest', ms(s?.max)], ['Under 200 ms', s?.succeeded ? `${s.under_200} of ${s.succeeded}` : '–'], ['Samples', `${s?.succeeded ?? 0} ok, ${s?.failed ?? 0} failed`]] as const).map(([k, v], i) => <div key={k}><dt className="text-[13px] text-soft">{k}</dt><dd className={cx('font-semibold tabular-nums tracking-[-0.02em]', i < 2 ? 'text-[26px] leading-tight' : 'text-[16px] leading-[33px]')}>{v}</dd></div>)}
        </dl>
        {values.length > 0 && <div className="relative mt-5 h-24" role="img" aria-label={`Time to first token for ${values.length} requests. Median ${ms(s?.p50)}.`}>
          <div className="absolute inset-x-0 border-t border-dashed border-[#a7a4b8]" style={{ bottom: `${(200 / top) * 100}%` }}><span className="absolute -top-5 right-0 bg-surface pl-2 text-[12px] text-soft">200 ms</span></div>
          <div className="flex h-full items-end gap-[2px]">{latest.samples.map((x, i) => <div key={i} title={`${x.prompt}: ${x.ttft_ms == null ? x.error : ms(x.ttft_ms)}`} className="min-w-0 flex-1 rounded-t-sm hover:brightness-110" style={{ height: `${((x.ttft_ms ?? 0) / top) * 100}%`, background: '#6358dd' }} />)}</div>
        </div>}
        <p className="mt-4 text-[12.5px] text-soft">{when(latest.created_at)}. {latest.config.model} from {latest.config.host}, {latest.config.warmup} warm-up calls not scored. {latest.config.method}</p>
        {latest.status === 'failed' && <p className="mt-2 text-danger-ink">This run did not finish{latest.samples.at(-1)?.error ? ` (${latest.samples.at(-1)!.error})` : ''}.</p>}
      </div>}
    </Panel>
  )
}

/** Everything on this page as one file. Text starting with = + - @ is quoted so a spreadsheet does not run it. */
function exportCsv(d: A) {
  const cell = (v: unknown) => { const t = String(v ?? ''); return `"${(/^[=+@-]/.test(t) && Number.isNaN(Number(t)) ? `'${t}` : t).replaceAll('"', '""')}"` }
  const rows: unknown[][] = [
    ['Section', 'Name', 'Value', 'Average', 'p50', 'p95', 'Samples'],
    ...([['Conversations', d.sessions], ['Completed', d.completed], ['Resolved', d.successful], ['Failed', d.failed], ['Resolution rate', d.resolution_rate], ['Escalation rate', d.handoff_rate], ['Tool success', d.tool_success]] as const).map(([k, v]) => ['Total', k, v]),
    ...LATENCY.map(([k, l]) => ['Latency (ms)', l, '', d.latency[k].avg, d.latency[k].p50, d.latency[k].p95, d.latency[k].n]),
    ...d.per_day.map((x) => ['Conversations by day', x.date, x.sessions]), ...Object.entries(d.languages).map(([k, v]) => ['Language', LANG[k] ?? k, v]),
    ...Object.entries(d.outcomes).map(([k, v]) => ['Outcome', OUTCOME[k] ?? k, v]), ...d.tools.map((t) => ['Tool succeeded', TOOL[t.name] ?? t.name, t.ok]), ...d.agents.map((a) => ['Agent resolved', a.name, a.resolved, '', a.ttft_p50, '', a.sessions]),
  ]
  const url = URL.createObjectURL(new Blob(['\ufeff' + rows.map((r) => r.map(cell).join(',')).join('\r\n')], { type: 'text/csv' }))
  Object.assign(document.createElement('a'), { href: url, download: `aura-analytics-${d.days}-days.csv` }).click()
  URL.revokeObjectURL(url)
}

export default function Analytics() {
  const [days, setDays] = useState(14)
  const { data: d, error, reload } = useApi<A>(`/analytics?days=${days}`)
  if (error) return <Page><LoadError message={error} retry={reload} /></Page>
  if (!d) return <Page><Skeleton className="h-96" /></Page>
  const none = <p className="text-soft">No calls in this period.</p>
  return (
    <Page wide>
      <PageHeader title="Analytics" description="Calculated from stored sessions. Samples and workflow tests are left out, and offline replies never count as Moss latency."
        actions={<><Segmented label="Period" value={days} onChange={setDays} options={[[7, '7 days'], [14, '14 days'], [30, '30 days']]} /><Button onClick={() => exportCsv(d)}><Download size={15} />Export CSV</Button></>} />
      <div className="mb-5 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <MetricCard className="xl:col-span-2" skin="violet" big label="Conversations" icon={MessagesSquare} value={d.sessions} note={`${d.completed} completed, ${d.failed} failed`} trend={<WeekTrend days={d.per_day} />} aside={d.sessions > 0 && <Spark values={d.per_day.map((x) => x.sessions)} className="h-20 w-[46%] shrink-0" />} />
        <MetricCard className="xl:col-span-2" skin="mint" big label="Resolution rate" icon={CheckCheck} value={d.resolution_rate} format={pct} note={`${d.successful} solved without a person`} aside={d.resolution_rate != null && <Ring value={d.resolution_rate} size={92}><CheckCheck size={20} className="text-mint-ink" /></Ring>} />
        <MetricCard skin="warm" label="Escalation rate" icon={Headset} value={d.handoff_rate} format={pct} note={`${d.handoffs} sent to the team`} />
        <MetricCard label="Tool success" icon={Wrench} value={d.tool_success} format={pct} note={`${d.tool_runs} runs, ${d.tools_blocked} held or blocked`} />
        <MetricCard label="Average length" icon={Clock3} value={d.avg_duration_s} format={duration} note="Minutes and seconds" />
        <MetricCard skin="blue" label="Interruptions" icon={Hand} value={d.interruptions} note="Replies cut off by callers" />
      </div>
      <div className="grid gap-5 lg:grid-cols-2">
        <Panel title="Conversation volume">{d.sessions ? <SessionsChart data={d.per_day} /> : <Empty icon={AudioLines} title="No calls in this period" action={<Link to="/voice" className={buttonClass()}>Start a call</Link>} />}</Panel>
        <Panel title="Resolution rate" note="Share of each day’s conversations.">{d.sessions ? <ResolutionChart data={d.per_day} height={246} /> : <Empty icon={CheckCheck} title="Nothing to show yet">Appears with the first finished call.</Empty>}</Panel>
      </div>
      <Panel className="mt-5 overflow-hidden" title="Latency" note="The 200 ms target applies to the Moss first token only, not to the whole reply." flush>
        <DataTable rows={LATENCY} id={([k]) => k} columns={[
          { head: 'Stage', cell: ([, label, hint]) => <><span className="font-medium">{label}</span><span className="block text-[13px] text-soft">{hint}</span></> },
          ...(['avg', 'p50', 'p95'] as const).map((f) => ({ head: f === 'avg' ? 'Average' : f, right: true, className: 'tabular-nums font-medium', cell: ([k]: (typeof LATENCY)[number]) => ms(d.latency[k][f]) })),
          { head: 'Samples', right: true, className: 'tabular-nums text-soft', cell: ([k]) => d.latency[k].n },
        ]} />
        {d.latency.audible_offline.n > 0 && <p className="border-t px-6 py-3 text-[13px] text-soft">Not included: {d.latency.audible_offline.n} spoken {d.latency.audible_offline.n === 1 ? 'turn' : 'turns'} answered by the offline engine.</p>}
      </Panel>
      <div className="mt-5 grid gap-5 lg:grid-cols-2">
        <Panel title="Moss first token, daily median">{d.latency.moss_ttft.n ? <TtftChart data={d.per_day} /> : <Empty icon={Gauge} title="No Moss replies in this period">This fills in after a call answered by Moss.</Empty>}</Panel>
        <Panel title="Moss first token, distribution">{d.ttft_histogram.length ? <TtftHistogram data={d.ttft_histogram} /> : <Empty icon={Gauge} title="No Moss replies in this period">Shows how many replies fell in each 50 ms step.</Empty>}</Panel>
      </div>
      <div className="mt-5"><BenchmarkPanel /></div>
      <div className="mt-5 grid gap-5 lg:grid-cols-2">
        <Panel title="Tools">{d.tools.length ? <ToolsChart data={d.tools} /> : <p className="text-soft">No tools were used in this period.</p>}</Panel>
        <Panel title="Agent performance" flush>{d.agents.length ? <DataTable min={420} rows={d.agents} id={(a) => a.name} columns={[
          { head: 'Agent', cell: (a) => a.name, className: 'font-medium' }, { head: 'Calls', right: true, cell: (a) => a.sessions }, { head: 'Resolved', right: true, cell: (a) => a.resolved }, { head: 'Handoffs', right: true, cell: (a) => a.handoffs }, { head: 'First token p50', right: true, cell: (a) => ms(a.ttft_p50) },
        ]} /> : <div className="px-6 pb-6">{none}</div>}</Panel>
        <Panel title="Languages">{Object.keys(d.languages).length ? <LanguageSplit data={d.languages} name={(k) => LANG[k] ?? k} /> : none}</Panel>
        <Panel title="How calls ended">{Object.keys(d.outcomes).length ? <BarList items={Object.entries(d.outcomes).sort((a, b) => b[1] - a[1]).map(([k, v]) => ({ label: OUTCOME[k] ?? k, value: v }))} /> : none}</Panel>
        <Panel className="lg:col-span-2" title="Moss usage">{d.moss.calls ? <Facts rows={([['Requests', d.moss.calls], ['Failed requests', d.moss.errors], ['Input tokens', d.moss.input_tokens], ['From prefix cache', d.moss.cached_tokens], ['Output tokens', d.moss.output_tokens]] as [string, number][]).map(([k, v]) => [k, v.toLocaleString('en-IN')])} /> : <p className="text-soft">No Moss requests in this period. {d.offline_sessions > 0 && <Badge tone="amber">{d.offline_sessions} offline {d.offline_sessions === 1 ? 'session' : 'sessions'}</Badge>}</p>}</Panel>
      </div>
    </Page>
  )
}
