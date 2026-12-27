import { useCallback, useEffect, useRef, useState } from 'react'

const BASE = (import.meta.env.VITE_API_URL ?? '').replace(/\/$/, '')
const TOKEN_KEY = 'aura-token'

export const accessToken = () => sessionStorage.getItem(TOKEN_KEY) ?? ''
export const setAccessToken = (t: string) => sessionStorage.setItem(TOKEN_KEY, t)

const WORKSPACE_KEY = 'aura-workspace'
let workspace = localStorage.getItem(WORKSPACE_KEY) ?? ''
export const workspaceId = () => workspace
export const setWorkspaceId = (id: string) => { workspace = id; localStorage.setItem(WORKSPACE_KEY, id) }

export class ApiError extends Error {
  status: number
  problems: string[]
  constructor(message: string, status: number, problems: string[] = []) {
    super(message)
    this.status = status
    this.problems = problems
  }
}

export async function request(path: string, init: RequestInit = {}): Promise<Response> {
  let res: Response
  try {
    res = await fetch(`${BASE}/api${path}`, { ...init, headers: { ...init.headers, ...(accessToken() && { 'X-Aura-Token': accessToken() }), ...(workspace && { 'X-Aura-Workspace': workspace }) } })
  } catch {
    throw new ApiError('Cannot reach the AURA backend. Check that it is running.', 0)
  }
  if (res.status === 401) window.dispatchEvent(new Event('aura:locked'))
  if (!res.ok) {
    const detail = await res.json().then((b) => b.detail, () => null)
    if (Array.isArray(detail)) throw new ApiError(detail.map((d) => `${d.loc?.at(-1)}: ${d.msg}`).join('. '), res.status)
    if (detail?.problems) throw new ApiError(detail.message, res.status, detail.problems)
    throw new ApiError(typeof detail === 'string' ? detail : `The server returned an error (${res.status}).`, res.status)
  }
  return res
}

export async function api<T>(path: string, method = 'GET', body?: unknown): Promise<T> {
  const res = await request(path, body === undefined ? { method } : { method, body: JSON.stringify(body), headers: { 'Content-Type': 'application/json' } })
  return res.status === 204 ? (undefined as T) : res.json()
}

export function wsUrl(): string {
  const base = BASE || window.location.origin
  return `${base.replace(/^http/, 'ws')}/ws/voice`
}

/** Fetch on mount and whenever `path` changes. Late responses for an old path are dropped. */
export function useApi<T>(path: string | null) {
  const [data, setData] = useState<T | null>(null)
  const [error, setError] = useState<string | null>(null)
  const latest = useRef(0)
  const reload = useCallback(async () => {
    if (!path) return
    const id = ++latest.current
    try {
      const d = await api<T>(path)
      if (id === latest.current) { setData(d); setError(null) }
    } catch (e) {
      if (id === latest.current) setError((e as Error).message)
    }
  }, [path])
  useEffect(() => { void reload() }, [reload])
  return { data, error, reload, setData }
}
