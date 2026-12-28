/** Microphone, playback of the agent's voice, and the browser's own voice and recognizer. */

const SAMPLE = 16000
export const FRAME = 512 // samples at 16 kHz, 32 ms: what the voice detector works on
const FRAME_S = FRAME / SAMPLE
export const rms = (a: Float32Array) => { let t = 0; for (const x of a) t += x * x; return Math.sqrt(t / a.length) }

interface Chunk { buffer: AudioBuffer; offset: number; start: number; node: AudioBufferSourceNode | null }

export class AudioEngine {
  ctx: AudioContext
  micAnalyser: AnalyserNode
  outAnalyser: AnalyserNode
  stream: MediaStream | null = null
  /** The customer can hear the reply now. */
  onStarted: () => void = () => {}
  /** The whole reply has been heard. */
  onEnded: () => void = () => {}
  paused = false
  private speaker: GainNode
  private mix: MediaStreamAudioDestinationNode
  private recorder: MediaRecorder | null = null
  private parts: Blob[] = []
  private bus: GainNode | null = null
  private queue: Chunk[] = []
  private next = 0
  private heard = 0
  private complete = false
  private startTimer = 0
  private started = false

  constructor() {
    this.ctx = new AudioContext({ latencyHint: 'interactive' })
    this.micAnalyser = new AnalyserNode(this.ctx, { fftSize: 512, smoothingTimeConstant: 0.7 })
    this.outAnalyser = new AnalyserNode(this.ctx, { fftSize: 512, smoothingTimeConstant: 0.7 })
    this.mix = this.ctx.createMediaStreamDestination()
    this.speaker = new GainNode(this.ctx) // after the analyser: turning the sound off does not change what the orb shows
    this.outAnalyser.connect(this.speaker)
    this.speaker.connect(this.ctx.destination)
    this.outAnalyser.connect(this.mix)
  }

  async openMic(): Promise<MediaStream> {
    this.stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 } })
    await this.ctx.resume()
    const source = this.ctx.createMediaStreamSource(this.stream)
    source.connect(this.micAnalyser)
    source.connect(this.mix)
    return this.stream
  }

  /** What the browser really applied. A setting that was asked for is not always granted. */
  micSettings() {
    const s = this.stream?.getAudioTracks()[0]?.getSettings()
    return { echo_cancellation: !!s?.echoCancellation, noise_suppression: !!s?.noiseSuppression, auto_gain: !!s?.autoGainControl, sample_rate: this.ctx.sampleRate }
  }

  /** Seconds between telling the speakers something and hearing it. */
  get delay() { return this.ctx.outputLatency || this.ctx.baseLatency || 0 }

  setMuted(muted: boolean) { this.stream?.getAudioTracks().forEach((t) => { t.enabled = !muted }) }
  setSpeaker(on: boolean) { this.speaker.gain.setTargetAtTime(on ? 1 : 0, this.ctx.currentTime, 0.015) }

  // ---- playback of one reply at a time ------------------------------------
  /** A new reply begins. Whatever was left of the last one is dropped. */
  begin() { this.stop() }

  /** Queue PCM16 24 kHz audio right behind what is already playing. */
  push(pcm: Int16Array) {
    const buffer = this.ctx.createBuffer(1, pcm.length, 24000), ch = buffer.getChannelData(0)
    for (let i = 0; i < pcm.length; i++) ch[i] = pcm[i] / 32768
    const c: Chunk = { buffer, offset: 0, start: 0, node: null }
    this.queue.push(c)
    if (!this.paused) this.schedule(c)
  }

  /** No more audio will come for this reply. */
  finish() {
    this.complete = true
    if (!this.queue.length && !this.paused) this.done()
  }

  private done() { this.complete = false; this.onEnded() }

  private schedule(c: Chunk) {
    const now = this.ctx.currentTime
    if (!this.bus) { this.bus = new GainNode(this.ctx); this.bus.connect(this.outAnalyser) }
    c.start = Math.max(now + 0.04, this.next) // a little ahead, so uneven network delivery causes no clicks
    c.node = new AudioBufferSourceNode(this.ctx, { buffer: c.buffer })
    c.node.connect(this.bus)
    c.node.start(c.start, c.offset)
    this.next = c.start + c.buffer.duration - c.offset
    c.node.onended = () => {
      this.queue.splice(this.queue.indexOf(c), 1)
      this.heard += c.buffer.duration - c.offset
      if (!this.queue.length && this.complete) this.done()
    }
    if (this.started || this.startTimer) return
    const wait = c.start - now + this.delay
    this.startTimer = window.setTimeout(() => { this.startTimer = 0; this.started = true; this.onStarted() }, wait * 1000)
  }

  private wave = new Float32Array(512)
  /** Loudness of the reply at this moment (RMS, 0 to 1). */
  outLevel() {
    if (!this.queue.length) return 0
    this.outAnalyser.getFloatTimeDomainData(this.wave)
    return rms(this.wave)
  }

  /** How much of this reply has been heard. Exact while paused. */
  get playedMs() { return this.heard * 1000 }

  /** Something is playing, or would be if it were not paused. */
  get audible() { return this.queue.length > 0 }

  private silence() {
    clearTimeout(this.startTimer)
    this.startTimer = 0
    const now = this.ctx.currentTime
    this.bus?.gain.setTargetAtTime(0, now, 0.003) // fades in about 10 ms, a hard cut would click
    for (const c of [...this.queue]) {
      if (!c.node) continue
      const played = Math.min(c.buffer.duration - c.offset, Math.max(0, now - c.start))
      c.node.onended = null
      c.node.stop(now + 0.02)
      c.node = null
      c.offset += played
      this.heard += played
      if (c.offset >= c.buffer.duration - 0.001) this.queue.splice(this.queue.indexOf(c), 1)
    }
    this.bus = null
    this.next = 0
  }

  /** Fall silent now but keep the rest of the reply. */
  pause() {
    if (this.paused) return
    this.paused = true
    this.silence()
  }

  /** Carry on from just before the pause, so the word that was cut is heard whole. */
  resume() {
    if (!this.paused) return
    this.paused = false
    const back = Math.min(0.12, this.queue[0]?.offset ?? 0)
    if (back) { this.queue[0].offset -= back; this.heard -= back }
    for (const c of this.queue) this.schedule(c)
    if (!this.queue.length && this.complete) this.done()
  }

  /** Silence now and drop the rest. Returns how many ms of this reply were really played. */
  stop(): number {
    this.silence()
    const heard = this.heard
    this.queue = []
    this.heard = 0
    this.paused = this.complete = this.started = false
    return heard * 1000
  }

  // ---- recording, only with consent ---------------------------------------
  startRecording() {
    const type = ['audio/webm;codecs=opus', 'audio/mp4'].find((t) => MediaRecorder.isTypeSupported(t))
    if (!type) return
    this.recorder = new MediaRecorder(this.mix.stream, { mimeType: type })
    this.recorder.ondataavailable = (e) => { if (e.data.size) this.parts.push(e.data) }
    this.recorder.start(1000)
  }

  async stopRecording(): Promise<Blob | null> {
    const r = this.recorder
    if (!r || r.state === 'inactive') return null
    await new Promise<void>((done) => { r.onstop = () => done(); r.stop() })
    return new Blob(this.parts, { type: r.mimeType })
  }

  async close() {
    this.stop()
    this.stream?.getTracks().forEach((t) => t.stop())
    this.stream = null
    if (this.ctx.state !== 'closed') await this.ctx.close()
  }
}

/** Where microphone audio goes to become text: the server, or the browser's recognizer. */
export interface SpeechSink { frame(f: Float32Array, voiced: boolean): void }

/**
 * Decides what the recognizer hears. While only the agent talks it gets silence, so the agent can never transcribe itself.
 * The last moments are kept, so the first words of an interruption are not lost while it is being recognized as one.
 */
export class MicGate {
  open = true
  private ring: { f: Float32Array; voiced: boolean }[] = []
  private silent = new Float32Array(FRAME)
  sink: SpeechSink
  private keep: number
  constructor(sink: SpeechSink, keep = 22) { this.sink = sink; this.keep = keep }

  push(f: Float32Array, voiced: boolean, open: boolean, sinceOnsetMs: number) {
    if (open && !this.open) this.flush(sinceOnsetMs ? Math.ceil(sinceOnsetMs / 1000 / FRAME_S) + 5 : 0) // from just before the first word
    this.open = open
    if (open) return this.sink.frame(f, voiced)
    this.ring.push({ f: f.slice(), voiced })
    if (this.ring.length > this.keep) this.ring.shift()
    this.sink.frame(this.silent, false)
  }

  private flush(frames: number) {
    if (frames) for (const r of this.ring.slice(-frames)) this.sink.frame(r.f, true)
    this.ring = []
  }
}

/** PCM16 frames for the speech-to-text provider behind the server. */
export class ServerSink implements SpeechSink {
  private send: (pcm: ArrayBuffer) => void
  constructor(send: (pcm: ArrayBuffer) => void) { this.send = send }
  frame(f: Float32Array) {
    const pcm = new Int16Array(f.length)
    for (let i = 0; i < f.length; i++) pcm[i] = Math.max(-1, Math.min(1, f[i])) * 32767
    this.send(pcm.buffer)
  }
}

/** Measured: stopping Chrome's recognizer 100 ms after the last word loses its ending, 200 ms after does not. The detector already waited part of that. */
const SETTLE_MS = 100
type Recognition = {
  lang: string; continuous: boolean; interimResults: boolean; start(track?: MediaStreamTrack): void; stop(): void; abort(): void
  onstart: (() => void) | null; onresult: ((e: any) => void) | null; onend: (() => void) | null; onerror: ((e: { error: string }) => void) | null
}
const recognizer = (): (new () => Recognition) | undefined => (window as any).SpeechRecognition ?? (window as any).webkitSpeechRecognition
export const recognitionSupported = () => !!recognizer()

/** Newer Chrome versions can recognize a given audio track, which is what keeps the agent's own voice out. */
function takesTrack(): boolean {
  try {
    const probe = new (recognizer()!)()
    probe.start('not a track' as unknown as MediaStreamTrack)
    probe.abort() // older browsers ignore the argument and start
    return false
  } catch (e) { return e instanceof TypeError }
}

/**
 * The browser's speech recognition, fed with the same cleaned and gated audio as a speech-to-text provider would get.
 * One recognizer runs at a time. `finalize` makes it settle its text now instead of after its own long pause; the next one
 * takes over, and audio that arrives in between waits for it.
 */
export class BrowserStt implements SpeechSink {
  onPartial: (t: string) => void = () => {}
  onFinal: (t: string) => void = () => {}
  onError: (code: string) => void = () => {}
  /** False in browsers that insist on opening the microphone themselves. They are switched off while the agent talks. */
  tracks = false
  lang = 'en-IN'
  private rec: Recognition | null = null
  private ready = false
  private ending = false
  private owed = false // asked to settle before the recognizer was listening
  private wanted = false
  private waiting: Float32Array[] = []
  private out: MediaStreamAudioDestinationNode | null = null
  private bed: ConstantSourceNode | null = null
  private next = 0
  private failures = 0
  private quiet = 0
  private answered = false // text has arrived since finalize()
  private timer = 0
  private ctx: AudioContext
  constructor(ctx: AudioContext) { this.ctx = ctx }

  start() {
    if (this.wanted) return
    this.wanted = true
    this.tracks = takesTrack()
    if (this.tracks) {
      this.out = this.ctx.createMediaStreamDestination()
      this.bed = new ConstantSourceNode(this.ctx, { offset: 1e-5 }) // inaudible (-100 dB). A track without samples never starts the recognizer
      this.bed.connect(this.out)
      this.bed.start()
    }
    this.run()
  }

  private run() {
    if (!this.wanted || this.rec) return
    const rec = new (recognizer()!)()
    this.rec = rec
    this.ready = this.ending = false
    rec.lang = this.lang
    rec.continuous = rec.interimResults = true
    const mine = () => this.rec === rec
    rec.onstart = () => {
      if (!mine()) return
      this.ready = true
      const held = this.waiting
      this.waiting = []
      for (const f of held) this.play(f)
      if (this.owed) this.finalize()
    }
    rec.onresult = (e) => {
      if (!mine()) return // from a recognizer that has already been replaced
      this.failures = 0
      let partial = ''
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const t = e.results[i][0].transcript.trim()
        if (!e.results[i].isFinal) partial += ` ${t}`
        else if (t) { this.answered = true; this.onFinal(t) }
      }
      if (partial.trim()) this.onPartial(partial.trim())
    }
    rec.onerror = (e) => {
      if (!mine() || e.error === 'no-speech' || e.error === 'aborted') return
      if (['not-allowed', 'service-not-allowed', 'language-not-supported', 'audio-capture'].includes(e.error)) this.wanted = false
      if (!this.wanted || ++this.failures === 2) this.onError(e.error) // a single hiccup is not worth a warning
    }
    rec.onend = () => {
      if (!mine()) return
      if (this.ending && !this.answered) this.onFinal('') // asked to settle, and nothing was left
      this.rec = null
      this.ready = false
      if (this.wanted) this.timer = window.setTimeout(() => this.run(), this.failures ? Math.min(4000, 250 * 2 ** this.failures) : 0)
    }
    try { rec.start(this.out?.stream.getAudioTracks()[0]) } catch { this.rec = null }
  }

  frame(f: Float32Array, voiced: boolean) {
    if (!this.out) return
    if (this.ready && !this.ending) return this.play(f, voiced)
    // Between two recognizers. Silence can go, words cannot.
    if (voiced || this.waiting.length) this.waiting.push(f.slice())
    if (this.waiting.length > 160) this.waiting.shift()
  }

  /** Seconds between now and when the recognizer hears the newest frame. */
  private lag() { return Math.max(0, this.next - this.ctx.currentTime) }

  private play(f: Float32Array, voiced = true) {
    this.quiet = voiced ? 0 : this.quiet + 1
    const lag = this.lag() // after an interruption the recognizer starts behind. Catch up by leaving out silence, but not the soft end of a word
    if (this.quiet > (lag > 0.25 ? 3 : 6) && lag > 0.08) return
    const buffer = this.ctx.createBuffer(1, f.length, SAMPLE)
    buffer.copyToChannel(f as Float32Array<ArrayBuffer>, 0)
    const node = new AudioBufferSourceNode(this.ctx, { buffer })
    node.connect(this.out!)
    this.next = Math.max(this.ctx.currentTime + 0.01, this.next)
    node.start(this.next)
    this.next += buffer.duration
  }

  finalize() {
    const rec = this.rec
    this.owed = !this.ready || (this.ending && this.waiting.length > 0)
    if (!rec || this.owed || this.ending) return
    window.setTimeout(() => {
      if (this.rec !== rec || this.ending) return
      this.ending = true
      this.answered = false
      rec.stop()
    }, this.lag() * 1000 + SETTLE_MS)
  }

  /** Only for browsers that open the microphone themselves. */
  allow(on: boolean) {
    if (this.tracks || on === this.wanted) return
    this.wanted = on
    if (on) return this.run()
    clearTimeout(this.timer)
    const r = this.rec
    this.rec = null
    r?.abort()
  }

  setLang(lang: string) {
    if (lang === this.lang) return
    this.lang = lang
    this.finalize() // the next recognizer starts in the new language
  }

  stop() {
    this.wanted = false
    clearTimeout(this.timer)
    const r = this.rec
    this.rec = null
    this.waiting = []
    this.owed = false
    r?.abort()
    this.bed?.stop()
    this.out?.stream.getTracks().forEach((t) => t.stop())
    this.bed = this.out = null
  }
}

/**
 * The browser's own voice, the last resort when the server has none. Its sound does not pass through this page, so echo
 * cancellation cannot remove it from the microphone, and it can only be stopped with the button.
 */
export class BrowserVoice {
  private queue: SpeechSynthesisUtterance[] = []
  private heard: string[] = []
  private current = ''
  private at = 0
  private watchdog = 0
  private beat = -1e9
  /** Used from the next sentence. Browsers cannot change one that is already being spoken. */
  volume = 1
  onStart: () => void = () => {}
  onIdle: () => void = () => {}

  static available() { return 'speechSynthesis' in window && speechSynthesis.getVoices().length > 0 }

  static pick(lang: string): SpeechSynthesisVoice | undefined {
    const voices = speechSynthesis.getVoices()
    const wanted = lang === 'hi' ? ['hi-IN', 'hi'] : ['en-IN', 'en-GB', 'en-US', 'en'] // Hinglish arrives in Latin script
    for (const w of wanted) {
      const matches = voices.filter((v) => v.lang.replace('_', '-').startsWith(w))
      const best = matches.find((v) => /natural|premium|enhanced|google|neural/i.test(v.name)) ?? matches[0]
      if (best) return best
    }
    return voices[0]
  }

  /** The browser does not expose its voice as audio, so this follows the word events it reports: 1 at each word, fading until the next. */
  pulse() { return this.current ? Math.exp(-(performance.now() - this.beat) / 170) : 0 }

  get busy() { return this.queue.length > 0 }

  say(text: string, lang: string, rate = 1) {
    if (!BrowserVoice.available()) return // text stays on screen; onIdle is driven by the caller
    const u = new SpeechSynthesisUtterance(text)
    const voice = BrowserVoice.pick(lang)
    if (voice) { u.voice = voice; u.lang = voice.lang }
    u.rate = rate
    u.volume = this.volume
    const finish = () => {
      if (this.queue[0] !== u) return
      clearTimeout(this.watchdog)
      this.heard.push(text)
      this.queue.shift()
      this.current = ''
      if (!this.queue.length) this.onIdle()
    }
    u.onstart = () => {
      if (this.queue[0] !== u) return
      this.beat = performance.now()
      this.current = text
      this.at = 0
      clearTimeout(this.watchdog)
      this.watchdog = window.setTimeout(finish, 5000 + text.length * 130) // Chrome sometimes never fires onend
      this.onStart()
    }
    u.onboundary = (e) => { this.at = e.charIndex; this.beat = performance.now() }
    u.onend = finish
    u.onerror = finish
    this.queue.push(u)
    speechSynthesis.speak(u)
  }

  /** Stop now and return the words that were actually spoken. */
  stop(): string {
    const heard = [...this.heard, this.current.slice(0, this.at)].join(' ').trim()
    clearTimeout(this.watchdog)
    this.queue = []
    this.heard = []
    this.current = ''
    if ('speechSynthesis' in window) speechSynthesis.cancel()
    return heard
  }
}
