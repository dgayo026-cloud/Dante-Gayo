/** Un atributo de la taxonomía, según su tipo. `null` = sin rellenar, distinto de «No se ve». */
import { Plus, X } from 'lucide-react'
import { useState } from 'react'
import type { AttrDef } from '@/api/types'
import { t } from '@/i18n'
import { Button, cx, Input } from '@/ui'

export function Choice<V extends string | boolean>({ value, options, onChange, label, keys }: {
  value: V | null; options: { value: V; label: string }[]; onChange: (v: V | null) => void; label: string; keys?: (string | undefined)[]
}) {
  return (
    <div className="ed-choice" role="group" aria-label={label}>
      {options.map((o, i) => (
        // Pulsar la opción marcada la quita: volver a «sin rellenar» tiene que ser posible.
        <button key={String(o.value)} type="button" className={cx(o.value === value && 'on')} aria-pressed={o.value === value} onClick={() => onChange(o.value === value ? null : o.value)}>
          {keys?.[i] && <kbd className="kbd">{keys[i]}</kbd>}{o.label}
        </button>
      ))}
    </div>
  )
}

export function ListInput({ items, onChange, label, placeholder }: { items: string[]; onChange: (v: string[]) => void; label: string; placeholder?: string }) {
  const [text, setText] = useState('')
  const add = () => { const v = text.trim(); if (v && !items.includes(v)) onChange([...items, v]); setText('') }
  return (
    <div className="ed-list">
      {items.map((x) => <span key={x} className="chip">{x}<button type="button" aria-label={t('editor.quitar_x', { x })} onClick={() => onChange(items.filter((y) => y !== x))}><X size={13} aria-hidden /></button></span>)}
      <span className="row"><Input value={text} aria-label={label} placeholder={placeholder ?? t('editor.escribe_y_anade')} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); add() } }} />
        <Button size="sm" aria-label={t('comun.anadir')} icon={<Plus size={15} />} disabled={!text.trim()} onClick={add} /></span>
    </div>
  )
}

/** Texto que se guarda al salir o con Intro, no con cada letra. */
export function DraftText({ value, onSave, label, area, id, placeholder }: { value: string; onSave: (v: string) => void; label: string; area?: boolean; id?: string; placeholder?: string }) {
  const [draft, setDraft] = useState<string | null>(null)
  const save = () => { if (draft !== null && draft !== value) onSave(draft); setDraft(null) }
  const common = { id, className: 'input', 'aria-label': label, placeholder, value: draft ?? value, onBlur: save }
  return area
    ? <textarea {...common} rows={2} onChange={(e) => setDraft(e.target.value)} />
    : <input {...common} onChange={(e) => setDraft(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); if (e.key === 'Escape') { setDraft(null); e.currentTarget.blur() } }} />
}

export function AttrInput({ def, value, derived, onChange, keys }: { def: AttrDef; value: unknown; derived?: boolean | string | null; onChange: (v: unknown) => void; keys?: (string | undefined)[] }) {
  switch (def.type) {
    case 'enum':
      return <Choice label={def.label} keys={keys} value={(value as string | undefined) ?? null} options={(def.options ?? []).map((o) => ({ value: o.id, label: o.label }))} onChange={onChange} />
    case 'bool':
      return (
        <div className="col" style={{ gap: 4 }}>
          <Choice label={def.label} keys={keys} value={(value as boolean | undefined) ?? null} options={[{ value: true, label: t('comun.si') }, { value: false, label: t('comun.no') }]} onChange={onChange} />
          {def.derivable && (value ?? null) === null && <span className="xs muted">{typeof derived === 'boolean' ? t('editor.calculado', { v: t(derived ? 'comun.si' : 'comun.no') }) : t('editor.calculado_sin_posicion')}</span>}
        </div>
      )
    case 'list': return <ListInput label={def.label} items={(value as string[] | undefined) ?? []} onChange={(v) => onChange(v.length ? v : null)} />
    case 'number': return <DraftText label={def.label} value={value === undefined || value === null ? '' : String(value)} onSave={(v) => { const n = Number(v.replace(',', '.')); if (v.trim() === '') onChange(null); else if (Number.isFinite(n)) onChange(n) }} />
    default: return <DraftText label={def.label} value={(value as string | undefined) ?? ''} onSave={(v) => onChange(v.trim() || null)} />
  }
}
