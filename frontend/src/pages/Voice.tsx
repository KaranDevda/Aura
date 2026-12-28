import { AnimatePresence, motion } from 'framer-motion'
import { FlaskConical, Keyboard, Mic, MicOff, PhoneOff, RefreshCw, RotateCcw, SendHorizontal, Square, Unplug, Volume2, VolumeX, Wrench } from 'lucide-react'
import { useEffect, useState, type ReactNode } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { AgentAvatar } from '../components/Avatar'
import { Orb } from '../components/Orb'
import { LiveTranscript, PHASE, ToolLine } from '../components/Session'
import { MOSS_STATE, Page, useCheckMoss, useStatus } from '../components/Shell'
import { Badge, Button, buttonClass, cx, Empty, LoadError, Notice, Segmented, Skeleton, Toggle, Tooltip } from '../components/ui'
import { Waveform } from '../components/Waveform'
import { useApi } from '../lib/api'
import { duration, LANG, ms, PROVIDER, TOOL } from '../lib/format'
import type { Agent } from '../lib/types'
import { useVoiceSession } from '../lib/useVoiceSession'
import { preloadVad } from '../lib/vad'
import type { Item } from '../lib/voiceState'
import { useWorkspace } from '../lib/workspace'

const TRY: Record<string, string[]> = {
  commerce: ['Hello, mera order abhi tak deliver nahi hua. Can you check?', 'ORD-1004', 'Actually, mujhe order cancel karna hai.', '3210', 'Yes, please.'],
  appointments: ['Hello, mujhe kal evening mein appointment book karna hai.', 'Deep tissue ka price kitna hai?'],
}

function Timer({ from }: { from: number | null }) {
  const [now, setNow] = useState(Date.now())
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 500); return () => clearInterval(t) }, [])
  return <span className="tabular-nums">{duration(from ? (now - from) / 1000 : 0)}</span>
}

function Latency({ label, value, hint }: { label: string; value: string; hint: string }) {
  return (
    <div className="flex items-baseline justify-between gap-4 py-2 first:pt-0 last:pb-0" title={hint}>
      <dt className="text-[13.5px] text-soft">{label}</dt>
      <motion.dd key={value} initial={{ opacity: 0.2 }} animate={{ opacity: 1 }} className={cx('text-[15px] font-semibold tabular-nums', value === '–' && 'text-fine')}>{value}</motion.dd>
    </div>
  )
}

const DOT = { good: 'bg-[#35b48a]', busy: 'bg-[#6d8fe8]', warn: 'bg-[#e6a23c]', bad: 'bg-[#dc5a68]', off: 'bg-line-strong' }
function Link2({ label, tone, children }: { label: string; tone?: keyof typeof DOT; children: ReactNode }) {
  return (
    <div className="flex min-h-8 items-center justify-between gap-3 py-1">
      <dt className="shrink-0 text-[13.5px] text-soft">{label}</dt>
      <dd className="flex min-w-0 items-center gap-2 text-right text-[13.5px] font-medium">{tone && <span aria-hidden className={cx('size-2 shrink-0 rounded-full', DOT[tone])} />}<span className="truncate">{children}</span></dd>
    </div>
  )
}

/** A round control in the dock. */
function Dock({ label, tip, tone, children, ...p }: React.ButtonHTMLAttributes<HTMLButtonElement> & { label: string; tip?: string; tone?: 'warn'; children: ReactNode }) {
  return (
    <Tooltip text={tip ?? label} side="top">
      <button type="button" aria-label={label} {...p} className={cx('grid size-12 shrink-0 place-items-center rounded-full !rounded-full transition-[background,color,transform] active:scale-95 disabled:text-line-strong', tone === 'warn' ? 'bg-warn text-warn-ink' : 'bg-sunk text-text hover:bg-[#eae7f3] disabled:hover:bg-sunk')}>{children}</button>
    </Tooltip>
  )
}

const card = 'flex min-h-0 flex-col overflow-hidden rounded-[22px] border border-white bg-white/75 shadow-card backdrop-blur-xl'

export default function Voice() {
  const { id } = useParams()
  const navigate = useNavigate()
  const status = useStatus()
  const { current } = useWorkspace()
  const { data: agents, error, reload } = useApi<Agent[]>('/agents')
  const v = useVoiceSession()
  const { state: s, live } = v
  const [text, setText] = useState('')
  const [consent, setConsent] = useState(false)
  const moss = useCheckMoss()
  const [tab, setTab] = useState<'actions' | 'moss'>('actions')
  const usable = agents?.filter((a) => a.active) ?? []
  const agent = agents?.find((a) => a.id === id) ?? usable[0] ?? agents?.[0]

  useEffect(preloadVad, [])
  const dropped = s.notice?.service === 'moss' ? s.notice : null
  useEffect(() => { if (dropped) void moss.refresh() }, [dropped]) // eslint-disable-line react-hooks/exhaustive-deps -- once per failure
  useEffect(() => {
    if (!live) return
    const f = (e: KeyboardEvent) => {
      if ((e.target as Element).closest?.('input, textarea, select, dialog')) return
      if (e.key === 'm') v.toggleMute()
      else if (e.key === 'Escape') v.stopSpeaking()
    }
    window.addEventListener('keydown', f)
    return () => window.removeEventListener('keydown', f)
  }, [live, v])

  if (error) return <Page><LoadError message={error} retry={reload} /></Page>
  if (!agent || !status) return <Page><Skeleton className="h-96" /></Page>

  // During a call this is what the call really uses. Before it, what the server would use.
  const stt = (live && s.info?.stt) || status.stt, tts = (live && s.info?.tts) || status.tts
  const browserStt = stt === 'browser'
  const offline = (live ? s.info?.engine : null) === 'offline' // the person chose the demo
  const mossUp = status.moss.state === 'connected' || status.moss.state === 'untested'
  const mossDown = s.notice?.service === 'moss'
  const micPossible = !browserStt || v.recognitionSupported
  const begin = (channel: 'voice' | 'text', demo = false) => { void v.start({ agentId: agent.id, channel, consent, demo, lang: v.lang, speed: agent.config.voice_speed }) }
  const lastTurn = Math.max(0, ...s.items.map((i) => i.turn), ...Object.keys(s.metrics).map(Number))
  const ttft = s.calls.find((c) => c.turn === lastTurn && c.ttft_ms != null)
  const last = s.metrics[lastTurn] ?? {}
  const typed = v.channel !== 'voice' && s.phase !== 'idle'
  const p = PHASE[s.phase]
  const idle = !live
  const tools = s.items.filter((i): i is Extract<Item, { kind: 'tool' }> => i.kind === 'tool')
  const mutedNow = v.muted && s.phase === 'listening'
  const label = mutedNow ? 'Muted' : p.label
  const hint = mutedNow ? 'The agent cannot hear you.' : typed && s.phase === 'listening' ? 'Type your message below.' : typed && s.phase === 'speaking' ? 'Replying.'
    : s.phase === 'speaking' && tts === 'browser' ? 'Press Esc or the stop button to interrupt.' : p.hint
  const mic = typed ? ['off', 'Not used'] : s.phase === 'requesting_microphone' ? ['warn', 'Waiting for permission'] : s.notice?.code === 'mic' ? ['bad', 'Not available'] : !live ? ['off', 'Off until you start']
    : v.muted ? ['warn', 'Muted'] : s.phase === 'speech_detected' ? ['busy', 'Hearing you'] : ['good', 'On']
  const said = new Set(s.items.map((i) => (i.kind === 'message' && i.role === 'customer' ? i.text : '')))
  const suggestion = TRY[current.kind].find((t) => !said.has(t))

  return (
    <div className="relative isolate overflow-hidden wide:h-[calc(100dvh-64px)]">
      <div aria-hidden className="absolute inset-0 -z-10 bg-[radial-gradient(60%_58%_at_50%_42%,#ebe7ff_0%,#f3f1fd_38%,#faf9f600_78%)]" />
      <div className="mx-auto grid h-full max-w-[1680px] gap-4 p-3 sm:p-5 lg:grid-cols-[minmax(0,1fr)_360px] wide:grid-cols-[290px_minmax(0,1fr)_360px]">

        <aside aria-label="Call details" className="order-3 grid min-h-0 content-start gap-4 sm:grid-cols-2 lg:col-span-2 wide:order-1 wide:col-span-1 wide:flex wide:flex-col">
          <section className={cx(card, 'min-h-[220px] wide:flex-1')}>
            <div className="flex items-center justify-between gap-2 px-5 pb-2 pt-4"><h2 className="text-[15px] font-semibold">Activity</h2>
              <Segmented tabs small label="Activity" value={tab} onChange={setTab} options={[['actions', `Actions${tools.length ? ` ${tools.length}` : ''}`], ['moss', 'Moss']]} /></div>
            <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-4 pt-1 max-wide:max-h-[360px]">
              {tab === 'actions' ? (tools.length ? <div className="space-y-2">{tools.map((t, i) => <motion.div key={i} initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }}><ToolLine name={t.name} status={t.status} result={t.result} duration={t.duration_ms} by={t.requested_by} /></motion.div>)}</div>
                : <Empty compact icon={Wrench} title="No actions yet">Lookups and changes appear here.</Empty>)
                : s.calls.length ? <ul className="space-y-3 px-1 text-[12.5px]">{[...s.calls].reverse().map((c) => (
                  <li key={c.id}>
                    <div className="flex justify-between gap-2"><span className="num truncate" title={c.request_id}>{c.request_id || 'no id returned'}</span><span className="shrink-0 font-semibold tabular-nums">{c.ttft_ms == null ? 'tool call' : ms(c.ttft_ms)}</span></div>
                    <div className="text-soft">{c.input_tokens ?? '–'} tokens in, {c.cached_tokens ?? 0} cached, {c.output_tokens ?? '–'} out</div>
                  </li>))}</ul>
                : <Empty compact title="No Moss requests yet">{offline || !mossUp ? 'The offline demo does not call Moss.' : 'Request IDs appear here as the call runs.'}</Empty>}
            </div>
          </section>
          <section className={cx(card, 'shrink-0 px-5 py-4')}>
            <h2 className="mb-1 text-[15px] font-semibold">Connection</h2>
            <dl aria-label="Connection">
              <Link2 label="Call" tone={s.phase === 'reconnecting' ? 'warn' : s.phase === 'failed' ? 'bad' : live && s.info ? 'good' : 'off'}>{s.phase === 'reconnecting' ? 'Reconnecting' : s.phase === 'failed' ? 'Stopped' : live ? (s.info ? 'Connected' : 'Connecting') : 'Not started'}</Link2>
              <Link2 label="Replies" tone={offline ? 'warn' : mossDown || status.moss.state === 'error' ? 'bad' : status.moss.state === 'connected' || (live && s.calls.length) ? 'good' : 'warn'}>{offline ? 'Offline demo, not AI' : mossDown ? 'Moss disconnected' : live && s.calls.length ? 'Moss connected' : MOSS_STATE[status.moss.state]}</Link2>
              <Link2 label="Microphone" tone={mic[0] as keyof typeof DOT}>{mic[1]}</Link2>
              <Link2 label="Hears with">{browserStt ? 'This browser' : PROVIDER[stt]}</Link2>
              <Link2 label="Speaks with">{tts === 'browser' ? 'Browser voice' : PROVIDER[tts]}</Link2>
            </dl>
          </section>
          <section className={cx(card, 'shrink-0 px-5 py-4')}>
            <h2 className="mb-2.5 text-[15px] font-semibold">Latency, last turn</h2>
            <dl aria-label="Latency of the last turn" className="divide-y">
              <Latency label="Speech to text" value={ms(last.stt_final_ms)} hint="Customer stopped speaking to final transcript" />
              {offline ? <Latency label="First text, offline" value={ms(last.first_text_ms)} hint="Fixed rules, not a model. This is not a Moss measurement." />
                : <Latency label="Moss first token" value={ms(ttft?.ttft_ms)} hint="Request sent to first text delta. Model latency only." />}
              <Latency label="First audio" value={ms(last.tts_first_audio_ms)} hint="First sentence sent to the voice to first audio chunk" />
              <Latency label="End to end" value={ms(last.audible_ms)} hint="Customer stopped speaking to first audible reply, including the pause that ends a turn. Measured in this browser, for spoken turns." />
              <Latency label="Interruption" value={ms(Object.values(s.metrics).filter((m) => m.barge_in_ms).at(-1)?.barge_in_ms)} hint="First frame of speech over the agent to the agent falling silent, including output delay. The microphone’s own delay is not visible to the browser." />
            </dl>
          </section>
        </aside>

        <section aria-label="Call" className="order-1 flex min-h-0 flex-col max-wide:min-h-[calc(100dvh-104px)] wide:order-2">
          <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-3 px-1">
            <div className="flex min-w-0 items-center gap-3">
              <AgentAvatar agent={agent} />
              <div className="min-w-0">
                <h1 className="text-[12px] font-medium leading-tight tracking-normal text-soft">AURA Live</h1>
                {live ? <p className="truncate text-[17px] font-semibold leading-tight">{agent.name}</p> : (
                  <select aria-label="Agent" className="input !-ml-1 !w-auto max-w-52 !border-transparent !bg-transparent !py-0 !pl-1 !text-[17px] !font-semibold !shadow-none hover:!border-line-strong" value={agent.id} onChange={(e) => { v.reset(); navigate(`/voice/${e.target.value}`) }}>
                    {agents!.map((a) => <option key={a.id} value={a.id}>{a.name}{a.active ? '' : ' (inactive)'}</option>)}
                  </select>
                )}
              </div>
            </div>
            <div className="flex items-center gap-2">
              {s.position && live && <Badge tone="violet" title="Current workflow step">{s.position.label}</Badge>}
              <Badge title="Language heard">{LANG[s.position?.language ?? agent.config.primary_language]}</Badge>
              {offline && <Badge tone="amber" title="Fixed rules answer. No model is involved.">Offline demo</Badge>}
              {live && <span className="flex h-[23px] items-center gap-2 rounded-full bg-white px-3 text-[13px] font-medium shadow-rest"><span className="size-1.5 animate-pulse rounded-full bg-[#dc5a68]" /><Timer from={s.startedAt} /></span>}
            </div>
          </div>

          <div className="relative flex min-h-[320px] flex-1 flex-col items-center justify-center">
            <Orb phase={s.phase} energy={v.energy} className="aspect-square h-[300px] max-w-full sm:h-[400px] wide:h-[min(56vh,560px)]" />
            <div className="-mt-6 px-4 text-center wide:-mt-12">
              <AnimatePresence mode="wait" initial={false}>
                <motion.p key={label} aria-live="polite" initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -6 }} transition={{ duration: 0.12 }}
                  className="text-[28px] font-semibold leading-tight tracking-[-0.03em]" style={{ color: p.color }}>{label}</motion.p>
              </AnimatePresence>
              <p className="mt-1 text-[14.5px] text-soft">{s.runningTool ? `${TOOL[s.runningTool] ?? s.runningTool}…` : hint}</p>
            </div>
            <div className="mt-3 h-10 w-[min(400px,84%)]">{live && !typed && <Waveform phase={s.phase} levels={v.levels} className="size-full" />}</div>
          </div>

          {s.notice && <div className="mx-auto mb-3 w-full max-w-xl"><Notice tone={s.phase === 'failed' || mossDown ? 'red' : 'amber'}
            action={s.notice.retryText && live ? <Button small onClick={() => v.sendText(s.notice!.retryText!)}><RotateCcw size={13} />Retry</Button> : undefined}>{mossDown && <strong className="font-semibold">Moss disconnected. </strong>}{s.notice.message}</Notice></div>}

          <div className="sticky bottom-3 z-10 mx-auto w-full max-w-[640px] rounded-[26px] border border-white bg-white/90 p-3 shadow-float backdrop-blur-xl wide:static">
            {!agent.active && idle ? <Notice action={<Link to="/agents" className={buttonClass('secondary', true)}>Open Agents</Link>}>{agent.name} is inactive. Activate it to take calls.</Notice> : idle ? (
              <div className="p-1">
                {!mossUp ? <div className="px-2 pt-1">
                  <div className="flex items-start gap-3">
                    <span className="grid size-10 shrink-0 place-items-center rounded-full bg-danger text-danger-ink"><Unplug size={18} /></span>
                    <div className="min-w-0 text-[13.5px] leading-snug">
                      <h2 className="text-[16px] font-semibold leading-tight">{status.moss.state === 'error' ? 'Moss disconnected' : 'Moss is not connected'}</h2>
                      <p className="mt-1 text-soft">{status.moss.state === 'error' ? status.moss.message : <>{agent.name} needs Moss to understand you. Add <code className="num text-[12px] text-text">MOSS_PROJECT_ID</code> and <code className="num text-[12px] text-text">MOSS_PROJECT_KEY</code> to <code className="num text-[12px] text-text">backend/.env</code>, then check the connection. No restart needed.</>}</p>
                    </div>
                  </div>
                  <div className="mt-3.5 flex flex-wrap gap-2">
                    <Button variant="primary" className="!rounded-full" busy={moss.busy} onClick={moss.check}><RefreshCw size={15} />Check connection</Button>
                    <Button className="!rounded-full" disabled={!micPossible} onClick={() => begin('voice', true)}><FlaskConical size={15} />Try the offline demo</Button>
                    <Button variant="ghost" className="!rounded-full" onClick={() => begin('text', true)}><Keyboard size={15} />Type to the demo</Button>
                    {s.endedId && <Link to={`/conversations/${s.endedId}`} className={cx(buttonClass('ghost'), '!rounded-full')}>View saved conversation</Link>}
                  </div>
                  <p className="mt-2.5 text-[12.5px] text-soft">The demo tests microphone, interruptions and order lookups. Fixed rules write its replies, so it misses most free conversation.</p>
                </div> : <div className="flex flex-wrap items-center justify-center gap-2.5">
                  <button type="button" onClick={() => begin('voice')} disabled={!micPossible}
                    className="flex h-13 items-center gap-3 rounded-full !rounded-full bg-action pl-6 pr-7 text-[16px] font-semibold text-white shadow-[inset_0_1px_0_#ffffff33,0_14px_30px_-12px_#6358ddcc] transition-[background,transform] hover:bg-action-deep active:scale-[0.97] disabled:bg-line disabled:text-fine disabled:shadow-none">
                    <Mic size={19} />{s.phase === 'completed' ? 'Start another call' : 'Start call'}
                  </button>
                  <Button className="!h-13 !rounded-full !px-5" onClick={() => begin('text')}><Keyboard size={16} />Type instead</Button>
                  {s.endedId && <Link to={`/conversations/${s.endedId}`} className={cx(buttonClass('ghost'), '!h-13 !rounded-full')}>View saved conversation</Link>}
                </div>}
                <div className="mt-4 grid items-start gap-x-6 gap-y-3 border-t px-2 pt-4 sm:grid-cols-2">
                  <label className="block text-[13px] font-medium">Language you will speak
                    {browserStt ? <select className="input mt-1.5 !py-1.5 font-normal" value={v.lang} disabled={!micPossible} onChange={(e) => v.setLang(e.target.value)}><option value="en-IN">English and Hinglish</option><option value="hi-IN">Hindi</option></select>
                      : <span className="mt-1 block font-normal text-soft">Detected automatically by {PROVIDER[stt]}</span>}
                  </label>
                  <Toggle checked={consent} onChange={setConsent} label="Record this call" hint="Off by default. Tell anyone else on the call." />
                </div>
                <p className="mt-3 px-2 text-[12.5px] leading-snug text-soft">
                  {micPossible ? <>Your speech goes to {browserStt ? 'your browser vendor’s speech service' : PROVIDER[stt]} to be transcribed. Voice detection runs on this device.</>
                    : 'This browser has no speech recognition. Use Chrome or Edge, add a speech-to-text key, or type.'}
                </p>
              </div>
            ) : (
              <div className="flex flex-wrap items-center gap-2">
                {!typed && <Dock label={v.muted ? 'Unmute' : 'Mute'} tip={v.muted ? 'Unmute (M)' : 'Mute (M)'} aria-pressed={v.muted} tone={v.muted ? 'warn' : undefined} onClick={v.toggleMute}>{v.muted ? <MicOff size={19} /> : <Mic size={19} />}</Dock>}
                {!typed && <Dock label={v.speaker ? 'Turn agent sound off' : 'Turn agent sound on'} tip={tts === 'browser' ? `${v.speaker ? 'Sound off' : 'Sound on'}, from the next sentence` : v.speaker ? 'Sound off' : 'Sound on'} aria-pressed={!v.speaker} tone={v.speaker ? undefined : 'warn'} onClick={v.toggleSpeaker}>{v.speaker ? <Volume2 size={19} /> : <VolumeX size={19} />}</Dock>}
                <Dock label="Stop the agent" tip="Stop the agent (Esc)" onClick={v.stopSpeaking} disabled={!['speaking', 'generating'].includes(s.phase)}><Square size={15} fill="currentColor" /></Dock>
                <form className="relative order-last w-full min-w-0 sm:order-none sm:w-auto sm:flex-1" onSubmit={(e) => { e.preventDefault(); v.sendText(text); setText('') }}>
                  <input aria-label="Message" className="input !h-12 !rounded-full !pl-4 !pr-12" placeholder="Type a message" maxLength={1000} value={text} onChange={(e) => setText(e.target.value)} />
                  <button type="submit" aria-label="Send" disabled={!text.trim()} className="absolute right-1.5 top-1.5 grid size-9 place-items-center rounded-full !rounded-full bg-action text-white transition-colors hover:bg-action-deep disabled:bg-transparent disabled:text-fine"><SendHorizontal size={16} /></button>
                </form>
                <button type="button" onClick={v.end} className="ml-auto flex h-12 items-center gap-2 rounded-full !rounded-full bg-[#cf4453] px-5 font-semibold text-white transition-[background,transform] hover:bg-[#b83745] active:scale-[0.97]"><PhoneOff size={17} />End</button>
              </div>
            )}
          </div>
        </section>

        <section aria-label="Conversation" className={cx(card, 'order-2 h-[480px] lg:h-auto lg:max-h-[calc(100dvh-104px)] wide:order-3 wide:max-h-none')}>
          <h2 className="px-5 pb-1 pt-4 text-[15px] font-semibold">Transcript</h2>
          <div className="min-h-0 flex-1"><LiveTranscript items={s.items} partial={s.partial} runningTool={s.runningTool} agent={agent.name} empty={`The conversation appears here as it happens. Interrupt ${agent.name} at any time.`} /></div>
          {suggestion && s.phase !== 'completed' && (
            <div className="border-t px-5 py-3.5 text-[13.5px]">
              <p className="mb-1 text-[12.5px] text-soft">Try saying</p>
              {live ? <button type="button" className="rounded-xl bg-accent-soft px-3 py-2 text-left text-action-deep transition-colors hover:bg-[#e6e2fc]" onClick={() => v.sendText(suggestion)}>{suggestion}</button> : <p>“{suggestion}”</p>}
            </div>
          )}
          {live && !typed && browserStt && <label className="flex items-center justify-between gap-3 border-t px-5 py-3 text-[13px] text-soft">You are speaking
            <select className="input !w-auto !py-1 text-[13px]" value={v.lang} onChange={(e) => v.setLang(e.target.value)}><option value="en-IN">English or Hinglish</option><option value="hi-IN">Hindi</option></select></label>}
        </section>
      </div>
    </div>
  )
}
