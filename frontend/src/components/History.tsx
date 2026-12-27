import { useState } from 'react'
import { api, useApi } from '../lib/api'
import { when, words } from '../lib/format'
import type { VersionRow } from '../lib/types'
import { Badge, Button, LoadError, Modal, Skeleton, useToast } from './ui'

/** Every saved version of an agent or workflow. Restoring makes a new version, so nothing is lost. */
export function History({ kind, id, version, open, onClose, onRestored }: { kind: 'agents' | 'workflows'; id: string; version: number; open: boolean; onClose: () => void; onRestored: () => Promise<unknown> | void }) {
  const { data, error, reload } = useApi<VersionRow[]>(open ? `/${kind}/${id}/versions?v=${version}` : null)
  const [busy, setBusy] = useState(0)
  const toast = useToast()
  const restore = async (v: number) => {
    setBusy(v)
    try { await api(`/${kind}/${id}/versions/${v}/restore`, 'POST'); await onRestored(); toast(`Version ${v} is back`); onClose() } catch (e) { toast((e as Error).message, true) } finally { setBusy(0) }
  }
  return (
    <Modal open={open} onClose={onClose} title="Version history" description="Restoring makes a new version, so nothing is lost." wide>
      {error ? <LoadError message={error} retry={reload} /> : !data ? <Skeleton className="h-40" /> : (
        <ul className="-mx-6 -mb-6 max-h-[56vh] divide-y overflow-y-auto border-t">
          {data.map((v) => (
            <li key={v.version} className="flex items-center gap-4 px-6 py-3.5">
              <span className="grid size-9 place-items-center rounded-[11px] bg-sunk text-[13px] font-semibold tabular-nums text-soft">{v.version}</span>
              <span className="min-w-0 flex-1"><span className="block font-medium">{v.changed.length ? `Changed ${v.changed.map((c) => words(c).toLowerCase()).join(', ')}` : 'First version'}</span><span className="block text-[13px] text-soft">{when(v.created_at)}</span></span>
              {v.version === version ? <Badge tone="mint">Current</Badge> : <Button small busy={busy === v.version} onClick={() => restore(v.version)}>Restore</Button>}
            </li>
          ))}
        </ul>
      )}
    </Modal>
  )
}
