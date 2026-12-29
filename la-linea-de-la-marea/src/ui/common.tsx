import { useEffect, useRef, type ButtonHTMLAttributes, type ReactNode } from 'react'
import { Icon } from './icons.tsx'

export const cx = (...c: (string | false | null | undefined)[]): string => c.filter(Boolean).join(' ')

export function Button({ icon, kind = 'normal', children, className, ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & { icon?: string; kind?: 'normal' | 'principal' | 'suave' | 'peligro' }) {
  return <button type="button" className={cx('boton', kind, className)} {...rest}>{icon && <Icon name={icon} />}{children}</button>
}

/** Diálogo nativo: el navegador se ocupa del foco, de Escape y de dejar inerte lo de detrás. */
export function Dialog({ title, onClose, children, wide, dismissable = true }: { title: string; onClose: () => void; children: ReactNode; wide?: boolean; dismissable?: boolean }) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const d = ref.current!, back = document.activeElement as HTMLElement | null
    if (!d.open) d.showModal()
    return () => { d.close(); back?.focus?.() }
  }, [])
  return (
    <dialog ref={ref} className={cx('dialogo', wide && 'ancho')} aria-label={title}
      onCancel={e => { e.preventDefault(); if (dismissable) onClose() }}
      onKeyDown={e => e.stopPropagation()}
      onClick={e => { if (dismissable && e.target === ref.current) onClose() }}>
      <div className="dialogo-caja">
        <header><h2>{title}</h2>{dismissable && <button className="icono" onClick={onClose} aria-label="Cerrar"><Icon name="cerrar" /></button>}</header>
        {children}
      </div>
    </dialog>
  )
}

export function Meter({ value, max, ghost = 0, label }: { value: number; max: number; ghost?: number; label: string }) {
  const p = max ? Math.min(100, (value / max) * 100) : 0, g = max ? Math.min(100 - p, (ghost / max) * 100) : 0
  return <span className="medidor" role="img" aria-label={label}><i style={{ width: `${p}%` }} />{g > 0 && <i className="previsto" style={{ width: `${g}%` }} />}</span>
}
