import { MessagesSquare } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { Person } from '../components/Avatar'
import { Page } from '../components/Shell'
import { Badge, Button, buttonClass, DataTable, Empty, LoadError, OUTCOME_TONE, PageHeader, Pagination, Panel, SearchInput, Skeleton, Tabs } from '../components/ui'
import { useApi } from '../lib/api'
import { duration, LANG, OUTCOME, outcomesFor, when } from '../lib/format'
import type { Agent, Conversation } from '../lib/types'
import { useWorkspace } from '../lib/workspace'

type View = 'all' | 'resolved' | 'follow_up' | 'live' | 'failed'
const VIEWS: [View, string][] = [['all', 'All'], ['resolved', 'Resolved'], ['follow_up', 'Needs follow-up'], ['live', 'Live now'], ['failed', 'Failed']]
const STATUS: Record<string, [string, 'mint' | 'violet' | 'red']> = { active: ['Live now', 'violet'], completed: ['Completed', 'mint'], failed: ['Failed', 'red'] }
const BLANK = { q: '', outcome: '', language: '', agent_id: '', date_from: '', date_to: '' }
const SIZE = 25

const Outcome = ({ c }: { c: Conversation }) => (c.status === 'completed' ? <Badge tone={OUTCOME_TONE[c.outcome]}>{OUTCOME[c.outcome] ?? c.outcome}</Badge> : <span className="text-soft">–</span>)
const Status = ({ c }: { c: Conversation }) => { const [label, tone] = STATUS[c.status] ?? STATUS.completed; return <Badge dot tone={tone}>{label}</Badge> }

export default function Conversations() {
  const [f, setF] = useState(BLANK)
  const [view, setView] = useState<View>('all')
  const [query, setQuery] = useState('')
  const [page, setPage] = useState(0)
  useEffect(() => {
    const t = setTimeout(() => { setQuery(new URLSearchParams(Object.entries(f).filter(([, v]) => v)).toString()); setPage(0) }, 200)
    return () => clearTimeout(t)
  }, [f])
  const { data, error, reload } = useApi<{ total: number; counts?: Record<View, number>; items: Conversation[] }>(`/conversations?limit=${SIZE}&offset=${page * SIZE}&view=${view}&${query}`)
  const { data: agents } = useApi<Agent[]>('/agents')
  const navigate = useNavigate()
  const { current } = useWorkspace()
  const filtered = Object.values(f).some(Boolean)
  const pick = (key: keyof typeof BLANK, label: string, any: string, options: [string, string][]) => (
    <select aria-label={label} className="input !h-10 max-sm:!w-[calc(50%-5px)] sm:!w-auto" value={f[key]} onChange={(e) => setF({ ...f, [key]: e.target.value })}><option value="">{any}</option>{options.map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
  )
  const day = (key: 'date_from' | 'date_to', label: string) => (
    <input type="date" aria-label={label} title={label} className="input !h-10 !w-[calc(50%-14px)] sm:!w-[142px]" value={f[key]} min={key === 'date_to' ? f.date_from || undefined : undefined} max={key === 'date_from' ? f.date_to || undefined : undefined} onChange={(e) => setF({ ...f, [key]: e.target.value })} />
  )
  return (
    <Page wide>
      <PageHeader title="Conversations" description="Every call with its transcript, actions and timings." />
      <Tabs label="View" className="mb-5" value={view} onChange={(v) => { setView(v); setPage(0) }} options={VIEWS.map(([k, v]) => [k, <>{v}{data?.counts && <span className="ml-1.5 text-[13px] font-normal tabular-nums text-soft">{data.counts[k]}</span>}</>])} />
      <div className="mb-5 flex flex-wrap items-center gap-2.5">
        <SearchInput label="Search conversations" placeholder="Name, order, reference or words said" className="min-w-60 flex-1 basis-72" value={f.q} onChange={(e) => setF({ ...f, q: e.target.value })} />
        {pick('outcome', 'Outcome', 'Any outcome', outcomesFor(current.kind))}
        {pick('language', 'Language', 'Any language', Object.entries(LANG))}
        {!!agents && agents.length > 1 && pick('agent_id', 'Agent', 'Any agent', agents.map((a) => [a.id, a.name]))}
        <span className="flex items-center gap-2 text-[13px] text-soft max-sm:w-full">{day('date_from', 'From date')}to{day('date_to', 'To date')}</span>
        {filtered && <Button variant="ghost" onClick={() => setF(BLANK)}>Clear</Button>}
      </div>
      {error ? <LoadError message={error} retry={reload} /> : !data ? <Skeleton className="h-96" /> : (
        <Panel flush className="overflow-hidden">
          {!data.items.length ? <Empty icon={MessagesSquare} title={filtered ? 'Nothing matches these filters' : view === 'all' ? 'No conversations yet' : 'Nothing here'} action={filtered ? <Button onClick={() => setF(BLANK)}>Clear filters</Button> : view === 'all' ? <Link to="/voice" className={buttonClass('primary')}>Start a call</Link> : <Button onClick={() => setView('all')}>Show all</Button>}>{!filtered && view === 'all' && 'They are saved here when a call ends.'}</Empty> : <>
            <ul className="divide-y md:hidden">{data.items.map((c) => <li key={c.id}><Link to={`/conversations/${c.id}`} className="row-link flex gap-3 px-5 py-4">
              <Person name={c.customer_name} />
              <span className="min-w-0 flex-1">
                <span className="flex items-center justify-between gap-3"><span className="truncate font-medium">{c.customer_name || 'Unknown caller'}</span>{c.status === 'completed' ? <Outcome c={c} /> : <Status c={c} />}</span>
                {c.summary && <span className="mt-0.5 line-clamp-2 text-[13px] text-soft">{c.summary}</span>}
                <span className="mt-1 block text-[12.5px] text-soft">{when(c.started_at)}, {duration(c.duration_s)}, {LANG[c.language] ?? c.language}{c.is_sample && ', sample data'}{c.channel === 'flow_test' && ', workflow test'}{c.engine === 'offline' && ', offline'}</span>
              </span>
            </Link></li>)}</ul>
            <div className="hidden md:block"><DataTable min={980} rows={data.items} id={(c) => c.id} onOpen={(c) => navigate(`/conversations/${c.id}`)} columns={[
              { head: 'Customer', cell: (c) => <span className="flex items-center gap-3"><Person name={c.customer_name} /><span className="min-w-0"><span className="flex items-center gap-2"><Link to={`/conversations/${c.id}`} onClick={(e) => e.stopPropagation()} className="font-medium">{c.customer_name || 'Unknown caller'}</Link>{(c.order_number || c.booking_ref) && <span className="text-[13px] tabular-nums text-soft">{c.order_number || c.booking_ref}</span>}{c.is_sample && <Badge>Sample</Badge>}{c.channel === 'flow_test' && <Badge title="Run from the Flow Builder. Not counted in analytics.">Test</Badge>}{c.engine === 'offline' && <Badge title="Answered by the offline rules engine, not Moss">Offline</Badge>}</span>{c.summary && <span className="line-clamp-1 max-w-[46ch] text-[13px] text-soft">{c.summary}</span>}</span></span> },
              { head: 'Agent', cell: (c) => c.agent_name }, { head: 'Language', cell: (c) => LANG[c.language] ?? c.language, className: 'text-soft' },
              { head: 'Duration', cell: (c) => duration(c.duration_s), className: 'tabular-nums text-soft' }, { head: 'Outcome', cell: (c) => <Outcome c={c} /> },
              { head: 'Date', cell: (c) => when(c.started_at), className: 'whitespace-nowrap text-soft' }, { head: 'Status', cell: (c) => <Status c={c} /> },
            ]} /></div>
            <div className="border-t px-6 py-3"><Pagination page={page} size={SIZE} total={data.total} onPage={setPage} noun={['conversation', 'conversations']} /></div>
          </>}
        </Panel>
      )}
    </Page>
  )
}
