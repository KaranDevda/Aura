import { AnimatePresence, motion } from 'framer-motion'
import { AudioLines, ChevronDown, Package, RotateCcw } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { Page } from '../components/Shell'
import { Badge, Button, buttonClass, Confirm, cx, Empty, LoadError, PageHeader, Panel, SearchInput, Segmented, Skeleton, useToast, type Tone } from '../components/ui'
import { api, useApi } from '../lib/api'
import { inr, longDay, ORDER_STATUS, when, words } from '../lib/format'
import type { Order } from '../lib/types'
import { useWorkspace } from '../lib/workspace'

export const ORDER_TONE: Record<string, Tone> = { placed: 'neutral', packed: 'neutral', shipped: 'blue', out_for_delivery: 'violet', delivered: 'mint', cancelled: 'red' }
const progress = (o: Order) => (o.status === 'cancelled' ? '–' : o.delivered_on ? longDay(o.delivered_on) : o.expected_on ? `Expected ${longDay(o.expected_on)}` : '–')

export default function Orders() {
  const { current } = useWorkspace()
  const { data, error, reload, setData } = useApi<Order[]>('/orders')
  const [open, setOpen] = useState<string | null>(null)
  const [resetting, setResetting] = useState(false)
  const [q, setQ] = useState('')
  const [show, setShow] = useState<'all' | 'moving' | 'delivered' | 'cancelled'>('all')
  const toast = useToast()
  useEffect(() => { const t = setInterval(reload, 5000); return () => clearInterval(t) }, [reload]) // a call may change an order while this page is open
  if (error) return <Page><LoadError message={error} retry={reload} /></Page>
  const group = (o: Order) => (o.status === 'delivered' || o.status === 'cancelled' ? o.status : 'moving')
  const count = (k: typeof show) => data?.filter((o) => k === 'all' || group(o) === k).length ?? 0
  const rows = data?.filter((o) => (show === 'all' || group(o) === show) && `${o.number} ${o.customer_name} ${o.items.map((i) => i.name).join(' ')}`.toLowerCase().includes(q.trim().toLowerCase())) ?? []
  return (
    <Page>
      <PageHeader title="Orders" description={`The database your agents read and change.${current.is_demo ? ' These customers and orders are invented.' : ''}`} actions={<>
        {current.is_demo && current.kind === 'commerce' && <Button onClick={() => setResetting(true)}><RotateCcw size={15} />Reset demo orders</Button>}
        <Link to="/voice" className={buttonClass('primary')}><AudioLines size={16} />Ask about an order</Link>
      </>} />
      {!data ? <Skeleton className="h-96" /> : !data.length ? <Panel flush><Empty icon={Package} title="No orders in this workspace">Orders belong to commerce workspaces.</Empty></Panel> : <>
        <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
          <Segmented label="Show" value={show} onChange={setShow} options={([['all', 'All'], ['moving', 'On the way'], ['delivered', 'Delivered'], ['cancelled', 'Cancelled']] as const).map(([k, v]) => [k, <>{v}<span className="tabular-nums text-soft">{count(k)}</span></>])} />
          <SearchInput label="Search orders" placeholder="Order, customer or item" className="w-full sm:w-72" value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
        <Panel flush className="overflow-hidden">{!rows.length && <Empty icon={Package} title="No orders match" />}
        <ul className="divide-y">
          {rows.map((o) => (
            <li key={o.number}>
              <button type="button" aria-expanded={open === o.number} onClick={() => setOpen(open === o.number ? null : o.number)} className="row-link grid w-full grid-cols-[1fr_auto] items-center gap-x-4 gap-y-1.5 px-6 py-4 text-left sm:grid-cols-[96px_minmax(0,1fr)_140px_170px_20px]">
                <span className="font-semibold tabular-nums">{o.number}</span>
                <span className="order-3 min-w-0 sm:order-none"><span className="block truncate font-medium">{o.items.map((i) => i.name).join(', ')}</span><span className="block text-[13px] text-soft">{o.customer_name}, {inr(o.total_inr)}</span></span>
                <span className="justify-self-end sm:justify-self-start"><motion.span key={o.status} initial={{ opacity: 0.2 }} animate={{ opacity: 1 }}><Badge dot tone={ORDER_TONE[o.status]}>{ORDER_STATUS[o.status] ?? o.status}</Badge></motion.span></span>
                <span className="order-4 text-[13px] text-soft sm:order-none">{progress(o)}</span>
                <ChevronDown size={16} className={cx('hidden text-fine transition-transform sm:block', open === o.number && 'rotate-180')} />
              </button>
              <AnimatePresence initial={false}>
                {open === o.number && <motion.div initial={{ height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }} exit={{ height: 0, opacity: 0 }} transition={{ duration: 0.2 }} className="overflow-hidden">
                  <dl className="grid gap-x-8 gap-y-4 border-t bg-canvas px-6 py-5 text-[13.5px] sm:grid-cols-3">
                    {([
                      ['Customer', o.customer_name], ['Phone on the order', <span className="num">{o.customer_phone}</span>], ['Paid', `${inr(o.total_inr)}, ${o.payment}`], ['Placed', longDay(o.placed_on)],
                      ...(o.carrier ? [['Carrier', `${o.carrier} ${o.tracking_number}`]] : []), ...(o.last_location ? [['Last seen', o.last_location]] : []),
                      ...(o.cancel_reference ? [['Cancelled', <><span className="num text-mint-ink">{o.cancel_reference}</span>{o.cancelled_at && `, ${when(o.cancelled_at)}`}{o.cancelled_in && <> <Link to={`/conversations/${o.cancelled_in}`} className="link">on this call</Link></>}</>]] : []),
                      ...o.returns.map((r) => ['Return', `${r.reference}, ${words(r.status)}${r.pickup_on ? `, pickup ${longDay(r.pickup_on)}` : ''}`]),
                      ...o.refunds.map((r) => ['Refund', `${r.reference}, ${inr(r.amount_inr)}, ${words(r.status)}${r.expected_on && !r.processed_on ? `, by ${longDay(r.expected_on)}` : ''}`]),
                    ] as [string, React.ReactNode][]).map(([k, v], i) => <div key={i}><dt className="text-[12.5px] text-soft">{k}</dt><dd className="font-medium">{v}</dd></div>)}
                  </dl>
                </motion.div>}
              </AnimatePresence>
            </li>
          ))}
        </ul></Panel>
      </>}
      <Confirm open={resetting} onClose={() => setResetting(false)} title="Reset the demo orders?" body="The sample orders go back to how they started, so you can repeat a cancellation. Conversations and tickets are kept." action="Reset orders"
        onConfirm={async () => { try { setData(await api<Order[]>('/orders/reset', 'POST')); toast('Demo orders are back to the start') } catch (e) { toast((e as Error).message, true) } }} />
    </Page>
  )
}
