/** Crea clips a partir de las jugadas que cumplan unos filtros. Siempre dice cuántas son antes de crear nada. */
import { useQuery } from '@tanstack/react-query'
import { useMemo, useState } from 'react'
import { api } from '@/api/client'
import { keys, refreshMatch, useAction, useMetricCards, useProject } from '@/api/queries'
import type { MatchDetail, MatchEvent } from '@/api/types'
import { personLabel, usePeople } from '@/features/editor/people'
import { outcomeLabel, typeOf, useTaxonomy } from '@/features/editor/taxonomy'
import { t, tn } from '@/i18n'
import { Button, Check, Field, Input, Loading, Modal, Select, toast } from '@/ui'
import { refreshClips } from './useClips'

type Ranged = Pick<MatchEvent, 't' | 'asset_id' | 'clip' | 'clip_start' | 'clip_end'>
/** Tramo de vídeo de una jugada. Un margen vacío es el de Ajustes; el que se puso a mano en la jugada manda siempre. */
const rangeOf = (e: Ranged, before: number | null, after: number | null) => ({
  asset: e.asset_id!, from: before === null || e.clip_start !== null ? e.clip.t_start : Math.max(0, e.t - before), to: after === null || e.clip_end !== null ? e.clip.t_end : e.t + after,
})
/** Cuántos clips saldrán al unir los que se pisan: el servidor hace la misma cuenta, vídeo a vídeo. */
export function countMerged(events: Ranged[], before: number | null, after: number | null): number {
  const ranges = events.map((e) => rangeOf(e, before, after)).sort((x, y) => x.asset.localeCompare(y.asset) || x.from - y.from)
  let n = 0, asset = '', end = -1
  for (const r of ranges) { if (r.asset !== asset || r.from >= end) { n++; asset = r.asset; end = r.to } else end = Math.max(end, r.to) }
  return n
}

export function CreateFromEvents({ match, onClose, onDone }: { match: MatchDetail; onClose: () => void; onDone: (ids: string[]) => void }) {
  const tax = useTaxonomy(match.project_id).taxonomy
  const people = usePeople(match).filter((p) => p.inMatch)
  const cards = useMetricCards().data?.criteria, project = useProject().project
  const [type, setType] = useState(''), [player, setPlayer] = useState(match.main_player_id ?? ''), [outcome, setOutcome] = useState(''), [period, setPeriod] = useState('')
  const [before, setBefore] = useState(''), [after, setAfter] = useState('')
  const [merge, setMerge] = useState(true), [name, setName] = useState('')
  const filters = { ...(type && { type: [type] }), ...(player && { player_id: [player] }), ...(outcome && { outcome: [outcome] }), ...(period && { period_id: [period] }) }
  const q = useQuery({ queryKey: keys.events(match.id, { ...filters, dialog: true } as never), queryFn: async () => (await api.events({ match_id: [match.id], ...filters, limit: 2000 })).events, placeholderData: (old) => old })
  const events = useMemo(() => q.data?.filter((e) => e.counts && e.asset_id) ?? [], [q.data])
  const usual = (key: 'clip_before_s' | 'clip_after_s') => String(project?.settings.criteria?.[key] ?? cards?.find((c) => c.key === key)?.default ?? '')
  const b = before === '' ? null : Number(before), a = after === '' ? null : Number(after)
  const n = merge ? countMerged(events, b, a) : events.length
  const outcomes = typeOf(tax, type)?.outcomes ?? []
  const create = useAction(() => api.clipsFromEvents({ event_ids: events.map((e) => e.id), merge_overlaps: merge, ...(b !== null && { before_s: b }), ...(a !== null && { after_s: a }), ...(name.trim() && { collection_name: name.trim() }) }), {
    onSuccess: (r) => { refreshMatch(match.id); refreshClips(); toast(tn('informes.clips_creados', r.clips.length)); onDone(r.clips.map((c) => c.id)) },
  })
  return (
    <Modal open wide title={t('informes.crear_de_jugadas')} onClose={onClose} footer={<><Button onClick={onClose}>{t('comun.cancelar')}</Button><Button variant="primary" disabled={!events.length} busy={create.isPending} onClick={() => create.mutate()}>{events.length ? tn('informes.crear_clips', n) : t('informes.crear_ninguno')}</Button></>}>
      <div className="fe">
        <Field label={t('informes.jugada')}>{(p) => <Select {...p} value={type} onChange={(e) => { setType(e.target.value); setOutcome('') }}><option value="">{t('informes.jugada_todas')}</option>{tax?.families.map((f) => <optgroup key={f.id} label={f.label}>{tax.types.filter((x) => x.family === f.id).map((x) => <option key={x.id} value={x.id}>{x.label}</option>)}</optgroup>)}</Select>}</Field>
        {outcomes.length > 0 && <Field label={t('informes.resultado')}>{(p) => <Select {...p} value={outcome} onChange={(e) => setOutcome(e.target.value)}><option value="">{t('comun.todos')}</option>{outcomes.map((o) => <option key={o} value={o}>{outcomeLabel(tax, o)}</option>)}</Select>}</Field>}
        <Field label={t('informes.jugador')}>{(p) => <Select {...p} value={player} onChange={(e) => setPlayer(e.target.value)}><option value="">{t('comun.todos')}</option>{people.map((x) => <option key={x.id} value={x.id}>{personLabel(x)}</option>)}</Select>}</Field>
        {match.periods.length > 1 && <Field label={t('analisis.f_parte')}>{(p) => <Select {...p} value={period} onChange={(e) => setPeriod(e.target.value)}><option value="">{t('analisis.f_todo')}</option>{match.periods.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</Select>}</Field>}
      </div>
      <div className="fe fe-margins">
        <Field label={t('informes.antes')}>{(p) => <Input {...p} type="number" min={0} max={60} step={0.5} value={before} placeholder={usual('clip_before_s')} onChange={(e) => setBefore(e.target.value)} />}</Field>
        <Field label={t('informes.despues')}>{(p) => <Input {...p} type="number" min={0} max={60} step={0.5} value={after} placeholder={usual('clip_after_s')} onChange={(e) => setAfter(e.target.value)} />}</Field>
        <Check label={t('informes.unir')} checked={merge} onChange={(e) => setMerge(e.target.checked)} />
      </div>
      <Field label={t('informes.en_coleccion')} hint={t('informes.en_coleccion_ayuda')}>{(p) => <Input {...p} value={name} maxLength={200} onChange={(e) => setName(e.target.value)} />}</Field>
      {q.isPending ? <Loading height={24} /> : <p className="small" role="status">{events.length ? tn('informes.jugadas_encontradas', events.length) : t('informes.jugadas_ninguna')}{merge && events.length > 0 && n < events.length && ` ${t('informes.jugadas_unidas', { n })}`}</p>}
    </Modal>
  )
}
