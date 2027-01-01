import { Check as CheckIcon, Crosshair, Plus, Trash2, X } from 'lucide-react'
import { useState } from 'react'
import { api } from '@/api/client'
import { useFormats } from '@/api/queries'
import type { Id, MatchDetail, Segment, SegmentKind } from '@/api/types'
import { JobRow } from '@/features/jobs/JobRow'
import { relevantJobs } from '@/features/jobs/useJobs'
import { isAnchored, isMontage } from '@/features/player/matchClock'
import { t, tn } from '@/i18n'
import { fmtTime } from '@/lib/time'
import { Button, Check, cx, Field, Input, Kbd, Notice, Select, Status, toast } from '@/ui'
import { clockToPeriod, isLive } from './clock'
import { useMatchAction, useSetup } from './context'
import { addablePeriods, clockClash, continuedClock, isProvisional, latestOf, periodSlots, playOf, provisionalEnd, setEdge, withFollowers, type PeriodSlot } from './periods'
import { SyncCameras } from './SyncCameras'
import { TimeField } from './TimeField'

/**
 * Parte y tramo sobre los que actúan los botones y las teclas de inicio y fin. `added`: la parte recién añadida, que aún no está guardada.
 * `from` y `clock`: en un vídeo con cortes, dónde empieza el tramo que se está anclando y en qué minuto de partido.
 */
export interface ActivePart { slot: string | null; segment: string | null; added?: PeriodSlot; from?: number | null; clock?: number | null }
const OTHER: Exclude<SegmentKind, 'play'>[] = ['break', 'stoppage', 'replay', 'closeup', 'no_field', 'excluded']

/** Guarda un tramo y corrige el reloj de los que lo seguían en otros archivos: todo a la vez, y se deshace de una vez. */
const saveSegment = (match: MatchDetail, slot: PeriodSlot, id: Id, patch: Partial<Pick<Segment, 't_start' | 't_end' | 'period_start_s'>>) =>
  api.updateSegments(match.id, withFollowers(playOf(match.segments, slot.period?.id), id, patch, slot.nominal_s, match.assets))

/** Marcar bordes. Vive aparte porque lo usan los botones del paso y las teclas de la página. */
export function usePartMarks(active: ActivePart, setActive: (a: ActivePart) => void) {
  const { match, asset, player } = useSetup()
  const format = useFormats().data?.find((f) => f.id === match.format)
  const slots = periodSlots(match, format)
  const slotOf = (target: ActivePart) => slots.find((s) => s.key === target.slot) ?? (target.added?.key === target.slot ? target.added : undefined)
  const periodOf = async (slot: PeriodSlot) => slot.period ?? (await api.createPeriod(match.id, { kind: slot.kind, name: slot.name, ord: slot.ord, nominal_s: slot.nominal_s, clock_start_s: slot.clock_start_s }))

  // En un vídeo con cortes el final lo dice la persona: suponerlo daría minutos falsos a todo lo que viene después del primer corte.
  const anchor = useMatchAction(async ({ slot, from, to, clock }: { slot: PeriodSlot; from: number; to: number; clock: number | null }) => {
    const period = await periodOf(slot), period_start_s = clock === null ? null : clockToPeriod(period, clock, match.clock_convention)
    if (clock !== null && period_start_s === null) throw new Error(t('biblioteca.reloj_antes', { nombre: period.name, desde: fmtTime(period.clock_start_s) }))
    await api.createSegment(match.id, { asset_id: asset!.id, period_id: period.id, kind: 'play', t_start: from, t_end: to, period_start_s })
    return period.id
  }, (slot) => setActive({ slot, segment: null }))
  const markMontage = (edge: 'start' | 'end', target: ActivePart, time: number) => {
    const slot = slotOf(target) ?? slots[0], from = target.from ?? null
    if (!slot) return
    if (edge === 'start') return setActive({ ...target, slot: slot.key, segment: null, from: time })
    if (from === null) return toast(t('preparar.ancla_falta_inicio'), { tone: 'bad' })
    if (time <= from + 0.05) return toast(t('biblioteca.parte_fin_antes'), { tone: 'bad' })
    anchor.mutate({ slot, from, to: time, clock: target.clock ?? null })
  }

  const save = useMatchAction(async ({ slot, segment, edge, time }: { slot: PeriodSlot; segment: Segment | null; edge: 'start' | 'end'; time: number }) => {
    if (!asset) return null
    if (segment) {
      const range = setEdge(segment, edge, time, slot.nominal_s, asset, match.segments)
      if (!range) throw new Error(t('biblioteca.parte_fin_antes'))
      await saveSegment(match, slot, segment.id, range)
      return { slot: slot.key, segment: segment.id }
    }
    if (edge === 'end') throw new Error(t('biblioteca.parte_falta_inicio'))
    const period = await periodOf(slot)
    const periodStart = continuedClock(latestOf(playOf(match.segments, slot.period?.id)), asset.id, time)
    // Si el final de la parte anterior lo puso la aplicación y llega hasta aquí, se recorta en vez de dar un error de solape.
    const under = match.segments.find((s) => s.asset_id === asset.id && s.kind === 'play' && isLive(s) && s.t_start < time - 0.01 && time < s.t_end)
    if (under && isProvisional(under, match.periods.find((p) => p.id === under.period_id)?.nominal_s ?? null, asset)) await api.updateSegment(under.id, { t_end: time })
    const created = await api.createSegment(match.id, {
      asset_id: asset.id, period_id: period.id, kind: 'play', t_start: time, period_start_s: periodStart,
      t_end: provisionalEnd(time, slot.nominal_s, periodStart, asset, match.segments),
    })
    return { slot: period.id, segment: created.id }
  }, (r) => { if (r) setActive(r) })

  return {
    slots, format, busy: save.isPending || anchor.isPending,
    /** `fresh` añade otro tramo a la parte en vez de mover el que ya tiene. */
    mark: (edge: 'start' | 'end', target: ActivePart = active, fresh = false) => {
      const time = player.current?.time()
      if (time === undefined) return
      if (isMontage(asset)) return markMontage(edge, target, time)
      const slot = slotOf(target) ?? slots.find((s) => !playOf(match.segments, s.period?.id).length) ?? slots.at(-1)
      if (!slot) return
      const own = playOf(match.segments, slot.period?.id)
      const segment = fresh ? null : own.find((s) => s.id === target.segment) ?? own.find((s) => s.asset_id === asset?.id) ?? null
      save.mutate({ slot, segment, edge, time })
    },
  }
}

export function PeriodsStep({ active, setActive, keyNames }: { active: ActivePart; setActive: (a: ActivePart) => void; keyNames: { start: string; end: string } }) {
  const { match, asset } = useSetup()
  const { slots, format, mark, busy } = usePartMarks(active, setActive)
  // Una parte recién añadida solo existe en pantalla hasta que se marca su inicio.
  const [extra, setExtra] = useState<PeriodSlot[]>([])
  const update = useMatchAction((b: Parameters<typeof api.updateMatch>[1]) => api.updateMatch(match.id, b))
  const shown = [...slots, ...extra.filter((x) => !slots.some((s) => s.kind === x.kind && s.name === x.name))]
  const addable = addablePeriods(shown, format)
  const montage = isMontage(asset)

  return (
    <div className="col">
      <p className="muted small">{t(montage ? 'preparar.ancla_intro' : 'biblioteca.partes_intro')} <Kbd>{keyNames.start}</Kbd> <Kbd>{keyNames.end}</Kbd></p>
      <Suggestions />
      {montage && <Anchors slots={shown} active={active} setActive={setActive} busy={busy} mark={(edge) => mark(edge)} />}
      {!montage && <ol className="cfg-parts">
        {shown.map((slot) => (
          <PartCard key={slot.key} slot={slot} active={active.slot === slot.key} activeSegment={active.segment} busy={busy} setActive={setActive} first={slot === shown[0]}
            mark={(edge, segment, fresh) => mark(edge, { slot: slot.key, segment, added: slot }, fresh)} />
        ))}
      </ol>}
      <div className="row wrap">
        {addable.map((s) => (
          <Button key={s.key} size="sm" icon={<Plus size={14} />} onClick={() => { const added = { ...s, key: `${s.key}-${s.ord}` }; setExtra((e) => [...e, added]); setActive({ slot: added.key, segment: null, added }) }}>
            {s.kind === 'BLOCK' && match.kind === 'match' ? t('biblioteca.parte_otra') : s.name}
          </Button>
        ))}
      </div>
      {match.kind === 'match' && (
        <Field label={t('biblioteca.reloj_convencion')}>
          {(p) => (
            <Select {...p} value={match.clock_convention} onChange={(e) => update.mutate({ clock_convention: e.target.value as 'continuous' | 'per_period' })}>
              <option value="continuous">{t('biblioteca.reloj_continuo')}</option>
              <option value="per_period">{t('biblioteca.reloj_por_parte')}</option>
            </Select>
          )}
        </Field>
      )}
      <SyncCameras key={asset?.id} />
      <Proposals />
      <OtherSegments />
    </div>
  )
}

function PartCard({ slot, active, activeSegment, first, busy, setActive, mark }: {
  slot: PeriodSlot; active: boolean; activeSegment: string | null; first: boolean; busy: boolean; setActive: (a: ActivePart) => void; mark: (edge: 'start' | 'end', segment: string | null, fresh?: boolean) => void
}) {
  const { match, asset } = useSetup()
  const own = playOf(match.segments, slot.period?.id)
  const removePeriod = useMatchAction((id: string) => api.deletePeriod(id))
  const clash = clockClash(own, match.assets), nameOf = (s: Segment) => { const a = match.assets.find((x) => x.id === s.asset_id); return a?.label || a?.filename || '' }
  return (
    <li className={cx('cfg-part', active && 'active')}>
      <button type="button" className="cfg-part-head" aria-pressed={active} onClick={() => setActive({ slot: slot.key, segment: own[0]?.id ?? null, added: slot })}>
        <h4>{slot.name}</h4>
        {own.length ? <Status tone="good">{t('biblioteca.parte_marcada')}</Status> : <Status tone="idle">{t('biblioteca.parte_sin_marcar')}</Status>}
      </button>
      {own.map((s) => <PartSegment key={s.id} slot={slot} segment={s} first={first && s === own[0]} selected={own.length > 1 && activeSegment === s.id} busy={busy}
        mark={(edge) => mark(edge, s.id)} onPick={() => { if (activeSegment !== s.id) setActive({ slot: slot.key, segment: s.id }) }} />)}
      {clash && <Notice tone="warn">{t('biblioteca.parte_reloj_solapado', { a: nameOf(clash[0]), b: nameOf(clash[1]) })}</Notice>}
      {own.length === 0 && (
        <Button icon={<Crosshair size={15} />} variant={active ? 'primary' : undefined} busy={busy} disabled={!asset} onClick={() => mark('start', null)}>{t('biblioteca.parte_empieza_aqui')}</Button>
      )}
      {slot.period && (
        <details className="cfg-details">
          <summary>{t('biblioteca.parte_ajustes')}</summary>
          <PeriodSettings slot={slot} />
          <div className="row wrap">
            {own.length > 0 && <Button size="sm" icon={<Plus size={14} />} disabled={!asset || busy} onClick={() => mark('start', null, true)}>{t('biblioteca.parte_otro_tramo')}</Button>}
            <Button size="sm" variant="danger" icon={<Trash2 size={14} />} busy={removePeriod.isPending} onClick={() => removePeriod.mutate(slot.period!.id)}>{t('biblioteca.parte_borrar', { nombre: slot.name })}</Button>
          </div>
          {own.length > 0 && <p className="xs muted">{t('biblioteca.parte_otro_tramo_ayuda')}</p>}
        </details>
      )}
    </li>
  )
}

function PartSegment({ slot, segment: s, first, selected, busy, mark, onPick }: {
  slot: PeriodSlot; segment: Segment; first: boolean; selected: boolean; busy: boolean; mark: (edge: 'start' | 'end') => void; onPick: () => void
}) {
  const { match, asset, player } = useSetup()
  const [askClock, setAskClock] = useState((s.period_start_s ?? 0) > 0)
  const update = useMatchAction(({ patch, startsOff }: { patch: Parameters<typeof saveSegment>[3]; startsOff?: boolean }) =>
    Promise.all([saveSegment(match, slot, s.id, patch), startsOff !== undefined && startsOff !== match.starts_off_camera ? api.updateMatch(match.id, { starts_off_camera: startsOff }) : null]))
  const remove = useMatchAction(() => api.deleteSegment(s.id))
  const source = match.assets.find((a) => a.id === s.asset_id)
  const here = s.asset_id === asset?.id
  const provisional = isProvisional(s, slot.nominal_s, source)
  const base = match.clock_convention === 'continuous' ? slot.clock_start_s : 0

  const setClock = (clockS: number) => {
    const periodStart = slot.period ? clockToPeriod(slot.period, clockS, match.clock_convention) : null
    if (periodStart === null) return toast(t('biblioteca.reloj_antes', { nombre: slot.name, desde: fmtTime(base) }), { tone: 'bad' })
    // Si el final lo puso la aplicación, se recoloca con el nuevo reloj.
    const end = provisional === 'nominal' && source ? { t_end: provisionalEnd(s.t_start, slot.nominal_s, periodStart, source, match.segments.filter((x) => x.id !== s.id)) } : {}
    update.mutate({ patch: { period_start_s: periodStart, ...end }, startsOff: first ? periodStart > 0 : undefined })
  }
  const edge = (which: 'start' | 'end', value: number) => (
    <div className="cfg-edge">
      <span className="small muted">{t(which === 'start' ? 'biblioteca.parte_empieza' : 'biblioteca.parte_termina')}</span>
      <TimeField value={value} label={t(which === 'start' ? 'biblioteca.parte_empieza_en' : 'biblioteca.parte_termina_en', { nombre: slot.name })}
        onCommit={(x) => { const range = setEdge(s, which, x, slot.nominal_s, source, match.segments); if (range) update.mutate({ patch: range }); else toast(t('biblioteca.parte_fin_antes'), { tone: 'bad' }) }} />
      <Button size="sm" icon={<Crosshair size={14} />} disabled={!here || busy} onClick={() => mark(which)}>{t(which === 'start' ? 'biblioteca.parte_empieza_aqui' : 'biblioteca.parte_termina_aqui')}</Button>
      <Button size="sm" variant="ghost" disabled={!here} onClick={() => player.current?.seek(value)}>{t('biblioteca.ir')}</Button>
    </div>
  )
  return (
    <div className={cx('cfg-segment', selected && 'selected')} onPointerDown={onPick} onFocus={onPick}>
      {!here && source && <p className="xs muted">{t('biblioteca.parte_en_video', { nombre: source.label || source.filename })}</p>}
      {edge('start', s.t_start)}
      {edge('end', s.t_end)}
      {provisional === 'nominal' && <p className="xs muted">{t('biblioteca.parte_fin_provisional', { tiempo: fmtTime(slot.nominal_s ?? 0) })} <button type="button" className="cfg-link" disabled={!here} onClick={() => player.current?.seek(s.t_end)}>{t('biblioteca.parte_ir_final')}</button></p>}
      {provisional === 'video' && <p className="xs muted">{t('biblioteca.parte_fin_video')}</p>}
      <div className="row wrap between">
        <Check label={t(first ? 'biblioteca.parte_en_marcha' : 'biblioteca.parte_sin_principio')} checked={askClock} onChange={(e) => { setAskClock(e.target.checked); if (!e.target.checked && (s.period_start_s ?? 0) > 0) setClock(base) }} />
        {!first && <Button size="sm" variant="ghost" icon={<Trash2 size={14} />} aria-label={t('biblioteca.parte_borrar_tramo', { nombre: slot.name })} busy={remove.isPending} onClick={() => remove.mutate()} />}
      </div>
      {askClock && (
        <Field label={t('biblioteca.parte_reloj_al_empezar')} hint={t('biblioteca.parte_reloj_ayuda')}>
          {(p) => <TimeField id={p.id} clock value={base + (s.period_start_s ?? 0)} onCommit={setClock} />}
        </Field>
      )}
    </div>
  )
}

function PeriodSettings({ slot }: { slot: PeriodSlot }) {
  const { match } = useSetup()
  const p = slot.period!
  const update = useMatchAction((b: Parameters<typeof api.updatePeriod>[1]) => api.updatePeriod(p.id, b))
  const [name, setName] = useState(p.name)
  const minutes = (label: string, value: number | null, key: 'nominal_s' | 'duration_s', hint?: string) => (
    <Field label={label} hint={hint}>
      {(f) => <Input {...f} type="number" min={0} step="any" defaultValue={value === null ? '' : value / 60} key={value}
        onBlur={(e) => { const v = e.target.value === '' ? null : Number(e.target.value) * 60; if (v !== value && (v === null || v > 0)) update.mutate({ [key]: v }) }} />}
    </Field>
  )
  return (
    <div className="cfg-grid">
      <Field label={t('biblioteca.parte_nombre')}>{(f) => <Input {...f} value={name} onChange={(e) => setName(e.target.value)} onBlur={() => { if (name.trim() && name !== p.name) update.mutate({ name: name.trim() }) }} />}</Field>
      {match.clock_convention === 'continuous' && (
        <Field label={t('biblioteca.parte_reloj_inicio')}>{(f) => <TimeField id={f.id} clock value={p.clock_start_s} onCommit={(clock_start_s) => update.mutate({ clock_start_s })} />}</Field>
      )}
      {minutes(t('biblioteca.parte_nominal'), p.nominal_s, 'nominal_s')}
      {minutes(t('biblioteca.parte_duracion'), p.duration_s, 'duration_s', t('biblioteca.parte_duracion_ayuda'))}
    </div>
  )
}

/** Inicios de parte que alguien propone sin estar seguro. No dan minuto hasta que se confirman. */
function Suggestions() {
  const { match, asset, player } = useSetup()
  const items = match.segments.filter((s) => s.kind === 'play' && s.review_status === 'proposed' && s.period_id).sort((a, b) => a.t_start - b.t_start)
  const resolve = useMatchAction(({ id, review_status }: { id: Id; review_status: 'confirmed' | 'rejected' }) => api.updateSegment(id, { review_status }))
  return items.map((s) => {
    const here = s.asset_id === asset?.id, source = match.assets.find((a) => a.id === s.asset_id)
    return (
      <Notice key={s.id}>
        <p>{t('preparar.inicio_propuesto', { parte: match.periods.find((p) => p.id === s.period_id)?.name ?? '', t: fmtTime(s.t_start) })}{!here && source && ` ${t('biblioteca.parte_en_video', { nombre: source.label || source.filename })}.`}</p>
        <div className="row wrap cfg-actions">
          <Button size="sm" disabled={!here} onClick={() => player.current?.seek(s.t_start)}>{t('preparar.ver_momento')}</Button>
          <Button size="sm" variant="primary" busy={resolve.isPending} onClick={() => resolve.mutate({ id: s.id, review_status: 'confirmed' })}>{t('preparar.inicio_si')}</Button>
          <Button size="sm" busy={resolve.isPending} onClick={() => resolve.mutate({ id: s.id, review_status: 'rejected' })}>{t('preparar.inicio_no')}</Button>
        </div>
      </Notice>
    )
  })
}

/** Un vídeo con cortes: se dice, tramo a tramo, de qué parte es y en qué minuto empieza. Lo demás se queda sin minuto. */
function Anchors({ slots, active, setActive, busy, mark }: { slots: PeriodSlot[]; active: ActivePart; setActive: (a: ActivePart) => void; busy: boolean; mark: (edge: 'start' | 'end') => void }) {
  const { match, asset, player } = useSetup()
  const slot = slots.find((s) => s.key === active.slot) ?? slots[0]
  const own = match.segments.filter((s) => s.asset_id === asset?.id && s.kind === 'play' && isLive(s)).sort((a, b) => a.t_start - b.t_start)
  const save = useMatchAction((item: Partial<Segment> & { id: Id }) => api.updateSegments(match.id, [item]))
  const remove = useMatchAction((id: Id) => api.deleteSegment(id))
  const base = (s: PeriodSlot | undefined) => (s && match.clock_convention === 'continuous' ? s.clock_start_s : 0)
  const setMinute = (s: Segment, of: PeriodSlot, clock: number) => {
    const period_start_s = of.period ? clockToPeriod(of.period, clock, match.clock_convention) : null
    if (period_start_s === null) toast(t('biblioteca.reloj_antes', { nombre: of.name, desde: fmtTime(base(of)) }), { tone: 'bad' }); else save.mutate({ id: s.id, period_start_s })
  }
  const from = active.from ?? null
  return (
    <>
      <section className="cfg-part active cfg-anchor">
        <h4>{t('preparar.ancla_titulo')}</h4>
        <div className="cfg-grid">
          <Field label={t('preparar.ancla_parte')}>{(p) => <Select {...p} value={slot?.key ?? ''} onChange={(e) => setActive({ ...active, slot: e.target.value, added: slots.find((s) => s.key === e.target.value) })}>{slots.map((s) => <option key={s.key} value={s.key}>{s.name}</option>)}</Select>}</Field>
          <Field label={t('preparar.ancla_minuto')} hint={t('preparar.ancla_minuto_ayuda')}>{(p) => <TimeField id={p.id} clock value={active.clock ?? null} placeholder={t('preparar.sin_minuto')} onCommit={(clock) => setActive({ ...active, clock })} onClear={() => setActive({ ...active, clock: null })} />}</Field>
        </div>
        {from === null ? <Button variant="primary" icon={<Crosshair size={15} />} busy={busy} disabled={!asset?.play_url} onClick={() => mark('start')}>{t('biblioteca.parte_empieza_aqui')}</Button> : (
          <>
            <p className="small">{t('preparar.ancla_desde', { t: fmtTime(from) })}</p>
            <div className="row wrap"><Button variant="primary" icon={<Crosshair size={15} />} busy={busy} onClick={() => mark('end')}>{t('biblioteca.parte_termina_aqui')}</Button><Button onClick={() => setActive({ ...active, from: null })}>{t('comun.cancelar')}</Button></div>
          </>
        )}
      </section>
      {own.length === 0 ? <p className="small muted">{t('preparar.ancla_vacio')}</p> : (
        <ul className="cfg-list">
          {own.map((s) => {
            const of = slots.find((x) => x.period?.id === s.period_id), anchored = isAnchored(s, match.assets)
            return (
              <li key={s.id}>
                <button type="button" className="cfg-link num" onClick={() => player.current?.seek(s.t_start)}>{fmtTime(s.t_start)} – {fmtTime(s.t_end)}</button>
                <span className="small grow truncate">{of?.name}</span>
                {of && <TimeField clock value={anchored ? base(of) + (s.period_start_s ?? 0) : null} placeholder={t('preparar.sin_minuto')} label={t('preparar.ancla_minuto_de', { t: fmtTime(s.t_start) })} onCommit={(x) => setMinute(s, of, x)} onClear={() => save.mutate({ id: s.id, period_start_s: null })} />}
                <Button size="sm" variant="ghost" icon={<Trash2 size={14} />} aria-label={t('preparar.ancla_quitar', { t: fmtTime(s.t_start) })} onClick={() => remove.mutate(s.id)} />
              </li>
            )
          })}
        </ul>
      )}
      {slots.some((s) => s.period) && (
        <details className="cfg-details">
          <summary>{t('biblioteca.parte_ajustes')}</summary>
          {slots.map((s) => s.period && <PeriodSettings key={s.key} slot={s} />)}
        </details>
      )}
    </>
  )
}

/** Cortes, repeticiones y primeros planos que ha encontrado el análisis. No cuentan hasta que se aceptan. */
function Proposals() {
  const { match, asset, player } = useSetup()
  const items = match.segments.filter((s) => s.asset_id === asset?.id && s.kind !== 'play' && s.review_status === 'proposed').sort((a, b) => a.t_start - b.t_start)
  const job = relevantJobs(match.jobs).find((j) => j.kind === 'cuts' && j.asset_id === asset?.id)
  const searched = match.jobs.some((j) => j.kind === 'cuts' && j.asset_id === asset?.id && j.status === 'done')
  const search = useMatchAction(() => api.startAnalysis(asset!.id, { kind: 'cuts' }))
  const resolve = useMatchAction(({ ids, review_status }: { ids: string[]; review_status: 'confirmed' | 'rejected' }) => api.updateSegments(match.id, ids.map((id) => ({ id, review_status }))))
  if (!asset) return null
  return (
    <section className="cfg-section">
      <h4>{t('biblioteca.planos_titulo')}</h4>
      {job ? <JobRow job={job} /> : items.length === 0 && searched ? <p className="small muted">{t('biblioteca.planos_nada')}</p> : items.length === 0 ? (
        <div className="row wrap between">
          <p className="small muted">{t('biblioteca.planos_texto')}</p>
          <Button size="sm" busy={search.isPending} onClick={() => search.mutate()}>{t('biblioteca.planos_buscar')}</Button>
        </div>
      ) : (
        <>
          <div className="row between wrap">
            <span className="small">{tn('biblioteca.planos_n', items.length)}</span>
            <Button size="sm" icon={<CheckIcon size={14} />} busy={resolve.isPending} onClick={() => resolve.mutate({ ids: items.map((s) => s.id), review_status: 'confirmed' })}>{t('biblioteca.planos_aceptar_todos')}</Button>
          </div>
          <ul className="cfg-list">
            {items.map((s) => (
              <li key={s.id}>
                <button type="button" className="cfg-link num" onClick={() => player.current?.seek(s.t_start)}>{fmtTime(s.t_start)} – {fmtTime(s.t_end)}</button>
                <span className="small grow">{t(`biblioteca.tramo_${s.kind}`)}</span>
                <Button size="sm" variant="ghost" icon={<CheckIcon size={15} />} aria-label={t('biblioteca.planos_aceptar')} onClick={() => resolve.mutate({ ids: [s.id], review_status: 'confirmed' })} />
                <Button size="sm" variant="ghost" icon={<X size={15} />} aria-label={t('biblioteca.planos_rechazar')} onClick={() => resolve.mutate({ ids: [s.id], review_status: 'rejected' })} />
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  )
}

/** Descansos, repeticiones y tramos que no hay que contar. */
function OtherSegments() {
  const { match, asset, player } = useSetup()
  const [kind, setKind] = useState<(typeof OTHER)[number]>('replay')
  const [from, setFrom] = useState<number | null>(null)
  const create = useMatchAction((b: { t_start: number; t_end: number }) => api.createSegment(match.id, { asset_id: asset!.id, kind, ...b }), () => setFrom(null))
  const remove = useMatchAction((id: string) => api.deleteSegment(id))
  const items = match.segments.filter((s) => s.asset_id === asset?.id && s.kind !== 'play' && (s.review_status === 'confirmed' || s.review_status === 'corrected')).sort((a, b) => a.t_start - b.t_start)
  if (!asset) return null
  const finish = () => {
    const end = player.current?.time() ?? 0
    if (from === null) return
    if (Math.abs(end - from) < 0.05) return toast(t('biblioteca.tramo_vacio'), { tone: 'bad' })
    create.mutate({ t_start: Math.min(from, end), t_end: Math.max(from, end) })
  }
  return (
    <section className="cfg-section">
      <h4>{t('biblioteca.tramos_titulo')}</h4>
      <p className="small muted">{t('biblioteca.tramos_texto')}</p>
      <div className="row wrap">
        <Select className="cfg-auto" aria-label={t('biblioteca.tramo_que')} value={kind} onChange={(e) => setKind(e.target.value as typeof kind)}>
          {OTHER.map((k) => <option key={k} value={k}>{t(`biblioteca.tramo_${k}`)}</option>)}
        </Select>
        {from === null ? <Button onClick={() => setFrom(player.current?.time() ?? 0)}>{t('biblioteca.tramo_desde')}</Button> : (
          <><Button variant="primary" busy={create.isPending} onClick={finish}>{t('biblioteca.tramo_hasta', { desde: fmtTime(from) })}</Button>
            <Button variant="ghost" icon={<X size={15} />} aria-label={t('comun.cancelar')} onClick={() => setFrom(null)} /></>
        )}
      </div>
      <p className="xs muted">{t(`biblioteca.tramo_${kind}_ayuda`)}</p>
      {from !== null && <Notice>{t('biblioteca.tramo_a_medias')}</Notice>}
      {items.length > 0 && (
        <ul className="cfg-list">
          {items.map((s) => (
            <li key={s.id}>
              <button type="button" className="cfg-link num" onClick={() => player.current?.seek(s.t_start)}>{fmtTime(s.t_start)} – {fmtTime(s.t_end)}</button>
              <span className="small grow">{t(`biblioteca.tramo_${s.kind}`)}</span>
              <Button size="sm" variant="ghost" icon={<Trash2 size={14} />} aria-label={t('biblioteca.tramo_borrar', { que: t(`biblioteca.tramo_${s.kind}`) })} onClick={() => remove.mutate(s.id)} />
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
