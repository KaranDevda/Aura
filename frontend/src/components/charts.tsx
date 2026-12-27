import { useReducedMotion } from 'framer-motion'
import type { ReactNode } from 'react'
import { Area, AreaChart, Bar, BarChart, CartesianGrid, Line, LineChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { ms, pct, shortDay, TOOL } from '../lib/format'
import type { Analytics } from '../lib/types'
import { cx } from './ui'

/** Checked for colour-blind separation on white. Every chart also has a legend or labels, and a table. */
export const SERIES = { violet: '#6358dd', lilac: '#a99df8', green: '#2a9d7c', amber: '#d97706', blue: '#3b8fd6' }
const GRID = '#efedf4', GOOD = SERIES.green, HELD = SERIES.amber, FAILED = '#d6455d'
const axis = { tick: { fill: '#6c6c80', fontSize: 12 }, tickLine: false, axisLine: false } as const
const CURSOR = { fill: '#f4f3f8' }

/** One tooltip for every chart: a title, then a coloured key, a name and a value per series. */
function Tip({ active, payload, label, title, value }: { active?: boolean; payload?: any[]; label?: string | number; title: (l: string) => string; value: (v: number) => string }) {
  if (!active || !payload?.length) return null
  return (
    <div className="min-w-36 rounded-xl border bg-surface px-3.5 py-2.5 text-[13px] shadow-float">
      <p className="mb-1 text-[12px] text-soft">{title(String(label))}</p>
      {payload.map((p) => <p key={p.dataKey} className="flex items-center gap-2"><span className="size-2 rounded-full" style={{ background: p.color ?? p.fill }} /><span className="flex-1 pr-3">{p.name}</span><span className="font-semibold tabular-nums">{p.value == null ? '–' : value(p.value)}</span></p>)}
    </div>
  )
}

const Legend = ({ items }: { items: [string, string][] }) => <ul className="flex flex-wrap gap-x-4 gap-y-1 text-[13px] text-soft">{items.map(([label, color]) => <li key={label} className="flex items-center gap-1.5"><span className="size-2 rounded-full" style={{ background: color }} />{label}</li>)}</ul>

function AsTable({ head, rows }: { head: string[]; rows: (string | number)[][] }) {
  return (
    <details className="group mt-3 text-[13px]">
      <summary className="w-fit list-none text-[12.5px] font-medium text-soft transition-colors hover:text-text [&::-webkit-details-marker]:hidden"><span className="group-open:hidden">View as table</span><span className="hidden group-open:inline">Hide table</span></summary>
      <div className="mt-2 max-h-52 overflow-auto"><table className="w-full"><thead><tr>{head.map((h) => <th key={h} className="py-1 pr-4 text-left font-medium text-soft">{h}</th>)}</tr></thead>
        <tbody>{rows.map((r) => <tr key={r[0]}>{r.map((x, i) => <td key={i} className="border-t py-1.5 pr-4 tabular-nums">{x}</td>)}</tr>)}</tbody></table></div>
    </details>
  )
}

const useMove = () => ({ isAnimationActive: !useReducedMotion(), animationDuration: 600 })

export function SessionsChart({ data, height = 240 }: { data: Analytics['per_day']; height?: number }) {
  const move = useMove()
  const rows = data.map((d) => ({ ...d, other: d.sessions - d.resolved }))
  return (
    <div>
      <div className="mb-4"><Legend items={[['Resolved by the agent', SERIES.violet], ['Other', SERIES.lilac]]} /></div>
      <ResponsiveContainer width="100%" height={height}>
        <BarChart data={rows} margin={{ left: -28, right: 0, top: 4, bottom: 0 }}>
          <CartesianGrid vertical={false} stroke={GRID} />
          <XAxis dataKey="date" tickFormatter={shortDay} minTickGap={28} tickMargin={8} {...axis} />
          <YAxis allowDecimals={false} {...axis} />
          <Tooltip cursor={CURSOR} isAnimationActive={false} content={<Tip title={shortDay} value={String} />} />
          <Bar dataKey="resolved" name="Resolved" stackId="a" fill={SERIES.violet} maxBarSize={26} radius={4} stroke="#fff" strokeWidth={2} {...move} />
          <Bar dataKey="other" name="Other" stackId="a" fill={SERIES.lilac} maxBarSize={26} radius={4} stroke="#fff" strokeWidth={2} {...move} />
        </BarChart>
      </ResponsiveContainer>
      <AsTable head={['Day', 'Conversations', 'Resolved']} rows={data.filter((d) => d.sessions).map((d) => [shortDay(d.date), d.sessions, d.resolved])} />
    </div>
  )
}

/** Share of each day's conversations that the agent solved. Days without calls have no point. */
export function ResolutionChart({ data, height = 200 }: { data: Analytics['per_day']; height?: number }) {
  const move = useMove()
  const rows = data.map((d) => ({ date: d.date, rate: d.sessions ? d.resolved / d.sessions : null }))
  return (
    <div>
      <ResponsiveContainer width="100%" height={height}>
        <AreaChart data={rows} margin={{ left: -14, right: 10, top: 8, bottom: 0 }}>
          <defs><linearGradient id="rate" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor={GOOD} stopOpacity={0.2} /><stop offset="1" stopColor={GOOD} stopOpacity={0} /></linearGradient></defs>
          <CartesianGrid vertical={false} stroke={GRID} />
          <XAxis dataKey="date" tickFormatter={shortDay} minTickGap={28} tickMargin={8} {...axis} />
          <YAxis domain={[0, 1]} ticks={[0, 0.5, 1]} tickFormatter={(v) => pct(v)} {...axis} />
          <Tooltip cursor={{ stroke: '#dcd8e8' }} isAnimationActive={false} content={<Tip title={shortDay} value={(v) => pct(v)} />} />
          <Area dataKey="rate" name="Resolved" stroke={GOOD} strokeWidth={2} fill="url(#rate)" connectNulls dot={{ r: 4, fill: GOOD, stroke: '#fff', strokeWidth: 2, fillOpacity: 1 }} {...move} />
        </AreaChart>
      </ResponsiveContainer>
      <AsTable head={['Day', 'Resolved']} rows={rows.filter((d) => d.rate != null).map((d) => [shortDay(d.date), pct(d.rate)])} />
    </div>
  )
}

export function TtftChart({ data }: { data: Analytics['per_day'] }) {
  const move = useMove()
  return (
    <div>
      <ResponsiveContainer width="100%" height={230}>
        <LineChart data={data} margin={{ left: -4, right: 12, top: 8, bottom: 0 }}>
          <CartesianGrid vertical={false} stroke={GRID} />
          <XAxis dataKey="date" tickFormatter={shortDay} minTickGap={28} tickMargin={8} {...axis} />
          <YAxis domain={[0, (max: number) => Math.max(250, Math.ceil(max / 50) * 50)]} unit=" ms" width={70} {...axis} />
          <ReferenceLine y={200} stroke="#a7a4b8" strokeDasharray="4 4" label={{ value: '200 ms target', fill: '#6c6c80', fontSize: 12, position: 'insideTopLeft' }} />
          <Tooltip cursor={{ stroke: '#dcd8e8' }} isAnimationActive={false} content={<Tip title={shortDay} value={ms} />} />
          <Line dataKey="ttft_p50" name="Median" stroke={SERIES.violet} strokeWidth={2} dot={{ r: 4, fill: SERIES.violet, stroke: '#fff', strokeWidth: 2 }} connectNulls {...move} />
        </LineChart>
      </ResponsiveContainer>
      <AsTable head={['Day', 'Median']} rows={data.filter((d) => d.ttft_p50 != null).map((d) => [shortDay(d.date), ms(d.ttft_p50)])} />
    </div>
  )
}

export function BarList({ items }: { items: { label: string; value: number }[] }) {
  const max = Math.max(1, ...items.map((i) => i.value))
  return (
    <ul className="space-y-3.5">
      {items.map((i) => (
        <li key={i.label}>
          <p className="mb-1.5 flex justify-between text-[13.5px]"><span>{i.label}</span><span className="font-semibold tabular-nums">{i.value}</span></p>
          <span className="block h-2 rounded-full bg-sunk"><span className="block h-full rounded-full transition-[width] duration-700" style={{ width: `${(i.value / max) * 100}%`, background: SERIES.violet }} /></span>
        </li>
      ))}
    </ul>
  )
}

const LANGUAGE_COLOR: Record<string, string> = { en: SERIES.violet, hinglish: SERIES.green, hi: SERIES.amber }
/** Parts of a whole: one bar, with each language's count and share written out below it. */
export function LanguageSplit({ data, name }: { data: Record<string, number>; name: (k: string) => string }) {
  const rows = Object.entries(data).sort((a, b) => b[1] - a[1])
  const total = rows.reduce((n, [, v]) => n + v, 0)
  return (
    <div>
      <div className="flex h-3.5 gap-[3px]" aria-hidden>{rows.map(([k, v]) => <span key={k} className="rounded-[5px] transition-[width] duration-700" style={{ width: `${(v / total) * 100}%`, background: LANGUAGE_COLOR[k] ?? SERIES.blue }} />)}</div>
      <ul className="mt-4 space-y-2.5 text-[13.5px]">{rows.map(([k, v]) => <li key={k} className="flex items-center gap-2.5"><span className="size-2 rounded-full" style={{ background: LANGUAGE_COLOR[k] ?? SERIES.blue }} /><span className="flex-1">{name(k)}</span><span className="tabular-nums text-soft">{v} {v === 1 ? 'call' : 'calls'}</span><span className="w-11 text-right font-semibold tabular-nums">{pct(v / total)}</span></li>)}</ul>
    </div>
  )
}

/** Runs per tool, split by result. */
export function ToolsChart({ data }: { data: Analytics['tools'] }) {
  const max = Math.max(1, ...data.map((t) => t.ok + t.failed + t.held))
  return (
    <div>
      <Legend items={[['Succeeded', GOOD], ['Held or blocked', HELD], ['Failed', FAILED]]} />
      <ul className="mt-4 space-y-3">
        {[...data].sort((a, b) => b.ok + b.held + b.failed - (a.ok + a.held + a.failed)).map((t) => {
          const label = TOOL[t.name] ?? t.name
          return (
            <li key={t.name} className="grid grid-cols-[130px_1fr_28px] items-center gap-3 text-[13.5px]" title={`${label}: ${t.ok} succeeded, ${t.held} held or blocked, ${t.failed} failed`}>
              <span className="truncate">{label}</span>
              <span className="flex h-2.5 gap-[2px]">{([[t.ok, GOOD], [t.held, HELD], [t.failed, FAILED]] as const).map(([n, c], i) => n > 0 && <span key={i} className="rounded-[3px]" style={{ width: `${(n / max) * 100}%`, background: c }} />)}</span>
              <span className="text-right font-semibold tabular-nums">{t.ok + t.held + t.failed}</span>
            </li>
          )
        })}
      </ul>
      <AsTable head={['Tool', 'Succeeded', 'Held', 'Failed']} rows={data.map((t) => [TOOL[t.name] ?? t.name, t.ok, t.held, t.failed])} />
    </div>
  )
}

export function TtftHistogram({ data }: { data: Analytics['ttft_histogram'] }) {
  const move = useMove()
  const rows = data.map((d) => ({ label: d.to ? `${d.from}–${d.to}` : `${d.from}+`, n: d.n }))
  return (
    <div>
      <ResponsiveContainer width="100%" height={230}>
        <BarChart data={rows} margin={{ left: -28, right: 4, top: 4, bottom: 0 }}>
          <CartesianGrid vertical={false} stroke={GRID} />
          <XAxis dataKey="label" minTickGap={12} tickMargin={8} {...axis} /><YAxis allowDecimals={false} {...axis} />
          <Tooltip cursor={CURSOR} isAnimationActive={false} content={<Tip title={(l) => `${l} ms`} value={String} />} />
          <Bar dataKey="n" name="Replies" fill={SERIES.violet} maxBarSize={36} radius={[5, 5, 0, 0]} {...move} />
        </BarChart>
      </ResponsiveContainer>
      <AsTable head={['First token, ms', 'Replies']} rows={rows.map((r) => [r.label, r.n])} />
    </div>
  )
}

/** A tiny line of real daily values for a card. */
export function Spark({ values, className }: { values: number[]; className?: string }) {
  const max = Math.max(1, ...values), step = 100 / Math.max(1, values.length - 1)
  const at = values.map((v, i) => [i * step, 37 - (v / max) * 33] as const)
  const line = at.map(([x, y], i) => {
    if (!i) return `M${x} ${y}`
    const [px, py] = at[i - 1], mid = (px + x) / 2
    return `C${mid} ${py} ${mid} ${y} ${x} ${y}`
  }).join('')
  return (
    <svg viewBox="0 0 100 40" preserveAspectRatio="none" aria-hidden className={cx('overflow-visible', className)}>
      <defs><linearGradient id="spark" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor={SERIES.violet} stopOpacity=".28" /><stop offset="1" stopColor={SERIES.violet} stopOpacity="0" /></linearGradient></defs>
      <path d={`${line}L100 40L0 40Z`} fill="url(#spark)" /><path d={line} fill="none" stroke={SERIES.violet} strokeWidth="2" vectorEffect="non-scaling-stroke" strokeLinecap="round" />
    </svg>
  )
}

/** A share of a whole as a ring. */
export function Ring({ value, size = 84, children }: { value: number; size?: number; children?: ReactNode }) {
  const c = 2 * Math.PI * 42
  return (
    <span className="relative grid shrink-0 place-items-center" style={{ width: size, height: size }}>
      <svg viewBox="0 0 100 100" className="absolute inset-0 -rotate-90" aria-hidden><circle cx="50" cy="50" r="42" fill="none" stroke="#fff" strokeWidth="10" />{value > 0 && <circle cx="50" cy="50" r="42" fill="none" stroke={GOOD} strokeWidth="10" strokeLinecap="round" strokeDasharray={`${c * value} ${c}`} className="transition-[stroke-dasharray] duration-700" />}</svg>
      <span className="relative text-[14px] font-semibold tabular-nums">{children}</span>
    </span>
  )
}
