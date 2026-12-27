import { addEdge, BaseEdge, Background, getBezierPath, BackgroundVariant, Handle, MarkerType, Position, ReactFlow, ReactFlowProvider, useReactFlow, useViewport, type Connection, type Edge, type EdgeProps, type Node, type NodeProps } from '@xyflow/react'
import '@xyflow/react/dist/style.css'
import { BookOpen, CalendarSearch, Check, CircleStop, Copy, GitBranch, Headset, History as HistoryIcon, Languages, ListChecks, Megaphone, MessageCircle, PackageSearch, PhoneForwarded, Play, Plus, SendHorizontal, Scale, ShieldCheck, Signpost, Split, Maximize, Minus, MoreHorizontal, Ticket, Trash2, UserCheck, Workflow as FlowIcon, Wrench, X, Zap, type LucideIcon } from 'lucide-react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { History } from '../components/History'
import { LiveTranscript, PHASE } from '../components/Session'
import { Page, useStatus } from '../components/Shell'
import { Badge, Button, Confirm, cx, Empty, Field, IconButton, IconTile, LoadError, MenuItem, Modal, PageHeader, Panel, Popover, Skeleton, Toggle, useToast, type Tone } from '../components/ui'
import { api, ApiError, useApi } from '../lib/api'
import { TOOL } from '../lib/format'
import type { Agent, NodeConfig, NodeType, Workflow } from '../lib/types'
import { useVoiceSession } from '../lib/useVoiceSession'
import { useWorkspace } from '../lib/workspace'

const TYPES: Record<NodeType, { label: string; icon: LucideIcon; text: string; tone: Tone }> = {
  start: { label: 'Start', icon: Zap, text: 'Every call begins here', tone: 'mint' },
  greeting: { label: 'Greeting', icon: MessageCircle, text: 'Speaks the agent’s greeting', tone: 'violet' },
  intent: { label: 'Intent detection', icon: Split, text: 'Splits by what the caller wants', tone: 'blue' },
  collect: { label: 'Collect information', icon: ListChecks, text: 'Asks until it has one detail', tone: 'violet' },
  language: { label: 'Language detection', icon: Languages, text: 'Follows the caller’s language', tone: 'blue' },
  route: { label: 'Route request', icon: Signpost, text: 'Sends each request down its own path', tone: 'blue' },
  verification: { label: 'Customer verification', icon: UserCheck, text: 'Checks the order, or the phone on it', tone: 'amber' },
  eligibility: { label: 'Cancellation check', icon: Scale, text: 'Splits by whether it can be cancelled', tone: 'amber' },
  explain: { label: 'Explain', icon: Megaphone, text: 'Tells the caller, then moves on', tone: 'violet' },
  knowledge: { label: 'Knowledge retrieval', icon: BookOpen, text: 'Answers from your knowledge base', tone: 'blue' },
  condition: { label: 'Conditional branch', icon: GitBranch, text: 'Goes one way or the other', tone: 'blue' },
  availability: { label: 'Appointment availability', icon: CalendarSearch, text: 'Reads real open slots', tone: 'mint' },
  confirmation: { label: 'Confirmation', icon: ShieldCheck, text: 'Needs a clear yes to pass', tone: 'amber' },
  tool: { label: 'API tool', icon: Wrench, text: 'Runs a business action', tone: 'mint' },
  handoff: { label: 'Human handoff', icon: Headset, text: 'Logs a request for the team', tone: 'amber' },
  end: { label: 'End', icon: CircleStop, text: 'The task is finished', tone: 'neutral' },
}
const INTENT: Record<string, string> = {
  track: 'Track an order', cancel_order: 'Cancel an order', return_status: 'Return status', refund_status: 'Refund status', ticket: 'Report a problem', faq: 'Question',
  booking: 'Book', reschedule: 'Reschedule', cancel: 'Cancel a booking', callback: 'Call back', human: 'Talk to a person', unknown: 'Anything else',
}
const ORDERED: Record<string, string[]> = {
  commerce: ['track', 'cancel_order', 'return_status', 'refund_status', 'ticket', 'faq', 'callback', 'human', 'unknown'],
  appointments: ['booking', 'reschedule', 'cancel', 'callback', 'faq', 'human', 'unknown'],
}
const branchName = (b: unknown) => (b === 'true' ? 'Yes' : b === 'false' ? 'No' : INTENT[String(b)] ?? undefined)
const SPLITS: NodeType[] = ['intent', 'route', 'condition', 'eligibility']
const FIELDS: Record<string, string> = { service: 'Service', date: 'Date', time: 'Time', customer_name: 'Customer name', customer_phone: 'Phone number', reference: 'Booking reference', order_id: 'Order ID' }
const TOOLS: Record<string, string[]> = {
  commerce: ['lookup_order', 'get_delivery_status', 'cancel_order', 'get_return_status', 'get_refund_status', 'create_support_ticket', 'create_callback'],
  appointments: ['find_booking', 'create_booking', 'reschedule_booking', 'cancel_booking', 'create_callback'],
}
const FIELDS_FOR: Record<string, string[]> = { commerce: ['order_id', 'customer_name', 'customer_phone'], appointments: ['service', 'date', 'time', 'customer_name', 'customer_phone', 'reference'] }
interface Preset { kind: NodeType; label: string; text: string; icon: LucideIcon; tone: Tone; config?: NodeConfig }
const preset = (kind: NodeType, over: Partial<Preset> = {}): Preset => ({ kind, ...TYPES[kind], ...over })
const PALETTE: Record<string, Preset[]> = {
  commerce: [
    preset('greeting'), preset('language'), preset('intent'), preset('verification', { config: { level: 'phone' } }), preset('route'), preset('condition'),
    preset('tool', { label: 'Order lookup', text: 'Finds the order in the database', icon: PackageSearch, config: { tool: 'lookup_order' } }), preset('knowledge'), preset('eligibility'), preset('confirmation'),
    preset('tool', { config: { tool: null } }), preset('explain'), preset('tool', { label: 'Ticket creation', text: 'Logs a problem for the team', icon: Ticket, tone: 'amber', config: { tool: 'create_support_ticket' } }), preset('collect'), preset('handoff'), preset('end'),
  ],
  appointments: [
    preset('greeting'), preset('language'), preset('intent'), preset('collect'), preset('availability'), preset('confirmation'), preset('tool', { config: { tool: null } }), preset('knowledge'), preset('condition'), preset('explain'),
    preset('tool', { label: 'Callback request', text: 'Asks the team to call back', icon: PhoneForwarded, tone: 'amber', config: { tool: 'create_callback' } }), preset('handoff'), preset('end'),
  ],
}

type Data = { label: string; kind: NodeType; config: NodeConfig; walked?: boolean; current?: boolean }
type N = Node<Data>

function detail({ kind, config }: Data): string {
  if (kind === 'collect') return config.field ? FIELDS[config.field] : 'Choose a detail'
  if (kind === 'tool') return config.tool ? TOOL[config.tool] : 'Choose a tool'
  if (kind === 'condition') return config.variable ? `${config.variable} ${config.operator === 'is_set' ? 'is known' : `${config.operator} ${config.value}`}` : 'Choose a check'
  if (kind === 'verification') return config.level === 'order' ? 'A real order ID' : 'Order and phone digits'
  if (kind === 'confirmation') return config.phase === 'announce' ? 'Announce the result' : 'Ask for a yes'
  return TYPES[kind].label
}

const unfinished = ({ kind, config }: Data) => (kind === 'collect' && !config.field) || (kind === 'tool' && !config.tool) || (kind === 'condition' && !config.variable)

function FlowNodeView({ data, selected }: NodeProps<N>) {
  const t = TYPES[data.kind]
  const Icon = data.config.tool === 'lookup_order' ? PackageSearch : data.config.tool === 'create_support_ticket' ? Ticket : t.icon
  return (
    <div data-current={data.current || undefined} className={cx('relative w-[222px] rounded-2xl border bg-surface px-3 py-2.5 transition-[border-color,box-shadow] duration-300', selected ? 'border-accent shadow-[0_0_0_4px_#7167e824,0_14px_30px_-16px_#4a3eaa66]' : data.current ? 'border-accent shadow-[0_0_0_5px_#7167e830,0_14px_30px_-14px_#4a3eaa80]' : data.walked ? 'border-lilac shadow-card' : 'border-line-strong shadow-card hover:border-[#c9c3dc]')}>
      {data.kind !== 'start' && <Handle type="target" position={Position.Top} />}
      <div className="flex items-center gap-2.5"><IconTile icon={Icon} tone={t.tone} />
        <div className="min-w-0 flex-1"><p className="truncate text-[13.5px] font-semibold leading-tight">{data.label}</p><p className="truncate text-[12px] text-soft">{detail(data)}</p></div>
        {data.current ? <span title="Running now" className="relative grid size-3 shrink-0 place-items-center"><span className="absolute size-3 animate-ping rounded-full bg-accent/50" /><span className="size-2 rounded-full bg-accent" /></span>
          : data.walked ? <span title="Done" className="grid size-[18px] shrink-0 place-items-center rounded-full bg-mint text-mint-ink"><Check size={11} strokeWidth={3} /></span>
          : unfinished(data) && <span title="Needs a setting" className="size-2 shrink-0 rounded-full bg-[#e6a23c]" />}
      </div>
      {data.kind !== 'end' && <Handle type="source" position={Position.Bottom} />}
    </div>
  )
}
const nodeTypes = { flow: FlowNodeView }

/** Branch names sit just above the step they lead to. In the middle of the line they would cover each other. */
function BranchEdge({ id, sourceX, sourceY, targetX, targetY, sourcePosition, targetPosition, label, markerEnd }: EdgeProps) {
  const [path] = getBezierPath({ sourceX, sourceY, targetX, targetY, sourcePosition, targetPosition })
  return <BaseEdge id={id} path={path} markerEnd={markerEnd} label={label} labelX={targetX} labelY={targetY - 27} labelBgPadding={[7, 3]} labelBgBorderRadius={9} />
}
const edgeTypes = { branch: BranchEdge }

const toNodes = (w: Workflow): N[] => w.definition.nodes.map((n) => ({ id: n.id, type: 'flow', position: n.position, deletable: n.type !== 'start', data: { label: n.label, kind: n.type, config: n.config } }))
const toEdge = (e: { id: string; source: string; target: string; branch: string | null }): Edge => ({ ...e, type: 'branch', data: { branch: e.branch }, label: branchName(e.branch), markerEnd: { type: MarkerType.ArrowClosed, color: '#bdb6d6' } })
const toDefinition = (nodes: N[], edges: Edge[]) => ({
  nodes: nodes.map((n) => ({ id: n.id, type: n.data.kind, label: n.data.label, position: { x: Math.round(n.position.x), y: Math.round(n.position.y) }, config: n.data.config })),
  edges: edges.map((e) => ({ id: e.id, source: e.source, target: e.target, branch: (e.data?.branch as string | null) ?? null })),
})
const uid = () => Math.random().toString(36).slice(2, 8)

function Inspector({ node, update, remove, close }: { node: N; update: (d: Partial<Data>) => void; remove: () => void; close: () => void }) {
  const { kind, config, label } = node.data
  const business = useWorkspace().current.kind
  const set = (c: Partial<NodeConfig>) => update({ config: { ...config, ...c } })
  return (
    <div className="space-y-5 p-5">
      <div className="flex items-start gap-3"><IconTile icon={TYPES[kind].icon} tone={TYPES[kind].tone} large /><div className="min-w-0 flex-1"><h2 className="text-[16px] font-semibold leading-snug">{TYPES[kind].label}</h2><p className="text-[13px] text-soft">{TYPES[kind].text}</p></div><IconButton label="Close settings" onClick={close}><X size={17} /></IconButton></div>
      <Field label="Label">{(id) => <input id={id} className="input" maxLength={80} value={label} onChange={(e) => update({ label: e.target.value })} />}</Field>
      {kind === 'collect' && <>
        <Field label="Detail to collect">{(id) => <select id={id} className="input" value={config.field ?? ''} onChange={(e) => set({ field: e.target.value || null })}><option value="">Choose</option>{FIELDS_FOR[business].map((k) => <option key={k} value={k}>{FIELDS[k]}</option>)}</select>}</Field>
        <Toggle checked={config.required !== false} onChange={(required) => set({ required })} label="Required" hint="The call cannot move past this step without it." />
      </>}
      {kind === 'tool' && <Field label="Tool" hint={business === 'commerce' ? 'Cancelling must come after verification, a cancellation check and a confirmation.' : 'Create, reschedule and cancel must come after a confirmation step.'}>{(id) => <select id={id} className="input" value={config.tool ?? ''} onChange={(e) => set({ tool: e.target.value || null })}><option value="">Choose</option>{TOOLS[business].map((t) => <option key={t} value={t}>{TOOL[t]}</option>)}</select>}</Field>}
      {kind === 'verification' && <Field label="How much to check" hint="Cancellations, returns and refunds always need the phone digits.">{(id) => <select id={id} className="input" value={config.level ?? 'phone'} onChange={(e) => set({ level: e.target.value as 'phone' })}><option value="order">A real order ID</option><option value="phone">Order ID and last four phone digits</option></select>}</Field>}
      {kind === 'eligibility' && <p className="text-[13px] text-soft">Reads the order from the database. “Yes” continues to cancel; “No” explains why not.</p>}
      {kind === 'confirmation' && <Field label="Purpose" hint={config.phase === 'announce' ? 'Speaks the result the database returned.' : 'The server checks the caller’s words for a clear yes. The model cannot skip this.'}>{(id) => <select id={id} className="input" value={config.phase ?? 'ask'} onChange={(e) => set({ phase: e.target.value as 'ask' })}><option value="ask">Ask the customer to confirm</option><option value="announce">Announce the result</option></select>}</Field>}
      {kind === 'condition' && <>
        <Field label="Check">{(id) => <select id={id} className="input" value={config.variable ?? ''} onChange={(e) => set({ variable: e.target.value || null })}><option value="">Choose</option>{[...FIELDS_FOR[business], 'intent', 'language'].map((k) => <option key={k} value={k}>{FIELDS[k] ?? k}</option>)}</select>}</Field>
        <Field label="Rule">{(id) => <select id={id} className="input" value={config.operator ?? 'is_set'} onChange={(e) => set({ operator: e.target.value as 'is_set' })}><option value="is_set">is known</option><option value="equals">equals</option><option value="contains">contains</option></select>}</Field>
        {config.operator && config.operator !== 'is_set' && <Field label="Value">{(id) => <input id={id} className="input" value={config.value ?? ''} onChange={(e) => set({ value: e.target.value })} />}</Field>}
      </>}
      {!['start', 'end'].includes(kind) && <Field label="Instructions" hint="Given to the model while the call is at this step.">{(id) => <textarea id={id} rows={4} maxLength={2000} className="input" value={config.instructions ?? ''} onChange={(e) => set({ instructions: e.target.value })} />}</Field>}
      {kind !== 'start' && <Button variant="danger" small onClick={remove}><Trash2 size={14} />Delete step</Button>}
    </div>
  )
}

/** Shown while no step is selected, so the right side always says something useful. */
function Summary({ workflow, nodes, problems, agents, open }: { workflow: Workflow; nodes: N[]; problems: string[]; agents: Agent[]; open: (id: string) => void }) {
  const users = agents.filter((a) => a.workflow_id === workflow.id)
  return (
    <div className="p-5">
      <h2 className="text-[16px] font-semibold">Workflow</h2>
      <p className="mt-0.5 text-soft">{workflow.description || 'Select a step to change it.'}</p>
      <div className="mt-4 flex flex-wrap gap-1.5"><Badge>{nodes.length} steps</Badge>{problems.length ? <Badge tone="amber" dot>{problems.length} to fix</Badge> : <Badge tone="mint" dot>Ready to run</Badge>}<Badge tone="violet">{users.length ? `Used by ${users.map((a) => a.name).join(', ')}` : 'Not used yet'}</Badge></div>
      <h3 className="mb-1.5 mt-6 text-[13px] font-medium text-soft">Steps</h3>
      <ul className="-mx-2">{nodes.map((n) => <li key={n.id}><button type="button" onClick={() => open(n.id)} className="flex w-full items-center gap-3 rounded-xl px-2 py-1.5 text-left transition-colors hover:bg-sunk"><IconTile icon={TYPES[n.data.kind].icon} tone={TYPES[n.data.kind].tone} /><span className="min-w-0"><span className="block truncate text-[13.5px] font-medium leading-tight">{n.data.label}</span><span className="block truncate text-[12.5px] text-soft">{detail(n.data)}</span></span></button></li>)}</ul>
    </div>
  )
}

function Toolbar({ children }: { children: React.ReactNode }) {
  const flow = useReactFlow()
  const { zoom } = useViewport()
  const move = { duration: matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 200 }
  return (
    <div className="absolute bottom-5 left-1/2 z-10 flex -translate-x-1/2 items-center gap-1 rounded-2xl border bg-surface p-1.5 shadow-float">
      {children}
      <IconButton label="Zoom out" onClick={() => void flow.zoomOut(move)}><Minus size={16} /></IconButton>
      <span className="w-11 text-center text-[12.5px] font-medium tabular-nums text-soft">{Math.round(zoom * 100)}%</span>
      <IconButton label="Zoom in" onClick={() => void flow.zoomIn(move)}><Plus size={16} /></IconButton>
      <IconButton label="Fit to screen" onClick={() => void flow.fitView({ ...move, padding: 0.08 })}><Maximize size={15} /></IconButton>
    </div>
  )
}

function TestPanel({ session, onClose }: { session: ReturnType<typeof useVoiceSession>; onClose: () => void }) {
  const [text, setText] = useState('')
  const { state: s, live } = session
  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex items-start justify-between border-b px-5 py-4">
        <div><h2 className="text-[16px] font-semibold">Test run</h2><p className="text-[13px] font-medium" style={{ color: PHASE[s.phase].color }}>{s.info?.engine === 'offline' && <Badge tone="amber">Offline demo</Badge>} {s.position ? s.position.label : PHASE[s.phase].label}</p></div>
        <IconButton label="Close test" onClick={onClose}><X size={17} /></IconButton>
      </div>
      <div className="min-h-0 flex-1"><LiveTranscript items={s.items} partial="" runningTool={s.runningTool} agent={s.info?.agent ?? 'Agent'} empty="Starting…" /></div>
      {s.notice && <p role="alert" className="border-t bg-warn/60 px-5 py-2.5 text-[13px] text-warn-ink">{s.notice.message}</p>}
      <form className="flex gap-2 border-t p-4" onSubmit={(e) => { e.preventDefault(); session.sendText(text); setText('') }}>
        <input aria-label="Message" className="input" placeholder="Type as the customer" value={text} disabled={!live} onChange={(e) => setText(e.target.value)} />
        <Button type="submit" aria-label="Send" disabled={!live || !text.trim()}><SendHorizontal size={15} /></Button>
      </form>
      <p className="px-5 pb-4 text-[12.5px] text-soft">Runs on the server against this workspace’s real records.</p>
    </div>
  )
}

function Editor({ workflow, all, agents, reload, onRestored }: { workflow: Workflow; all: Workflow[]; agents: Agent[]; reload: () => Promise<void>; onRestored: () => Promise<void> }) {
  const [nodes, setNodes] = useState<N[]>(() => toNodes(workflow))
  const [edges, setEdges] = useState<Edge[]>(() => workflow.definition.edges.map(toEdge))
  const [name, setName] = useState(workflow.name)
  const [problems, setProblems] = useState<string[]>(workflow.problems)
  const [selected, setSelected] = useState<string | null>(null)
  const [edgeId, setEdgeId] = useState<string | null>(null)
  const [palette, setPalette] = useState(false)
  const [testing, setTesting] = useState(false)
  const [removing, setRemoving] = useState(false)
  const [history, setHistory] = useState(false)
  const business = useWorkspace().current.kind
  const [busy, setBusy] = useState(false)
  const session = useVoiceSession()
  const status = useStatus()
  const toast = useToast()
  const navigate = useNavigate()
  const flow = useReactFlow()
  const definition = useMemo(() => toDefinition(nodes, edges), [nodes, edges])
  const snapshot = JSON.stringify([name, definition])
  const [savedAs, setSavedAs] = useState(snapshot)
  const dirty = snapshot !== savedAs
  const structure = JSON.stringify([definition.nodes.map(({ position: _, ...n }) => n), definition.edges])
  const first = useRef(true)

  useEffect(() => {
    if (first.current) { first.current = false; return }
    const t = setTimeout(() => {
      const [n, e] = JSON.parse(structure)
      api<{ problems: string[] }>('/workflows/validate', 'POST', { nodes: n, edges: e }).then((r) => setProblems(r.problems), () => setProblems(['Every step needs a label.']))
    }, 350)
    return () => clearTimeout(t)
  }, [structure])

  const kindOf = useCallback((id: string) => nodes.find((n) => n.id === id)?.data.kind, [nodes])
  const connect = useCallback((c: Connection) => {
    const kind = kindOf(c.source)
    const used = edges.filter((e) => e.source === c.source).map((e) => e.data?.branch)
    const options = kind && SPLITS.includes(kind) ? (['condition', 'eligibility'].includes(kind) ? ['true', 'false'] : ORDERED[business]) : []
    const branch = options.find((o) => !used.includes(o)) ?? null
    if (options.length && !branch) return toast('Every branch of this step is already connected.', true)
    // A plain step has one next step, so a new connection replaces the old one.
    setEdges((es) => addEdge(toEdge({ id: `e-${uid()}`, source: c.source, target: c.target, branch }), options.length ? es : es.filter((e) => e.source !== c.source)))
  }, [edges, kindOf, toast, business])

  const add = ({ kind, label, config }: Preset) => {
    const near = nodes.find((n) => n.id === selected)
    const position = near ? { x: near.position.x + 260, y: near.position.y + 40 } : flow.screenToFlowPosition({ x: window.innerWidth / 2, y: window.innerHeight / 2 })
    const id = `${kind}-${uid()}`
    setNodes((ns) => [...ns, { id, type: 'flow', position, data: { label, kind, config: { instructions: '', required: true, phase: 'ask', operator: 'is_set', value: '', ...config } } }])
    setSelected(id)
    setPalette(false)
  }
  const removeNode = (id: string) => { setNodes((n) => n.filter((x) => x.id !== id)); setEdges((e) => e.filter((x) => x.source !== id && x.target !== id)); setSelected(null) }
  const save = async () => {
    setBusy(true)
    try {
      await api(`/workflows/${workflow.id}`, 'PUT', { name, description: workflow.description, definition })
      setSavedAs(snapshot)
      await reload()
      toast('Workflow saved')
      return true
    } catch (e) {
      if (e instanceof ApiError && e.problems.length) setProblems(e.problems)
      toast((e as Error).message, true)
      return false
    } finally { setBusy(false) }
  }
  const run = async () => {
    if (dirty && !(await save())) return
    const agent = agents.find((a) => a.workflow_id === workflow.id) ?? agents[0]
    if (!agent) return toast('Create an agent first.', true)
    setSelected(null); setEdgeId(null); setTesting(true)
    void session.start({ agentId: agent.id, workflowId: workflow.id, channel: 'flow_test', demo: status?.moss.state === 'not_configured' }) // labelled in the panel
  }
  // Follow the call through the graph.
  const step = testing ? session.state.position?.node : undefined
  useEffect(() => {
    if (step) void flow.fitView({ nodes: [{ id: step }], maxZoom: 0.85, minZoom: 0.85, duration: matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 450 })
  }, [step, flow])
  const path = testing ? session.state.position?.path ?? [] : []
  const shownNodes: N[] = nodes.map((n) => ({ ...n, selected: n.id === selected, data: { ...n.data, walked: path.includes(n.id), current: testing && session.state.position?.node === n.id } }))
  const shownEdges: Edge[] = edges.map((e) => {
    const i = path.indexOf(e.source)
    return { ...e, selected: e.id === edgeId, className: i < 0 || path[i + 1] !== e.target ? '' : i + 2 === path.length ? 'next' : 'walked' }
  })
  const node = nodes.find((n) => n.id === selected)
  const edge = edges.find((e) => e.id === edgeId)
  const edgeKind = edge && kindOf(edge.source)
  const branchOptions = !edgeKind || !SPLITS.includes(edgeKind) ? [] : ['condition', 'eligibility'].includes(edgeKind) ? ['true', 'false'] : ORDERED[business]
  const follow = (id: string) => { setSelected(id); setEdgeId(null); void flow.fitView({ nodes: [{ id }], maxZoom: 1, minZoom: 0.8, duration: 300 }) }
  const discard = () => !dirty || confirm('Discard unsaved changes?')
  const duplicate = async () => {
    try { const w = await api<Workflow>('/workflows', 'POST', { name: `${name} copy`, description: workflow.description, definition }); await reload(); navigate(`/flows/${w.id}`); toast('Copy created') } catch (e) { toast((e as Error).message, true) }
  }
  // Open on the start of the flow at a readable size. "Fit to screen" shows all of it.
  const [opening] = useState(() => {
    const start = nodes.find((n) => n.data.kind === 'start') ?? nodes[0], phone = window.innerWidth < 768
    return { maxZoom: 1, minZoom: 0.62, padding: 0.06, nodes: nodes.filter((n) => Math.abs(n.position.x - start.position.x) < (phone ? 60 : 560) && n.position.y - start.position.y < (phone ? 420 : 800)).map((n) => ({ id: n.id })) }
  })
  const openSide = testing || node || edge

  return (
    <div className="flex h-[calc(100dvh-64px)] flex-col">
      <div className="flex flex-wrap items-center gap-2.5 border-b bg-surface px-4 py-3 sm:px-6">
        <h1 className="sr-only">Flow Builder</h1>
        <select aria-label="Open workflow" className="input !h-9 !w-auto max-w-48 !py-1" value={workflow.id} onChange={(e) => { if (discard()) navigate(`/flows/${e.target.value}`) }}>{all.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}</select>
        <input aria-label="Workflow name" className="input !h-9 !w-48 !border-transparent !py-1 !font-semibold !shadow-none hover:!border-line-strong focus:!border-accent max-sm:hidden" maxLength={120} value={name} onChange={(e) => setName(e.target.value)} />
        <button type="button" onClick={() => setHistory(true)} className={cx('flex items-center gap-1.5 text-[13px] font-medium transition-colors hover:text-text', dirty ? 'text-warn-ink' : 'text-soft')}><HistoryIcon size={14} />{dirty ? 'Unsaved changes' : `Version ${workflow.version}`}</button>
        <div className="ml-auto flex items-center gap-2">
          <Popover label="More workflow actions" align="right" className="w-52 p-1.5" buttonClassName="grid size-9 place-items-center rounded-control text-soft transition-colors hover:bg-sunk hover:text-text" trigger={() => <MoreHorizontal size={18} />}>
            {(close) => <>
              <MenuItem icon={<Plus size={15} />} onClick={() => { close(); if (discard()) navigate('?new=1') }}>New workflow</MenuItem>
              <MenuItem icon={<Copy size={15} />} disabled={problems.length > 0} onClick={() => { close(); void duplicate() }}>Duplicate</MenuItem>
              <MenuItem danger icon={<Trash2 size={15} />} onClick={() => { close(); setRemoving(true) }}>Delete workflow</MenuItem>
            </>}
          </Popover>
          <Button className="!h-9" onClick={run} disabled={problems.length > 0}><Play size={14} />Test run</Button>
          <Button className="!h-9" variant="primary" onClick={save} busy={busy} disabled={!dirty || problems.length > 0}>Save</Button>
        </div>
      </div>
      <div className="relative flex min-h-0 flex-1">
        <div className="relative min-w-0 flex-1">
          <ReactFlow nodes={shownNodes} edges={shownEdges} nodeTypes={nodeTypes} edgeTypes={edgeTypes} fitView fitViewOptions={opening} minZoom={0.2} deleteKeyCode={['Backspace', 'Delete']}
            onNodesChange={(c) => setNodes((n) => c.applyTo(n))} onEdgesChange={(c) => setEdges((e) => c.applyTo(e))}
            onConnect={connect} onNodeClick={(_, n) => { if (!testing) { setSelected(n.id); setEdgeId(null) } }} onEdgeClick={(_, e) => { if (!testing) { setEdgeId(e.id); setSelected(null) } }}
            onPaneClick={() => { setSelected(null); setEdgeId(null); setPalette(false) }} forceColorMode="light">
            <Background variant={BackgroundVariant.Dots} color="#d6d1e4" gap={22} size={1.4} />
          </ReactFlow>
          <Toolbar>{!testing && <>
            <Button small variant="primary" onClick={() => setPalette(!palette)} aria-expanded={palette}><Plus size={15} />Add step</Button><span className="mx-1 h-5 w-px bg-line-strong" />
          </>}</Toolbar>
          {palette && !testing && <div className="absolute bottom-[78px] left-1/2 z-10 w-[min(560px,calc(100%-24px))] -translate-x-1/2 rounded-[20px] border bg-surface p-3 shadow-float">
            <p className="px-2 pb-2 pt-1 text-[14px] font-semibold">Add a step</p>
            <ul className="grid max-h-[46vh] overflow-y-auto sm:grid-cols-2">{PALETTE[business].map((T, i) => <li key={i}><button type="button" onClick={() => add(T)} className="flex w-full items-center gap-3 rounded-xl px-2 py-2 text-left transition-colors hover:bg-sunk"><IconTile icon={T.icon} tone={T.tone} /><span className="min-w-0"><span className="block truncate text-[13.5px] font-medium leading-tight">{T.label}</span><span className="block truncate text-[12.5px] text-soft">{T.text}</span></span></button></li>)}</ul>
          </div>}
          {problems.length > 0 && <div role="status" className="absolute left-4 top-4 max-w-[min(420px,calc(100%-32px))] rounded-2xl border border-[#f8e3bf] bg-[#fffaf1] px-4 py-3 text-[13px] shadow-card">
            <p className="font-semibold text-warn-ink">Fix {problems.length === 1 ? 'this' : `these ${problems.length}`} before saving</p>
            <ul className="mt-1 space-y-0.5 text-soft">{problems.slice(0, 4).map((p) => <li key={p}>{p}</li>)}</ul>
          </div>}
        </div>
        <aside aria-label="Properties" className={cx('z-20 overflow-y-auto bg-surface md:w-80 md:shrink-0 md:border-l xl:w-[350px]', openSide ? 'max-md:absolute max-md:inset-x-0 max-md:bottom-0 max-md:max-h-[65%] max-md:rounded-t-[22px] max-md:border-t max-md:shadow-float' : 'max-md:hidden')}>
          {testing ? <div className="h-[52dvh] md:h-full"><TestPanel session={session} onClose={() => { void session.end(); setTesting(false) }} /></div>
            : node ? <Inspector key={node.id} node={node} close={() => setSelected(null)} remove={() => removeNode(node.id)} update={(d) => setNodes((ns) => ns.map((n) => (n.id === node.id ? { ...n, data: { ...n.data, ...d } } : n)))} />
              : edge ? <div className="space-y-5 p-5">
                <div className="flex items-start justify-between"><h2 className="text-[16px] font-semibold">Connection</h2><IconButton label="Close settings" onClick={() => setEdgeId(null)}><X size={17} /></IconButton></div>
                <p className="text-soft">{nodes.find((n) => n.id === edge.source)?.data.label} to {nodes.find((n) => n.id === edge.target)?.data.label}</p>
                {branchOptions.length > 0 && <Field label="Follow this when">{(id) => <select id={id} className="input" value={String(edge.data?.branch ?? '')} onChange={(e) => setEdges((es) => es.map((x) => (x.id === edge.id ? { ...x, label: branchName(e.target.value), data: { branch: e.target.value } } : x)))}>{branchOptions.map((o) => <option key={o} value={o}>{branchName(o)}</option>)}</select>}</Field>}
                <Button variant="danger" small onClick={() => { setEdges((es) => es.filter((x) => x.id !== edge.id)); setEdgeId(null) }}><Trash2 size={14} />Delete connection</Button>
              </div> : <Summary workflow={workflow} nodes={nodes} problems={problems} agents={agents} open={follow} />}
        </aside>
      </div>
      <History kind="workflows" id={workflow.id} version={workflow.version} open={history} onClose={() => setHistory(false)} onRestored={onRestored} />
      <Confirm open={removing} onClose={() => setRemoving(false)} title={`Delete ${workflow.name}?`} body="This cannot be undone." action="Delete workflow"
        onConfirm={async () => { try { await api(`/workflows/${workflow.id}`, 'DELETE'); await reload(); navigate('/flows') } catch (e) { toast((e as Error).message, true) } }} />
    </div>
  )
}

interface Template { name: string; description: string; definition: Workflow['definition'] }

function NewWorkflow({ open, onClose, onCreated }: { open: boolean; onClose: () => void; onCreated: (id: string) => Promise<void> }) {
  const { data } = useApi<Template[]>(open ? '/workflow-templates' : null)
  const [busy, setBusy] = useState('')
  const toast = useToast()
  const create = async (t: Template) => {
    setBusy(t.name)
    try { await onCreated((await api<Workflow>('/workflows', 'POST', t)).id) } catch (e) { toast((e as Error).message, true) } finally { setBusy('') }
  }
  return (
    <Modal open={open} onClose={onClose} title="New workflow" description="Start from a working flow and change what you need.">
      <ul className="space-y-2">{data?.map((t) => <li key={t.name}><button type="button" disabled={!!busy} onClick={() => create(t)} className="w-full rounded-2xl border px-5 py-4 text-left transition-colors hover:border-accent hover:bg-accent-soft/40"><span className="block font-semibold">{t.name}</span><span className="block text-[13px] text-soft">{t.description}</span><span className="block mt-1 text-[12.5px] font-medium text-action">{busy === t.name ? 'Creating…' : `${t.definition.nodes.length} steps`}</span></button></li>)}</ul>
    </Modal>
  )
}

export default function Flows() {
  const { id } = useParams()
  const navigate = useNavigate()
  const [params, setParams] = useSearchParams()
  const [restores, setRestores] = useState(0) // a restored version must replace what the editor holds
  const { data, error, reload } = useApi<Workflow[]>('/workflows')
  const { data: agents } = useApi<Agent[]>('/agents')
  if (error) return <Page><LoadError message={error} retry={reload} /></Page>
  if (!data || !agents) return <Page><Skeleton className="h-96" /></Page>
  const w = data.find((x) => x.id === id) ?? data[0]
  return (
    <>
      {w ? <ReactFlowProvider key={`${w.id}-${restores}`}><Editor workflow={w} all={data} agents={agents} reload={reload} onRestored={async () => { await reload(); setRestores((n) => n + 1) }} /></ReactFlowProvider>
        : <Page><PageHeader title="Flow Builder" /><Panel flush><Empty icon={FlowIcon} title="No workflows yet" action={<Button onClick={() => navigate('?new=1')}><Plus size={14} />New workflow</Button>}>A workflow decides what happens on each call.</Empty></Panel></Page>}
      <NewWorkflow open={params.has('new')} onClose={() => setParams({}, { replace: true })} onCreated={async (created) => { await reload(); navigate(`/flows/${created}`) }} />
    </>
  )
}
