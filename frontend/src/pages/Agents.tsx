import { motion } from 'framer-motion'
import { AudioLines, Bot, Copy, MoreHorizontal, Plus, Power, SlidersHorizontal, Trash2 } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { AgentAvatar } from '../components/Avatar'
import { Page, useStatus } from '../components/Shell'
import { Badge, Button, buttonClass, Confirm, Empty, Field, LoadError, MenuItem, Modal, PageHeader, Panel, Popover, Skeleton, useToast } from '../components/ui'
import { api, useApi } from '../lib/api'
import { LANG, PROVIDER, when } from '../lib/format'
import type { Agent, AgentConfig, Workflow } from '../lib/types'
import { useWorkspace } from '../lib/workspace'

// Starting points. They fill in the text fields only; the workflow and data stay yours.
const TEMPLATES: Record<string, { label: string; config: Partial<AgentConfig> }> = {
  support: { label: 'Customer support', config: { personality: 'Patient and clear. Never defensive.', tone: 'Warm and calm', response_length: 'brief', objectives: 'Understand the problem, use the tools to check facts, solve it on the call, and send anything else to the team.' } },
  reception: { label: 'Receptionist', config: { personality: 'Warm, calm and quick.', tone: 'Friendly', response_length: 'brief', objectives: 'Answer questions. Book, move or cancel appointments.' } },
  sales: { label: 'Sales enquiries', config: { personality: 'Friendly and curious. Never pushy.', tone: 'Upbeat', response_length: 'brief', objectives: 'Find out what the customer needs, answer questions, and offer a callback.' } },
}

export default function Agents() {
  const { data, error, reload } = useApi<Agent[]>('/agents')
  const { data: flows } = useApi<Workflow[]>('/workflows')
  const status = useStatus()
  const { current } = useWorkspace()
  const [params, setParams] = useSearchParams()
  const [open, setOpen] = useState(false)
  const [removing, setRemoving] = useState<Agent | null>(null)
  const [form, setForm] = useState({ name: '', description: '', template: current.kind === 'commerce' ? 'support' : 'reception', workflow_id: '' })
  const [busy, setBusy] = useState('')
  const toast = useToast()
  const navigate = useNavigate()
  useEffect(() => { if (params.get('new')) { setOpen(true); setParams({}, { replace: true }) } }, [params, setParams])

  const create = async (body: object) => {
    setBusy('new')
    try { navigate(`/studio/${(await api<Agent>('/agents', 'POST', body)).id}`) } catch (e) { toast((e as Error).message, true) } finally { setBusy('') }
  }
  const setActive = async (a: Agent) => {
    setBusy(a.id)
    try { await api(`/agents/${a.id}/active`, 'PUT', { active: !a.active }); await reload(); toast(a.active ? `${a.name} no longer takes calls` : `${a.name} is active`) } catch (e) { toast((e as Error).message, true) } finally { setBusy('') }
  }
  if (error) return <Page><LoadError message={error} retry={reload} /></Page>
  return (
    <Page>
      <PageHeader title="Agents" description="Each agent has its own personality, voice and workflow." actions={<Button variant="primary" onClick={() => setOpen(true)}><Plus size={16} />Create agent</Button>} />
      {!data ? <div className="grid gap-5 md:grid-cols-2"><Skeleton className="h-72" /><Skeleton className="h-72" /></div> : !data.length ? <Panel flush><Empty icon={Bot} title="No agents yet" action={<Button variant="primary" onClick={() => setOpen(true)}>Create agent</Button>}>Give one a name and a role. You can talk to it a minute later.</Empty></Panel> : (
        <ul className="grid gap-5 md:grid-cols-2 xl:grid-cols-3">
          {data.map((a, i) => {
            const flow = flows?.find((f) => f.id === a.workflow_id)
            return (
              <motion.li key={a.id} initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: Math.min(i, 6) * 0.04, duration: 0.28, ease: [0.2, 0, 0, 1] }} className="group flex flex-col rounded-[22px] border bg-surface p-6 shadow-card transition-shadow duration-200 hover:shadow-lift">
                <div className="flex items-start justify-between gap-3">
                  <AgentAvatar agent={a} size="large" />
                  <div className="flex items-center gap-1.5">
                    {a.active ? <Badge tone="mint" dot>Active</Badge> : <Badge>Inactive</Badge>}
                    <Popover label={`More for ${a.name}`} align="right" className="w-48 p-1.5" buttonClassName="grid size-8 place-items-center rounded-control text-soft transition-colors hover:bg-sunk hover:text-text" trigger={() => <MoreHorizontal size={18} />}>
                      {(close) => <>
                        <MenuItem icon={<Power size={15} />} disabled={busy === a.id} onClick={() => { close(); void setActive(a) }}>{a.active ? 'Deactivate' : 'Activate'}</MenuItem>
                        <MenuItem icon={<Copy size={15} />} onClick={() => { close(); void create({ name: `${a.name} copy`, description: a.description, workflow_id: a.workflow_id, config: a.config }) }}>Duplicate</MenuItem>
                        <MenuItem danger icon={<Trash2 size={15} />} onClick={() => { close(); setRemoving(a) }}>Delete</MenuItem>
                      </>}
                    </Popover>
                  </div>
                </div>
                <Link to={`/studio/${a.id}`} className="mt-4 block truncate text-[21px] font-semibold tracking-[-0.025em] transition-colors hover:text-action">{a.name}</Link>
                <p className="mt-1 line-clamp-2 min-h-[42px] text-soft">{a.description || 'No description'}</p>
                <div className="mt-4 flex flex-wrap gap-1.5">{a.config.languages.map((l) => <Badge key={l}>{LANG[l]}</Badge>)}{status && <Badge tone="blue">{PROVIDER[status.tts]} voice</Badge>}</div>
                <dl className="mb-5 mt-5 grid flex-1 grid-cols-[auto_minmax(0,1fr)] gap-x-6 gap-y-1.5 border-t pt-4 text-[13px]">
                  {([
                    ['Workflow', flow?.name ?? 'None yet'], ['Conversations', String(a.conversations ?? 0)], ['Updated', `${when(a.updated_at)}, version ${a.version}`],
                  ]).map(([k, v]) => <div key={k} className="contents"><dt className="text-soft">{k}</dt><dd className={k === 'Workflow' && !flow ? 'text-right font-medium text-warn-ink' : 'truncate text-right font-medium'}>{v}</dd></div>)}
                </dl>
                <div className="grid grid-cols-2 gap-2">
                  <Link to={`/studio/${a.id}`} className={buttonClass()}><SlidersHorizontal size={15} />Edit</Link>
                  <Link to={`/voice/${a.id}`} className={buttonClass('primary')}><AudioLines size={16} />Test</Link>
                </div>
              </motion.li>
            )
          })}
          <li><button type="button" onClick={() => setOpen(true)} className="grid size-full min-h-[200px] place-items-center rounded-[22px] border-2 border-dashed border-line-strong bg-white/50 p-6 text-center transition-colors hover:border-lilac hover:bg-accent-soft/50"><span><span className="mx-auto mb-3 grid size-12 place-items-center rounded-2xl bg-accent-soft text-action"><Plus size={21} strokeWidth={1.7} /></span><span className="block font-semibold">New agent</span><span className="mt-0.5 block text-[13px] text-soft">Start from a role and change what you need.</span></span></button></li>
        </ul>
      )}
      <Modal open={open} onClose={() => setOpen(false)} title="Create agent" description="A name and a role are enough to start.">
        <form className="space-y-4" onSubmit={(e) => {
          e.preventDefault()
          void create({ name: form.name, description: form.description, workflow_id: form.workflow_id || flows?.[0]?.id || null, config: { ...TEMPLATES[form.template].config, languages: ['en', 'hi', 'hinglish'], greeting: `Hello, this is ${form.name} from ${current.name}. How can I help you today?` } })
        }}>
          <Field label="Name">{(id) => <input id={id} className="input" required maxLength={80} autoFocus value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />}</Field>
          <Field label="Description">{(id) => <input id={id} className="input" maxLength={400} value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} />}</Field>
          <Field label="Role" hint="Fills in personality and goals. You can change everything next.">{(id) => <select id={id} className="input" value={form.template} onChange={(e) => setForm({ ...form, template: e.target.value })}>{Object.entries(TEMPLATES).map(([k, t]) => <option key={k} value={k}>{t.label}</option>)}</select>}</Field>
          <Field label="Workflow">{(id) => <select id={id} className="input" value={form.workflow_id} onChange={(e) => setForm({ ...form, workflow_id: e.target.value })}>{flows?.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}</select>}</Field>
          <div className="flex justify-end gap-2 pt-2"><Button onClick={() => setOpen(false)}>Cancel</Button><Button type="submit" variant="primary" busy={busy === 'new'} disabled={!form.name.trim()}>Create agent</Button></div>
        </form>
      </Modal>
      <Confirm open={!!removing} onClose={() => setRemoving(null)} title={`Delete ${removing?.name}?`} body="Its conversations are kept." action="Delete agent"
        onConfirm={async () => { try { await api(`/agents/${removing!.id}`, 'DELETE'); await reload(); toast('Agent deleted') } catch (e) { toast((e as Error).message, true) } }} />
    </Page>
  )
}
