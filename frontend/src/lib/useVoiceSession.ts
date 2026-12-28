import { useCallback, useEffect, useReducer, useRef, useState } from 'react'
import { accessToken, request, wsUrl } from './api'
import { AudioEngine, BrowserStt, BrowserVoice, MicGate, recognitionSupported, rms, ServerSink } from './audio'
import { canMove, LIVE, type Phase } from './callState'
import { EchoGuard, NearVoice, TurnDetector, type Agent } from './turnDetector'
import { SileroVad } from './vad'
import { accept, initial, reducer, type Call, type NoticeInfo } from './voiceState'

export interface StartOptions {
  agentId: string; workflowId?: string; channel: 'voice' | 'text' | 'flow_test'; consent?: boolean; lang?: string; speed?: number
  /** Answer with fixed rules instead of Moss. Only ever set because the person chose it. */
  demo?: boolean
}
/** Room echo can arrive a little after the last sound was played. Only where echo was noticed: elsewhere it would delay quick answers. */
const ECHO_TAIL_MS = 220

function micMessage(e: unknown): string {
  const name = (e as DOMException)?.name
  if (name === 'NotAllowedError') return 'Microphone access is blocked. Allow it from the icon in your address bar, or type instead.'
  if (name === 'NotFoundError') return 'No microphone was found. Connect one, or type instead.'
  if (name === 'NotReadableError') return 'Another app is using the microphone. Close it and try again, or type instead.'
  if (!window.isSecureContext) return 'The microphone needs HTTPS or localhost. You can still type.'
  return 'The microphone could not be opened. You can still type.'
}
const STT_ERROR: Record<string, string> = {
  'not-allowed': 'This browser blocked speech recognition. Type instead, or add a speech-to-text key.',
  'service-not-allowed': 'This browser blocked speech recognition. Type instead, or add a speech-to-text key.',
  network: 'Browser speech recognition cannot reach its service. Type instead, or add a speech-to-text key.',
}

/**
 * Everything a live call needs: socket, microphone, turn detection, playback, interruption and reconnection.
 *
 * The server owns the conversation state. This side reports what it hears and plays, and only decides the phases the server
 * cannot see: before the socket opens, while it reconnects, and when it is gone.
 */
export function useVoiceSession() {
  const [state, dispatch] = useReducer(reducer, initial)
  const [muted, setMuted] = useState(false)
  const [speaker, setSpeaker] = useState(true)
  const [lang, setLangState] = useState('en-IN')
  const [channel, setChannel] = useState<StartOptions['channel']>('voice')
  const r = useRef({
    run: 0, // rises with every call, so nothing left over from an earlier one can act on this one
    call: { phase: 'idle', seq: 0, session: '' } as Call,
    ws: null as WebSocket | null, audio: null as AudioEngine | null, voice: new BrowserVoice(), stt: null as BrowserStt | null, gate: null as MicGate | null,
    vad: null as SileroVad | null, turns: new TurnDetector(), echo: new EchoGuard(), near: new NearVoice(), held: false, opts: null as StartOptions | null, resume: null as { id: string; token: string } | null,
    serverStt: false, turn: 0, accepting: false, started: false, quietAt: -1e9, holdMs: 0, voicedAt: 0, muted: false, speaker: true, ending: false, retries: 0, retryTimer: 0,
    saved: {} as { id?: string | null }, // where this call was kept, or null when nothing was said. Set when the server closes it
    later: [] as { text: string; lang: string }[], // sentences for the browser's voice, waiting for the last sound of a provider that failed
    bins: new Uint8Array(256),
  }).current

  const send = useCallback((m: object) => { if (r.ws?.readyState === WebSocket.OPEN) r.ws.send(JSON.stringify(m)) }, [r])
  const diag = useCallback((event: string, facts: Record<string, number | boolean> = {}) => send({ type: 'diag', event, turn: r.turn, ...facts }), [r, send])

  /** Phases that only this side can know. The table still applies. */
  const local = useCallback((phase: Phase, notice?: NoticeInfo | null) => {
    if (r.call.phase !== phase && !canMove(r.call.phase, phase)) return
    r.call = { ...r.call, phase }
    dispatch({ type: 'phase', phase, notice })
  }, [r])

  const reply = useCallback((turn: number) => {
    r.turn = turn
    r.accepting = true
    r.started = false
    r.later = []
    r.audio?.begin()
    r.voice.stop()
    r.turns.reset() // the turn was taken although a noise goes on
    r.held = false
    r.turns.newReply()
  }, [r])

  const started = useCallback(() => {
    if (r.started) return
    r.started = true
    const spoken = r.voicedAt && r.turn > 0
    send({ type: 'playback', turn: r.turn, event: 'started', audible_ms: spoken ? performance.now() - r.voicedAt : null })
    r.stt?.allow(false)
  }, [r, send])

  const ended = useCallback(() => {
    if (r.later.length) return r.later.splice(0).forEach((l) => r.voice.say(l.text, l.lang, r.opts?.speed))
    if (r.accepting || r.voice.busy) return
    r.quietAt = performance.now()
    send({ type: 'playback', turn: r.turn, event: 'ended' })
    if (!r.muted) r.stt?.allow(true)
  }, [r, send])

  /** Fall silent, drop the rest of the reply, and tell the server what was heard. Sound stops here first, without waiting for the network. */
  const cutOff = useCallback(() => {
    const viaBrowser = r.voice.busy
    r.later = []
    const played_ms = r.audio?.stop() ?? 0, heard_text = r.voice.stop()
    r.accepting = false
    r.quietAt = performance.now()
    send({ type: 'barge_in', turn: r.turn, by: 'button', ...(viaBrowser ? { heard_text } : { played_ms }) })
    if (!r.muted) r.stt?.allow(true)
  }, [r, send])

  const agentNow = useCallback((): Agent => {
    if (r.voice.busy) return 'uncancelled'
    if (r.audio?.audible || (r.echo.heardEcho && performance.now() - r.quietAt < ECHO_TAIL_MS)) return 'audible'
    return ['connecting', 'generating', 'speaking'].includes(r.call.phase) ? 'busy' : 'silent'
  }, [r])

  /** Every 32 ms of microphone audio passes through here. */
  const onFrame = useCallback((p: number, frame: Float32Array) => {
    if (LIVE.indexOf(r.call.phase) < 1) return
    const agent = agentNow(), mic = rms(frame), clear = r.echo.clear(mic, r.audio?.outLevel() ?? 0, r.turns.state === 'held')
    r.near.push(mic, r.muted ? 0 : p, agent === 'silent' || agent === 'busy')
    const over = agent !== 'silent', event = r.turns.push(r.muted || !r.near.near(over) ? 0 : p, agent, clear || agent === 'busy')
    const talking = r.turns.state === 'speaking'
    if ((talking && r.turns.silentMs === 0) || (r.held && p >= 0.35)) r.voicedAt = performance.now()
    if (event === 'hold') {
      r.audio?.pause()
      r.echo.held()
      r.holdMs = r.turns.sinceOnset + 10 + (r.audio?.delay ?? 0) * 1000 // the fade, and what the speakers still had
      r.held = true
      send({ type: 'hold', turn: r.turn, detect_ms: r.holdMs, played_ms: r.audio?.playedMs ?? 0 })
      diag('hold', { probability: p, detect_ms: r.holdMs, mic_db: 20 * Math.log10(mic + 1e-6) })
    } else if (event === 'release') {
      r.held = false
      r.audio?.resume()
      if (agent === 'audible') r.echo.falseAlarm()
      send({ type: 'carry_on', turn: r.turn })
      diag('resumed', { false_alarms: r.turns.falseHolds })
    } else if (event === 'start') send({ type: 'speech_start' })
    // After the state change, so the first words of an interruption are sent on together with it.
    r.gate?.push(frame, p >= 0.2, talking || r.held || (agent === 'silent' && r.near.worth), Math.max(r.turns.sinceOnset, 96))
    if (event === 'end') send({ type: 'speech_end', silence_ms: r.turns.silentMs })
  }, [r, agentNow, diag, send])

  const teardown = useCallback(async () => {
    clearTimeout(r.retryTimer)
    const { audio, vad, stt } = r
    r.audio = r.vad = r.stt = r.gate = null
    r.later = []
    r.accepting = false
    r.turns.reset()
    stt?.stop()
    r.voice.stop()
    audio?.stop()
    audio?.setMuted(true)
    const blob = audio ? await audio.stopRecording() : null
    await vad?.stop()
    await audio?.close()
    return blob
  }, [r])

  const openBrowserStt = useCallback(() => {
    r.serverStt = false
    if (!r.audio || r.stt) return
    if (!recognitionSupported()) return dispatch({ type: 'notice', notice: { code: 'stt', message: 'This browser has no speech recognition. Use Chrome or Edge, add a speech-to-text key, or type.' } })
    const stt = new BrowserStt(r.audio.ctx)
    r.stt = stt
    stt.lang = r.opts?.lang ?? 'en-IN'
    stt.onPartial = (text) => send({ type: 'stt', kind: 'partial', text })
    stt.onFinal = (text) => send({ type: 'stt', kind: 'final', text })
    stt.onError = (code) => dispatch({ type: 'notice', notice: { code: 'stt', message: STT_ERROR[code] ?? `Speech recognition stopped (${code}). You can still type.` } })
    stt.start()
    if (r.gate) r.gate.sink = stt
    diag('browser_recognizer', { takes_track: stt.tracks })
  }, [r, send, diag])

  const connect = useCallback((run: number) => {
    const opts = r.opts!, saved = r.saved
    const ws = new WebSocket(wsUrl())
    ws.binaryType = 'arraybuffer'
    r.ws = ws
    const current = () => r.run === run && r.ws === ws
    ws.onopen = () => ws.send(JSON.stringify({
      type: 'start', agent_id: opts.agentId, workflow_id: opts.workflowId, channel: opts.channel, consent: opts.consent, demo: opts.demo, access_token: accessToken(), resume: r.resume,
    }))
    ws.onmessage = (m) => {
      if (!current()) return
      if (m.data instanceof ArrayBuffer) {
        if (new DataView(m.data).getUint32(0, true) === r.turn && r.accepting) r.audio?.push(new Int16Array(m.data.slice(4))) // anything else belongs to a reply that is gone
        return
      }
      const e = JSON.parse(m.data)
      const before = r.call
      r.call = accept(r.call, e)
      if (r.call.phase !== before.phase) dispatch({ type: 'phase', phase: r.call.phase })
      switch (e.type) {
        case 'ready':
          r.resume = { id: e.conversation_id, token: e.token }
          r.retries = 0
          if (!e.resumed) reply(0)
          if (opts.channel === 'voice') {
            r.serverStt = e.stt !== 'browser'
            if (!r.serverStt) openBrowserStt()
            diag('microphone', { ...r.audio?.micSettings(), resumed: !!e.resumed })
          }
          break
        case 'providers':
          if (opts.channel === 'voice' && e.stt === 'browser') openBrowserStt()
          break
        case 'state':
          if (e.state === 'generating' && r.call.phase === 'generating') { r.near.met = true; reply(e.turn) }
          break
        case 'stt_finalize': r.stt?.finalize(); break
        case 'speak':
          if (e.turn !== r.turn || !r.accepting || opts.channel !== 'voice') break
          r.later.push({ text: e.text, lang: e.language })
          if (r.audio?.audible) r.audio.finish()
          else ended()
          break
        case 'audio_end':
          if (e.turn !== r.turn || !r.accepting) break
          r.accepting = false
          if (!r.voice.busy) r.audio?.finish() // the browser's voice reports its end itself
          break
        case 'interrupted':
          if (r.held && e.reason === 'customer_spoke') { r.turns.confirm(); r.quietAt = performance.now(); if (!r.muted) r.stt?.allow(true) }
          r.held = false
          if (e.turn >= r.turn) { r.accepting = false; r.later = []; r.audio?.stop(); r.voice.stop() }
          break
        case 'error':
          if (e.recoverable) break
          r.ending = true
          void teardown()
          local('failed')
          break
        case 'ended':
          r.ending = true
          saved.id = e.conversation_id
          void teardown()
          local('completed')
          ws.close()
      }
      dispatch({ type: 'server', event: e })
    }
    ws.onclose = () => {
      if (!current() || r.ending) return
      r.accepting = false
      r.later = []
      r.audio?.stop()
      r.voice.stop()
      r.turns.reset()
      if (r.resume && r.retries < 6) {
        local('reconnecting')
        r.retryTimer = window.setTimeout(() => { if (r.run === run && !r.ending) connect(run) }, Math.min(4000, 300 * 2 ** r.retries++))
      } else {
        void teardown()
        local('failed', { code: 'connection', message: 'The connection to AURA was lost. Check that the backend is running, then start again.' })
      }
    }
  }, [r, diag, reply, ended, local, openBrowserStt, teardown])

  const start = useCallback(async (opts: StartOptions) => {
    const run = ++r.run
    r.ws?.close()
    await teardown()
    if (r.run !== run) return // started twice in a row: only the last one counts
    Object.assign(r, { opts, call: { phase: 'idle', seq: 0, session: '' }, resume: null, saved: {}, ending: false, retries: 0, muted: false, turns: new TurnDetector(), echo: new EchoGuard(), near: new NearVoice(), held: false, voicedAt: 0, quietAt: -1e9, turn: 0, serverStt: false })
    setMuted(false)
    setChannel(opts.channel)
    setLangState(opts.lang ?? 'en-IN')
    dispatch({ type: 'reset' })
    if (opts.channel === 'voice') {
      local('requesting_microphone')
      const audio = new AudioEngine()
      r.audio = audio
      audio.onStarted = started
      audio.onEnded = ended
      audio.setSpeaker(r.speaker)
      let stream: MediaStream
      try { stream = await audio.openMic() } catch (e) {
        if (r.run !== run) return
        await teardown()
        return local('failed', { code: 'mic', message: micMessage(e) })
      }
      if (r.run !== run) return void audio.close()
      stream.getAudioTracks()[0].onended = () => { if (r.run === run && r.audio) dispatch({ type: 'notice', notice: { code: 'mic', message: 'The microphone was disconnected. Reconnect it and start a new call, or type.' } }) }
      local('connecting')
      r.gate = new MicGate({ frame: () => {} })
      r.gate.sink = new ServerSink((pcm) => { if (r.serverStt && r.ws?.readyState === WebSocket.OPEN) r.ws.send(pcm) })
      const vad = new SileroVad()
      r.vad = vad
      try { await vad.start(stream, audio.ctx, (p, f) => { if (r.run === run && r.vad === vad) onFrame(p, f) }) } catch (e) {
        console.error('Voice detection failed to load', e)
        if (r.run !== run) return
        await teardown()
        return local('failed', { code: 'vad', message: 'Voice detection could not be loaded, so AURA would not know when you speak. Reload the page and try again, or type instead.' })
      }
      if (r.run !== run) return void vad.stop()
      if (opts.consent) audio.startRecording()
    } else local('connecting')
    connect(run)
  }, [r, teardown, connect, onFrame, started, ended, local])

  const busyNow = useCallback(() => !!r.audio?.audible || r.voice.busy || ['generating', 'speaking'].includes(r.call.phase), [r])
  const stopSpeaking = useCallback(() => { if (busyNow()) cutOff() }, [busyNow, cutOff])

  const sendText = useCallback((text: string) => {
    const t = text.trim()
    if (!t) return
    r.voicedAt = 0
    if (busyNow()) cutOff()
    send({ type: 'user_text', text: t })
  }, [r, busyNow, cutOff, send])

  const end = useCallback(async () => {
    const run = r.run, saved = r.saved, consent = r.opts?.consent
    if (r.ws?.readyState === WebSocket.OPEN && r.resume) send({ type: 'end' })
    else { // nothing to wait for
      r.run++
      r.ending = true
      r.ws?.close()
      local(canMove(r.call.phase, 'completed') ? 'completed' : 'idle')
    }
    const blob = await teardown()
    if (blob?.size && consent) {
      for (let i = 0; i < 60 && saved.id === undefined; i++) await new Promise((done) => setTimeout(done, 50))
      if (saved.id) await request(`/conversations/${saved.id}/recording`, { method: 'POST', body: blob }).catch((e: Error) =>
        r.run === run && dispatch({ type: 'notice', notice: { code: 'recording', message: `The recording was not saved. ${e.message}` } }))
    }
  }, [r, send, teardown, local])

  const toggleMute = useCallback(() => {
    r.muted = !r.muted
    setMuted(r.muted)
    r.audio?.setMuted(r.muted)
    r.stt?.allow(!r.muted && !busyNow())
  }, [r, busyNow])

  const toggleSpeaker = useCallback(() => {
    r.speaker = !r.speaker
    setSpeaker(r.speaker)
    r.audio?.setSpeaker(r.speaker)
    r.voice.volume = r.speaker ? 1 : 0
  }, [r])

  /** Browser recognition only: it listens for one language at a time. */
  const setLang = useCallback((l: string) => {
    setLangState(l)
    if (r.opts) r.opts.lang = l
    r.stt?.setLang(l)
  }, [r])

  const reset = useCallback(() => {
    r.run++
    r.ending = true
    r.ws?.close()
    void teardown()
    r.call = { phase: 'idle', seq: 0, session: '' }
    dispatch({ type: 'reset' })
  }, [r, teardown])

  useEffect(() => {
    r.voice.onStart = started
    r.voice.onIdle = ended
    if ('speechSynthesis' in window) speechSynthesis.getVoices() // starts the async voice list load
    return () => { r.run++; r.ending = true; r.ws?.close(); void teardown() }
  }, [r, started, ended, teardown])

  const levels = useCallback((source: 'mic' | 'out', into: Uint8Array<ArrayBuffer>) => {
    const a = r.audio
    if (!a) return false
    ;(source === 'mic' ? a.micAnalyser : a.outAnalyser).getByteFrequencyData(into)
    return true
  }, [r])

  /** Loudness right now, 0 to 1 in three bands, of whoever is talking. All zero when there is no sound. */
  const energy = useCallback((): [number, number, number] => {
    if (r.voice.busy) { const p = r.voice.pulse() * 0.75; return [p, p * 0.8, p * 0.5] }
    const talking = r.audio?.audible
    if (!r.audio || (!talking && r.muted)) return [0, 0, 0]
    ;(talking ? r.audio.outAnalyser : r.audio.micAnalyser).getByteFrequencyData(r.bins)
    const band = (from: number, to: number) => { let t = 0; for (let i = from; i < to; i++) t += r.bins[i]; return Math.max(0, t / (to - from) / 255 - 0.12) * 1.15 }
    return [band(1, 6), band(6, 24), band(24, 70)]
  }, [r])

  return {
    state, live: LIVE.includes(state.phase), muted, speaker, lang, channel, start, end, sendText, stopSpeaking, toggleMute, toggleSpeaker, setLang, reset, levels, energy,
    recognitionSupported: recognitionSupported(),
  }
}
