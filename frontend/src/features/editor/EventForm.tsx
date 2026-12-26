/** Ficha de un evento. Cada cambio se guarda al momento y es un paso de deshacer. */
import { useQuery } from '@tanstack/react-query'
import { ArrowLeft, Check, ChevronDown, ChevronUp, Crosshair, Film, Link2, Trash2, X } from 'lucide-react'
import { useState } from 'react'
import { api } from '@/api/client'
import { keys, refreshMatch, useAction } from '@/api/queries'
import type { ChangeGroup, EventInput, MatchEvent } from '@/api/types'
import { labelAt } from '@/features/player/matchClock'
import { fmtNumber, t, type TextKey } from '@/i18n'
import { fmtTime } from '@/lib/time'
import { Button, Check as CheckBox, Chip, ErrorBox, Field, Loading, Segmented, Select, Status, toast, type Tone } from '@/ui'
import { DraftText, ListInput } from './AttrInput'
import { useEditor } from './context'
import { saveEvent, stepHistory } from './edits'
import { EventFields, TypeSelect } from './EventFields'
import { MiniPitch, type FieldPoint } from './MiniPitch'
import { sequenceName, useSequences } from './SequenceDialog'
import { typeOf } from './taxonomy'
import { neighbour } from './timelineView'

const STATUS_TONE: Record<MatchEvent['review_status'], Tone> = { proposed: 'idle', confirmed: 'good', corrected: 'good', rejected: 'bad', deferred: 'warn' }
export const LINK_KINDS = ['reception_of_pass', 'assist_of', 'shot_in_sequence', 'recovery_starts', 'second_play_of', 'same_play'] as const

export function EventForm({ event, onDelete }: { event: MatchEvent; onDelete: (e: MatchEvent) => void }) {
  const ed = useEditor(), { match, tax, people } = ed
  const type = typeOf(tax, event.type)
  const [placing, setPlacing] = useState<'start' | 'end'>('start')
  const patch = (p: Partial<EventInput>) => void saveEvent(match.id, event.id, p)
  const now = () => ed.timeIn(event.asset_id)
  const at = (key: 't' | 't_end' | 'clip_start' | 'clip_end') => {
    const v = now()
    if (v === null) { toast(t('editor.otro_video_sin_sincronizar'), { tone: 'warn' }); return }
    // Entrada y salida se guardan juntas: con una sola, la otra dependería de los márgenes generales.
    if (key === 'clip_start') patch({ clip_start: v, clip_end: Math.max(event.clip.t_end, v + 0.2) })
    else if (key === 'clip_end') patch({ clip_start: Math.min(event.clip.t_start, Math.max(0, v - 0.2)), clip_end: v })
    else patch({ [key]: v })
  }
  const makeClip = useAction(() => api.clipsFromEvents({ event_ids: [event.id] }), { onSuccess: () => { refreshMatch(match.id); toast(t('editor.clip_creado')) } })
  const sorted = ed.events.filter((e) => e.asset_id === event.asset_id && e.review_status !== 'rejected').sort((a, b) => a.t - b.t)
  const go = (dir: 1 | -1) => { const n = neighbour(sorted, event.t, dir, event.id); if (n) ed.select(n.id) }

  const start: FieldPoint | null = event.field_x !== null && event.field_y !== null ? { x: event.field_x, y: event.field_y } : null
  const end: FieldPoint | null = event.field_end_x !== null && event.field_end_y !== null ? { x: event.field_end_x, y: event.field_end_y } : null
  const canEnd = !!type?.has_end_location || end !== null
  const episode = event.kind === 'episode'

  return (
    <article className="ed-form" aria-label={t('editor.ficha_de', { x: event.type_label })}>
      <header className="ed-form-head">
        <Button size="sm" variant="ghost" icon={<ArrowLeft size={15} />} onClick={() => ed.select(null)}>{t('editor.lista')}</Button>
        <span className="num ed-form-clock">{event.clock.label}</span>
        <span className="grow" />
        <Button size="sm" variant="ghost" aria-label={t('editor.at_evento_anterior')} icon={<ChevronUp size={16} />} onClick={() => go(-1)} />
        <Button size="sm" variant="ghost" aria-label={t('editor.at_evento_siguiente')} icon={<ChevronDown size={16} />} onClick={() => go(1)} />
      </header>

      <section className="row wrap between">
        <Status tone={STATUS_TONE[event.review_status]}>{t(`editor.estado_${event.review_status}`)}</Status>
        <span className="row">
          {event.review_status !== 'confirmed' && event.review_status !== 'corrected' && <Button size="sm" variant="primary" icon={<Check size={15} />} onClick={() => patch({ review_status: 'confirmed' })}>{t('editor.confirmar')}</Button>}
          {event.review_status !== 'rejected' && event.source === 'auto' && <Button size="sm" icon={<X size={15} />} onClick={() => patch({ review_status: 'rejected' })}>{t('editor.rechazar')}</Button>}
        </span>
      </section>
      {!event.counts && event.review_status !== 'proposed' && event.review_status !== 'deferred' && event.review_status !== 'rejected' && <Status tone="warn">{t(event.is_replay || event.clock.in_replay ? 'editor.no_cuenta_repeticion' : 'editor.no_cuenta_fuera')}</Status>}

      <TypeSelect aria-label={t('editor.tipo')} tax={tax} value={event.type} onChange={(id) => patch({ type: id })} />
      <EventFields event={event} type={type} tax={tax} match={match} people={people} onPatch={patch} />

      <section className="ed-block">
        <h4>{t('editor.tiempos')}</h4>
        <TimeLine label={t(episode ? 'editor.inicio' : 'editor.instante')} value={event.t} onGo={() => ed.goTo(event.t, event.asset_id)} onSet={() => at('t')} />
        {episode && <TimeLine label={t('editor.final')} value={event.t_end} onGo={() => event.t_end !== null && ed.goTo(event.t_end, event.asset_id)} onSet={() => at('t_end')} />}
        <TimeLine label={t('editor.clip_desde')} value={event.clip.t_start} onGo={() => ed.goTo(event.clip.t_start, event.asset_id)} onSet={() => at('clip_start')} />
        <TimeLine label={t('editor.clip_hasta')} value={event.clip.t_end} onGo={() => ed.goTo(event.clip.t_end, event.asset_id)} onSet={() => at('clip_end')} />
        {event.clip_start !== null || event.clip_end !== null
          ? <Button size="sm" variant="ghost" onClick={() => patch({ clip_start: null, clip_end: null })}>{t('editor.margenes_generales')}</Button>
          : <span className="xs muted">{t('editor.usa_margenes_generales')}</span>}
      </section>

      <section className="ed-block">
        <div className="row between"><h4>{t('editor.donde')}</h4>
          {canEnd && <Segmented label={t('editor.punto_a_colocar')} value={placing} onChange={setPlacing} options={[{ value: 'start', label: t('editor.inicio') }, { value: 'end', label: t('editor.final') }]} />}</div>
        <MiniPitch match={match} teamId={event.team_id} periodId={event.clock.period_id} start={start} end={end} placing={canEnd ? placing : 'start'}
          onPlace={(p) => { if (canEnd && placing === 'end') patch({ field_end_x: p.x, field_end_y: p.y }); else { patch({ field_x: p.x, field_y: p.y }); if (canEnd && !end) setPlacing('end') } }} />
        <div className="row between xs muted">
          <span>{event.location_source ? t(`editor.lugar_${event.location_source}`) : t('editor.lugar_sin_marcar')}</span>
          {(start || end) && <Button size="sm" variant="ghost" onClick={() => { patch({ field_x: null, field_y: null, field_end_x: null, field_end_y: null }); setPlacing('start') }}>{t('editor.quitar_lugar')}</Button>}
        </div>
      </section>

      <section className="ed-block">
        <div className="field"><span className="label">{t('editor.etiquetas')}</span><ListInput label={t('editor.etiquetas')} items={event.tags} onChange={(tags) => patch({ tags })} /></div>
        <div className="field"><span className="label">{t('editor.notas')}</span><DraftText area label={t('editor.notas')} value={event.notes} onSave={(notes) => patch({ notes })} /></div>
        <CheckBox label={t('editor.es_repeticion')} checked={event.is_replay} onChange={(e) => patch({ is_replay: e.target.checked })} />
      </section>

      <Links event={event} />
      <InSequence event={event} />

      <section className="ed-block">
        <h4>{t('editor.procedencia')}</h4>
        <dl className="ed-facts">
          <dt>{t('editor.origen')}</dt><dd>{t(`editor.origen_${event.source}`)}</dd>
          <dt>{t('editor.confianza')}</dt><dd>{event.confidence === null ? t('editor.confianza_no_aplica') : t('editor.confianza_valor', { n: fmtNumber(event.confidence * 100, 0) })}</dd>
          <dt>{t('editor.revision_humana')}</dt><dd>{t(`editor.estado_${event.review_status}`)}</dd>
          <dt>{t('editor.vocabulario')}</dt><dd>{event.taxonomy_id ? t('editor.vocabulario_version', { x: event.taxonomy_id, n: event.taxonomy_version ?? '–' }) : t('comun.sin_datos')}</dd>
        </dl>
        <History matchId={match.id} eventId={event.id} />
      </section>

      <footer className="row wrap">
        <Button size="sm" icon={<Film size={15} />} busy={makeClip.isPending} onClick={() => makeClip.mutate()}>{t('editor.crear_clip')}</Button>
        <Button size="sm" variant="danger" icon={<Trash2 size={15} />} onClick={() => onDelete(event)}>{t('editor.borrar_evento')}</Button>
      </footer>
    </article>
  )
}

function TimeLine({ label, value, onGo, onSet }: { label: string; value: number | null; onGo: () => void; onSet: () => void }) {
  return (
    <div className="ed-time">
      <span className="muted">{label}</span>
      {value === null ? <span className="muted">{t('editor.sin_marcar')}</span> : <button type="button" className="ed-link num" title={t('editor.ir_aqui')} onClick={onGo}>{fmtTime(value, 2)}</button>}
      <Button size="sm" variant="ghost" icon={<Crosshair size={14} />} onClick={onSet}>{t('editor.usar_actual')}</Button>
    </div>
  )
}

function Links({ event }: { event: MatchEvent }) {
  const { match, events, select } = useEditor()
  const [open, setOpen] = useState(false)
  const [kind, setKind] = useState<string>(event.type === 'reception' ? 'reception_of_pass' : event.type === 'pass' ? 'assist_of' : 'same_play')
  const [target, setTarget] = useState('')
  const done = () => refreshMatch(match.id)
  const add = useAction(() => api.linkEvents(match.id, { from_id: event.id, to_id: target, kind }), { onSuccess: () => { done(); setOpen(false); setTarget('') } })
  const remove = useAction((id: string) => api.unlinkEvents(id), { onSuccess: done })
  // Los más cercanos en el tiempo: es lo que se enlaza casi siempre.
  const near = events.filter((e) => e.id !== event.id && e.asset_id === event.asset_id && e.review_status !== 'rejected').sort((a, b) => Math.abs(a.t - event.t) - Math.abs(b.t - event.t)).slice(0, 14).sort((a, b) => a.t - b.t)
  return (
    <section className="ed-block">
      <div className="row between"><h4>{t('editor.enlaces')}</h4><Button size="sm" variant="ghost" icon={<Link2 size={14} />} pressed={open} onClick={() => setOpen(!open)}>{t('editor.enlazar')}</Button></div>
      {event.links.length === 0 && !open && <span className="xs muted">{t('editor.sin_enlaces')}</span>}
      {event.links.map((l) => {
        const other = events.find((e) => e.id === l.other_id)
        return (
          <div key={l.id} className="row between small">
            <span className="truncate">{t(`editor.enlace_${l.kind}` as TextKey)}{' '}
              {other && <button type="button" className="ed-link" onClick={() => select(other.id)}>{other.type_label} {other.clock.label}</button>}</span>
            <Button size="sm" variant="ghost" aria-label={t('editor.quitar_enlace')} icon={<X size={14} />} onClick={() => remove.mutate(l.id)} />
          </div>
        )
      })}
      {open && (
        <div className="col" style={{ gap: 6 }}>
          <Select aria-label={t('editor.clase_enlace')} value={kind} onChange={(e) => setKind(e.target.value)}>{LINK_KINDS.map((k) => <option key={k} value={k}>{t(`editor.enlace_${k}`)}</option>)}</Select>
          <Select aria-label={t('editor.con_que_evento')} value={target} onChange={(e) => setTarget(e.target.value)}>
            <option value="">{t('editor.elige_evento')}</option>
            {near.map((e) => <option key={e.id} value={e.id}>{[e.clock.label, e.type_label, e.player_name].filter(Boolean).join(' · ')}</option>)}
          </Select>
          <Button size="sm" disabled={!target} busy={add.isPending} onClick={() => add.mutate()}>{t('editor.enlazar')}</Button>
        </div>
      )}
    </section>
  )
}

/** En qué secuencia está. Solo se ofrece si hay alguna cerca: se crean con un rango o eligiendo varias jugadas en la lista. */
function InSequence({ event }: { event: MatchEvent }) {
  const { match } = useEditor()
  const all = useSequences(match.id).filter((s) => s.asset_id === event.asset_id), mine = all.find((s) => s.event_ids.includes(event.id))
  const near = all.filter((s) => s === mine || (s.t_start - 30 <= event.t && event.t <= s.t_end + 30))
  const move = useAction(async (id: string) => {
    if (mine) await api.updateSequence(mine.id, { event_ids: mine.event_ids.filter((x) => x !== event.id) })
    const to = all.find((s) => s.id === id)
    // La secuencia crece si hace falta: una jugada suya no puede quedar fuera de su tiempo.
    if (to) await api.updateSequence(to.id, { event_ids: [...to.event_ids, event.id], t_start: Math.min(to.t_start, event.t), t_end: Math.max(to.t_end, event.t_end ?? event.t) })
  }, { onSettled: () => refreshMatch(match.id) })
  if (!near.length) return null
  return (
    <Field label={t('editor.sec_pertenece')}>{(p) => (
      <Select {...p} value={mine?.id ?? ''} disabled={move.isPending} onChange={(e) => move.mutate(e.target.value)}>
        <option value="">{t('editor.sec_ninguna')}</option>{near.map((s) => <option key={s.id} value={s.id}>{s.clock.label} · {sequenceName(s)}</option>)}
      </Select>
    )}</Field>
  )
}

/** Campos que cambiaron en un paso, sin los de mantenimiento. */
export function changedFields(group: ChangeGroup, eventId: string): string[] {
  const c = group.changes.find((x) => x.entity === 'events' && x.entity_id === eventId)
  if (!c?.before || !c.after) return []
  const { before, after } = c
  return Object.keys(after).filter((k) => !['updated_at', 'updated_by'].includes(k) && JSON.stringify(before[k]) !== JSON.stringify(after[k]))
}
const FIELD_NAMES: Record<string, TextKey> = {
  type: 'editor.tipo', t: 'editor.instante', t_end: 'editor.final', player_id: 'editor.jugador', team_id: 'editor.equipo', participants: 'editor.participantes', outcome: 'editor.resultado', attrs: 'editor.atributos',
  tags: 'editor.etiquetas', notes: 'editor.notas', clip_start: 'editor.clip_desde', clip_end: 'editor.clip_hasta', field_x: 'editor.donde', field_end_x: 'editor.donde', review_status: 'editor.revision_humana', is_replay: 'editor.repeticion',
}

function History({ matchId, eventId }: { matchId: string; eventId: string }) {
  const [open, setOpen] = useState(false)
  const q = useQuery({ queryKey: keys.derived(matchId, 'history'), queryFn: () => api.history(matchId, 500), enabled: open })
  const groups = q.data?.filter((g) => g.changes.some((c) => c.entity === 'events' && c.entity_id === eventId)) ?? []
  return (
    <details onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary className="small">{t('editor.historial')}</summary>
      {q.isPending && open && <Loading height={48} />}
      {q.isError && <ErrorBox error={q.error} onRetry={() => void q.refetch()} />}
      {q.isSuccess && !groups.length && <p className="xs muted">{t('editor.historial_vacio')}</p>}
      <ol className="ed-history">
        {groups.map((g) => {
          const names = [...new Set(changedFields(g, eventId).flatMap((k) => (FIELD_NAMES[k] ? [t(FIELD_NAMES[k])] : [])))]
          return (
            <li key={g.id} className={g.undone ? 'muted' : undefined}>
              <span>{g.label}{names.length > 0 && <span className="muted"> · {names.join(', ')}</span>}</span>
              <span className="xs muted">{new Date(g.created_at).toLocaleString('es', { dateStyle: 'short', timeStyle: 'short' })} · {g.author === 'local' ? t('editor.tu') : g.author}{g.undone && ` · ${t('editor.paso_deshecho')}`}</span>
            </li>
          )
        })}
      </ol>
      {open && <Button size="sm" variant="ghost" onClick={() => void stepHistory(matchId, 'undo')}>{t('editor.deshacer_ultimo_partido')}</Button>}
    </details>
  )
}

/** Etiqueta con el reloj de partido de un rango del vídeo que se ve. */
export function RangeLabel({ start, end }: { start: number; end: number }) {
  const { match, asset } = useEditor()
  return <Chip outline>{labelAt(match, asset.id, start)} – {labelAt(match, asset.id, end)} · {t('comun.segundos', { n: fmtNumber(end - start, 1) })}</Chip>
}
