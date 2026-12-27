import type { LucideIcon } from 'lucide-react'
import type { ReactNode } from 'react'
import { Link } from 'react-router-dom'
import type { Analytics } from '../lib/types'
import { AnimatedNumber, Badge, cx } from './ui'

const SKIN = {
  plain: { box: 'bg-surface border-line', icon: 'bg-sunk text-soft' },
  violet: { box: 'border-[#e2defb] bg-[linear-gradient(150deg,#f8f6ff,#ebe7fe)]', icon: 'bg-white/80 text-action' },
  mint: { box: 'border-[#cfeee1] bg-[linear-gradient(150deg,#f3fbf7,#ddf5ec)]', icon: 'bg-white/80 text-mint-ink' },
  blue: { box: 'border-[#d6e5fb] bg-[linear-gradient(150deg,#f5f9ff,#e5f0ff)]', icon: 'bg-white/80 text-blue-ink' },
  warm: { box: 'border-[#f8e3bf] bg-[linear-gradient(150deg,#fffaf1,#fff0d5)]', icon: 'bg-white/80 text-warn-ink' },
}

/** One figure from the server. A missing value reads "Not measured", never zero. */
export function MetricCard({ label, value, format = (v) => String(Math.round(v)), note, icon: Icon, skin = 'plain', big, trend, aside, footer, to, className }: {
  label: string; value: number | null; format?: (v: number) => string; note: ReactNode; icon: LucideIcon; skin?: keyof typeof SKIN; big?: boolean
  trend?: ReactNode; aside?: ReactNode; footer?: ReactNode; to?: string; className?: string
}) {
  const box = cx('relative flex min-w-0 flex-col overflow-hidden rounded-[20px] border p-5 shadow-card transition-[box-shadow,transform] duration-200 sm:p-6', to && 'hover:-translate-y-0.5 hover:shadow-lift', SKIN[skin].box, className)
  const body = (
    <>
      <span className="flex items-start justify-between gap-3">
        <span className="flex items-center gap-2.5 text-[13.5px] font-medium"><span aria-hidden className={cx('grid size-8 shrink-0 place-items-center rounded-[10px]', SKIN[skin].icon)}><Icon size={16} strokeWidth={1.8} /></span>{label}</span>
        {trend}
      </span>
      <span className="mt-4 flex items-end justify-between gap-4">
        <span className="min-w-0">
          <span className={cx('block font-semibold leading-none', value == null ? 'text-[24px] tracking-[-0.03em] text-soft' : cx('tracking-[-0.045em]', big ? 'text-[60px]' : 'text-[38px]'))}>{value == null ? 'Not measured' : <AnimatedNumber value={value} format={format} />}</span>
          <span className="mt-2.5 block text-[13px] leading-snug text-soft">{note}</span>
        </span>
        {aside}
      </span>
      {footer && <span className="mt-auto block pt-5">{footer}</span>}
    </>
  )
  return to ? <Link to={to} className={box}>{body}</Link> : <div className={box}>{body}</div>
}

/** Where a time sits against a target, on a fixed scale. */
export function TargetScale({ value, target, max }: { value: number | null; target: number; max: number }) {
  const at = `${(target / max) * 100}%`
  return (
    <span className="block text-[12px] text-soft">
      <span className="relative block h-2 rounded-full bg-black/[0.055]">
        {value != null && <span className="absolute inset-y-0 left-0 rounded-full transition-[width] duration-700" style={{ width: `${Math.min(1, value / max) * 100}%`, background: value <= target ? '#2a9d7c' : '#d97706' }} />}
        <span className="absolute -inset-y-1 w-0.5 rounded-full bg-text/50" style={{ left: at }} />
      </span>
      <span className="relative mt-1.5 block h-4"><span className="absolute -translate-x-1/2 whitespace-nowrap" style={{ left: at }}>{target} ms target</span></span>
    </span>
  )
}

/** The last 7 days against the 7 before. Nothing is shown unless both weeks have calls. */
export function WeekTrend({ days }: { days: Analytics['per_day'] }) {
  const sum = (part: typeof days) => part.reduce((n, d) => n + d.sessions, 0)
  const now = sum(days.slice(-7)), before = sum(days.slice(-14, -7))
  if (days.length < 14 || !now || !before) return null
  const change = Math.round(((now - before) / before) * 100)
  return <Badge tone={change > 0 ? 'mint' : 'neutral'} title={`${now} in the last 7 days, ${before} in the 7 days before`}>{change > 0 ? '+' : ''}{change}% this week</Badge>
}
