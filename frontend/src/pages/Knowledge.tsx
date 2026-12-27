import { Check, FileSpreadsheet, FileText, FileType, Loader2, MessageCircleQuestion, Pencil, Plus, Trash2, UploadCloud } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { Page } from '../components/Shell'
import { Badge, Button, cardClass, Confirm, cx, Drawer, Empty, Facts, Field, IconButton, IconTile, LoadError, Modal, Notice, PageHeader, Panel, SearchInput, Skeleton, useToast } from '../components/ui'
import { api, request, useApi } from '../lib/api'
import { when } from '../lib/format'
import type { Doc } from '../lib/types'
import { useWorkspace } from '../lib/workspace'

interface Hit { document_id: string; title: string; text: string; score: number }
interface Gap { question: string; count: number; conversation_id: string }

const LIMIT = 8 * 1024 * 1024
const kindOf = (name: string) => (/\.pdf$/i.test(name) ? { icon: FileType, tone: 'red', label: 'PDF' } : /\.csv$/i.test(name) ? { icon: FileSpreadsheet, tone: 'mint', label: 'CSV' } : { icon: FileText, tone: 'blue', label: 'Text' }) as { icon: typeof FileText; tone: 'red' | 'mint' | 'blue'; label: string }

export default function Knowledge() {
  const { data, error, reload } = useApi<Doc[]>('/knowledge')
  const gaps = useApi<Gap[]>('/knowledge/gaps')
  const [q, setQ] = useState('')
  const [hits, setHits] = useState<Hit[] | null>(null)
  const [edit, setEdit] = useState<{ id?: string; title: string; content: string } | null>(null)
  const [removing, setRemoving] = useState<Doc | null>(null)
  const [busy, setBusy] = useState(false)
  const [uploading, setUploading] = useState('')
  const [over, setOver] = useState(false)
  const [shown, setShown] = useState<Doc | null>(null)
  const [find, setFind] = useState('')
  const file = useRef<HTMLInputElement>(null)
  const toast = useToast()
  const { current } = useWorkspace()
  const [params, setParams] = useSearchParams()
  useEffect(() => { if (params.get('new')) { setEdit({ title: '', content: '' }); setParams({}, { replace: true }) } }, [params, setParams])

  useEffect(() => {
    if (q.trim().length < 2) return setHits(null)
    let live = true
    const t = setTimeout(() => api<Hit[]>(`/knowledge/search?q=${encodeURIComponent(q)}`).then((h) => live && setHits(h), (e) => toast(e.message, true)), 200)
    return () => { live = false; clearTimeout(t) }
  }, [q, toast])
  const refresh = () => Promise.all([reload(), gaps.reload()])
  const upload = async (f: File) => {
    if (f.size > LIMIT) return toast(`${f.name} is larger than 8 MB.`, true)
    if (!/\.(pdf|txt|md|csv)$/i.test(f.name)) return toast('Use a PDF, TXT, MD or CSV file.', true)
    setUploading(f.name)
    const body = new FormData()
    body.append('file', f)
    try { await request('/knowledge/upload', { method: 'POST', body }); await refresh(); toast(`${f.name} is searchable`) } catch (e) { toast((e as Error).message, true) } finally { setUploading('') }
  }
  const save = async () => {
    setBusy(true)
    try { await api(edit!.id ? `/knowledge/faq/${edit!.id}` : '/knowledge/faq', edit!.id ? 'PUT' : 'POST', { title: edit!.title, content: edit!.content }); setEdit(null); await refresh(); toast('FAQ saved') } catch (e) { toast((e as Error).message, true) } finally { setBusy(false) }
  }
  if (error) return <Page><LoadError message={error} retry={reload} /></Page>
  const faqs = data?.filter((d) => d.kind === 'faq') ?? []
  const shownFaqs = faqs.filter((d) => `${d.title} ${d.content}`.toLowerCase().includes(find.trim().toLowerCase()))
  const files = data?.filter((d) => d.kind !== 'faq') ?? []
  return (
    <Page>
      <PageHeader title="Knowledge base" description={`Agents answer business questions only from what is here.${current.is_demo ? ` The sample entries for ${current.name} are invented.` : ''}`}
        actions={<Button variant="primary" onClick={() => setEdit({ title: '', content: '' })}><Plus size={16} />Add FAQ</Button>} />

      <section className={cx(cardClass, 'mb-5 p-6')}>
        <h2 className="text-[16px] font-semibold">Check what an agent would find</h2>
        <SearchInput label="Search knowledge" className="mt-3 [&>input]:!h-12 [&>input]:!text-[15px]" placeholder="Ask the way a customer would" value={q} onChange={(e) => setQ(e.target.value)} />
        {hits && (hits.length ? <ul className="mt-4 space-y-2">{hits.map((h, i) => <li key={i} className="rounded-xl bg-sunk px-4 py-3"><p>{h.text}</p><p className="mt-1 text-[13px] text-soft">From “{h.title}”</p></li>)}</ul>
          : <div className="mt-4"><Notice action={<Button small onClick={() => setEdit({ title: q, content: '' })}><Plus size={14} />Add an answer</Button>}>Nothing matches. The agent would say it does not know.</Notice></div>)}
      </section>

      {!!gaps.data?.length && <Panel className="mb-5 overflow-hidden" title="Questions without an answer" note="Asked by callers, not found here." flush>
        <ul className="divide-y">{gaps.data.map((g) => <li key={g.question} className="flex flex-wrap items-center gap-3 px-6 py-3.5"><IconTile icon={MessageCircleQuestion} tone="amber" /><span className="min-w-0 flex-1 basis-48"><span className="block font-medium">“{g.question}”</span><Link to={`/conversations/${g.conversation_id}`} className="link text-[13px] text-soft">Asked {g.count === 1 ? 'once' : `${g.count} times`}</Link></span><Button small onClick={() => setEdit({ title: g.question, content: '' })}>Answer it</Button></li>)}</ul>
      </Panel>}

      {!data ? <Skeleton className="h-72" /> : <>
        <h2 className="mb-4 mt-10 text-[19px] font-semibold">Documents <span className="font-normal text-soft">{files.length}</span></h2>
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <button type="button" onClick={() => file.current?.click()} disabled={!!uploading} onDragOver={(e) => { e.preventDefault(); setOver(true) }} onDragLeave={() => setOver(false)} onDrop={(e) => { e.preventDefault(); setOver(false); const f = e.dataTransfer.files[0]; if (f) void upload(f) }}
            className={cx('grid min-h-[178px] place-items-center rounded-card border-2 border-dashed px-6 py-6 text-center transition-colors', over ? 'border-accent bg-accent-soft' : 'border-line-strong bg-white/50 hover:border-lilac hover:bg-accent-soft/50')}>
            <span><span className="mx-auto mb-3 grid size-12 place-items-center rounded-2xl bg-accent-soft text-action">{uploading ? <Loader2 size={21} className="animate-spin" /> : <UploadCloud size={21} strokeWidth={1.7} />}</span>
              <span className="block break-words font-semibold">{uploading ? `Reading ${uploading}` : 'Upload a file'}</span><span className="mt-0.5 block text-[13px] text-soft">{uploading ? 'Splitting it into passages' : 'Drop it here or choose one. PDF with selectable text, TXT, MD or CSV, up to 8 MB.'}</span></span>
          </button>
          <input ref={file} type="file" hidden accept=".pdf,.txt,.md,.csv" onChange={(e) => { const f = e.target.files?.[0]; if (f) void upload(f); e.target.value = '' }} />
          {files.map((d) => { const k = kindOf(d.title); return (
            <div key={d.id} className={cx(cardClass, 'relative flex flex-col p-5 transition-shadow hover:shadow-lift')}>
              <IconTile icon={k.icon} tone={k.tone} large />
              <button type="button" onClick={() => setShown(d)} className="mt-4 block w-full truncate text-left font-semibold after:absolute after:inset-0" title={d.title}>{d.title}</button>
              <p className="text-[13px] text-soft">{k.label}, {d.chunks} {d.chunks === 1 ? 'passage' : 'passages'}</p>
              <div className="mt-auto pt-4">{d.chunks ? <Badge tone="mint"><Check size={12} />Searchable</Badge> : <Badge tone="amber">No text found</Badge>}</div>
              <IconButton label={`Delete ${d.title}`} className="!absolute right-3 top-3 z-10" onClick={() => setRemoving(d)}><Trash2 size={15} /></IconButton>
            </div>) })}
        </div>

        <div className="mb-4 mt-10 flex flex-wrap items-center justify-between gap-3"><h2 className="text-[19px] font-semibold">FAQs <span className="font-normal text-soft">{faqs.length}</span></h2>{faqs.length > 4 && <SearchInput label="Filter FAQs" placeholder="Filter FAQs" className="w-full sm:w-64" value={find} onChange={(e) => setFind(e.target.value)} />}</div>
        <Panel flush className="overflow-hidden">
          {shownFaqs.length ? <ul className="divide-y">{shownFaqs.map((d) => <li key={d.id} className="group flex items-start gap-4 px-6 py-4">
            <div className="min-w-0 flex-1"><p className="font-semibold">{d.title}</p><p className="mt-0.5 max-w-[80ch] text-soft">{d.content}</p>{d.is_demo && <p className="mt-2"><Badge>Demo data</Badge></p>}</div>
            <div className="flex"><IconButton label={`Edit ${d.title}`} tip="Edit" onClick={() => setEdit({ id: d.id, title: d.title, content: d.content })}><Pencil size={15} /></IconButton><IconButton label={`Delete ${d.title}`} tip="Delete" onClick={() => setRemoving(d)}><Trash2 size={15} /></IconButton></div>
          </li>)}</ul> : <Empty icon={MessageCircleQuestion} title={faqs.length ? 'No FAQ matches' : 'No FAQs yet'}>{!faqs.length && 'Add the questions callers ask most.'}</Empty>}
        </Panel>
      </>}
      <Drawer open={!!shown} onClose={() => setShown(null)} title={shown?.title ?? ''}>
        {shown && <>
          <Facts rows={[['Status', shown.chunks ? <Badge tone="mint">Searchable</Badge> : <Badge tone="amber">No text found</Badge>], ['Type', kindOf(shown.title).label], ['Passages', shown.chunks], ['Characters', shown.characters.toLocaleString('en-IN')], ['Added', when(shown.created_at)]]} />
          <h3 className="mb-2 mt-7 text-[14px] font-semibold">Text agents can search</h3>
          <p className="whitespace-pre-wrap break-words rounded-xl bg-sunk p-4 text-[13.5px] leading-relaxed">{shown.content || 'Only the passages are stored for this file.'}</p>
          {!!shown.content && shown.characters > shown.content.length && <p className="mt-2 text-[12.5px] text-soft">Showing the first {shown.content.length.toLocaleString()} of {shown.characters.toLocaleString()} characters. Agents search all of it.</p>}
          <Button variant="danger" className="mt-5" onClick={() => { setRemoving(shown); setShown(null) }}><Trash2 size={15} />Delete document</Button>
        </>}
      </Drawer>
      <Modal open={!!edit} onClose={() => setEdit(null)} title={edit?.id ? 'Edit FAQ' : 'Add FAQ'}>
        {edit && <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); void save() }}>
          <Field label="Question">{(id) => <input id={id} className="input" required minLength={3} maxLength={300} autoFocus value={edit.title} onChange={(e) => setEdit({ ...edit, title: e.target.value })} />}</Field>
          <Field label="Answer" hint="Write it the way it should be said aloud.">{(id) => <textarea id={id} rows={4} className="input" required maxLength={4000} value={edit.content} onChange={(e) => setEdit({ ...edit, content: e.target.value })} />}</Field>
          <div className="flex justify-end gap-2 pt-2"><Button onClick={() => setEdit(null)}>Cancel</Button><Button type="submit" variant="primary" busy={busy}>Save FAQ</Button></div>
        </form>}
      </Modal>
      <Confirm open={!!removing} onClose={() => setRemoving(null)} title="Delete this entry?" body={`Agents will stop using “${removing?.title}” right away.`} action="Delete"
        onConfirm={async () => { try { await api(`/knowledge/${removing!.id}`, 'DELETE'); await refresh() } catch (e) { toast((e as Error).message, true) } }} />
    </Page>
  )
}
