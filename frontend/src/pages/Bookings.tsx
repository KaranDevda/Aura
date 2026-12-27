import { CalendarCheck } from 'lucide-react'
import { Link } from 'react-router-dom'
import { Person } from '../components/Avatar'
import { Page } from '../components/Shell'
import { Badge, buttonClass, DataTable, Empty, LoadError, PageHeader, Panel, Skeleton } from '../components/ui'
import { useApi } from '../lib/api'
import { clock, longDay, when } from '../lib/format'
import type { Booking } from '../lib/types'

export default function Bookings() {
  const { data, error, reload } = useApi<Booking[]>('/bookings')
  if (error) return <Page><LoadError message={error} retry={reload} /></Page>
  if (!data) return <Page><Skeleton className="h-72" /></Page>
  return (
    <Page>
      <PageHeader title="Bookings" description="Appointments your agents saved." />
      <Panel flush className="overflow-hidden">
        {data.length ? <DataTable rows={data} id={(b) => b.reference} columns={[
          { head: 'Customer', cell: (b) => <span className="flex items-center gap-3"><Person name={b.customer_name} /><span><span className="block font-medium">{b.customer_name}</span>{b.customer_phone && <span className="block text-[13px] tabular-nums text-soft">{b.customer_phone}</span>}</span></span> },
          { head: 'Service', cell: (b) => b.service }, { head: 'When', cell: (b) => `${longDay(b.date)}, ${clock(b.time)}`, className: 'whitespace-nowrap font-medium' },
          { head: 'Status', cell: (b) => <Badge dot tone={b.status === 'confirmed' ? 'mint' : 'neutral'}>{b.status === 'confirmed' ? 'Confirmed' : 'Cancelled'}</Badge> },
          { head: 'Reference', cell: (b) => b.reference, className: 'num text-[13px]' },
          { head: 'Booked', className: 'whitespace-nowrap text-soft', cell: (b) => (b.conversation_id ? <Link className="link" to={`/conversations/${b.conversation_id}`}>{when(b.created_at)}</Link> : when(b.created_at)) },
        ]} />
          : <Empty icon={CalendarCheck} title="No appointments yet" action={<Link to="/voice" className={buttonClass()}>Book one by voice</Link>}>When a caller confirms a booking, it appears here with its reference.</Empty>}
      </Panel>
    </Page>
  )
}
