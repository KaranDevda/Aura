import { useEffect, useState } from 'react'
import { Page } from '../components/Shell'
import { Badge, Button, Confirm, Facts, Field, LoadError, PageHeader, Panel, Skeleton, useToast } from '../components/ui'
import { api, useApi } from '../lib/api'
import { useWorkspace } from '../lib/workspace'

interface S { business: { name: string; description: string; is_demo: boolean }; timezone: string; access_protected: boolean; retention_days: number; max_session_minutes: number; max_turns_per_minute: number; allowed_origins: string[] }

export default function SettingsPage() {
  const { data, error, reload } = useApi<S>('/settings')
  const { data: services } = useApi<{ name: string; duration_min: number; price_inr: number }[]>('/services')
  const [biz, setBiz] = useState({ name: '', description: '' })
  const [clearing, setClearing] = useState(false)
  const [busy, setBusy] = useState(false)
  const toast = useToast()
  const { current, reload: reloadWorkspaces } = useWorkspace()
  useEffect(() => { if (data) setBiz({ name: data.business.name, description: data.business.description }) }, [data])
  if (error) return <Page><LoadError message={error} retry={reload} /></Page>
  if (!data) return <Page><Skeleton className="h-96" /></Page>
  const rows: [string, React.ReactNode][] = [
    ['Workspace access', data.access_protected ? <Badge tone="mint">Token required</Badge> : <Badge tone="amber">No token set</Badge>],
    ['Transcripts kept for', data.retention_days ? `${data.retention_days} days` : 'Forever'], ['Longest call', `${data.max_session_minutes} minutes`],
    ['Messages per minute', data.max_turns_per_minute], ['Time zone', data.timezone], ['Allowed origins', data.allowed_origins.join(', ')],
  ]
  return (
    <Page>
      <PageHeader title="Settings" description="Your business, the limits on calls, and what is stored." />
      <div className="grid items-start gap-5 lg:grid-cols-2">
        <Panel title={<>Business {data.business.is_demo && <Badge>Demo data</Badge>}</>}>
          <form className="space-y-4" onSubmit={async (e) => { e.preventDefault(); setBusy(true); try { await api('/settings/business', 'PUT', biz); await reload(); await reloadWorkspaces(); toast('Business saved') } catch (x) { toast((x as Error).message, true) } finally { setBusy(false) } }}>
            <Field label="Name">{(id) => <input id={id} className="input" required maxLength={120} value={biz.name} onChange={(e) => setBiz({ ...biz, name: e.target.value })} />}</Field>
            <Field label="Description">{(id) => <textarea id={id} rows={3} maxLength={1000} className="input" value={biz.description} onChange={(e) => setBiz({ ...biz, description: e.target.value })} />}</Field>
            <Button type="submit" variant="primary" busy={busy} disabled={biz.name === data.business.name && biz.description === data.business.description}>Save</Button>
          </form>
        </Panel>
        {current.kind === 'appointments' && <Panel title="Services" flush><ul className="divide-y">{services?.map((s) => <li key={s.name} className="flex justify-between gap-3 px-6 py-3"><span className="font-medium">{s.name}</span><span className="text-soft">{s.duration_min} min, ₹{s.price_inr.toLocaleString('en-IN')}</span></li>)}</ul></Panel>}
        <Panel title="Limits and access"><Facts rows={rows} /><p className="mt-4 text-[12.5px] text-soft">Set in backend/.env. Restart the backend after a change.</p></Panel>
        <Panel title="Stored conversations"><p className="mb-5 text-soft">Removes every finished transcript, timing and recording in this workspace, including the samples. Bookings, orders and tickets stay.</p><Button variant="danger" onClick={() => setClearing(true)}>Delete all conversations</Button></Panel>
      </div>
      <Confirm open={clearing} onClose={() => setClearing(false)} title="Delete all conversations?" body="Analytics start again from zero. This cannot be undone." action="Delete all"
        onConfirm={async () => { try { const r = await api<{ deleted: number }>('/settings/conversations', 'DELETE'); toast(`${r.deleted} conversations deleted`) } catch (e) { toast((e as Error).message, true) } }} />
    </Page>
  )
}
