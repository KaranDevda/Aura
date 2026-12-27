import '@testing-library/jest-dom/vitest'
import { cleanup } from '@testing-library/react'
import { afterEach, vi } from 'vitest'

afterEach(cleanup)
window.matchMedia ??= vi.fn().mockReturnValue({ matches: false, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} })
globalThis.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} } as any
HTMLCanvasElement.prototype.getContext = vi.fn().mockReturnValue(null)
