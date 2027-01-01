import { useEffect, useId, useRef, useState } from 'react'
import { t } from '@/i18n'
import { cx } from '@/ui'
import { matching, type Known } from './names'

/**
 * Nombre que propone lo que ya hay. Elegir de la lista da su ficha (`onPick`); escribir solo da un texto (`onText`), aunque coincida:
 * quien lo recibe pregunta. `eager`: también se da por escrito al salir del campo.
 */
export function NameBox({ value, known, onPick, onText, onType, eager, id, label, placeholder, className, ref }: {
  value: string; known: Known[]; onPick: (k: Known) => void; onText: (text: string) => void; onType?: (text: string) => void; eager?: boolean
  id?: string; label?: string; placeholder?: string; className?: string; ref?: React.Ref<HTMLInputElement>
}) {
  const [text, setText] = useState(value)
  const [open, setOpen] = useState(false)
  const [at, setAt] = useState(-1)
  const listId = useId()
  const given = useRef<string | null>(null)      // lo ya dado con Intro no se vuelve a dar al salir: el diálogo que pregunta también quita el foco
  useEffect(() => setText(value), [value])
  const options = open ? matching(text === value ? '' : text, known) : []
  const type = (x: string) => { given.current = null; setText(x); onType?.(x) }
  const give = () => { given.current = text; onText(text.trim()) }
  const close = () => { setOpen(false); setAt(-1) }
  const pick = (k: Known) => { if (k.blocked) return; close(); type(k.name); onPick(k) }
  const move = (d: 1 | -1) => { setOpen(true); setAt((i) => { const n = options.length; return n ? (i + d + n + (i < 0 && d < 0 ? 1 : 0)) % n : -1 }) }
  return (
    <span className={cx('cfg-combo', className)}>
      <input ref={ref} className="input" id={id} role="combobox" aria-label={label} aria-expanded={options.length > 0} aria-controls={listId} aria-autocomplete="list" aria-activedescendant={at >= 0 ? `${listId}-${at}` : undefined}
        autoComplete="off" value={text} placeholder={placeholder} onFocus={() => setOpen(true)} onChange={(e) => { type(e.target.value); setOpen(true); setAt(-1) }}
        onBlur={() => { close(); if (eager && text !== given.current && text.trim() !== value) give() }}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); move(e.key === 'ArrowDown' ? 1 : -1) }
          else if (e.key === 'Enter') { e.preventDefault(); if (options[at]) pick(options[at]); else { close(); if (!eager || text.trim() !== value) give() } }
          else if (e.key === 'Escape' && (open || text !== value)) { e.stopPropagation(); close(); type(value) }
        }} />
      <ul id={listId} role="listbox" aria-label={t('preparar.ya_existen')} hidden={!options.length}>
        {options.map((k, i) => (
          <li key={k.id} id={`${listId}-${i}`} role="option" aria-selected={i === at} aria-disabled={!!k.blocked || undefined} onPointerDown={(e) => e.preventDefault()} onClick={() => pick(k)}>
            <span>{k.name}</span><span className="xs muted">{k.blocked ?? k.detail}</span>
          </li>
        ))}
      </ul>
    </span>
  )
}
