/// <reference types="vitest/config" />
import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { createReadStream, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import type { Plugin } from 'vite'
import { defineConfig } from 'vitest/config'

const backend = process.env.AURA_BACKEND ?? 'http://127.0.0.1:8000'

/** Serves the voice detector (model, audio worklet, WebAssembly runtime) from this app at /vad/, in development and in the build. */
function vadAssets(): Plugin {
  const require = createRequire(import.meta.url)
  const vad = dirname(require.resolve('@ricky0123/vad-web')), ort = dirname(require.resolve('onnxruntime-web/wasm'))
  const files: Record<string, string> = {
    'silero_vad_v6.onnx': vad, 'vad.worklet.bundle.min.js': vad, 'ort-wasm-simd-threaded.wasm': ort, 'ort-wasm-simd-threaded.mjs': ort,
  }
  const type = (f: string) => (f.endsWith('.wasm') ? 'application/wasm' : f.endsWith('.onnx') ? 'application/octet-stream' : 'text/javascript')
  return {
    name: 'aura-vad-assets',
    configureServer(server) {
      server.middlewares.use('/vad', (req, res, next) => {
        const name = (req.url ?? '').slice(1).split('?')[0]
        if (!(name in files)) return next()
        res.setHeader('Content-Type', type(name))
        createReadStream(join(files[name], name)).pipe(res)
      })
    },
    generateBundle() {
      for (const [name, dir] of Object.entries(files)) this.emitFile({ type: 'asset', fileName: `vad/${name}`, source: readFileSync(join(dir, name)) })
    },
  }
}

export default defineConfig({
  plugins: [react(), tailwindcss(), vadAssets()],
  optimizeDeps: { include: ['@ricky0123/vad-web'] }, // loaded on demand: found late, it would reload the open page
  server: { proxy: { '/api': backend, '/ws': { target: backend, ws: true } } },
  test: { environment: 'jsdom', setupFiles: './src/test/setup.ts' },
})
