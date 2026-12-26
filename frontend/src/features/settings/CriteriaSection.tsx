import { RotateCcw } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { useMetricCards, useProject } from '@/api/queries'
import type { CriteriaCard } from '@/api/types'
import { t, tn } from '@/i18n'
import { Button, Check, ErrorBox, Input, Loading, toast } from '@/ui'
import { parseNumber, sameOverrides, showNumber, withValue, type Overrides, type Value } from './criteria'
import { fieldErrors, useSaveSettings } from './useSettings'

const show = (v: Value) => (typeof v === 'boolean' ? t(v ? 'comun.si' : 'comun.no') : typeof v === 'number' ? showNumber(v) : v)

export function CriteriaSection() {
  const cards = useMetricCards()
  const { project } = useProject()
  const saved = useMemo<Overrides>(() => project?.settings.criteria ?? {}, [project])
  const [draft, setDraft] = useState<Overrides>(saved)
  const [q, setQ] = useState('')
  useEffect(() => setDraft(saved), [saved])
  const save = useSaveSettings(() => toast(t('biblioteca.criterios_guardados')))
  if (cards.isPending || !project) return <Loading height={300} />
  if (cards.isError) return <ErrorBox error={cards.error} onRetry={() => void cards.refetch()} />

  const problem = (key: string) => fieldErrors(save.error).find((x) => x.campo === key)?.motivo
  const text = q.trim().toLocaleLowerCase()
  const visible = cards.data.criteria.filter((c) => !text || `${c.label} ${c.description}`.toLocaleLowerCase().includes(text))
  const groups = [...new Set(visible.map((c) => c.group))].map((g) => [g, visible.filter((c) => c.group === g)] as const)
  const dirty = !sameOverrides(draft, saved)
  const changed = cards.data.criteria.filter((c) => c.key in draft).length
  return (
    <div className="col">
      <p className="muted small">{t('biblioteca.criterios_texto')}</p>
      <div className="row wrap between">
        <Input type="search" className="aj-search" aria-label={t('biblioteca.criterios_buscar')} placeholder={t('biblioteca.criterios_buscar')} value={q} onChange={(e) => setQ(e.target.value)} />
        <span className="row"><span className="small muted">{tn('biblioteca.criterios_cambiados', changed)}</span>
          {changed > 0 && <Button size="sm" icon={<RotateCcw size={14} />} onClick={() => setDraft({})}>{t('biblioteca.criterios_restaurar_todo')}</Button>}</span>
      </div>
      {visible.length === 0 && <p className="muted">{t('biblioteca.criterios_ninguno')}</p>}
      {groups.map(([group, list], i) => (
        <details key={group} className="aj-group" open={i === 0 || !!text || list.some((c) => problem(c.key)) || undefined}>
          <summary><strong>{group}</strong><span className="small muted">{tn('biblioteca.criterios_n', list.length)}{list.some((c) => c.key in draft) && ` · ${t('biblioteca.criterios_con_cambios')}`}</span></summary>
          {list.map((c) => <CriteriaRow key={c.key} card={c} value={(draft[c.key] as Value | undefined) ?? c.default} changed={c.key in draft} problem={problem(c.key)} onChange={(v) => setDraft((d) => withValue(d, c, v))} />)}
        </details>
      ))}
      {dirty && (
        <div className="aj-save" role="status">
          <span className="grow small">{t('biblioteca.criterios_sin_guardar')}</span>
          <Button onClick={() => { setDraft(saved); save.reset() }}>{t('biblioteca.descartar')}</Button>
          <Button variant="primary" busy={save.isPending} onClick={() => save.mutate({ criteria: draft })}>{t('biblioteca.criterios_guardar')}</Button>
        </div>
      )}
    </div>
  )
}

function CriteriaRow({ card: c, value, changed, problem, onChange }: { card: CriteriaCard; value: Value; changed: boolean; problem?: string; onChange: (v: Value) => void }) {
  const shown = typeof value === 'number' ? showNumber(value) : String(value)
  const [text, setText] = useState(shown)
  useEffect(() => setText(shown), [shown])
  const bad = typeof c.default === 'number' && parseNumber(text) === null
  const id = `criterio-${c.key}`
  return (
    <div className="aj-criterion">
      <div className="grow">
        <label htmlFor={id}>{c.label}</label>
        <p className="small muted" id={`${id}-d`}>{c.description}</p>
        {(problem || bad) && <p className="small aj-error" role="alert">{problem ?? t('biblioteca.numero_mal')}</p>}
      </div>
      <div className="aj-value">
        {typeof c.default === 'boolean' ? <Check id={id} label={t(value ? 'comun.si' : 'comun.no')} checked={!!value} aria-describedby={`${id}-d`} onChange={(e) => onChange(e.target.checked)} /> : (
          <span className="row"><Input id={id} className="num" inputMode="decimal" value={text} aria-invalid={bad || !!problem || undefined} aria-describedby={`${id}-d`}
            onChange={(e) => { setText(e.target.value); const n = typeof c.default === 'number' ? parseNumber(e.target.value) : e.target.value; if (n !== null) onChange(n) }} />
            <span className="small muted">{c.unit}</span></span>
        )}
        <span className="xs muted">{changed ? <button type="button" className="aj-link" onClick={() => onChange(c.default)}>{t('biblioteca.criterio_volver', { valor: show(c.default) })}</button> : t('biblioteca.criterio_fabrica')}</span>
      </div>
    </div>
  )
}
