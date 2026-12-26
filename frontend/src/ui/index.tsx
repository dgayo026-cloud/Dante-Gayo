/** Piezas comunes. Clases en theme.css. Si necesitas una nueva y la usa más de una pantalla, añádela aquí. */
import { AlertTriangle, CheckCircle2, CircleDashed, Info, Loader2, X, XCircle } from 'lucide-react'
import { useEffect, useId, useRef, type ButtonHTMLAttributes, type InputHTMLAttributes, type ReactNode, type SelectHTMLAttributes, type TextareaHTMLAttributes } from 'react'
import { create } from 'zustand'
import { ApiError } from '@/api/client'
import { t } from '@/i18n'

const cx = (...c: (string | false | null | undefined)[]) => c.filter(Boolean).join(' ')
export { cx }

type BtnProps = ButtonHTMLAttributes<HTMLButtonElement> & { variant?: 'primary' | 'ghost' | 'danger'; size?: 'sm'; icon?: ReactNode; busy?: boolean; pressed?: boolean }
/** Sin `children`, es un botón de icono y necesita `aria-label` (que también se usa como título). */
export function Button({ variant, size, icon, busy, pressed, className, children, disabled, ...rest }: BtnProps) {
  return (
    <button type="button" title={children ? undefined : rest['aria-label']} {...rest} aria-pressed={pressed} aria-busy={busy || undefined}
      disabled={disabled || busy} className={cx('btn', variant, size, !children && 'icon', className)}>
      {busy ? <Loader2 size={16} className="spin" aria-hidden /> : icon}{children}
    </button>
  )
}

export function Field({ label, hint, error, children }: { label: string; hint?: ReactNode; error?: string | null; children: (p: { id: string; 'aria-describedby'?: string; 'aria-invalid'?: boolean }) => ReactNode }) {
  const id = useId()
  const desc = hint || error ? `${id}-d` : undefined
  return (
    <div className="field">
      <label className="label" htmlFor={id}>{label}</label>
      {children({ id, 'aria-describedby': desc, 'aria-invalid': error ? true : undefined })}
      {error ? <span id={desc} className="error" role="alert">{error}</span> : hint ? <span id={desc} className="hint">{hint}</span> : null}
    </div>
  )
}
export const Input = (p: InputHTMLAttributes<HTMLInputElement>) => <input {...p} className={cx('input', p.className)} />
export const Textarea = (p: TextareaHTMLAttributes<HTMLTextAreaElement>) => <textarea {...p} className={cx('input', p.className)} />
export const Select = (p: SelectHTMLAttributes<HTMLSelectElement>) => <select {...p} className={cx('input', p.className)} />
export function Check({ label, ...p }: InputHTMLAttributes<HTMLInputElement> & { label: ReactNode }) {
  return <label className="check"><input type="checkbox" {...p} />{label}</label>
}
export function Segmented<V extends string>({ value, options, onChange, label }: { value: V; options: { value: V; label: ReactNode; title?: string }[]; onChange: (v: V) => void; label: string }) {
  return (
    <div className="seg" role="group" aria-label={label}>
      {options.map((o) => <button key={o.value} type="button" title={o.title} aria-pressed={o.value === value} onClick={() => onChange(o.value)}>{o.label}</button>)}
    </div>
  )
}

export type Tone = 'good' | 'warn' | 'bad' | 'info' | 'idle' | 'busy'
const ICONS = { good: CheckCircle2, warn: AlertTriangle, bad: XCircle, info: Info, idle: CircleDashed, busy: Loader2 }
/** Estado: siempre icono + texto, nunca solo color. */
export function Status({ tone, children, title }: { tone: Tone; children: ReactNode; title?: string }) {
  const I = ICONS[tone]
  return <span className={cx('status', tone === 'busy' ? 'info' : tone)} title={title}><I size={15} aria-hidden className={tone === 'busy' ? 'spin' : undefined} />{children}</span>
}
export function Notice({ tone = 'info', children, action }: { tone?: 'info' | 'warn' | 'bad'; children: ReactNode; action?: ReactNode }) {
  const I = ICONS[tone]
  return <div className={cx('notice', tone)} role={tone === 'bad' ? 'alert' : 'note'}><I size={16} aria-hidden /><div className="grow">{children}</div>{action}</div>
}
export const Kbd = ({ children }: { children: ReactNode }) => <kbd className="kbd">{children}</kbd>
export const Chip = ({ children, outline, title }: { children: ReactNode; outline?: boolean; title?: string }) => <span className={cx('chip', outline && 'outline')} title={title}>{children}</span>
export function Progress({ value, label }: { value: number; label: string }) {
  const pct = Math.round(value * 100)
  return <div className="progress" role="progressbar" aria-label={label} aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}><i style={{ width: `${pct}%` }} /></div>
}
export function Empty({ title, children, action }: { title: string; children?: ReactNode; action?: ReactNode }) {
  return <div className="empty"><h3>{title}</h3>{children && <div>{children}</div>}{action}</div>
}
export function Loading({ label = t('comun.cargando'), height = 120 }: { label?: string; height?: number }) {
  return <div className="skeleton row" style={{ height, justifyContent: 'center' }} role="status"><Loader2 size={18} className="spin" aria-hidden /><span className="muted small">{label}</span></div>
}
export const errorText = (e: unknown) => (e instanceof ApiError || e instanceof Error ? e.message : t('comun.error_desconocido'))
export function ErrorBox({ error, onRetry }: { error: unknown; onRetry?: () => void }) {
  return <Notice tone="bad" action={onRetry && <Button size="sm" onClick={onRetry}>{t('comun.reintentar')}</Button>}>{errorText(error)}</Notice>
}

const FIRST_FIELD = '.body :is(input:not([type="hidden"], [type="file"]), textarea, select):not(:disabled)'
export function Modal({ open, title, onClose, children, footer, wide }: { open: boolean; title: string; onClose: () => void; children: ReactNode; footer?: ReactNode; wide?: boolean }) {
  const ref = useRef<HTMLDialogElement>(null)
  // Tocar el fondo cierra, pero solo si el gesto empezó en él. Al abrir con el dedo, el navegador manda el «click» del toque al
  // diálogo recién puesto; y quien selecciona un texto puede soltar fuera.
  const fromBackdrop = useRef(false)
  useEffect(() => {
    const d = ref.current
    if (!d || !open) return
    fromBackdrop.current = false
    const before = document.activeElement
    if (!d.open) d.showModal?.()
    // Sin esto el diálogo enfoca «Cerrar»: Intro lo cierra y lo que se teclea se pierde. El `autoFocus` de React no sirve,
    // porque actúa antes de abrir. Un diálogo sin campos conserva el foco que pone el navegador.
    const field = d.querySelector<HTMLElement>('[autofocus]') ?? d.querySelector<HTMLElement>(FIRST_FIELD)
    field?.focus()
    return () => {
      d.close?.()
      if (before instanceof HTMLElement && before.isConnected && (!document.activeElement || document.activeElement === document.body)) before.focus()
    }
  }, [open])
  if (!open) return null
  return (
    <dialog ref={ref} className={cx('modal', wide && 'wide')} aria-label={title} onCancel={(e) => { e.preventDefault(); onClose() }}
      onPointerDown={(e) => { fromBackdrop.current = e.target === ref.current }} onClick={(e) => { if (e.target === ref.current && fromBackdrop.current) onClose() }}>
      <header><h3>{title}</h3><Button variant="ghost" aria-label={t('comun.cerrar')} icon={<X size={18} />} onClick={onClose} /></header>
      <div className="body">{children}</div>
      {footer && <footer>{footer}</footer>}
    </dialog>
  )
}

// ── Avisos ──
interface Toast { id: number; text: string; tone: Tone; action?: { label: string; run: () => void }; scope?: string }
const useToasts = create<{ items: Toast[] }>(() => ({ items: [] }))
let seq = 0
/** `scope` agrupa los avisos cuyo botón deja de valer a la vez: `expireActions` se los quita. */
export function toast(text: string, opts: { tone?: Tone; action?: Toast['action']; ms?: number; scope?: string } = {}) {
  const id = ++seq
  useToasts.setState((s) => ({ items: [...s.items.slice(-3), { id, text, tone: opts.tone ?? 'good', action: opts.action, scope: opts.scope }] }))
  setTimeout(() => useToasts.setState((s) => ({ items: s.items.filter((x) => x.id !== id) })), opts.ms ?? (opts.action ? 7000 : 3500))
}
export const expireActions = (scope: string) => useToasts.setState((s) => ({ items: s.items.map((x) => (x.scope === scope ? { ...x, action: undefined } : x)) }))
export const toastError = (e: unknown) => toast(errorText(e), { tone: 'bad', ms: 6000 })
export function Toasts() {
  const items = useToasts((s) => s.items)
  return <div className="toasts" role="status" aria-live="polite">{items.map((x) => <div key={x.id} className="toast"><Status tone={x.tone}>{x.text}</Status>{x.action && <Button size="sm" onClick={x.action.run}>{x.action.label}</Button>}</div>)}</div>
}
