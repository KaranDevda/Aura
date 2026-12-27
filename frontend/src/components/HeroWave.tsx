import { useReducedMotion } from 'framer-motion'
import { useEffect, useRef } from 'react'

const LINES = 34

/** Decoration for the overview only: fine lines shaped like a voice. Live screens draw real audio instead. */
export function HeroWave({ className }: { className?: string }) {
  const ref = useRef<HTMLCanvasElement>(null)
  const still = useReducedMotion()
  useEffect(() => {
    const canvas = ref.current!
    const g = canvas.getContext('2d')
    if (!g || !('IntersectionObserver' in window)) return
    let frame = 0, visible = true
    const draw = (t: number) => {
      const w = canvas.clientWidth, h = canvas.clientHeight, dpr = Math.min(devicePixelRatio || 1, 2), s = still ? 4 : t / 1000
      if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) { canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr) }
      g.setTransform(dpr, 0, 0, dpr, 0, 0)
      g.clearRect(0, 0, w, h)
      const paint = g.createLinearGradient(0, 0, w, 0)
      for (const [at, color] of [[0, '#a99df800'], [0.22, '#a99df8'], [0.52, '#7167e8'], [0.78, '#8fb7f5'], [1, '#8fb7f500']] as const) paint.addColorStop(at, color)
      g.strokeStyle = paint
      for (let i = 0; i < LINES; i++) {
        const k = i / (LINES - 1) - 0.5
        g.globalAlpha = 0.1 + 0.5 * (1 - Math.abs(k) * 2) ** 1.5
        g.lineWidth = 1
        g.beginPath()
        for (let x = 0; x <= w; x += 5) {
          const u = x / w, shape = Math.sin(Math.PI * u) ** 1.7
          const swell = 0.55 + 0.45 * Math.sin(u * 7.5 - s * 0.55)
          const y = h / 2 + shape * h * (k * 0.72 * swell + 0.13 * Math.sin(u * 9 + s * 0.7 + k * 2.6) + 0.06 * Math.sin(u * 21 - s * 1.1 + k * 7))
          if (x) g.lineTo(x, y); else g.moveTo(x, y)
        }
        g.stroke()
      }
      if (!still && visible) frame = requestAnimationFrame(draw)
    }
    const seen = new IntersectionObserver(([e]) => { cancelAnimationFrame(frame); visible = e.isIntersecting; if (visible) frame = requestAnimationFrame(draw) })
    seen.observe(canvas)
    const size = new ResizeObserver(() => { if (still) draw(0) })
    size.observe(canvas)
    return () => { cancelAnimationFrame(frame); seen.disconnect(); size.disconnect() }
  }, [still])
  return <canvas ref={ref} aria-hidden className={className} />
}
