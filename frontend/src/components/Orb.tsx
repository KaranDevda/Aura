import { useReducedMotion } from 'framer-motion'
import { useEffect, useRef, useState } from 'react'
import type { Phase } from '../lib/voiceState'

type RGB = [number, number, number]
/** deep: the ink inside the glass. soft: its body and glow. flow: drift with nobody talking. rings: processing arcs around it. vivid: how much ink shows. */
interface Look { deep: RGB; soft: RGB; flow: number; size: number; vivid: number; rings: number }
const VIOLET: RGB = [0.4, 0.34, 0.93], LAVENDER: RGB = [0.71, 0.66, 0.99], AZURE: RGB = [0.36, 0.55, 0.97], PALE: RGB = [0.66, 0.79, 1], GREY: RGB = [0.7, 0.69, 0.8]
const LOOK: Record<Phase, Look> = {
  idle: { deep: VIOLET, soft: LAVENDER, flow: 0.13, size: 0.95, vivid: 0.62, rings: 0 },
  requesting_microphone: { deep: VIOLET, soft: LAVENDER, flow: 0.4, size: 0.93, vivid: 0.5, rings: 0.7 },
  connecting: { deep: VIOLET, soft: LAVENDER, flow: 0.4, size: 0.93, vivid: 0.5, rings: 0.7 },
  listening: { deep: AZURE, soft: PALE, flow: 0.18, size: 1, vivid: 0.78, rings: 0 },
  speech_detected: { deep: AZURE, soft: PALE, flow: 0.18, size: 1, vivid: 0.95, rings: 0 },
  processing: { deep: VIOLET, soft: LAVENDER, flow: 0.4, size: 0.9, vivid: 0.72, rings: 0.4 },
  generating: { deep: VIOLET, soft: LAVENDER, flow: 0.75, size: 0.9, vivid: 0.72, rings: 1 },
  speaking: { deep: [0.42, 0.28, 0.96], soft: [0.68, 0.6, 1], flow: 0.28, size: 1.02, vivid: 1, rings: 0 },
  interrupted: { deep: [0.95, 0.58, 0.24], soft: [1, 0.82, 0.58], flow: 0.05, size: 0.88, vivid: 0.7, rings: 0 },
  reconnecting: { deep: VIOLET, soft: LAVENDER, flow: 0.4, size: 0.93, vivid: 0.5, rings: 0.7 },
  completed: { deep: GREY, soft: [0.86, 0.85, 0.92], flow: 0.05, size: 0.9, vivid: 0.35, rings: 0 },
  failed: { deep: [0.86, 0.4, 0.46], soft: [0.98, 0.78, 0.8], flow: 0.03, size: 0.9, vivid: 0.5, rings: 0 },
}

const VERTEX = 'attribute vec2 p; void main() { gl_Position = vec4(p, 0., 1.); }'
// Output is premultiplied and mostly light, so the orb sits on the page like glass instead of in a box.
const FRAGMENT = `
precision highp float;
uniform vec2 res; uniform float flow, size, vivid, rings, time; uniform vec3 level, deep, soft;
float hash(vec3 p) { p = fract(p * .3183099 + .1); p *= 17.; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
float noise(vec3 x) {
  vec3 i = floor(x), f = fract(x); f = f * f * (3. - 2. * f);
  return mix(mix(mix(hash(i), hash(i + vec3(1,0,0)), f.x), mix(hash(i + vec3(0,1,0)), hash(i + vec3(1,1,0)), f.x), f.y),
             mix(mix(hash(i + vec3(0,0,1)), hash(i + vec3(1,0,1)), f.x), mix(hash(i + vec3(0,1,1)), hash(i + vec3(1,1,1)), f.x), f.y), f.z);
}
float fbm(vec3 p) { float v = 0., a = .5; for (int i = 0; i < 3; i++) { v += a * noise(p); p = p * 1.9 + 7.1; a *= .42; } return v * 1.12; }
void over(inout vec4 base, vec3 col, float a) { base = vec4(col * a, a) + base * (1. - a); }
void main() {
  vec2 uv = (gl_FragCoord.xy * 2. - res) / min(res.x, res.y);
  float r = length(uv), px = 2. / min(res.x, res.y);
  vec2 dir = uv / max(r, .001);
  // Low notes swell the body, mids and highs ripple its edge.
  float edge = (noise(vec3(dir * 1.6, flow * .7)) - .5) * (.022 + level.y * .22) + (noise(vec3(dir * 4.6, flow * 1.6)) - .5) * level.z * .2;
  float radius = .5 * size + level.x * .09 + edge;
  float d = r / radius;
  float fade = smoothstep(1., .78, r); // gone before the canvas edge
  vec4 o = vec4(0.);

  // Glow, stronger with real sound
  float away = max(d - 1., 0.);
  over(o, soft, (exp(-away * 3.4) * (.34 + level.x * .4) + exp(-away * 11.) * .16) * mix(.55, 1., vivid) * fade);
  // Two shells pushed outwards by loudness
  for (int i = 1; i < 3; i++) {
    float at = radius + float(i) * (.035 + level.x * .115);
    float shell = (1. - smoothstep(at - .05, at, r)) * smoothstep(radius - .02, radius, r);
    over(o, soft, shell * level.x * (.34 / float(i)) * fade);
  }
  // Processing arcs, each led by a bead
  float ang = atan(uv.y, uv.x);
  for (int i = 0; i < 3; i++) {
    float f = float(i), at = .6 + f * .075, turn = time * (1.15 - f * .42) * (i == 1 ? -1. : 1.) + f * 2.1;
    float line = 1. - smoothstep(.0025, .0045 + px, abs(r - at));
    float arc = smoothstep(.1, 1., .5 + .5 * cos(ang - turn));
    over(o, mix(deep, soft, f * .3), line * arc * rings * (.95 - f * .2));
    vec2 bead = vec2(cos(turn), sin(turn)) * at;
    over(o, deep, (1. - smoothstep(.012, .014 + px, length(uv - bead))) * rings * (.9 - f * .2));
  }

  if (d < 1.) {
    float z = sqrt(1. - d * d);
    vec3 n = vec3(uv / radius, z);
    vec3 q = n * .82 + vec3(flow * .1, -flow * .22, flow * .3);
    float bend = fbm(q * 1.15 + flow * .16);
    float w = fbm(q + 1.7 * bend);
    float w2 = fbm(q * 1.5 + 2.4 * bend + 4.7);
    float rim = 1. - z;
    vec3 col = mix(vec3(.985, .98, 1.), soft, smoothstep(.28, .72, w) * .85);
    col = mix(col, vec3(.80, .89, 1.), smoothstep(.45, .75, w2) * .75);
    float ink = smoothstep(.4, .74, w * .75 + bend * .38) * .9 + smoothstep(.2, 1., .5 - n.y * .6 + (w - .5)) * .35;
    col = mix(col, deep, clamp(ink * vivid * (.82 + level.y * .5), 0., 1.));
    col = mix(col, soft, pow(rim, 1.5) * .8);
    col = mix(col, deep, pow(rim, 3.6) * .5 * vivid);
    // Light from above left: a wide sheen, a small spark, and light collected at the lower edge
    float lit = max(dot(n, normalize(vec3(-.42, .62, .66))), 0.);
    col = mix(col, vec3(1.), clamp(pow(lit, 6.) * .42 + pow(lit, 60.) * .75, 0., 1.));
    col = mix(col, vec3(1.), smoothstep(.72, .98, d) * smoothstep(.1, .95, dot(dir, normalize(vec2(.35, -.94)))) * .55);
    over(o, clamp(col, 0., 1.), 1. - smoothstep(1. - px * 2.4 / radius, 1., d));
  }
  gl_FragColor = o;
}`

/** A glass sphere moved by the sound itself: the microphone while listening, the reply's audio while speaking. In silence it only drifts. */
export function Orb({ phase, energy, className }: { phase: Phase; energy: () => [number, number, number]; className?: string }) {
  const ref = useRef<HTMLCanvasElement>(null)
  const now = useRef(phase)
  now.current = phase
  const still = useReducedMotion()
  const [flat, setFlat] = useState(false)
  useEffect(() => {
    const canvas = ref.current
    const gl = canvas?.getContext('webgl', { premultipliedAlpha: true, alpha: true, antialias: false })
    if (!canvas || !gl) return setFlat(true)
    const program = gl.createProgram()!
    for (const [type, source] of [[gl.VERTEX_SHADER, VERTEX], [gl.FRAGMENT_SHADER, FRAGMENT]] as const) {
      const s = gl.createShader(type)!
      gl.shaderSource(s, source); gl.compileShader(s); gl.attachShader(program, s)
    }
    gl.linkProgram(program)
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return setFlat(true)
    gl.useProgram(program)
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer())
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW)
    const p = gl.getAttribLocation(program, 'p')
    gl.enableVertexAttribArray(p); gl.vertexAttribPointer(p, 2, gl.FLOAT, false, 0, 0)
    const u = Object.fromEntries(['res', 'flow', 'size', 'vivid', 'rings', 'time', 'level', 'deep', 'soft'].map((n) => [n, gl.getUniformLocation(program, n)]))
    const cur = structuredClone(LOOK[now.current])
    const lv = [0, 0, 0]
    let flow = 3, time = 0, last = performance.now(), frame = 0
    const lost = (e: Event) => { e.preventDefault(); cancelAnimationFrame(frame); setFlat(true) }
    canvas.addEventListener('webglcontextlost', lost)
    const draw = (t: number) => {
      const dt = Math.min(0.05, (t - last) / 1000); last = t
      const px = Math.min(devicePixelRatio || 1, 2), w = Math.round(canvas.clientWidth * px), h = Math.round(canvas.clientHeight * px)
      if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; gl.viewport(0, 0, w, h) }
      const to = LOOK[now.current], ease = 1 - Math.exp(-dt * (now.current === 'interrupted' ? 18 : 5))
      const heard = ['listening', 'speech_detected', 'interrupted', 'speaking'].includes(now.current) ? energy() : [0, 0, 0]
      heard.forEach((v, i) => { lv[i] += (v - lv[i]) * (1 - Math.exp(-dt * (v > lv[i] ? 26 : 9))) })
      for (const k of ['size', 'vivid', 'flow', 'rings'] as const) cur[k] += (to[k] - cur[k]) * ease
      for (let i = 0; i < 3; i++) { cur.deep[i] += (to.deep[i] - cur.deep[i]) * ease; cur.soft[i] += (to.soft[i] - cur.soft[i]) * ease }
      const k = still ? 0.25 : 1 // reduced motion keeps a small, slow response to sound
      if (!still) { flow += dt * (cur.flow + lv[1] * 1.6); time += dt * 2.2 }
      canvas.dataset.level = lv[0].toFixed(3)
      gl.uniform2f(u.res, w, h); gl.uniform1f(u.flow, flow); gl.uniform1f(u.size, cur.size); gl.uniform1f(u.time, time); gl.uniform1f(u.vivid, cur.vivid); gl.uniform1f(u.rings, cur.rings)
      gl.uniform3f(u.level, lv[0] * k, lv[1] * k, lv[2] * k); gl.uniform3fv(u.deep, cur.deep); gl.uniform3fv(u.soft, cur.soft)
      gl.clear(gl.COLOR_BUFFER_BIT); gl.drawArrays(gl.TRIANGLES, 0, 3)
      frame = requestAnimationFrame(draw)
    }
    frame = requestAnimationFrame(draw)
    return () => { cancelAnimationFrame(frame); canvas.removeEventListener('webglcontextlost', lost) }
  }, [energy, still])
  return flat ? <FlatOrb phase={phase} energy={energy} className={className} /> : <canvas ref={ref} aria-hidden data-orb={phase} className={className} />
}

/** Used when the browser has no WebGL. Same signal, simpler drawing. */
function FlatOrb({ phase, energy, className }: { phase: Phase; energy: () => [number, number, number]; className?: string }) {
  const disc = useRef<HTMLSpanElement>(null)
  useEffect(() => {
    let frame = 0, v = 0
    const draw = () => {
      v += (energy()[0] - v) * 0.25
      if (disc.current) disc.current.style.transform = `scale(${1 + v * 0.3})`
      frame = requestAnimationFrame(draw)
    }
    draw()
    return () => cancelAnimationFrame(frame)
  }, [energy])
  const css = (c: RGB) => c.map((x) => Math.round(x * 255)).join(' ')
  const { deep, soft } = LOOK[phase]
  return <span aria-hidden data-orb={phase} className={`grid place-items-center ${className ?? ''}`}><span ref={disc} className="block size-1/2 rounded-full" style={{ background: `radial-gradient(circle at 34% 28%, #fff 4%, rgb(${css(soft)}) 48%, rgb(${css(deep)}))`, boxShadow: `0 0 70px rgb(${css(soft)} / 0.55)` }} /></span>
}
