import { motion } from 'framer-motion'
import { AudioLines, BarChart3, Bell, BookOpen, Bot, CalendarCheck, Check, ChevronRight, ChevronsUpDown, CircleHelp, Headset, LayoutGrid, Menu, MessagesSquare, Package, PanelLeftClose, PanelLeftOpen, Plug, Search, Settings, SlidersHorizontal, Workflow, X, type LucideIcon } from 'lucide-react'
import { createContext, Suspense, useContext, useEffect, useMemo, useState, type ReactNode } from 'react'
import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom'
import { api, setAccessToken, useApi } from '../lib/api'
import { when } from '../lib/format'
import type { Agent, Conversation, Integrations, MossStatus, Note } from '../lib/types'
import { useWorkspace } from '../lib/workspace'
import { Button, cx, Drawer, Field, IconButton, Modal, Popover, Skeleton, Tooltip, useToast } from './ui'

interface Item { to: string; label: string; icon: LucideIcon; key: string }
const nav = (kind: string): Item[] => [
  { to: '/', label: 'Overview', icon: LayoutGrid, key: 'o' },
  { to: '/voice', label: 'Live Voice', icon: AudioLines, key: 'v' },
  { to: '/agents', label: 'Agents', icon: Bot, key: 'a' },
  { to: '/studio', label: 'Agent Studio', icon: SlidersHorizontal, key: 's' },
  { to: '/flows', label: 'Flow Builder', icon: Workflow, key: 'f' },
  { to: '/knowledge', label: 'Knowledge Base', icon: BookOpen, key: 'k' },
  { to: '/conversations', label: 'Conversations', icon: MessagesSquare, key: 'c' },
  { to: '/queue', label: 'Support Queue', icon: Headset, key: 'q' },
  kind === 'commerce' ? { to: '/orders', label: 'Orders', icon: Package, key: 'r' } : { to: '/bookings', label: 'Bookings', icon: CalendarCheck, key: 'b' },
  { to: '/analytics', label: 'Analytics', icon: BarChart3, key: 'n' },
  { to: '/integrations', label: 'Integrations', icon: Plug, key: 'i' },
  { to: '/settings', label: 'Settings', icon: Settings, key: 't' },
]

const StatusContext = createContext<{ status: Integrations | null; refresh: () => Promise<void> }>({ status: null, refresh: async () => {} })
export const useStatus = () => useContext(StatusContext).status
/** Read backend/.env again, test Moss with a real request, and show the result everywhere. */
export function useCheckMoss() {
  const { refresh } = useContext(StatusContext)
  const [busy, setBusy] = useState(false)
  const toast = useToast()
  const check = async () => {
    setBusy(true)
    try {
      const { moss } = await api<{ moss: MossStatus }>('/integrations/reload', 'POST')
      await refresh()
      toast(moss.state === 'connected' ? 'Moss answered. You can start a call.' : moss.message, moss.state !== 'connected')
    } catch (e) { toast((e as Error).message, true) } finally { setBusy(false) }
  }
  return { busy, check, refresh }
}
export const MOSS_STATE = { connected: 'Moss connected', untested: 'Moss not tested yet', error: 'Moss disconnected', not_configured: 'Moss not connected' } as const

const initials = (name: string) => name.split(' ').map((w) => w[0]).join('').slice(0, 2).toUpperCase()

/** Five bars of a voice inside a violet tile. The bars move once when the pointer passes over. */
export function Logo({ compact }: { compact?: boolean }) {
  return (
    <Link to="/" className="group flex items-center gap-2.5" aria-label="AURA Voice Studio, overview">
      <span className="grid size-8 shrink-0 place-items-center rounded-[10px] bg-[linear-gradient(140deg,#a99df8,#6358dd)] shadow-[inset_0_1px_0_#ffffff55,0_6px_14px_-6px_#6358dd99]">
        <svg viewBox="0 0 24 24" className="size-[19px]" aria-hidden><g stroke="#fff" strokeWidth="2.1" strokeLinecap="round">
          {[[4, 1.6], [8, 4.6], [12, 8], [16, 4.6], [20, 1.6]].map(([x, h], i) => <path key={x} d={`M${x} ${12 - h}v${h * 2}`} className="origin-center transition-transform duration-300 group-hover:scale-y-[1.35]" style={{ transitionDelay: `${i * 35}ms` }} />)}
        </g></svg>
      </span>
      {!compact && <span className="whitespace-nowrap leading-none"><span className="block text-[16px] font-semibold tracking-[0.02em]">AURA</span><span className="mt-[3px] block text-[11.5px] text-soft">Voice Studio</span></span>}
    </Link>
  )
}

function WorkspacePicker({ compact }: { compact?: boolean }) {
  const { current, all, choose } = useWorkspace()
  return (
    <div className="px-3 pb-2">
      <Popover label={`Workspace: ${current.name}`} className="w-[270px] p-1.5" trigger={(open) => (
        <span className={cx('flex h-13 items-center gap-2.5 rounded-xl transition-colors', compact ? 'justify-center' : cx('border px-2.5', open ? 'border-line-strong bg-sunk' : 'bg-canvas hover:border-line-strong'))}>
          <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-blue text-[12px] font-semibold text-blue-ink">{initials(current.name)}</span>
          {!compact && <><span className="min-w-0 flex-1 leading-tight"><span className="block truncate text-[13.5px] font-medium">{current.name}</span><span className="block text-[12px] text-soft">{current.kind === 'commerce' ? 'Orders and support' : 'Appointments'}</span></span><ChevronsUpDown size={15} className="text-fine" /></>}
        </span>
      )}>
        {(close) => <>
          <p className="px-2.5 pb-1 pt-1.5 text-[12px] text-soft">Workspaces</p>
          {all.map((w) => (
            <button key={w.id} type="button" onClick={() => { close(); if (w.id !== current.id) choose(w.id) }} className="flex w-full items-center gap-2.5 rounded-control px-2.5 py-2 text-left transition-colors hover:bg-sunk">
              <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-blue text-[12px] font-semibold text-blue-ink">{initials(w.name)}</span>
              <span className="min-w-0 flex-1 leading-tight"><span className="block truncate text-[13.5px] font-medium">{w.name}</span><span className="block text-[12px] text-soft">{w.kind === 'commerce' ? 'Orders and support' : 'Appointments'}{w.is_demo && ', demo data'}</span></span>
              {w.id === current.id && <Check size={16} className="text-action" />}
            </button>
          ))}
        </>}
      </Popover>
    </div>
  )
}

function Nav({ compact, onNavigate, id }: { compact?: boolean; onNavigate?: () => void; id: string }) {
  const { current } = useWorkspace()
  return (
    <nav aria-label="Main" className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden px-3 py-2">
      <ul className="space-y-0.5">
        {nav(current.kind).map(({ to, label, icon: Icon }) => (
          <li key={to}>
            <Tooltip text={label} side="right" off={!compact} className="w-full">
              <NavLink to={to} end={to === '/'} onClick={onNavigate} aria-label={label}
                className={({ isActive }) => cx('group relative flex h-10 w-full items-center gap-3 rounded-control text-[14px] transition-colors', compact ? 'justify-center' : 'px-3', isActive ? 'font-medium text-action-deep' : 'text-soft hover:text-text')}>
                {({ isActive }) => (
                  <>
                    {isActive ? <motion.span layoutId={`nav-${id}`} className="absolute inset-0 rounded-control bg-accent-soft" transition={{ type: 'spring', stiffness: 520, damping: 42 }} /> : <span className="absolute inset-0 scale-95 rounded-control bg-sunk opacity-0 transition-[opacity,transform] duration-150 group-hover:scale-100 group-hover:opacity-100" />}
                    <Icon size={18} strokeWidth={1.7} className={cx('relative shrink-0 transition-colors', isActive ? 'text-action' : 'text-fine group-hover:text-text')} />
                    {!compact && <span className="relative truncate">{label}</span>}
                  </>
                )}
              </NavLink>
            </Tooltip>
          </li>
        ))}
      </ul>
    </nav>
  )
}

/** What the workspace runs on. There are no paid plans, so none is shown. */
function WorkspaceStatus({ compact }: { compact?: boolean }) {
  const s = useStatus()
  const { current } = useWorkspace()
  if (!s) return null
  const ok = s.moss.state === 'connected', label = MOSS_STATE[s.moss.state]
  const dot = <span className={cx('size-2 shrink-0 rounded-full', ok ? 'bg-[#35b48a]' : s.moss.state === 'error' ? 'bg-[#dc5a68]' : 'bg-[#e6a23c]')} />
  return (
    <Tooltip text={label} side="right" off={!compact} className="w-full px-3">
      <Link to="/integrations" aria-label={`Workspace status: ${label}`} className={cx('block w-full rounded-xl transition-colors', compact ? 'grid h-10 place-items-center hover:bg-sunk' : 'border border-line bg-canvas px-3 py-2.5 hover:border-line-strong')}>
        {compact ? dot : <span className="block leading-snug"><span className="flex items-center gap-2 text-[13px] font-medium">{dot}<span className="truncate">{label}</span></span><span className="mt-0.5 block text-[12px] text-soft">{current.is_demo ? 'Demo workspace. ' : ''}{s.moss.state === 'not_configured' ? 'Add a key for real AI' : s.model}</span></span>}
      </Link>
    </Tooltip>
  )
}

function useOperator() {
  const [name, setName] = useState(() => localStorage.getItem('aura-operator') ?? '')
  useEffect(() => {
    const f = () => setName(localStorage.getItem('aura-operator') ?? '')
    window.addEventListener('aura:operator', f)
    return () => window.removeEventListener('aura:operator', f)
  }, [])
  return [name, (v: string) => { localStorage.setItem('aura-operator', v); window.dispatchEvent(new Event('aura:operator')) }] as const
}

function Profile({ compact, side }: { compact?: boolean; side?: boolean }) {
  const [name, setName] = useOperator()
  const face = <span className="grid size-8 shrink-0 place-items-center rounded-full bg-warn text-[12px] font-semibold text-warn-ink">{initials(name || 'You')}</span>
  return (
    <Popover label={side ? 'Edit your profile' : 'Your profile'} align={side ? 'left' : 'right'} up={side} className="w-[260px] p-4" buttonClassName={side ? 'block w-full text-left' : 'block rounded-full !rounded-full'} trigger={(open) => !side ? face : (
      <span className={cx('flex h-12 items-center gap-2.5 rounded-xl transition-colors hover:bg-sunk', compact ? 'justify-center' : 'px-2.5', open && 'bg-sunk')}>{face}{!compact && <span className="min-w-0 leading-tight"><span className="block truncate text-[13.5px] font-medium">{name || 'Add your name'}</span><span className="block text-[12px] text-soft">This browser only</span></span>}</span>
    )}>
      {() => <Field label="Your name" hint="There are no accounts yet. This stays in this browser.">{(id) => <input id={id} className="input" maxLength={60} placeholder="Name" value={name} onChange={(e) => setName(e.target.value)} />}</Field>}
    </Popover>
  )
}

function Unlock() {
  const [locked, setLocked] = useState(false)
  const [token, setToken] = useState('')
  useEffect(() => {
    const f = () => setLocked(true)
    window.addEventListener('aura:locked', f)
    return () => window.removeEventListener('aura:locked', f)
  }, [])
  return (
    <Modal open={locked} onClose={() => {}} title="This workspace is protected">
      <form onSubmit={(e) => { e.preventDefault(); setAccessToken(token); location.reload() }} className="space-y-4">
        <Field label="Access token" hint="The value of APP_ACCESS_TOKEN on the server. It is kept until you close this tab.">
          {(id) => <input id={id} className="input" type="password" autoFocus value={token} onChange={(e) => setToken(e.target.value)} />}
        </Field>
        <Button type="submit" variant="primary" disabled={!token}>Unlock</Button>
      </form>
    </Modal>
  )
}

function Notifications() {
  const { data, reload } = useApi<Note[]>('/notifications')
  const { pathname } = useLocation()
  const key = `aura-seen-${useWorkspace().current.id}`
  const [seen, setSeen] = useState<string[]>(() => JSON.parse(localStorage.getItem(key) ?? '[]'))
  useEffect(() => { void reload(); const t = setInterval(reload, 30000); return () => clearInterval(t) }, [reload, pathname])
  const unread = data?.filter((n) => !seen.includes(n.id)).length ?? 0
  const read = () => { const ids = data?.map((n) => n.id) ?? []; localStorage.setItem(key, JSON.stringify(ids)); setSeen(ids) }
  return (
    <Popover label={unread ? `Notifications, ${unread} new` : 'Notifications'} align="right" className="w-[min(370px,calc(100vw-32px))] max-sm:-right-12" buttonClassName="block rounded-control" trigger={(open) => (
      <span className={cx('relative grid size-9 place-items-center rounded-control transition-colors hover:bg-[#f0eef5] hover:text-text', open ? 'bg-[#f0eef5] text-text' : 'text-soft')}><Bell size={18} strokeWidth={1.7} />{unread > 0 && <span className="absolute right-0.5 top-0.5 grid h-[17px] min-w-[17px] place-items-center rounded-full border-2 border-canvas bg-action px-0.5 text-[10px] font-semibold leading-none text-white">{unread}</span>}</span>
    )}>
      {(close) => <>
        <div className="flex items-center justify-between px-5 pb-2 pt-4"><p className="text-[15px] font-semibold">Needs attention</p>{unread > 0 && <button type="button" onClick={read} className="text-[13px] font-medium text-action hover:text-action-deep">Mark as read</button>}</div>
        {data?.length ? <ul className="max-h-[min(420px,60vh)] overflow-y-auto p-2 pt-0">{data.map((n) => <li key={n.id}><Link to={n.to} onClick={() => { read(); close() }} className="flex gap-3 rounded-xl px-3 py-2.5 transition-colors hover:bg-sunk">
          <span className={cx('mt-[7px] size-2 shrink-0 rounded-full', seen.includes(n.id) ? 'bg-line-strong' : n.tone === 'red' ? 'bg-[#dc5a68]' : 'bg-[#e6a23c]')} /><span className="min-w-0"><span className="block text-[13.5px] font-medium">{n.title}</span><span className="line-clamp-2 text-[13px] text-soft">{n.text}</span><span className="text-[12px] text-soft">{when(n.at)}</span></span>
        </Link></li>)}</ul> : <p className="px-5 pb-6 pt-1 text-[13.5px] text-soft">Nothing is waiting. Tickets, handoffs and failed calls appear here.</p>}
      </>}
    </Popover>
  )
}

function Palette({ open, onClose, items }: { open: boolean; onClose: () => void; items: Item[] }) {
  const [q, setQ] = useState('')
  const [at, setAt] = useState(0)
  const [calls, setCalls] = useState<Conversation[]>([])
  const { data: agents } = useApi<Agent[]>(open ? '/agents' : null)
  const navigate = useNavigate()
  useEffect(() => { if (open) { setQ(''); setAt(0); setCalls([]) } }, [open])
  useEffect(() => {
    if (q.trim().length < 2) return setCalls([])
    const t = setTimeout(() => api<{ items: Conversation[] }>(`/conversations?limit=5&q=${encodeURIComponent(q)}`).then((r) => setCalls(r.items), () => {}), 180)
    return () => clearTimeout(t)
  }, [q])
  const rows = useMemo(() => {
    const all = [
      ...items.map((i) => ({ label: i.label, note: 'Page', to: i.to, icon: i.icon })),
      { label: 'Create an agent', note: 'Action', to: '/agents?new=1', icon: Bot }, { label: 'Create a workflow', note: 'Action', to: '/flows?new=1', icon: Workflow }, { label: 'Add an FAQ', note: 'Action', to: '/knowledge?new=1', icon: BookOpen },
      ...(agents ?? []).flatMap((a) => [{ label: `Talk to ${a.name}`, note: 'Agent', to: `/voice/${a.id}`, icon: AudioLines }, { label: `Edit ${a.name}`, note: 'Agent', to: `/studio/${a.id}`, icon: SlidersHorizontal }]),
    ].filter((r) => r.label.toLowerCase().includes(q.trim().toLowerCase()))
    return [...all, ...calls.map((c) => ({ label: c.customer_name || 'Unknown caller', note: c.order_number || c.booking_ref || when(c.started_at), to: `/conversations/${c.id}`, icon: MessagesSquare }))]
  }, [items, agents, calls, q])
  const go = (to?: string) => { if (to) { onClose(); navigate(to) } }
  return (
    <Modal open={open} onClose={onClose} title="Search and commands" wide bare>
      <div>
        <div className="flex items-center gap-3 border-b px-5"><Search size={18} className="text-fine" />
          <input autoFocus role="combobox" aria-expanded aria-controls="palette" aria-activedescendant={`cmd-${at}`} aria-label="Search pages, agents and conversations" placeholder="Search pages, agents and conversations" className="h-15 w-full bg-transparent text-[16px] outline-none placeholder:text-fine" value={q}
            onChange={(e) => { setQ(e.target.value); setAt(0) }} onKeyDown={(e) => {
              if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); setAt((x) => (x + (e.key === 'ArrowDown' ? 1 : -1) + rows.length) % Math.max(1, rows.length)) } else if (e.key === 'Enter') { e.preventDefault(); go(rows[at]?.to) }
            }} />
        </div>
        <ul id="palette" role="listbox" className="max-h-[46vh] overflow-y-auto p-2">
          {rows.map((r, i) => <li key={r.to + r.label} id={`cmd-${i}`} role="option" aria-selected={i === at} onMouseEnter={() => setAt(i)} onClick={() => go(r.to)} ref={(el) => { if (i === at) el?.scrollIntoView?.({ block: 'nearest' }) }}
            className={cx('flex cursor-pointer items-center gap-3 rounded-control px-3 py-2.5', i === at && 'bg-accent-soft')}><r.icon size={17} strokeWidth={1.75} className={i === at ? 'text-action' : 'text-fine'} /><span className="min-w-0 flex-1 truncate">{r.label}</span><span className="text-[12.5px] text-soft">{r.note}</span></li>)}
          {!rows.length && <li className="px-3 py-6 text-soft">Nothing matches “{q}”.</li>}
        </ul>
      </div>
    </Modal>
  )
}

const Key = ({ children }: { children: ReactNode }) => <kbd className="inline-block min-w-[22px] rounded-md border border-line-strong bg-surface px-1.5 py-px text-center font-sans text-[11.5px] font-medium text-soft shadow-rest">{children}</kbd>

const GUIDE: [string, string, string][] = [
  ['/voice', 'Talk to an agent', 'Speak or type, and interrupt whenever you like.'], ['/knowledge', 'Teach it something', 'Add an FAQ or upload a document.'],
  ['/flows', 'Change what happens on a call', 'Edit the steps, then run a test.'], ['/integrations', 'Connect Moss and a voice', 'See which keys are set, and test them.'],
]

export function Shell() {
  const [compact, setCompact] = useState(() => localStorage.getItem('aura-nav') === 'compact')
  const [drawer, setDrawer] = useState(false)
  const [palette, setPalette] = useState(false)
  const [help, setHelp] = useState(false)
  const { data: status, reload } = useApi<Integrations>('/integrations')
  const shared = useMemo(() => ({ status, refresh: reload }), [status, reload])
  const { current } = useWorkspace()
  const { pathname } = useLocation()
  const navigate = useNavigate()
  const items = useMemo(() => nav(current.kind), [current.kind])
  const here = items.find((i) => i.to !== '/' && pathname.startsWith(i.to)) ?? (pathname === '/' ? items[0] : undefined)
  const toggle = () => { localStorage.setItem('aura-nav', compact ? 'full' : 'compact'); setCompact(!compact) }
  useEffect(() => {
    let g = 0
    const f = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); return setPalette((x) => !x) }
      if (e.metaKey || e.ctrlKey || e.altKey || (e.target as Element).closest?.('input, textarea, select, dialog, [contenteditable]')) return
      if (e.key === '?') return setHelp(true)
      if (e.key === 'g') { g = Date.now(); return }
      const hit = Date.now() - g < 900 && items.find((i) => i.key === e.key)
      if (hit) { g = 0; navigate(hit.to) }
    }
    window.addEventListener('keydown', f)
    return () => window.removeEventListener('keydown', f)
  }, [items, navigate])

  return (
    <StatusContext.Provider value={shared}>
      <a href="#main" className="sr-only focus:not-sr-only focus:fixed focus:left-3 focus:top-3 focus:z-50 focus:rounded-control focus:bg-action focus:px-3 focus:py-2 focus:text-white">Skip to content</a>
      <div className="flex min-h-dvh">
        <motion.aside initial={false} animate={{ width: compact ? 72 : 245 }} transition={{ duration: 0.24, ease: [0.2, 0, 0, 1] }}
          className="sticky top-0 z-40 hidden h-dvh shrink-0 flex-col border-r bg-surface lg:flex">
          <div className={cx('flex h-[72px] items-center', compact ? 'justify-center' : 'px-5')}><Logo compact={compact} /></div>
          <WorkspacePicker compact={compact} />
          <Nav compact={compact} id="side" />
          <div className="space-y-1.5 py-3">
            <WorkspaceStatus compact={compact} />
            <div className={cx('flex items-center px-3', compact ? 'flex-col gap-1' : 'gap-1')}>
              <div className={compact ? 'w-full' : 'min-w-0 flex-1'}><Profile side compact={compact} /></div>
              <IconButton label={compact ? 'Expand sidebar' : 'Collapse sidebar'} onClick={toggle}>{compact ? <PanelLeftOpen size={17} strokeWidth={1.7} /> : <PanelLeftClose size={17} strokeWidth={1.7} />}</IconButton>
            </div>
          </div>
        </motion.aside>

        <Drawer open={drawer} onClose={() => setDrawer(false)} title="Menu" side="left" bare>
          <div className="flex h-[68px] shrink-0 items-center justify-between pl-5 pr-3"><Logo /><button type="button" aria-label="Close menu" onClick={() => setDrawer(false)} className="grid size-9 place-items-center rounded-control text-soft hover:bg-sunk"><X size={18} /></button></div>
          <WorkspacePicker />
          <Nav id="drawer" onNavigate={() => setDrawer(false)} />
          <div className="py-3"><WorkspaceStatus /></div>
        </Drawer>

        <div className="flex min-w-0 flex-1 flex-col">
          <header className="sticky top-0 z-30 flex h-16 items-center gap-2 border-b bg-canvas/85 px-3 backdrop-blur-xl sm:px-6">
            <button type="button" aria-label="Open menu" onClick={() => setDrawer(true)} className="grid size-9 place-items-center rounded-control text-soft hover:bg-[#f0eef5] lg:hidden"><Menu size={20} /></button>
            <nav aria-label="Breadcrumb" className="flex min-w-0 items-center gap-1.5 text-[13.5px]">
              <Link to="/" className="hidden max-w-44 truncate text-soft transition-colors hover:text-text md:block">{current.name}</Link>
              {here && <><ChevronRight size={14} className="hidden shrink-0 text-line-strong md:block" />{pathname === here.to || here.to === '/' ? <span aria-current="page" className="truncate font-medium">{here.label}</span> : <Link to={here.to} className="truncate font-medium hover:text-action">{here.label}</Link>}</>}
            </nav>
            <div className="ml-auto flex items-center gap-1">
              <button type="button" onClick={() => setPalette(true)} aria-label="Search" className="mr-1 flex h-9 items-center gap-2.5 rounded-control text-[13.5px] text-soft transition-[border-color,color] max-md:w-9 max-md:justify-center md:w-56 md:border md:border-line-strong md:bg-surface md:pl-3 md:pr-2 md:shadow-rest md:hover:border-[#c9c3dc] xl:w-72">
                <Search size={17} strokeWidth={1.8} className="shrink-0" /><span className="hidden flex-1 text-left md:block">Search</span><span className="hidden md:block"><Key>{/Mac|iPhone|iPad/.test(navigator.userAgent) ? '⌘ K' : 'Ctrl K'}</Key></span>
              </button>
              <Notifications />
              <IconButton label="Help and shortcuts" className="!size-9 hover:!bg-[#f0eef5]" onClick={() => setHelp(true)}><CircleHelp size={18} strokeWidth={1.7} /></IconButton>
              <div className="ml-1.5"><Profile /></div>
            </div>
          </header>
          <main id="main" className="min-w-0 flex-1">
            <motion.div key={pathname.split('/')[1]} initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.26, ease: [0.2, 0, 0, 1] }}>
              <Suspense fallback={<div className="p-8"><Skeleton className="h-64" /></div>}><Outlet /></Suspense>
            </motion.div>
          </main>
        </div>
      </div>
      <Palette open={palette} onClose={() => setPalette(false)} items={items} />
      <Modal open={help} onClose={() => setHelp(false)} title="Help" description="Where to start, and how to get around faster." wide>
        <div className="grid gap-x-8 gap-y-6 sm:grid-cols-2">
          <ul className="space-y-1 sm:-ml-3">{GUIDE.map(([to, title, text]) => <li key={to}><Link to={to} onClick={() => setHelp(false)} className="block rounded-xl px-3 py-2 transition-colors hover:bg-sunk"><span className="block font-medium">{title}</span><span className="block text-[13px] text-soft">{text}</span></Link></li>)}</ul>
          <dl className="space-y-1.5 text-[13px]">
            {([['Search', <Key>⌘ or Ctrl K</Key>], ['Mute during a call', <Key>M</Key>], ['Stop the agent talking', <Key>Esc</Key>], ...items.map((i) => [i.label, <><Key>G</Key> <Key>{i.key.toUpperCase()}</Key></>])] as [string, ReactNode][]).map(([k, v]) => <div key={k} className="flex items-center justify-between"><dt className="text-soft">{k}</dt><dd>{v}</dd></div>)}
          </dl>
        </div>
      </Modal>
      <Unlock />
    </StatusContext.Provider>
  )
}

export function Page({ children, wide }: { children: ReactNode; wide?: boolean }) {
  return <div className={cx('mx-auto px-4 pb-16 pt-8 sm:px-8 sm:pt-11', wide ? 'max-w-[1480px]' : 'max-w-[1240px]')}>{children}</div>
}
