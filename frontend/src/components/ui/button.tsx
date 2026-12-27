import { Loader2 } from 'lucide-react'
import type { ButtonHTMLAttributes } from 'react'
import { cx } from './cx'
import { Tooltip } from './overlay'

type Variant = 'primary' | 'secondary' | 'ghost' | 'danger'
const VARIANT: Record<Variant, string> = {
  primary: 'bg-action text-white shadow-[inset_0_1px_0_#ffffff2e,0_1px_2px_#5449c94d,0_8px_20px_-10px_#6358dd99] hover:bg-action-deep disabled:bg-line disabled:text-fine disabled:shadow-none',
  secondary: 'border border-line-strong bg-surface text-text shadow-rest hover:border-[#c9c3dc] hover:bg-[#fdfcff] disabled:bg-sunk disabled:text-fine disabled:shadow-none',
  ghost: 'text-soft hover:bg-sunk hover:text-text disabled:text-fine disabled:hover:bg-transparent',
  danger: 'border border-[#f3cdd0] bg-surface text-danger-ink shadow-rest hover:bg-danger disabled:opacity-50',
}

export function buttonClass(variant: Variant = 'secondary', small = false) {
  return cx('inline-flex shrink-0 items-center justify-center gap-2 whitespace-nowrap rounded-control font-medium transition-[background,color,border-color,box-shadow,transform] duration-150 active:scale-[0.98]',
    small ? 'h-8 px-3 text-[13px]' : 'h-10 px-4 text-[14px]', VARIANT[variant])
}

export function Button({ variant = 'secondary', small, busy, children, className, ...p }: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant; small?: boolean; busy?: boolean }) {
  return (
    <button type="button" {...p} disabled={p.disabled || busy} className={cx(buttonClass(variant, small), className)}>
      {busy && <Loader2 size={14} className="animate-spin" />}
      {children}
    </button>
  )
}

/** An icon with a name: read aloud by screen readers and shown as a tooltip. */
export function IconButton({ label, busy, children, className, tip, ...p }: ButtonHTMLAttributes<HTMLButtonElement> & { label: string; busy?: boolean; tip?: string }) {
  return (
    <Tooltip text={tip ?? label}>
      <button type="button" aria-label={label} {...p} disabled={p.disabled || busy}
        className={cx('grid size-8 shrink-0 place-items-center rounded-control text-soft transition-colors hover:bg-sunk hover:text-text disabled:text-line-strong disabled:hover:bg-transparent', className)}>
        {busy ? <Loader2 size={15} className="animate-spin" /> : children}
      </button>
    </Tooltip>
  )
}
