import { animate, useReducedMotion } from 'framer-motion'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import { useEffect, useRef, type ReactNode } from 'react'
import { IconButton } from './button'
import { cx } from './cx'

/** Counts up to a real value once, then only between real values. */
export function AnimatedNumber({ value, format }: { value: number; format: (v: number) => string }) {
  const ref = useRef<HTMLSpanElement>(null)
  const from = useRef(0)
  const still = useReducedMotion()
  const show = useRef(format)
  show.current = format
  useEffect(() => {
    const el = ref.current
    if (!el) return
    if (still || from.current === value) { from.current = value; el.textContent = show.current(value); return }
    const run = animate(from.current, value, { duration: 0.7, ease: [0.2, 0, 0, 1], onUpdate: (v) => { el.textContent = show.current(v) }, onComplete: () => { el.textContent = show.current(value) } })
    from.current = value
    return () => { run.stop(); el.textContent = show.current(value) }
  }, [value, still])
  return <span ref={ref} className="tabular-nums">{format(value)}</span>
}

export interface Column<T> { head: string; cell: (row: T) => ReactNode; className?: string; right?: boolean }

export function DataTable<T>({ columns, rows, id, onOpen, min = 720 }: { columns: Column<T>[]; rows: T[]; id: (row: T) => string | number; onOpen?: (row: T) => void; min?: number }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-left" style={{ minWidth: min }}>
        <thead><tr className="border-b">{columns.map((c, i) => <th key={i} className={cx('whitespace-nowrap px-3 py-3 text-[12.5px] font-medium text-soft first:pl-6 last:pr-6', c.right && 'text-right')}>{c.head}</th>)}</tr></thead>
        <tbody className="divide-y">{rows.map((r) => (
          <tr key={id(r)} className={onOpen && 'row-link cursor-pointer'} onClick={onOpen && (() => onOpen(r))}>
            {columns.map((c, i) => <td key={i} className={cx('px-3 py-3.5 first:pl-6 last:pr-6', c.right && 'text-right', c.className)}>{c.cell(r)}</td>)}
          </tr>
        ))}</tbody>
      </table>
    </div>
  )
}

export function Pagination({ page, size, total, onPage, noun }: { page: number; size: number; total: number; onPage: (p: number) => void; noun: [string, string] }) {
  const last = Math.max(0, Math.ceil(total / size) - 1)
  return (
    <div className="flex items-center justify-between gap-4 text-[13px] text-soft">
      <span>{total > size ? `${page * size + 1} to ${Math.min(total, (page + 1) * size)} of ${total} ${noun[1]}` : `${total} ${total === 1 ? noun[0] : noun[1]}`}</span>
      {last > 0 && <span className="flex items-center gap-1"><IconButton label="Previous page" disabled={!page} onClick={() => onPage(page - 1)}><ChevronLeft size={17} /></IconButton><span className="px-1 tabular-nums">Page {page + 1} of {last + 1}</span><IconButton label="Next page" disabled={page >= last} onClick={() => onPage(page + 1)}><ChevronRight size={17} /></IconButton></span>}
    </div>
  )
}

/** Label and value pairs, one per row. */
export function Facts({ rows, className }: { rows: [string, ReactNode][]; className?: string }) {
  return <dl className={cx('divide-y text-[13.5px]', className)}>{rows.map(([k, v]) => <div key={k} className="flex justify-between gap-6 py-2.5 first:pt-0 last:pb-0"><dt className="shrink-0 text-soft">{k}</dt><dd className="min-w-0 break-words text-right font-medium">{v}</dd></div>)}</dl>
}
