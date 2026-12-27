import { motion } from 'framer-motion'
import { Search } from 'lucide-react'
import { useId, type InputHTMLAttributes, type ReactNode } from 'react'
import { cx } from './cx'

export function Field({ label, hint, children }: { label: string; hint?: ReactNode; children: (id: string) => ReactNode }) {
  const id = useId()
  return (
    <div className="min-w-0">
      <label htmlFor={id} className="mb-1.5 block text-[13px] font-medium">{label}</label>
      {children(id)}
      {hint && <p className="mt-1.5 text-[12.5px] leading-snug text-soft">{hint}</p>}
    </div>
  )
}

export function Toggle({ checked, onChange, label, hint, disabled }: { checked: boolean; onChange: (v: boolean) => void; label: string; hint?: string; disabled?: boolean }) {
  return (
    <label className={cx('flex items-start gap-3', disabled ? 'opacity-55' : 'cursor-pointer')}>
      <button type="button" role="switch" aria-checked={checked} aria-label={label} disabled={disabled} onClick={() => onChange(!checked)}
        className={cx('relative mt-px h-[22px] w-[38px] shrink-0 rounded-full !rounded-full transition-colors duration-200', checked ? 'bg-action' : 'bg-[#cdc8dc]')}>
        <span className={cx('absolute top-[3px] size-4 rounded-full bg-white shadow-[0_1px_3px_#20203340] transition-[left] duration-200', checked ? 'left-[19px]' : 'left-[3px]')} />
      </button>
      <span className="min-w-0">
        <span className="block text-[13.5px] font-medium leading-[22px]">{label}</span>
        {hint && <span className="block text-[12.5px] leading-snug text-soft">{hint}</span>}
      </span>
    </label>
  )
}

/** Segmented control. `tabs` gives it tab semantics; without it, the parts are toggle buttons. */
export function Segmented<T extends string | number>({ label, value, options, onChange, tabs, small, className }: { label: string; value: T; options: [T, ReactNode][]; onChange: (v: T) => void; tabs?: boolean; small?: boolean; className?: string }) {
  const id = useId()
  return (
    <div role={tabs ? 'tablist' : 'group'} aria-label={label} className={cx('inline-flex max-w-full overflow-x-auto rounded-[11px] bg-[#efedf5] p-[3px]', className)}>
      {options.map(([k, text]) => (
        <button key={k} type="button" {...(tabs ? { role: 'tab', 'aria-selected': value === k } : { 'aria-pressed': value === k })} onClick={() => onChange(k)}
          className={cx('relative shrink-0 whitespace-nowrap rounded-lg font-medium transition-colors', small ? 'h-7 px-2.5 text-[12.5px]' : 'h-[34px] px-3.5 text-[13.5px]', value === k ? 'text-text' : 'text-soft hover:text-text')}>
          {value === k && <motion.span layoutId={id} className="absolute inset-0 rounded-lg bg-surface shadow-[0_1px_3px_#2020331f]" transition={{ type: 'spring', stiffness: 520, damping: 40 }} />}
          <span className="relative inline-flex items-center gap-1.5">{text}</span>
        </button>
      ))}
    </div>
  )
}

/** Underlined tabs for the main views of a page. */
export function Tabs<T extends string>({ label, value, options, onChange, className }: { label: string; value: T; options: [T, ReactNode][]; onChange: (v: T) => void; className?: string }) {
  const id = useId()
  return (
    <div role="tablist" aria-label={label} className={cx('flex gap-6 overflow-x-auto border-b', className)}>
      {options.map(([k, text]) => (
        <button key={k} type="button" role="tab" aria-selected={value === k} onClick={() => onChange(k)} className={cx('relative shrink-0 whitespace-nowrap pb-3 pt-1 text-[14px] font-medium transition-colors', value === k ? 'text-text' : 'text-soft hover:text-text')}>
          {text}{value === k && <motion.span layoutId={id} className="absolute inset-x-0 bottom-0 h-[2px] rounded-full bg-accent" transition={{ type: 'spring', stiffness: 520, damping: 42 }} />}
        </button>
      ))}
    </div>
  )
}

export function Choice<T extends string>({ label, hint, value, options, onChange }: { label: string; hint?: string; value: T; options: [T, string][]; onChange: (v: T) => void }) {
  return (
    <div>
      <p aria-hidden className="mb-1.5 text-[13px] font-medium">{label}</p>
      <Segmented label={label} value={value} options={options} onChange={onChange} />
      {hint && <p className="mt-1.5 text-[12.5px] text-soft">{hint}</p>}
    </div>
  )
}

export function Slider({ label, value, min, max, step, format, onChange, ends }: { label: string; value: number; min: number; max: number; step: number; format: (v: number) => string; onChange: (v: number) => void; ends?: [string, string] }) {
  const id = useId()
  return (
    <div className="max-w-md">
      <div className="mb-1 flex items-center justify-between"><label htmlFor={id} className="text-[13px] font-medium">{label}</label><output htmlFor={id} className="num rounded-md bg-sunk px-2 py-0.5 text-[12.5px]">{format(value)}</output></div>
      <input id={id} type="range" className="slider w-full" min={min} max={max} step={step} value={value} style={{ '--fill': `${((value - min) / (max - min)) * 100}%` } as React.CSSProperties} onChange={(e) => onChange(Number(e.target.value))} />
      {ends && <div className="flex justify-between text-[12px] text-soft"><span>{ends[0]}</span><span>{ends[1]}</span></div>}
    </div>
  )
}

export function SearchInput({ label, className, ...p }: InputHTMLAttributes<HTMLInputElement> & { label: string }) {
  return (
    <div className={cx('relative', className)}>
      <Search size={16} className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-fine" />
      <input type="search" aria-label={label} {...p} className="input !h-10 !pl-10 [&::-webkit-search-cancel-button]:hidden" />
    </div>
  )
}
