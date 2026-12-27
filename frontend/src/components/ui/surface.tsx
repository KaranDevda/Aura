import { AlertTriangle, Info, type LucideIcon } from 'lucide-react'
import type { ReactNode } from 'react'
import { Button } from './button'
import { cx } from './cx'

export function PageHeader({ title, description, actions, eyebrow }: { title: string; description?: ReactNode; actions?: ReactNode; eyebrow?: string }) {
  return (
    <header className="mb-8 flex flex-wrap items-end justify-between gap-x-8 gap-y-4">
      <div className="min-w-0">
        {eyebrow && <p className="mb-2 text-[13px] font-medium text-action">{eyebrow}</p>}
        <h1 className="text-[34px] font-semibold leading-[1.1] tracking-[-0.035em] sm:text-[40px]">{title}</h1>
        {description && <p className="mt-2.5 max-w-[62ch] text-[15px] text-soft">{description}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2.5">{actions}</div>}
    </header>
  )
}

export const cardClass = 'min-w-0 rounded-card border bg-surface shadow-card'

export function Panel({ title, note, action, children, className, flush }: { title?: ReactNode; note?: ReactNode; action?: ReactNode; children: ReactNode; className?: string; flush?: boolean }) {
  return (
    <section className={cx(cardClass, className)}>
      {title && (
        <div className="flex items-start justify-between gap-4 px-6 pb-1 pt-5">
          <div className="min-w-0"><h2 className="text-[16px] font-semibold leading-snug tracking-[-0.015em]">{title}</h2>{note && <p className="mt-0.5 text-[13px] text-soft">{note}</p>}</div>
          {action && <div className="shrink-0">{action}</div>}
        </div>
      )}
      <div className={flush ? title ? 'pt-3' : '' : cx('px-6 pb-6', title ? 'pt-4' : 'pt-6')}>{children}</div>
    </section>
  )
}

const TONE = {
  neutral: 'bg-sunk text-soft', violet: 'bg-accent-soft text-action-deep', mint: 'bg-mint text-mint-ink', blue: 'bg-blue text-blue-ink', amber: 'bg-warn text-warn-ink', red: 'bg-danger text-danger-ink',
}
export type Tone = keyof typeof TONE
export function Badge({ tone = 'neutral', dot, children, title }: { tone?: Tone; dot?: boolean; children: ReactNode; title?: string }) {
  return <span title={title} className={cx('inline-flex h-[23px] items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 text-[12px] font-medium', TONE[tone])}>{dot && <span className="size-1.5 rounded-full bg-current" />}{children}</span>
}
export const OUTCOME_TONE: Record<string, Tone> = {
  order_cancelled: 'mint', status_given: 'mint', ticket: 'amber', booked: 'mint', rescheduled: 'mint', answered: 'mint', callback: 'blue', cancelled: 'mint', handoff: 'amber', unanswered: 'amber', no_action: 'neutral',
}

/** A pastel square behind an icon. */
export function IconTile({ icon: Icon, tone = 'violet', large }: { icon: LucideIcon; tone?: Tone; large?: boolean }) {
  return <span aria-hidden className={cx('grid shrink-0 place-items-center', large ? 'size-11 rounded-[13px]' : 'size-9 rounded-[11px]', TONE[tone])}><Icon size={large ? 20 : 17} strokeWidth={1.75} /></span>
}

export function Empty({ title, icon: Icon, children, action, compact }: { title: string; icon?: LucideIcon; children?: ReactNode; action?: ReactNode; compact?: boolean }) {
  return (
    <div className={cx('flex flex-col items-center px-6 text-center', compact ? 'py-7' : 'py-14')}>
      {Icon && <span aria-hidden className="mb-4 grid size-12 place-items-center rounded-2xl bg-accent-soft text-action"><Icon size={21} strokeWidth={1.6} /></span>}
      <p className="text-[15px] font-semibold">{title}</p>
      {children && <p className="mt-1 max-w-[46ch] text-pretty text-soft">{children}</p>}
      {action && <div className="mt-5">{action}</div>}
    </div>
  )
}

export function Skeleton({ className }: { className?: string }) {
  return <div role="status" aria-label="Loading" className={cx('animate-pulse rounded-card bg-[#efedf4]', className)} />
}

export function Notice({ tone = 'amber', children, action }: { tone?: 'amber' | 'red' | 'neutral'; children: ReactNode; action?: ReactNode }) {
  const Icon = tone === 'neutral' ? Info : AlertTriangle
  return (
    <div role={tone === 'red' ? 'alert' : 'status'} className={cx('flex flex-wrap items-center gap-x-3 gap-y-2 rounded-[14px] px-4 py-3 text-[13.5px]',
      tone === 'red' ? 'bg-danger' : tone === 'amber' ? 'bg-warn/70' : 'bg-accent-soft/70')}>
      <Icon size={16} className={cx('shrink-0', tone === 'red' ? 'text-danger-ink' : tone === 'amber' ? 'text-warn-ink' : 'text-action')} />
      <div className="min-w-0 flex-1 basis-56">{children}</div>
      {action}
    </div>
  )
}

export function LoadError({ message, retry }: { message: string; retry: () => void }) {
  return <Notice tone="red" action={<Button small onClick={retry}>Try again</Button>}>{message}</Notice>
}
