import { createContext, useContext, useEffect, useState, type ReactNode } from 'react'
import { useNavigate } from 'react-router-dom'
import { LoadError, Skeleton } from '../components/ui'
import { setWorkspaceId, useApi, workspaceId } from './api'
import type { Workspace } from './types'

const Context = createContext<{ current: Workspace; all: Workspace[]; choose: (id: string) => void; reload: () => Promise<void> } | null>(null)
export const useWorkspace = () => useContext(Context)!

/** Finds the workspace before any page loads its data. Changing it remounts the app, so nothing from the old one stays on screen. */
export function WorkspaceProvider({ children }: { children: ReactNode }) {
  const { data, error, reload } = useApi<Workspace[]>('/workspaces')
  const [id, setId] = useState(workspaceId)
  const navigate = useNavigate()
  useEffect(() => { document.title = 'AURA Voice Studio' }, [])
  if (error) return <div className="mx-auto max-w-xl px-4 py-24"><LoadError message={error} retry={reload} /></div>
  if (!data?.length) return <div className="p-8"><Skeleton className="h-64" /></div>
  const current = data.find((w) => w.id === id) ?? data[0]
  if (workspaceId() !== current.id) setWorkspaceId(current.id)
  return (
    <Context.Provider key={current.id} value={{ current, all: data, reload, choose: (next) => { setWorkspaceId(next); setId(next); navigate('/') } }}>{children}</Context.Provider>
  )
}
