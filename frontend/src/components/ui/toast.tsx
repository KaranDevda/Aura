import { AnimatePresence, motion } from 'framer-motion'
import { AlertTriangle, Check } from 'lucide-react'
import { createContext, useCallback, useContext, useRef, useState, type ReactNode } from 'react'
import { cx } from './cx'

const ToastContext = createContext<(message: string, error?: boolean) => void>(() => {})
export const useToast = () => useContext(ToastContext)

export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<{ id: number; message: string; error?: boolean }[]>([])
  const next = useRef(0)
  const push = useCallback((message: string, error?: boolean) => {
    const id = next.current++
    setItems((x) => [...x.filter((i) => i.message !== message), { id, message, error }].slice(-4)) // the same message again replaces the old one
    setTimeout(() => setItems((x) => x.filter((i) => i.id !== id)), error ? 7000 : 3200)
  }, [])
  return (
    <ToastContext.Provider value={push}>
      {children}
      <div aria-live="polite" className="pointer-events-none fixed bottom-5 right-5 z-[60] flex w-[min(380px,calc(100vw-40px))] flex-col items-end gap-2.5">
        <AnimatePresence>
          {items.map((t) => (
            <motion.div key={t.id} layout initial={{ opacity: 0, y: 14, scale: 0.96 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, scale: 0.97 }} transition={{ duration: 0.2, ease: [0.2, 0, 0, 1] }}
              className="flex items-center gap-3 rounded-2xl border bg-surface py-2.5 pl-2.5 pr-4 text-[13.5px] font-medium shadow-float">
              <span className={cx('grid size-7 shrink-0 place-items-center rounded-full', t.error ? 'bg-danger text-danger-ink' : 'bg-mint text-mint-ink')}>{t.error ? <AlertTriangle size={14} /> : <Check size={15} />}</span>
              {t.message}
            </motion.div>
          ))}
        </AnimatePresence>
      </div>
    </ToastContext.Provider>
  )
}
