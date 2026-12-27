import { AudioLines, Cpu, Mic, Plug, RefreshCw, type LucideIcon } from 'lucide-react'
import { useState } from 'react'
import { Page, useCheckMoss } from '../components/Shell'
import { Badge, Button, IconTile, LoadError, PageHeader, Skeleton } from '../components/ui'
import { api, useApi } from '../lib/api'
import { when } from '../lib/format'
import type { Integration, Integrations as I } from '../lib/types'

const icon = (group: string): LucideIcon => (/moss|model|inference/i.test(group) ? Cpu : /speech.to|recogn|hear/i.test(group) ? Mic : /voice|text.to/i.test(group) ? AudioLines : Plug)

function Row({ i, group }: { i: Integration; group: string }) {
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState<{ ok: boolean; message: string; at?: string } | null>(i.last_check)
  const check = async () => { setBusy(true); try { setResult(await api(`/integrations/${i.id}/check`, 'POST')) } catch (e) { setResult({ ok: false, message: (e as Error).message }) } finally { setBusy(false) } }
  const unbuilt = !i.configured && !i.env.length
  return (
    <li className="flex flex-col rounded-[20px] border bg-surface p-6 shadow-card">
      <div className="flex items-start justify-between gap-3">
        <IconTile icon={icon(group)} tone={i.active && result?.ok !== false ? 'violet' : 'neutral'} large />
        <div className="flex flex-wrap justify-end gap-1.5">
          {result && <Badge dot tone={result.ok ? 'mint' : 'red'}>{result.ok ? 'Working' : 'Not working'}</Badge>}
          {i.active ? <Badge tone={result?.ok === false ? 'neutral' : 'violet'}>In use</Badge> : i.configured ? <Badge>Available</Badge> : <Badge tone={unbuilt ? 'neutral' : 'amber'}>{unbuilt ? 'Not available' : 'Not configured'}</Badge>}
        </div>
      </div>
      <h3 className="mt-4 text-[17px] font-semibold">{i.name}</h3><p className="mt-0.5 flex-1 text-[13.5px] text-soft">{i.note}</p>
      {!i.configured && i.env.length > 0 && <p className="mt-4 rounded-xl bg-sunk px-3.5 py-2.5 text-[13px] text-soft">Set {i.env.map((e, n) => <span key={e}>{n > 0 && ' and '}<code className="num break-all text-[12px] text-text">{e}</code></span>)} in <code className="num text-[12px]">backend/.env</code>, then choose “Load keys” above.</p>}
      {result && <p role="status" className={result.ok ? 'mt-4 text-[13px] text-mint-ink' : 'mt-4 text-[13px] text-danger-ink'}>{result.message}{result.at && <span className="text-soft"> Tested {when(result.at)}</span>}</p>}
      {i.checkable && <div className="mt-4"><Button small busy={busy} onClick={check}>Test connection</Button></div>}
    </li>
  )
}

export default function Integrations() {
  const { data, error, reload } = useApi<I>('/integrations')
  const keys = useCheckMoss()
  if (error) return <Page><LoadError message={error} retry={reload} /></Page>
  if (!data) return <Page><Skeleton className="h-96" /></Page>
  // Areas with a single entry share one section, so the page has no near-empty rows.
  const [moss, ...others] = data.categories
  const groups = [...others.filter((c) => c.items.length > 1), { name: 'Business systems', items: [] }].map((c) => ({ name: c.name, rows: (c.items.length ? [c] : others.filter((o) => o.items.length === 1)).flatMap((o) => o.items.map((i) => [i, o.name] as const)) }))
  return (
    <Page>
      <PageHeader title="Integrations" description="Keys stay on the server and are never sent to this page. “In use” means a key is set. Test the connection to prove that it works."
        actions={<Button busy={keys.busy} onClick={async () => { await keys.check(); await reload() }}><RefreshCw size={15} />Load keys</Button>} />
      {moss && <ul className="mb-10">{moss.items.map((i) => <Row key={i.id} i={i} group={moss.name} />)}</ul>}
      <div className="space-y-10">{groups.map((c) => <section key={c.name}><h2 className="mb-4 text-[19px] font-semibold">{c.name}</h2><ul className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">{c.rows.map(([i, group]) => <Row key={i.id} i={i} group={group} />)}</ul></section>)}</div>
    </Page>
  )
}
