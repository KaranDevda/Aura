import { AnimatePresence, motion } from 'framer-motion'
import { Check, Headset, PhoneForwarded, RotateCcw, Ticket } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { Page } from '../components/Shell'
import { Badge, Button, buttonClass, Empty, IconTile, LoadError, PageHeader, Panel, Segmented, Skeleton, useToast } from '../components/ui'
import { api, useApi } from '../lib/api'
import { when, words } from '../lib/format'
import type { QueueItem } from '../lib/types'

const KIND = { ticket: ['Ticket', Ticket, 'amber'], handoff: ['Wants a person', Headset, 'violet'], callback: ['Call back', PhoneForwarded, 'blue'] } as const

export default function Queue() {
  const { data, error, reload } = useApi<QueueItem[]>('/queue')
  const [show, setShow] = useState<'open' | 'resolved'>('open')
  const [busy, setBusy] = useState('')
  const toast = useToast()
  useEffect(() => { const t = setInterval(reload, 8000); return () => clearInterval(t) }, [reload])
  if (error) return <Page><LoadError message={error} retry={reload} /></Page>
  const rows = data?.filter((q) => q.status === show) ?? []
  const set = async (q: QueueItem, status: QueueItem['status']) => {
    setBusy(q.id)
    try { await api(`/queue/${q.kind}/${q.id}`, 'PUT', { status }); await reload(); toast(status === 'resolved' ? 'Marked as resolved' : 'Reopened') } catch (e) { toast((e as Error).message, true) } finally { setBusy('') }
  }
  return (
    <Page>
      <PageHeader title="Support queue" description="What your agents passed to people: tickets, handoffs and callbacks. Live calls are not transferred; someone follows up from here."
        actions={<Segmented label="Show" value={show} onChange={setShow} options={(['open', 'resolved'] as const).map((k) => [k, <>{k === 'open' ? 'Open' : 'Resolved'}{data && <span className="tabular-nums text-soft">{data.filter((q) => q.status === k).length}</span>}</>])} />} />
      {!data ? <Skeleton className="h-72" /> : (
        <Panel flush className="overflow-hidden">
          {!rows.length && <Empty icon={Check} title={show === 'open' ? 'Nothing is waiting' : 'Nothing resolved yet'} action={show === 'open' && <Link to="/voice" className={buttonClass()}>Start a call</Link>}>{show === 'open' ? 'Ask an agent for a person, or report a damaged item, and it appears here.' : 'Items you resolve are kept here.'}</Empty>}
          <ul className="divide-y"><AnimatePresence initial={false}>
            {rows.map((q) => (
              <motion.li key={q.id} layout exit={{ opacity: 0, x: 24 }} transition={{ duration: 0.18 }} className="flex flex-wrap items-start gap-x-4 gap-y-3 px-6 py-5">
                <IconTile icon={KIND[q.kind][1]} tone={q.status === 'open' ? KIND[q.kind][2] : 'neutral'} large />
                <div className="min-w-0 flex-1 basis-64">
                  <p className="flex flex-wrap items-center gap-2"><span className="font-semibold">{KIND[q.kind][0]}</span>{q.reference && <Badge>{q.reference}</Badge>}{q.category && <span className="text-soft">{words(q.category)}</span>}{q.order_number && <Link to="/orders" className="link text-soft tabular-nums">{q.order_number}</Link>}</p>
                  <p className="mt-1.5">{q.text}</p>
                  <p className="mt-1.5 text-[13px] text-soft">{q.customer_name || 'Unknown caller'}{q.customer_phone && <span className="tabular-nums">, {q.customer_phone}</span>}, {when(q.created_at)}{q.resolved_at && `. Resolved ${when(q.resolved_at)}`}</p>
                </div>
                <div className="flex gap-2">
                  {q.conversation_id && <Link to={`/conversations/${q.conversation_id}`} className={buttonClass('ghost', true)}>Conversation</Link>}
                  {q.status === 'open' ? <Button small busy={busy === q.id} onClick={() => set(q, 'resolved')}><Check size={14} />Resolve</Button> : <Button small variant="ghost" busy={busy === q.id} onClick={() => set(q, 'open')}><RotateCcw size={13} />Reopen</Button>}
                </div>
              </motion.li>
            ))}
          </AnimatePresence></ul>
        </Panel>
      )}
    </Page>
  )
}
