/** Secuencia: varias jugadas seguidas que se miran como una sola (una salida, un contraataque…). */
import { useQuery } from '@tanstack/react-query'
import { Play, Trash2 } from 'lucide-react'
import { useState } from 'react'
import { api } from '@/api/client'
import { keys, refreshMatch, useAction } from '@/api/queries'
import type { Id, MatchEvent, Phase, Sequence } from '@/api/types'
import { labelAt, mapRange, mapTime } from '@/features/player/matchClock'
import { t, tn } from '@/i18n'
import { Button, Field, Input, Modal, Select } from '@/ui'
import { useEditor } from './context'
import { toastUndo } from './edits'
import { sidesOf } from './people'
import { outcomeLabel } from './taxonomy'
import type { TimeRange } from './tagging'

export const PHASES: Phase[] = ['build_up', 'attack', 'transition_off', 'set_piece', 'defence', 'transition_def', 'other']
/** Cómo puede acabar una secuencia, con las palabras del vocabulario. */
const ENDINGS = ['shot', 'goal', 'success', 'fail', 'out', 'cleared', 'unknown']
const PAD = 1

export const useSequences = (matchId: Id) => useQuery({ queryKey: keys.derived(matchId, 'sequences'), queryFn: () => api.sequences(matchId) }).data ?? []
export const sequenceName = (s: Pick<Sequence, 'title' | 'phase'>) => s.title || t(`analisis.fase_${s.phase}`)

/** De la primera jugada a la última, con un segundo de aire a cada lado. */
export function spanOf(events: MatchEvent[], duration: number | null): TimeRange {
  return { start: Math.max(0, Math.min(...events.map((e) => e.t)) - PAD), end: Math.min(duration ?? Infinity, Math.max(...events.map((e) => e.t_end ?? e.t)) + PAD) }
}

/** `events`: las jugadas elegidas en la lista. Sin ellas ni secuencia, se toma el rango marcado con lo que haya dentro. */
export function SequenceDialog({ sequence, events: chosen, onClose, onDone }: { sequence?: Sequence; events?: MatchEvent[]; onClose: () => void; onDone?: () => void }) {
  const { match, tax, asset, events, range, playerId, people, goTo } = useEditor()
  const sides = sidesOf(match), video = sequence?.asset_id ?? chosen?.[0].asset_id ?? asset.id
  // Con varias cámaras, lo etiquetado desde otra también está dentro, y el rango se marcó en la que se ve.
  const inside = (r: TimeRange) => events.filter((e) => { const at = mapTime(match.assets, e.asset_id, video, e.t); return at !== null && e.review_status !== 'rejected' && e.type !== 'label' && at >= r.start && at <= r.end })
  const [span, setSpan] = useState<TimeRange>(() => (sequence ? { start: sequence.t_start, end: sequence.t_end } : chosen ? spanOf(chosen, match.assets.find((a) => a.id === video)?.duration_s ?? null) : range!))
  const [ids, setIds] = useState<Id[]>(() => sequence?.event_ids ?? (chosen ?? inside(range!)).map((e) => e.id))
  const [phase, setPhase] = useState<Phase | ''>(sequence?.phase ?? '')
  const [team, setTeam] = useState<Id | ''>(sequence ? sequence.team_id ?? '' : people.find((p) => p.id === playerId)?.teamId ?? sides[0]?.id ?? '')
  const [outcome, setOutcome] = useState(sequence?.outcome ?? ''), [title, setTitle] = useState(sequence?.title ?? '')
  const done = (text: string) => { refreshMatch(match.id); void toastUndo(match.id, text); onDone?.(); onClose() }
  const save = useAction(() => {
    const body = { asset_id: video, phase: phase as Phase, team_id: team || null, outcome: outcome || null, title: title.trim(), t_start: span.start, t_end: span.end, event_ids: ids }
    return sequence ? api.updateSequence(sequence.id, body) : api.createSequence(match.id, body)
  }, { onSuccess: () => done(t(sequence ? 'editor.sec_guardada' : 'editor.sec_creada')) })
  const remove = useAction(() => api.deleteSequence(sequence!.id), { onSuccess: () => done(t('editor.sec_borrada')) })
  const marked = sequence && range && mapRange(match.assets, asset.id, video, range), canUseRange = marked && (marked.start !== span.start || marked.end !== span.end)
  return (
    <Modal open title={t(sequence ? 'editor.sec_editar' : 'editor.sec_nueva')} onClose={onClose} footer={
      <>
        {sequence && <Button variant="danger" icon={<Trash2 size={15} />} busy={remove.isPending} onClick={() => remove.mutate()}>{t('comun.borrar')}</Button>}
        <span className="grow" />
        <Button onClick={onClose}>{t('comun.cancelar')}</Button>
        <Button variant="primary" disabled={!phase} busy={save.isPending} onClick={() => save.mutate()}>{t('comun.guardar')}</Button>
      </>}>
      <div className="row between wrap small">
        <span><span className="num">{labelAt(match, video, span.start)} – {labelAt(match, video, span.end)}</span> · {tn('editor.sec_jugadas', ids.length)}</span>
        <span className="row">
          {canUseRange && <Button size="sm" onClick={() => { setSpan(marked); setIds(inside(marked).map((e) => e.id)) }}>{t('editor.sec_usar_rango')}</Button>}
          {sequence && <Button size="sm" variant="ghost" icon={<Play size={14} />} onClick={() => { onClose(); goTo(span.start, video) }}>{t('comun.ver')}</Button>}
        </span>
      </div>
      <Field label={t('editor.sec_fase')}>{(p) => (
        <Select {...p} value={phase} onChange={(e) => setPhase(e.target.value as Phase)}>
          <option value="" disabled>{t('editor.sec_elige_fase')}</option>{PHASES.map((x) => <option key={x} value={x}>{t(`analisis.fase_${x}`)}</option>)}
        </Select>
      )}</Field>
      <div className="ed-two">
        <Field label={t('editor.equipo')}>{(p) => <Select {...p} value={team} onChange={(e) => setTeam(e.target.value)}><option value="">{t('editor.sin_indicar')}</option>{sides.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</Select>}</Field>
        <Field label={t('editor.sec_final')}>{(p) => (
          <Select {...p} value={outcome} onChange={(e) => setOutcome(e.target.value)}>
            <option value="">{t('editor.sin_indicar')}</option>{[...new Set([...ENDINGS, ...(outcome ? [outcome] : [])])].map((x) => <option key={x} value={x}>{outcomeLabel(tax, x)}</option>)}
          </Select>
        )}</Field>
      </div>
      <Field label={t('editor.sec_nombre')}>{(p) => <Input {...p} maxLength={200} value={title} placeholder={t('comun.opcional')} onChange={(e) => setTitle(e.target.value)} />}</Field>
    </Modal>
  )
}
