import { useReducedMotion } from 'framer-motion'
import { useEffect, useRef } from 'react'
import type { Phase } from '../lib/voiceState'

/** Mirrored spectrum of the real microphone or playback signal. With no signal it is a row of dots, never a fake animation. */
export function Waveform({ phase, levels, className }: { phase: Phase; levels: (s: 'mic' | 'out', into: Uint8Array<ArrayBuffer>) => boolean; className?: string }) {
  const ref = useRef<HTMLCanvasElement>(null)
  const still = useReducedMotion()
  useEffect(() => {
    const canvas = ref.current!
    const g = canvas.getContext('2d')
    if (!g) return
    const bins = new Uint8Array(256)
    const smooth = new Float32Array(38)
    let frame = 0
    const [from, to] = phase === 'speaking' ? ['#7167e8', '#a99df8'] : phase === 'interrupted' ? ['#e0a045', '#f3cf96'] : ['#6d8fe8', '#a9c6f8']
    const draw = () => {
      const w = canvas.clientWidth, h = canvas.clientHeight, dpr = devicePixelRatio || 1
      if (canvas.width !== Math.round(w * dpr)) { canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr) }
      g.setTransform(dpr, 0, 0, dpr, 0, 0)
      g.clearRect(0, 0, w, h)
      const on = levels(phase === 'speaking' ? 'out' : 'mic', bins)
      const n = smooth.length, gap = w / (n * 2), thick = Math.max(2, gap * 0.5)
      const paint = g.createLinearGradient(0, 0, w, 0)
      paint.addColorStop(0, to); paint.addColorStop(0.5, from); paint.addColorStop(1, to)
      g.fillStyle = paint
      for (let i = 0; i < n; i++) {
        const target = on && !still ? (bins[2 + Math.floor(i * 1.8)] / 255) ** 1.6 : 0
        smooth[i] += (target - smooth[i]) * 0.35
        const bar = Math.max(thick, smooth[i] * h)
        g.globalAlpha = Math.max(0.16, 1 - i / n) * (0.45 + smooth[i] * 0.55)
        for (const x of [w / 2 + i * gap, w / 2 - (i + 1) * gap]) { g.beginPath(); g.roundRect(x + (gap - thick) / 2, (h - bar) / 2, thick, bar, thick / 2); g.fill() }
      }
      frame = requestAnimationFrame(draw)
    }
    draw()
    return () => cancelAnimationFrame(frame)
  }, [phase, levels, still])
  return <canvas ref={ref} aria-hidden className={className} />
}
