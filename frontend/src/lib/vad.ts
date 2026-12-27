/** Voice activity detection behind one small interface, so the detector can be changed without touching the call logic. */

export interface VadAdapter {
  /** Calls `onFrame` every 32 ms with 512 samples at 16 kHz and the probability (0 to 1) that they contain speech. */
  start(stream: MediaStream, ctx: AudioContext, onFrame: (probability: number, frame: Float32Array) => void): Promise<void>
  stop(): Promise<void>
}

const ASSETS = '/vad/' // served from this app, see vite.config.ts. Nothing is loaded from a CDN.
const load = () => import('@ricky0123/vad-web')

/** Fetch the model before it is needed, so starting a call is not slowed down by a download. */
export function preloadVad() {
  void load().catch(() => {})
  for (const f of ['silero_vad_v6.onnx', 'ort-wasm-simd-threaded.wasm', 'vad.worklet.bundle.min.js']) void fetch(ASSETS + f).catch(() => {})
}

/** Silero VAD v6, a small neural network trained on speech in many languages and noises. Runs in the browser through onnxruntime-web. */
export class SileroVad implements VadAdapter {
  private vad: { destroy(): Promise<void> } | null = null

  async start(stream: MediaStream, ctx: AudioContext, onFrame: (probability: number, frame: Float32Array) => void) {
    const { MicVAD } = await load()
    this.vad = await MicVAD.new({
      model: 'v6', baseAssetPath: ASSETS, onnxWASMBasePath: ASSETS, audioContext: ctx,
      getStream: async () => stream, pauseStream: async () => {}, resumeStream: async () => stream,
      // Only the probabilities are used. The library's own segmenting cannot know whether the agent is talking, see TurnDetector.
      positiveSpeechThreshold: 1, negativeSpeechThreshold: 1, preSpeechPadMs: 0,
      ortConfig: (ort) => { ort.env.logLevel = 'error'; ort.env.wasm.numThreads = 1 },
      onFrameProcessed: (p, frame) => onFrame(p.isSpeech, frame),
    })
  }

  async stop() {
    const v = this.vad
    this.vad = null
    await v?.destroy().catch(() => {})
  }
}
