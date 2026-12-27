import { ArrowUpRight, AudioLines, BookOpen, Bot, CheckCheck, Gauge, Headset, MessagesSquare, Plus, Timer, Workflow, Wrench } from 'lucide-react'
import type { ReactNode } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { AgentAvatar, Person } from '../components/Avatar'
import { LanguageSplit, ResolutionChart, Ring, SessionsChart, Spark } from '../components/charts'
import { HeroWave } from '../components/HeroWave'
import { MetricCard, TargetScale, WeekTrend } from '../components/Metrics'
import { Page, useStatus } from '../components/Shell'
import { Badge, buttonClass, DataTable, Empty, IconTile, LoadError, Notice, OUTCOME_TONE, Panel, Skeleton, type Tone } from '../components/ui'
import { useApi } from '../lib/api'
import { duration, LANG, ms, OUTCOME, pct, PROVIDER, when } from '../lib/format'
import type { Agent, Analytics, Conversation, QueueItem } from '../lib/types'

const More = ({ to, children }: { to: string; children: ReactNode }) => <Link to={to} className="inline-flex items-center gap-1 text-[13px] font-medium text-action transition-colors hover:text-action-deep">{children}<ArrowUpRight size={14} /></Link>

function Hero() {
  return (
    <section className="relative mb-7 overflow-hidden rounded-[28px] border bg-surface shadow-card">
      <HeroWave className="absolute inset-y-0 right-[-4%] h-full w-full opacity-35 sm:w-[78%] sm:opacity-100 lg:w-[66%]" />
      <div className="absolute inset-0 bg-[linear-gradient(90deg,#fff_26%,#ffffffc9_44%,#fff0_70%)]" aria-hidden />
      <div className="relative flex min-h-[330px] flex-wrap items-end justify-between gap-x-10 gap-y-8 p-6 sm:p-10 lg:p-12">
        <div className="max-w-[620px]">
          <p className="mb-4 text-[12px] font-semibold tracking-[0.09em] text-action">YOUR VOICE AI WORKSPACE</p>
          <h1 className="text-[38px] font-semibold leading-[1.03] tracking-[-0.045em] sm:text-[54px]">Every conversation, intelligently handled.</h1>
          <p className="mt-5 max-w-[46ch] text-[16px] leading-relaxed text-soft">Build, deploy and monitor AI voice agents that turn conversations into real outcomes.</p>
        </div>
        <div className="flex flex-wrap gap-2.5">
          <Link to="/agents?new=1" className={buttonClass()}><Plus size={16} />Create agent</Link>
          <Link to="/voice" className={buttonClass('primary')}><AudioLines size={16} />Test live agent</Link>
        </div>
      </div>
    </section>
  )
}

export default function Overview() {
  const status = useStatus()
  const navigate = useNavigate()
  const a = useApi<Analytics>('/analytics?days=14')
  const c = useApi<{ items: Conversation[] }>('/conversations?limit=6')
  const agents = useApi<Agent[]>('/agents')
  const queue = useApi<QueueItem[]>('/queue')
  const all = [a, c, agents, queue]
  const error = all.find((x) => x.error)?.error
  if (error) return <Page wide><LoadError message={error} retry={() => all.forEach((x) => void x.reload())} /></Page>
  if (!a.data || !c.data || !agents.data || !queue.data) return <Page wide><Skeleton className="h-[330px]" /><div className="mt-6 grid gap-4 md:grid-cols-3"><Skeleton className="h-48" /><Skeleton className="h-48" /><Skeleton className="h-48" /></div><Skeleton className="mt-6 h-80" /></Page>
  const d = a.data, { moss_ttft: ttft, audible } = d.latency
  const waiting = queue.data.filter((q) => q.status === 'open').length
  const actions: [string, string, string, typeof Bot, Tone][] = [
    ['/agents?new=1', 'Create an agent', 'Name, role and workflow', Bot, 'violet'], ['/flows?new=1', 'Create a workflow', 'Start from a working flow', Workflow, 'blue'],
    ['/knowledge?new=1', 'Add an FAQ', 'Used on the next call', BookOpen, 'mint'], ['/queue', 'Review the queue', waiting ? `${waiting} waiting` : 'Nothing waiting', Headset, 'amber'],
  ]
  return (
    <Page wide>
      <Hero />
      {status && ['not_configured', 'error'].includes(status.moss.state) && <div className="mb-7"><Notice tone={status.moss.state === 'error' ? 'red' : 'amber'} action={<Link to="/integrations" className={buttonClass('secondary', true)}>Set up Moss</Link>}>{status.moss.state === 'error' ? `Moss disconnected. ${status.moss.message}` : 'Moss Inference is not connected, so agents cannot take calls yet. Add a project ID and key. Until then you can try the offline demo in Live Voice.'}</Notice></div>}

      <div className="mb-4 flex items-baseline justify-between"><h2 className="text-[19px] font-semibold">Last 14 days</h2><More to="/analytics">Analytics</More></div>
      <div className="mb-7 grid gap-4 md:grid-cols-6 xl:grid-cols-12">
        <MetricCard className="md:col-span-6 xl:col-span-5" skin="violet" big label="Total conversations" icon={MessagesSquare} value={d.sessions} trend={<WeekTrend days={d.per_day} />}
          note={d.active ? `${d.active} live now, ${d.completed} completed` : `${d.completed} completed, ${d.failed} failed`} aside={d.sessions > 0 && <Spark values={d.per_day.map((x) => x.sessions)} className="h-20 w-[46%] shrink-0" />} />
        <MetricCard className="md:col-span-3 xl:col-span-4" skin="mint" big label="Successfully resolved" icon={CheckCheck} value={d.successful} note="Solved on the call, without a person" aside={d.resolution_rate != null && <Ring value={d.resolution_rate} size={92}>{pct(d.resolution_rate)}</Ring>} />
        <MetricCard className="md:col-span-3" label="Average model TTFT" icon={Gauge} value={ttft.avg} format={ms} note={ttft.n ? `Moss first token, ${ttft.n} replies` : 'Moss first token. Appears after a Moss reply.'} footer={<TargetScale value={ttft.avg} target={200} max={400} />} />
        <MetricCard className="md:col-span-2 xl:col-span-4" skin="blue" label="First audio latency" icon={Timer} value={audible.avg} format={ms} note={audible.n ? `From the end of speech to the first sound, ${audible.n} turns` : 'From the end of speech to the first sound heard'} />
        <MetricCard className="md:col-span-2 xl:col-span-4" label="Tool execution success" icon={Wrench} value={d.tool_success} format={pct} note={d.tool_runs ? `${d.tool_runs} actions run by agents` : 'No actions run yet'}
          footer={d.tool_success != null && <span className="block h-2 rounded-full bg-sunk"><span className="block h-full rounded-full bg-[#2a9d7c] transition-[width] duration-700" style={{ width: pct(d.tool_success) }} /></span>} />
        <MetricCard className="md:col-span-2 xl:col-span-4" skin="warm" to="/queue" label="Human handoffs" icon={Headset} value={d.handoffs} note={waiting ? `${waiting} ${waiting === 1 ? 'item' : 'items'} waiting in the queue` : 'The queue is clear'} trend={<ArrowUpRight size={17} className="text-warn-ink" />} />
      </div>

      <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,1.85fr)_minmax(0,1fr)]">
        <div className="grid min-w-0 gap-5">
          <Panel title="Conversation activity" note="Real sessions per day. Samples are not counted.">
            {d.sessions ? <SessionsChart data={d.per_day} /> : <Empty icon={AudioLines} title="No calls yet" action={<Link to="/voice" className={buttonClass()}>Make the first call</Link>}>This chart fills in from real sessions only.</Empty>}
          </Panel>
          <Panel title="Resolution trend" note="Share of each day’s conversations the agent solved.">
            {d.sessions ? <ResolutionChart data={d.per_day} /> : <Empty compact title="Nothing to show yet">Appears with the first finished call.</Empty>}
          </Panel>
          <Panel title="Recent conversations" action={<More to="/conversations">See all</More>} flush>
            {c.data.items.length ? <>
              <div className="hidden md:block"><DataTable min={600} rows={c.data.items} id={(x) => x.id} onOpen={(x) => navigate(`/conversations/${x.id}`)} columns={[
                { head: 'Customer', cell: (x) => <span className="flex items-center gap-3"><Person name={x.customer_name} /><span className="min-w-0"><Link to={`/conversations/${x.id}`} onClick={(e) => e.stopPropagation()} className="block font-medium">{x.customer_name || 'Unknown caller'}</Link><span className="line-clamp-1 max-w-[38ch] text-[13px] text-soft">{x.is_sample ? 'Sample data. ' : ''}{x.summary}</span></span></span> },
                { head: 'Outcome', cell: (x) => <Badge tone={x.status === 'active' ? 'violet' : OUTCOME_TONE[x.outcome]} dot>{x.status === 'active' ? 'Live now' : OUTCOME[x.outcome] ?? x.outcome}</Badge> },
                { head: 'Length', cell: (x) => duration(x.duration_s), className: 'tabular-nums text-soft' },
                { head: 'Started', cell: (x) => when(x.started_at), className: 'whitespace-nowrap text-soft', right: true },
              ]} /></div>
              <ul className="divide-y md:hidden">{c.data.items.map((x) => <li key={x.id}><Link to={`/conversations/${x.id}`} className="row-link flex items-center gap-3 px-5 py-3.5"><Person name={x.customer_name} /><span className="min-w-0 flex-1"><span className="block truncate font-medium">{x.customer_name || 'Unknown caller'}</span><span className="block text-[13px] text-soft">{x.is_sample && 'Sample, '}{when(x.started_at)}</span></span><Badge tone={OUTCOME_TONE[x.outcome]}>{x.status === 'active' ? 'Live now' : OUTCOME[x.outcome] ?? x.outcome}</Badge></Link></li>)}</ul>
            </> : <Empty icon={MessagesSquare} title="No conversations yet">They are saved here when a call ends.</Empty>}
          </Panel>
        </div>

        <div className="grid min-w-0 gap-5 md:grid-cols-2 xl:grid-cols-1">
          <Panel title="Live agent status" note={d.active ? `${d.active} ${d.active === 1 ? 'call' : 'calls'} in progress` : 'No calls in progress'} flush>
            <ul className="px-3 pb-3">
              {agents.data.slice(0, 5).map((x) => <li key={x.id}><Link to={`/voice/${x.id}`} className="flex items-center gap-3 rounded-xl px-3 py-2.5 transition-colors hover:bg-sunk">
                <AgentAvatar agent={x} /><span className="min-w-0 flex-1"><span className="block truncate font-medium">{x.name}</span><span className="block truncate text-[13px] text-soft">{x.config.languages.map((l) => LANG[l]).join(', ')}</span></span>
                {!x.active ? <Badge>Inactive</Badge> : x.workflow_id ? <Badge tone="mint" dot>Ready</Badge> : <Badge tone="amber">No workflow</Badge>}
              </Link></li>)}
              {!agents.data.length && <li><Empty compact icon={Bot} title="No agents yet" action={<Link to="/agents?new=1" className={buttonClass()}>Create agent</Link>} /></li>}
            </ul>
            {status && <p className="border-t px-6 py-3.5 text-[13px] text-soft">Hears with {PROVIDER[status.stt].toLowerCase() === 'browser' ? 'the browser' : PROVIDER[status.stt]}, speaks with {status.tts === 'browser' ? 'the browser' : PROVIDER[status.tts]}</p>}
          </Panel>
          <Panel title="Agent performance">
            {d.agents.length ? <ul className="space-y-4">{d.agents.slice(0, 5).map((x) => <li key={x.name}>
              <p className="mb-1.5 flex justify-between gap-3 text-[13.5px]"><span className="truncate font-medium">{x.name}</span><span className="shrink-0 text-soft">{x.resolved} of {x.sessions} resolved</span></p>
              <span className="block h-2 rounded-full bg-sunk"><span className="block h-full rounded-full bg-action transition-[width] duration-700" style={{ width: `${(x.resolved / Math.max(1, x.sessions)) * 100}%` }} /></span>
            </li>)}</ul> : <p className="text-soft">Appears once an agent has taken a call.</p>}
          </Panel>
          <Panel title="Languages">{Object.keys(d.languages).length ? <LanguageSplit data={d.languages} name={(k) => LANG[k] ?? k} /> : <p className="text-soft">AURA detects English, Hindi and Hinglish from what the customer says. The split appears after the first call.</p>}</Panel>
          <Panel title="Quick actions" flush>
            <ul className="px-3 pb-3">{actions.map(([to, title, text, icon, tone]) => <li key={to}><Link to={to} className="group flex items-center gap-3 rounded-xl px-3 py-2.5 transition-colors hover:bg-sunk"><IconTile icon={icon} tone={tone} /><span className="flex-1"><span className="block font-medium">{title}</span><span className="block text-[13px] text-soft">{text}</span></span><ArrowUpRight size={16} className="text-line-strong transition-colors group-hover:text-action" /></Link></li>)}</ul>
          </Panel>
        </div>
      </div>
    </Page>
  )
}
