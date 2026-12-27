import { AudioLines, BookOpen, Check, CircleAlert, Cpu, Fingerprint, History as HistoryIcon, Languages, Loader2, Play, Rocket, ScrollText, ShieldCheck, Smile, Square, Volume2, Wrench, type LucideIcon } from 'lucide-react'
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { AgentAvatar, AVATAR } from '../components/Avatar'
import { History } from '../components/History'
import { Page, useStatus } from '../components/Shell'
import { Badge, Button, buttonClass, cardClass, Choice, cx, Field, LoadError, Notice, SearchInput, Skeleton, Slider, Toggle, useToast } from '../components/ui'
import { api, request, useApi } from '../lib/api'
import { BrowserVoice } from '../lib/audio'
import { LANG, PROVIDER, TOOL, TOOLS_FOR } from '../lib/format'
import type { Agent, AgentConfig, Doc, Lang, Workflow } from '../lib/types'
import { useWorkspace } from '../lib/workspace'

interface Voices { provider: string; error?: string; voices: { id: string; name: string; language: string; gender: string; description: string }[] }

const SECTIONS: [string, string, LucideIcon][] = [
  ['identity', 'Identity', Fingerprint], ['personality', 'Personality', Smile], ['instructions', 'Instructions', ScrollText], ['model', 'Model', Cpu], ['language', 'Language', Languages],
  ['voice', 'Voice', Volume2], ['knowledge', 'Knowledge', BookOpen], ['tools', 'Tools', Wrench], ['guardrails', 'Guardrails', ShieldCheck], ['deployment', 'Deployment', Rocket],
]

function Section({ id, title, text, children }: { id: string; title: string; text: string; children: ReactNode }) {
  return (
    <section id={id} className={cx(cardClass, 'scroll-mt-44 p-6 sm:p-7 lg:scroll-mt-36')}>
      <h2 className="text-[19px] font-semibold">{title}</h2><p className="mb-6 mt-0.5 text-soft">{text}</p>
      <div className="space-y-6">{children}</div>
    </section>
  )
}

function ModelField({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const { data } = useApi<{ default: string; models: string[]; error?: string }>('/models')
  const list = [...new Set([...(data?.models ?? []), ...(value ? [value] : [])])]
  return (
    <Field label="Moss model" hint={data?.error ? `The model list could not be read. ${data.error}` : data && !data.models.length ? 'Other models can be chosen once Moss is configured.' : 'The list comes from Moss.'}>
      {(id) => <select id={id} className="input" value={value} onChange={(e) => onChange(e.target.value)}><option value="">{data ? `Default (${data.default})` : 'Default'}</option>{list.map((m) => <option key={m} value={m}>{m}</option>)}</select>}
    </Field>
  )
}

function VoicePicker({ config, set }: { config: AgentConfig; set: (c: Partial<AgentConfig>) => void }) {
  const { data } = useApi<Voices>('/voices')
  const [q, setQ] = useState('')
  const [playing, setPlaying] = useState('')
  const audio = useRef<HTMLAudioElement | null>(null)
  const browser = useRef(new BrowserVoice())
  const toast = useToast()
  useEffect(() => () => { audio.current?.pause(); browser.current.stop() }, [])
  if (!data) return <Skeleton className="h-40" />
  const speed = config.voice_speed

  if (data.provider === 'browser') {
    const say = () => {
      if (playing) { browser.current.stop(); return setPlaying('') }
      if (!BrowserVoice.available()) return toast('This browser has no built-in voices.', true)
      browser.current.onIdle = () => setPlaying('')
      setPlaying('device'); browser.current.say(config.greeting || 'Namaste!', config.primary_language, speed)
    }
    const device = BrowserVoice.available() ? BrowserVoice.pick(config.primary_language) : undefined
    return (
      <div className="space-y-3">
        <div className="flex items-center gap-4 rounded-2xl border border-lilac bg-accent-soft/50 p-4">
          <button type="button" aria-label={playing ? 'Stop the preview' : "Hear this device's voice"} onClick={say} className="grid size-12 shrink-0 place-items-center rounded-full !rounded-full bg-action text-white transition-transform active:scale-95">{playing ? <Square size={15} fill="currentColor" /> : <Play size={17} fill="currentColor" className="ml-0.5" />}</button>
          <span className="min-w-0 flex-1"><span className="block truncate font-semibold">{device?.name ?? 'Browser voice'}</span><span className="block text-[13px] text-soft">{device ? `Built into this device, ${device.lang}. Callers hear the voice of their own browser.` : 'This browser has not reported any voices.'}</span></span>
          <Badge tone="violet">In use</Badge>
        </div>
        <p className="text-[13px] text-soft">No voice provider is configured. <Link to="/integrations" className="link">Add a key</Link> to choose from natural voices, each with a preview.</p>
      </div>
    )
  }
  const preview = async (id: string) => {
    audio.current?.pause()
    setPlaying(id)
    try {
      const res = await request('/voices/preview', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ voice_id: id, speed, language: config.primary_language }) })
      const url = URL.createObjectURL(await res.blob())
      const a = new Audio(url)
      audio.current = a
      a.onended = a.onpause = () => { URL.revokeObjectURL(url); setPlaying((p) => (p === id ? '' : p)) }
      await a.play()
    } catch (e) { setPlaying(''); toast((e as Error).message, true) }
  }
  const shown = data.voices.filter((v) => `${v.name} ${v.language} ${v.gender} ${v.description}`.toLowerCase().includes(q.toLowerCase()))
  const chosenElsewhere = config.voice_id && config.voice_provider !== data.provider
  return (
    <div>
      {data.error && <Notice tone="red">{data.error}</Notice>}
      {data.provider === 'macos' && <p className="mb-3 text-[13px] text-soft">Basic voices from this computer. Each sentence uses one that can read its script. <Link to="/integrations" className="link">Add a voice provider key</Link> for natural Hindi and Hinglish.</p>}
      {chosenElsewhere && <div className="mb-3"><Notice>The saved voice belongs to {PROVIDER[config.voice_provider] ?? config.voice_provider}. Choose a {PROVIDER[data.provider]} voice.</Notice></div>}
      <SearchInput label="Search voices" className="mb-3" placeholder={`Search ${data.voices.length} ${PROVIDER[data.provider]} voices`} value={q} onChange={(e) => setQ(e.target.value)} />
      <ul className="grid max-h-[420px] gap-2.5 overflow-y-auto p-0.5 sm:grid-cols-2">
        {shown.map((v) => {
          const selected = v.id === config.voice_id && !chosenElsewhere
          return (
            <li key={v.id} className={cx('flex items-center gap-3 rounded-2xl border p-3 transition-colors', selected ? 'border-accent bg-accent-soft/60 ring-1 ring-accent' : 'hover:border-line-strong')}>
              <button type="button" aria-label={`Preview ${v.name}`} onClick={() => preview(v.id)} className="grid size-10 shrink-0 place-items-center rounded-full !rounded-full bg-accent-soft text-action transition-colors hover:bg-action hover:text-white">
                {playing === v.id ? <Loader2 size={15} className="animate-spin" /> : <Play size={14} fill="currentColor" className="ml-0.5" />}
              </button>
              <button type="button" aria-pressed={selected} onClick={() => set({ voice_id: v.id, voice_provider: data.provider })} className="min-w-0 flex-1 text-left">
                <span className="block truncate font-medium">{v.name}</span>
                <span className="block truncate text-[12.5px] text-soft">{[v.gender.replace('_', ' '), v.language, v.description].filter(Boolean).join(', ')}</span>
              </button>
              {selected && <Check size={17} className="shrink-0 text-action" />}
            </li>
          )
        })}
      </ul>
      {!shown.length && <p className="py-6 text-center text-soft">No voice matches that search.</p>}
    </div>
  )
}

/** The agent as it stands in the form, saved or not. */
function Preview({ draft, dirty, flow, docs, tools }: { draft: Agent; dirty: boolean; flow?: Workflow; docs?: number; tools: string[] }) {
  const c = draft.config
  const status = useStatus()
  const on = tools.filter((t) => !c.blocked_tools.includes(t)).length
  const checks: [boolean, string][] = [
    [!!draft.name.trim(), 'Has a name'], [!!c.greeting.trim(), 'Has a greeting'], [!!flow && !flow.problems.length, flow ? (flow.problems.length ? 'Workflow has problems' : `Follows ${flow.name}`) : 'Needs a workflow'],
    [!!docs, docs ? `Can answer from ${c.document_ids.length || docs} sources` : 'Knowledge base is empty'], [draft.active, draft.active ? 'Takes calls' : 'Inactive, refuses calls'], [status?.engine === 'moss', status?.engine === 'moss' ? 'Moss is configured' : 'Moss key is missing'],
  ]
  return (
    <aside aria-label="Preview" className="grid content-start gap-4 sm:max-xl:grid-cols-2 xl:sticky xl:top-36">
      <section className="overflow-hidden rounded-[22px] border border-[#e2defb] bg-[linear-gradient(170deg,#efecff,#ffffff_62%)] p-6 shadow-card">
        <div className="flex items-start justify-between"><AgentAvatar agent={draft} size="huge" />{dirty && <Badge tone="amber">Not saved</Badge>}</div>
        <p className="mt-4 truncate text-[22px] font-semibold tracking-[-0.03em]">{draft.name || 'Unnamed agent'}</p>
        <p className="line-clamp-2 text-soft">{draft.description || 'No description'}</p>
        <div className="mt-5 rounded-[18px] rounded-tl-md border bg-white px-4 py-3 text-[14px]">{c.greeting || <span className="text-soft">Write a greeting to see it here.</span>}</div>
        <div className="mt-4 flex flex-wrap gap-1.5">{c.languages.map((l) => <Badge key={l} tone="blue">{LANG[l]}</Badge>)}{c.tone && <Badge>{c.tone}</Badge>}{c.formality && <Badge>{c.formality === 'formal' ? 'Formal' : 'Casual'}</Badge>}{c.response_length && <Badge>{c.response_length === 'brief' ? 'Brief replies' : 'Detailed replies'}</Badge>}<Badge>{on} of {tools.length} tools</Badge><Badge>{c.voice_speed.toFixed(2)}× speed</Badge></div>
      </section>
      <section className={cx(cardClass, 'p-6')}>
        <h2 className="mb-3 text-[15px] font-semibold">Readiness</h2>
        <ul className="space-y-2.5 text-[13.5px]">{checks.map(([ok, text]) => <li key={text} className="flex items-center gap-2.5"><span className={cx('grid size-5 shrink-0 place-items-center rounded-full', ok ? 'bg-mint text-mint-ink' : 'bg-warn text-warn-ink')}>{ok ? <Check size={12} strokeWidth={2.6} /> : <CircleAlert size={12} strokeWidth={2.4} />}</span><span className="min-w-0 truncate">{text}</span></li>)}</ul>
      </section>
    </aside>
  )
}

export default function Studio() {
  const { id } = useParams()
  const navigate = useNavigate()
  const status = useStatus()
  const { current } = useWorkspace()
  const { data: agents, error, reload } = useApi<Agent[]>('/agents')
  const { data: flows } = useApi<Workflow[]>('/workflows')
  const { data: docs } = useApi<Doc[]>('/knowledge')
  const [draft, setDraft] = useState<Agent | null>(null)
  const [busy, setBusy] = useState(false)
  const [history, setHistory] = useState(false)
  const [at, setAt] = useState('identity')
  const toast = useToast()
  const saved = agents?.find((a) => a.id === id)
  useEffect(() => { if (agents?.length && !id) navigate(`/studio/${agents[0].id}`, { replace: true }) }, [agents, id, navigate])
  useEffect(() => { if (saved) setDraft(structuredClone(saved)) }, [saved])
  const pick = (a: Agent) => JSON.stringify([a.name, a.description, a.workflow_id, a.config])
  const dirty = useMemo(() => !!draft && !!saved && draft.id === saved.id && pick(draft) !== pick(saved), [draft, saved])
  const ready = !!draft
  useEffect(() => {
    if (!dirty) return
    const f = (e: BeforeUnloadEvent) => e.preventDefault()
    window.addEventListener('beforeunload', f)
    return () => window.removeEventListener('beforeunload', f)
  }, [dirty])
  useEffect(() => {
    if (!ready) return
    const f = () => {
      const end = window.innerHeight + window.scrollY >= document.body.scrollHeight - 8
      setAt(end ? SECTIONS[SECTIONS.length - 1][0] : [...SECTIONS].reverse().find(([k]) => (document.getElementById(k)?.getBoundingClientRect().top ?? 1e9) < 240)?.[0] ?? 'identity')
    }
    window.addEventListener('scroll', f, { passive: true })
    return () => window.removeEventListener('scroll', f)
  }, [ready])

  if (error) return <Page><LoadError message={error} retry={reload} /></Page>
  if (agents && id && !saved) return <Page><Notice action={<Link to="/agents" className={buttonClass('secondary', true)}>All agents</Link>}>This agent does not exist in this workspace.</Notice></Page>
  if (!draft || !saved || draft.id !== id) return <Page><Skeleton className="h-[600px]" /></Page>

  const c = draft.config
  const set = (patch: Partial<AgentConfig>) => setDraft({ ...draft, config: { ...c, ...patch } })
  const save = async () => {
    setBusy(true)
    try { await api(`/agents/${draft.id}`, 'PUT', draft); await reload(); toast('Agent saved'); return true } catch (e) { toast((e as Error).message, true); return false } finally { setBusy(false) }
  }
  const area = (key: keyof AgentConfig, label: string, hint: string, rows = 3, max = 2000) => (
    <Field label={label} hint={hint}>{(fid) => <textarea id={fid} rows={rows} maxLength={max} className="input resize-y" value={String(c[key])} onChange={(e) => set({ [key]: e.target.value })} />}</Field>
  )
  const flow = flows?.find((f) => f.id === draft.workflow_id)
  const allDocs = !c.document_ids.length
  return (
    <div>
      <div className="sticky top-16 z-20 border-b bg-canvas/90 backdrop-blur-xl">
        <div className="mx-auto flex max-w-[1480px] flex-wrap items-center gap-x-4 gap-y-3 px-4 py-3.5 sm:px-8">
          <h1 className="text-[22px] font-semibold tracking-[-0.03em]">Agent Studio</h1>
          <select aria-label="Agent" className="input !h-10 !w-auto max-w-48" value={draft.id} onChange={(e) => { if (!dirty || confirm('Discard unsaved changes?')) navigate(`/studio/${e.target.value}`) }}>{agents!.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</select>
          <button type="button" onClick={() => setHistory(true)} className={cx('flex items-center gap-1.5 text-[13.5px] font-medium transition-colors hover:text-text', dirty ? 'text-warn-ink' : 'text-soft')}><HistoryIcon size={15} />{dirty ? 'Unsaved changes' : `Version ${saved.version}`}</button>
          <div className="ml-auto flex gap-2">
            <Button disabled={busy || !saved.active} onClick={async () => { if (!dirty || await save()) navigate(`/voice/${draft.id}`) }}><AudioLines size={16} />{dirty ? 'Save and test' : 'Test'}</Button>
            <Button variant="primary" onClick={save} disabled={!dirty || !draft.name.trim()} busy={busy}>Save</Button>
          </div>
        </div>
        <nav aria-label="Sections" className="flex gap-1 overflow-x-auto px-3 pb-2.5 lg:hidden">{SECTIONS.map(([k, v]) => <a key={k} href={`#${k}`} className={cx('shrink-0 rounded-control px-3 py-1.5 text-[13px] font-medium', at === k ? 'bg-accent-soft text-action-deep' : 'text-soft')}>{v}</a>)}</nav>
      </div>
      <div className="mx-auto grid max-w-[1480px] gap-7 px-4 pb-20 pt-7 sm:px-8 lg:grid-cols-[176px_minmax(0,1fr)] xl:grid-cols-[176px_minmax(0,1fr)_320px]">
        <nav aria-label="Studio sections" className="hidden lg:block">
          <ul className="sticky top-36 space-y-0.5">{SECTIONS.map(([k, v, Icon]) => <li key={k}><a href={`#${k}`} aria-current={at === k || undefined} className={cx('flex h-9 items-center gap-2.5 rounded-control px-3 transition-colors', at === k ? 'bg-accent-soft font-medium text-action-deep' : 'text-soft hover:bg-[#f0eef5] hover:text-text')}><Icon size={16} strokeWidth={1.7} />{v}</a></li>)}</ul>
        </nav>
        <div className="min-w-0 space-y-5">
          <Section id="identity" title="Identity" text="Who callers are talking to, and what for.">
            <div className="grid gap-5 sm:grid-cols-2">
              <Field label="Agent name">{(f) => <input id={f} className="input" maxLength={80} value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} />}</Field>
              <Field label="Description">{(f) => <input id={f} className="input" maxLength={400} value={draft.description} onChange={(e) => setDraft({ ...draft, description: e.target.value })} />}</Field>
            </div>
            <fieldset><legend className="mb-2 text-[13px] font-medium">Avatar</legend><div className="flex gap-3">{(Object.keys(AVATAR) as (keyof typeof AVATAR)[]).map((k) => (
              <button key={k} type="button" aria-label={AVATAR[k].label} title={AVATAR[k].label} aria-pressed={c.avatar === k} onClick={() => set({ avatar: k })} className={cx('grid size-12 place-items-center rounded-[15px] text-[17px] font-semibold ring-offset-2 ring-offset-surface transition-shadow', AVATAR[k].paint, c.avatar === k && 'ring-2 ring-accent')}>{draft.name.trim().charAt(0).toUpperCase() || '?'}</button>
            ))}</div></fieldset>
            {area('objectives', 'Business purpose', 'What a good call achieves.')}
            {area('greeting', 'Greeting', 'Spoken at the start of every call, word for word. It makes no model call.', 2, 400)}
          </Section>
          <Section id="personality" title="Personality" text="How the agent comes across.">
            <Field label="Tone">{(f) => <input id={f} className="input" maxLength={120} placeholder="Warm and reassuring" value={c.tone} onChange={(e) => set({ tone: e.target.value })} />}</Field>
            <div className="flex flex-wrap gap-x-8 gap-y-5">
              <Choice label="Formality" value={c.formality} onChange={(formality) => set({ formality })} options={[['', 'Match the customer'], ['casual', 'Casual'], ['formal', 'Formal']]} />
              <Choice label="Reply length" value={c.response_length} onChange={(response_length) => set({ response_length })} options={[['', 'As needed'], ['brief', 'Brief'], ['detailed', 'Detailed']]} />
            </div>
            {area('speaking_style', 'Speaking style', 'Rhythm and sentence length.', 2, 1000)}
            {area('personality', 'Personality instructions', 'Anything else about how it should behave.', 2, 1000)}
          </Section>
          <Section id="instructions" title="Instructions" text="What Moss is told on every request.">
            {area('system_instructions', 'System instructions', 'The agent’s role. Rules about facts, verification and confirmation are always added after this.', 7, 6000)}
          </Section>
          <Section id="model" title="Model" text="The Moss model that writes the replies.">
            <ModelField value={c.model} onChange={(model) => set({ model })} />
            <p className="text-[13px] text-soft">Moss rejects temperature and similar settings on this endpoint, so there are none to set here.</p>
          </Section>
          <Section id="language" title="Language" text="The agent follows the caller’s language within this list, and switches when they do.">
            <div className="grid gap-5 sm:grid-cols-2">
              <Field label="Primary language">{(f) => <select id={f} className="input" value={c.primary_language} onChange={(e) => { const l = e.target.value as Lang; set({ primary_language: l, languages: [...new Set([...c.languages, l])] }) }}>{Object.entries(LANG).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>}</Field>
              <fieldset><legend className="mb-2.5 text-[13px] font-medium">Supported languages</legend>
                <div className="flex flex-wrap gap-2">{Object.entries(LANG).map(([k, v]) => <label key={k} className={cx('flex h-10 cursor-pointer items-center gap-2 rounded-control border px-3.5 font-medium transition-colors', c.languages.includes(k as Lang) ? 'border-lilac bg-accent-soft/60' : 'text-soft hover:border-line-strong')}><input type="checkbox" className="check" checked={c.languages.includes(k as Lang)} disabled={k === c.primary_language} onChange={(e) => set({ languages: e.target.checked ? [...c.languages, k as Lang] : c.languages.filter((x) => x !== k) })} />{v}</label>)}</div>
              </fieldset>
            </div>
          </Section>
          <Section id="voice" title="Voice" text="How the agent sounds.">
            <VoicePicker config={c} set={set} />
            <Slider label="Speed" value={c.voice_speed} min={0.6} max={1.5} step={0.05} format={(v) => `${v.toFixed(2)}×`} ends={['Slower', 'Faster']} onChange={(voice_speed) => set({ voice_speed })} />
          </Section>
          <Section id="knowledge" title="Knowledge" text="What the agent may answer from.">
            {area('business_context', 'Business information', 'Short background. Prices, hours and policies belong in the knowledge base.', 3, 4000)}
            <Toggle label="Use everything in the knowledge base" hint="New entries are included automatically." checked={allDocs} disabled={!docs?.length} onChange={(on) => set({ document_ids: on ? [] : docs!.map((d) => d.id) })} />
            {!allDocs && docs && <ul className="max-h-72 divide-y overflow-y-auto rounded-xl border">{docs.map((d) => <li key={d.id}><label className="flex cursor-pointer items-center gap-3 px-4 py-2.5 hover:bg-sunk"><input type="checkbox" className="check" checked={c.document_ids.includes(d.id)} disabled={c.document_ids.length === 1 && c.document_ids[0] === d.id} onChange={(e) => set({ document_ids: e.target.checked ? [...c.document_ids, d.id] : c.document_ids.filter((x) => x !== d.id) })} /><span className="min-w-0 flex-1 truncate">{d.title}</span><Badge>{d.kind === 'faq' ? 'FAQ' : 'Document'}</Badge></label></li>)}</ul>}
            <Link to="/knowledge" className={buttonClass('secondary', true)}>Open the knowledge base</Link>
          </Section>
          <Section id="tools" title="Tools" text="A tool that is off is never offered to the model, and the server refuses it.">
            <div className="grid gap-2.5 sm:grid-cols-2">{TOOLS_FOR[current.kind].map((t) => <div key={t} className="rounded-xl border px-4 py-3"><Toggle label={TOOL[t]} checked={!c.blocked_tools.includes(t)} onChange={(on) => set({ blocked_tools: on ? c.blocked_tools.filter((x) => x !== t) : [...c.blocked_tools, t] })} /></div>)}</div>
          </Section>
          <Section id="guardrails" title="Guardrails" text="What happens at the edges.">
            {area('guardrails', 'Restrictions', 'Topics to avoid and lines not to cross.')}
            {area('escalation', 'When to escalate', 'When to pass the customer to a person.', 2, 1000)}
            {area('fallback', 'When the answer is not known', 'What to say instead of guessing.', 2, 1000)}
            <Toggle checked={c.handoff_enabled} onChange={(x) => set({ handoff_enabled: x })} label="Allow human handoff" hint="Adds a request to the support queue. It does not transfer the live call." />
            <div className="rounded-2xl bg-sunk px-5 py-4"><p className="flex items-center gap-2 text-[13.5px] font-semibold"><ShieldCheck size={16} className="text-action" />Always enforced by the server</p>
              <ul className="mt-2 list-disc space-y-1 pl-5 text-[13.5px] text-soft">{(current.kind === 'commerce' ? [
                'Cancellations, returns and refunds need the last four digits of the phone number on the order.', 'Three wrong attempts lock verification for that call.',
                'Nothing is cancelled without an eligibility check and a clear yes.', 'The model cannot use an order ID or digits the customer did not say.',
              ] : ['Nothing is booked, moved or cancelled without a clear yes.', 'A time can only be booked after the calendar returned it as open.']).map((t) => <li key={t}>{t}</li>)}</ul></div>
          </Section>
          <Section id="deployment" title="Deployment" text="Where this agent runs and with what.">
            <Toggle label={saved.active ? 'Active' : 'Inactive'} hint="An inactive agent refuses calls. This takes effect right away." checked={saved.active} onChange={async (active) => { try { await api(`/agents/${draft.id}/active`, 'PUT', { active }); await reload() } catch (e) { toast((e as Error).message, true) } }} />
            <Field label="Workflow" hint={flow ? `${flow.definition.nodes.length} steps, version ${flow.version}` : 'Without a workflow the agent can only talk.'}>{(f) => <select id={f} className="input" value={draft.workflow_id ?? ''} onChange={(e) => setDraft({ ...draft, workflow_id: e.target.value || null })}><option value="">None</option>{flows?.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}</select>}</Field>
            {draft.workflow_id && <Link to={`/flows/${draft.workflow_id}`} className={buttonClass('secondary', true)}>Open in Flow Builder</Link>}
            {status && <dl className="divide-y rounded-xl border text-[13.5px]">{([['Replies', status.engine === 'moss' ? `Moss, ${c.model || status.model}` : 'Offline rules engine, not AI'], ['Speech to text', PROVIDER[status.stt]], ['Text to speech', PROVIDER[status.tts]], ['Channel', 'Browser. Phone calls are not built.']] as const).map(([k, v]) => <div key={k} className="flex justify-between gap-4 px-4 py-2.5"><dt className="text-soft">{k}</dt><dd className="text-right font-medium">{v}</dd></div>)}</dl>}
            <p className="text-[13px] text-soft">These come from the server’s environment. <Link to="/integrations" className="link">See Integrations</Link></p>
          </Section>
        </div>
        <div className="min-w-0 lg:col-span-2 xl:col-span-1"><Preview draft={draft} dirty={dirty} flow={flow} docs={docs?.length} tools={TOOLS_FOR[current.kind]} /></div>
      </div>
      <History kind="agents" id={draft.id} version={saved.version} open={history} onClose={() => setHistory(false)} onRestored={reload} />
    </div>
  )
}
