/** De las jugadas de la temporada a una colección real, que se abre en Clips para ordenarla, comentarla y montarla. */
import { useState } from 'react'
import { useNavigate } from 'react-router'
import { api } from '@/api/client'
import { useAction } from '@/api/queries'
import type { MetricValue } from '@/api/types'
import { refreshClips } from '@/features/clips/useClips'
import { fmtNumber, t, tn } from '@/i18n'
import { Button, Check, Field, Input, Modal, Notice } from '@/ui'
import { tableMetrics } from './metrics'

/** Tope de `clipsFromEvents`. */
const MAX = 2000

export function SeasonCollection({ totals, preset, name: suggested, onClose }: { totals: MetricValue[]; preset: string | null; name: string; onClose: () => void }) {
  const go = useNavigate()
  const opened = totals.find((m) => m.id === preset), actions = [...new Set([...(opened ? [opened] : []), ...tableMetrics(totals)])].filter((m) => m.event_ids.length)
  const [chosen, setChosen] = useState<string[]>(opened ? [opened.id] : [])
  const [typed, setTyped] = useState<string | null>(null), [merge, setMerge] = useState(true)
  const picked = actions.filter((m) => chosen.includes(m.id)), ids = [...new Set(picked.flatMap((m) => m.event_ids))]
  // Hasta que se escribe uno, el nombre va con lo elegido.
  const name = typed ?? [picked.map((m) => m.name).join(', '), suggested].filter(Boolean).join(' · ').slice(0, 200)
  const create = useAction(() => api.clipsFromEvents({ event_ids: ids, merge_overlaps: merge, collection_name: name.trim() }), {
    onSuccess: (r) => { refreshClips(); onClose(); if (r.collection_id) void go(`/clips/${r.collection_id}`) },
  })
  return (
    <Modal open title={t('temporada.coleccion_titulo')} onClose={onClose}
      footer={<><Button onClick={onClose}>{t('comun.cancelar')}</Button><Button variant="primary" busy={create.isPending} disabled={!ids.length || ids.length > MAX || !name.trim()} onClick={() => create.mutate()}>{ids.length ? tn('temporada.coleccion_guardar', ids.length) : t('temporada.coleccion_nada')}</Button></>}>
      <p className="small muted">{t('temporada.coleccion_ayuda')}</p>
      <fieldset className="se-checks"><legend className="small muted">{t('temporada.coleccion_que')}</legend>
        {actions.map((m) => <Check key={m.id} label={<span>{m.name} <span className="num muted">{fmtNumber(m.event_ids.length)}</span></span>} checked={chosen.includes(m.id)} onChange={(e) => setChosen(e.target.checked ? [...chosen, m.id] : chosen.filter((x) => x !== m.id))} />)}
      </fieldset>
      <Field label={t('temporada.coleccion_nombre')}>{(p) => <Input {...p} maxLength={200} value={name} onChange={(e) => setTyped(e.target.value)} />}</Field>
      <Check label={t('analisis.ev_unir')} checked={merge} onChange={(e) => setMerge(e.target.checked)} />
      {ids.length > MAX && <Notice tone="warn">{t('temporada.coleccion_muchas', { n: fmtNumber(ids.length), max: fmtNumber(MAX) })}</Notice>}
    </Modal>
  )
}
