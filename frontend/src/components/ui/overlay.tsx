import { AnimatePresence, motion } from 'framer-motion'
import { X } from 'lucide-react'
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { Button } from './button'
import { cx } from './cx'

/** A native dialog: the browser keeps focus inside, closes it on Escape and makes the page behind inert. */
function useDialog(open: boolean, onClose: () => void) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const d = ref.current
    if (!open || !d || d.open) return
    if (d.showModal) d.showModal()
    else d.setAttribute('open', '')
    d.querySelector<HTMLElement>('[data-body] :is(input, textarea, select)')?.focus() // otherwise the close button gets it
  }, [open])
  return { ref, onCancel: (e: React.SyntheticEvent) => { e.preventDefault(); onClose() }, onClick: (e: React.MouseEvent) => { if (e.target === ref.current) onClose() } }
}
const SHEET = 'fixed inset-0 m-0 h-dvh max-h-none w-dvw max-w-none bg-transparent text-text backdrop:bg-[#2b2740]/25 backdrop:backdrop-blur-[3px]'
const CloseButton = ({ onClose }: { onClose: () => void }) => <button type="button" onClick={onClose} aria-label="Close" className="grid size-8 shrink-0 place-items-center rounded-control text-soft transition-colors hover:bg-sunk hover:text-text"><X size={17} /></button>

export function Modal({ open, onClose, title, description, children, wide, bare }: { open: boolean; onClose: () => void; title: string; description?: ReactNode; children: ReactNode; wide?: boolean; bare?: boolean }) {
  const dialog = useDialog(open, onClose)
  return (
    <AnimatePresence>
      {open && (
        <dialog {...dialog} aria-label={title} className={cx(SHEET, 'grid overflow-y-auto p-4', bare ? 'items-start justify-items-center pt-[12vh]' : 'place-items-center')}>
          <motion.div initial={{ opacity: 0, y: 14, scale: 0.985 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, y: 8, scale: 0.99 }} transition={{ duration: 0.2, ease: [0.2, 0, 0, 1] }}
            className={cx('w-full overflow-hidden rounded-[22px] border border-white bg-surface shadow-float', wide ? 'max-w-2xl' : 'max-w-[480px]')}>
            {!bare && <div className="flex items-start justify-between gap-4 px-6 pt-5">
              <div><h2 className="text-[19px] font-semibold tracking-[-0.02em]">{title}</h2>{description && <p className="mt-0.5 text-soft">{description}</p>}</div>
              <CloseButton onClose={onClose} />
            </div>}
            <div data-body className={bare ? '' : 'px-6 pb-6 pt-5'}>{children}</div>
          </motion.div>
        </dialog>
      )}
    </AnimatePresence>
  )
}

/** A panel that slides in from an edge: the menu on small screens, and details beside a list. */
export function Drawer({ open, onClose, title, side = 'right', children, bare }: { open: boolean; onClose: () => void; title: string; side?: 'left' | 'right'; children: ReactNode; bare?: boolean }) {
  const dialog = useDialog(open, onClose)
  const away = side === 'left' ? '-100%' : '100%'
  return (
    <AnimatePresence>
      {open && (
        <dialog {...dialog} aria-label={title} className={cx(SHEET, 'overflow-hidden')}>
          <motion.div initial={{ x: away }} animate={{ x: 0 }} exit={{ x: away }} transition={{ duration: 0.26, ease: [0.2, 0, 0, 1] }}
            className={cx('absolute inset-y-0 flex flex-col bg-surface shadow-float', side === 'left' ? 'left-0 w-[276px]' : 'right-0 w-[min(460px,100vw)]')}>
            {!bare && <div className="flex items-start justify-between gap-4 px-6 pb-4 pt-5"><h2 className="text-[19px] font-semibold leading-snug tracking-[-0.02em]">{title}</h2><CloseButton onClose={onClose} /></div>}
            <div data-body className={cx('min-h-0 flex-1 overflow-y-auto', bare ? 'flex flex-col' : 'px-6 pb-6')}>{children}</div>
          </motion.div>
        </dialog>
      )}
    </AnimatePresence>
  )
}

export function Confirm({ open, onClose, onConfirm, title, body, action }: { open: boolean; onClose: () => void; onConfirm: () => Promise<unknown> | void; title: string; body: string; action: string }) {
  const [busy, setBusy] = useState(false)
  return (
    <Modal open={open} onClose={onClose} title={title}>
      <p className="text-soft">{body}</p>
      <div className="mt-6 flex justify-end gap-2">
        <Button onClick={onClose}>Keep it</Button>
        <Button variant="danger" busy={busy} onClick={async () => { setBusy(true); try { await onConfirm() } finally { setBusy(false); onClose() } }}>{action}</Button>
      </div>
    </Modal>
  )
}

/** Drawn on the body, so no scrolling parent can cut it off. Appears on hover and on keyboard focus. */
export function Tooltip({ text, side = 'bottom', off, children, className }: { text: ReactNode; side?: 'bottom' | 'right' | 'top'; off?: boolean; children: ReactNode; className?: string }) {
  const box = useRef<HTMLSpanElement>(null)
  const [at, setAt] = useState<{ x: number; y: number } | null>(null)
  const show = useCallback(() => {
    const r = box.current?.firstElementChild?.getBoundingClientRect()
    if (!r || off) return
    setAt(side === 'right' ? { x: r.right + 10, y: r.top + r.height / 2 } : { x: Math.min(innerWidth - 70, Math.max(70, r.left + r.width / 2)), y: side === 'top' ? r.top - 8 : r.bottom + 8 })
  }, [side, off])
  const hide = () => setAt(null)
  return (
    <span ref={box} className={cx('inline-flex', className)} onMouseEnter={show} onMouseLeave={hide} onMouseDown={hide} onBlur={hide} onFocus={(e) => { if (e.target.matches(':focus-visible')) show() }}>
      {children}
      {at && createPortal(
        <span role="tooltip" style={{ left: at.x, top: at.y }} className={cx('pointer-events-none fixed z-[70] max-w-60 rounded-lg bg-text px-2.5 py-1.5 text-[12px] font-medium leading-snug text-white shadow-lift', side === 'right' ? '-translate-y-1/2' : side === 'top' ? '-translate-x-1/2 -translate-y-full' : '-translate-x-1/2')}>{text}</span>, document.body)}
    </span>
  )
}

/** A small panel under its trigger. Closes on Escape, on an outside click and after a choice. */
export function Popover({ label, trigger, children, className, buttonClassName, align = 'left', up }: { label: string; trigger: (open: boolean) => ReactNode; children: (close: () => void) => ReactNode; className?: string; buttonClassName?: string; align?: 'left' | 'right'; up?: boolean }) {
  const [open, setOpen] = useState(false)
  const box = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!open) return
    const click = (e: MouseEvent) => { if (!box.current?.contains(e.target as Element)) setOpen(false) }
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') { setOpen(false); box.current?.querySelector('button')?.focus() } }
    document.addEventListener('mousedown', click); document.addEventListener('keydown', key)
    return () => { document.removeEventListener('mousedown', click); document.removeEventListener('keydown', key) }
  }, [open])
  return (
    <div ref={box} className="relative">
      <button type="button" aria-label={label} aria-expanded={open} onClick={() => setOpen(!open)} className={buttonClassName ?? 'block w-full text-left'}>{trigger(open)}</button>
      <AnimatePresence>
        {open && <motion.div initial={{ opacity: 0, y: up ? 6 : -6, scale: 0.98 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, y: up ? 4 : -4 }} transition={{ duration: 0.15, ease: [0.2, 0, 0, 1] }}
          className={cx('absolute z-50 rounded-2xl border bg-surface shadow-float', up ? 'bottom-full mb-2' : 'top-full mt-2', align === 'right' ? 'right-0' : 'left-0', className)}>{children(() => setOpen(false))}</motion.div>}
      </AnimatePresence>
    </div>
  )
}

export function MenuItem({ icon, children, onClick, danger, disabled }: { icon?: ReactNode; children: ReactNode; onClick: () => void; danger?: boolean; disabled?: boolean }) {
  return <button type="button" disabled={disabled} onClick={onClick} className={cx('flex w-full items-center gap-2.5 rounded-control px-3 py-2 text-left text-[13.5px] transition-colors disabled:text-fine', danger ? 'text-danger-ink hover:bg-danger/60' : 'hover:bg-sunk')}>{icon}{children}</button>
}
