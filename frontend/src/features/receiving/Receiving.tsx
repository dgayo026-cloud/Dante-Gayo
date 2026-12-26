/** Estudio de cada recepción: qué pasa antes, cómo la recibe y qué hace después. */
import { Check, Eye, Keyboard, Layers3, OctagonPause, Pencil, SquareCheck } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { Link } from 'react-router'
import { api } from '@/api/client'
import { refresh, refreshMatch, useAction } from '@/api/queries'
import type { EventInput, Id, MatchDetail, MatchEvent, TaxonomyDef } from '@/api/types'
import { AnnotationBar, TextPrompt } from '@/features/annotations/AnnotationBar'
import { AnnotationLayer } from '@/features/annotations/AnnotationLayer'
import type { Geometry } from '@/features/annotations/geometry'
import { useAnnotations, useDrawnPauses } from '@/features/annotations/useAnnotations'
import { AttrInput } from '@/features/editor/AttrInput'
import { ClipStage, useStage } from '@/features/editor/ClipStage'
import { cacheEvent, saveEvent, stepHistory } from '@/features/editor/edits'
import { PersonSelect } from '@/features/editor/EventFields'
import { EventRow } from '@/features/editor/EventRow'
import { focusFirst } from '@/features/editor/focusFirst'
import { LayersMenu } from '@/features/editor/LayersMenu'
import { editorUrl } from '@/features/editor/openInEditor'
import { usePeople } from '@/features/editor/people'
import { usePrefs } from '@/features/editor/prefs'
import { makeKeyOf } from '@/features/editor/QuickBar'
import { ShortcutGuide } from '@/features/editor/ShortcutGuide'
import { answerOf, applyPatch, nextStep, refinePatch, refineSteps, UNSEEN, type RefineStep } from '@/features/editor/tagging'
import { outcomeLabel, typeOf } from '@/features/editor/taxonomy'
import { useBindings, releasePointerFocus, useShortcuts } from '@/features/editor/useShortcuts'
import { useTrackWindows } from '@/features/editor/useTrackWindows'
import { VirtualList } from '@/features/editor/VirtualList'
import { byMatchOrder, mapTime } from '@/features/player/matchClock'
import { fmtNumber, t, tn } from '@/i18n'
import { usePlace } from '@/lib/session'
import { Button, Chip, cx, Empty, Field, Kbd, Modal, Notice, Segmented, Select, Status, toast } from '@/ui'
import { BLANK, crosses, matches, receptionWindow, tally, toggleFilter, writtenAttributes, type Filter } from './receiving'
import { Countdown, ReceptionBar } from './ReceptionBar'
import './receiving.css'

export function Receiving({ match, tax, events }: { match: MatchDetail; tax: TaxonomyDef; events: MatchEvent[] }) {
  const people = usePeople(match)
  const [place, setPlace] = usePlace(`recibir.${match.id}`, ['evento', 'jugador'])
  const playerId = place.jugador ?? match.main_player_id, currentId = place.evento
  const type = typeOf(tax, 'reception')!
  const steps = useMemo(() => refineSteps(tax, type), [tax, type])
  const all = useMemo(() => events.filter((e) => e.type === 'reception' && e.player_id === playerId && e.review_status !== 'rejected' && e.asset_id)
    .sort(byMatchOrder(match, (e) => e.t)), [events, playerId, match])
  const [filter, setFilter] = useState<Filter>({})
  const list = useMemo(() => all.filter((e) => matches(e, filter)), [all, filter])
  // Al contestar, la actual puede dejar de cumplir el filtro: se queda en pantalla hasta pasar a otra.
  const current = all.find((e) => e.id === currentId) ?? list[0] ?? null
  const [checked, setChecked] = useState<Set<Id>>(new Set())
  const [view, setView] = useState<'list' | 'summary'>('list')
  const picker = <PersonSelect aria-label={t('editor.jugador')} people={people} match={match} value={playerId} onChange={(id) => { setPlace({ jugador: id, evento: null }); setFilter({}); setChecked(new Set()) }} />

  if (!current) return (
    <div className="br-empty">
      <div className="br-who">{picker}</div>
      <Empty title={t(!playerId ? 'editor.br_elige_jugador' : 'editor.br_sin_recepciones')} action={playerId && <Link className="btn primary" to={editorUrl(match.id, { jugador: playerId })}>{t('editor.br_ir_etiquetar')}</Link>}>
        {t(!playerId ? 'editor.br_elige_jugador_ayuda' : 'editor.br_sin_recepciones_ayuda')}
      </Empty>
    </div>
  )
  const filtered = Object.keys(filter).length > 0
  const toggle = (id: Id) => setChecked((s) => { const n = new Set(s); if (!n.delete(id)) n.add(id); return n })
  return (
    <Study key={playerId} match={match} tax={tax} steps={steps} event={current} list={list} onGo={(evento) => setPlace({ evento })} onToggle={toggle} side={(goTo) => (
      <aside className="br-side">
        <div className="br-side-head">
          {picker}
          <Segmented label={t('editor.br_vista')} value={view} onChange={setView} options={[{ value: 'list', label: t('editor.br_lista', { n: all.length }) }, { value: 'summary', label: t('editor.br_resumen') }]} />
          {view === 'list' && <Select aria-label={t('editor.br_filtrar')} value="" onChange={(e) => { const [id, ...v] = e.target.value.split(':'); setFilter(toggleFilter(filter, id, v.join(':'))); e.currentTarget.blur() }}>
            <option value="">{t('editor.br_filtrar')}</option>
            {steps.map((s) => <optgroup key={s.id} label={s.label}>{[...s.options.map((o) => String(o.value)), BLANK].filter((v) => !filter[s.id]?.includes(v)).map((v) => <option key={v} value={`${s.id}:${v}`}>{valueLabel(steps, s.id, v)} ({all.filter((e) => matches(e, { [s.id]: [v] })).length})</option>)}</optgroup>)}
          </Select>}
          {filtered && <div className="row wrap">{Object.entries(filter).flatMap(([id, vs]) => vs.map((v) => <button key={id + v} type="button" className="chip br-filter" onClick={() => setFilter(toggleFilter(filter, id, v))}>{steps.find((s) => s.id === id)?.label}: {valueLabel(steps, id, v)} ×</button>))}
            <span className="xs muted">{t('editor.br_de', { a: list.length, b: all.length })}</span></div>}
        </div>
        {view === 'list' ? (
          list.length ? <VirtualList items={list} rowHeight={42} label={t('editor.br_titulo')} keyOf={(e) => e.id} current={current.id} render={(e) => (
            <EventRow event={e} hidePlayer selected={e.id === current.id} outcome={outcomeLabel(tax, e.outcome)} onOpen={() => goTo(e.id)}
              leading={<label className="ed-tick"><input type="checkbox" checked={checked.has(e.id)} aria-label={t('editor.seleccionar_x', { x: e.clock.label })} onChange={() => toggle(e.id)} /></label>}
              trailing={<span className="br-progress xs muted num">{steps.filter((s) => answerOf(e, s.id) !== null).length}/{steps.length}</span>} />
          )} /> : <div className="ed-pad"><Empty title={t('editor.br_filtro_vacio')} action={<Button size="sm" onClick={() => setFilter({})}>{t('editor.quitar_filtros')}</Button>} /></div>
        ) : <Summary events={all} steps={steps} filter={filter} onFilter={setFilter} />}
        <SelectionBar match={match} ids={[...checked]} visible={list.map((e) => e.id)} onChange={(ids) => setChecked(new Set(ids))} name={people.find((p) => p.id === playerId)?.name ?? ''} />
      </aside>
    )} />
  )
}

const valueLabel = (steps: RefineStep[], id: string, v: string) => (v === BLANK ? t('editor.br_sin_marcar') : steps.find((s) => s.id === id)?.options.find((o) => String(o.value) === v)?.label ?? v)

function Study({ match, tax, steps, event, list, onGo, onToggle, side }: {
  match: MatchDetail; tax: TaxonomyDef; steps: RefineStep[]; event: MatchEvent; list: MatchEvent[]; onGo: (id: Id) => void; onToggle: (id: Id) => void; side: (goTo: (id: Id) => void) => React.ReactNode
}) {
  const stage = useStage(true)
  const { layers, before, after, stopAtReception, set } = usePrefs()
  const [camera, setCamera] = useState<Id | null>(null)
  // Otra cámara solo si está sincronizada con la del evento.
  const synced = match.assets.filter((a) => a.play_url && mapTime(match.assets, event.asset_id, a.id, event.t) !== null)
  const asset = synced.find((a) => a.id === camera) ?? match.assets.find((a) => a.id === event.asset_id)!
  const at = mapTime(match.assets, event.asset_id, asset.id, event.t) ?? event.t
  const win = receptionWindow(at, before, after, asset.duration_s ?? at + after)
  const range = useMemo(() => ({ start: win.start, end: win.end }), [win.start, win.end])
  const [question, setQuestion] = useState(0)
  const [drawing, setDrawing] = useState(false), [textAt, setTextAt] = useState<Geometry | null>(null), [guide, setGuide] = useState(false)
  const annotations = useAnnotations(match.id, asset.id, stage.time, event.id)
  const pauses = useDrawnPauses(annotations.items, stage.player, layers.annotations.on && !drawing)
  const tracking = useTrackWindows(match.id, asset, stage.time)
  const bindings = useBindings('recibir')
  const keyOf = useMemo(() => makeKeyOf(bindings.keyOf), [bindings.keyOf])
  const last = useRef(0), ask = useRef<HTMLDivElement>(null)

  // Al cambiar de recepción se empieza por lo que falte por contestar.
  useEffect(() => { setQuestion(Math.max(0, nextStep(steps, event))) }, [event.id]) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    // Solo si las preguntas tienen su propio desplazamiento: en el móvil se movería la página entera y se perdería el vídeo.
    const box = ask.current
    if (box && box.scrollHeight > box.clientHeight) box.querySelector('.br-question.on')?.scrollIntoView({ block: 'nearest' })
  }, [question])

  const scene = useMemo(() => ({ data: tracking.data, layers, playerId: event.player_id, ownTeamId: event.team_id, labels: { proposed: t('editor.capa_propuesta') } }), [tracking.data, layers, event.player_id, event.team_id])
  const move = (dir: 1 | -1) => {
    const i = list.findIndex((e) => e.id === event.id)
    const next = i < 0 ? list[0] : list[i + dir]
    if (next) onGo(next.id); else toast(t(dir > 0 ? 'editor.br_ultima' : 'editor.br_primera'), { tone: 'info' })
  }
  const save = (patch: Partial<EventInput>) => {
    cacheEvent(match.id, applyPatch({ ...event, ...(patch.notes !== undefined && { notes: patch.notes }) }, { outcome: patch.outcome, attrs: patch.attrs as Record<string, unknown> | undefined }))
    void saveEvent(match.id, event.id, patch)
  }
  const answer = (index: number, value: string | boolean) => {
    const step = steps[index], same = answerOf(event, step.id) === value
    const patch = refinePatch(step.id, same ? null : value)
    save(patch)
    if (!same) { const next = nextStep(steps, applyPatch(event, patch), index + 1); setQuestion(next < 0 ? index : next) }
  }
  const goInstant = () => { stage.player.current?.pause(); stage.player.current?.seek(at) }

  useShortcuts(bindings, (id) => {
    if (id.startsWith('video.')) pauses.release()
    if (stage.runShortcut(id)) return true
    if (id.startsWith('respuesta.')) { const o = steps[question]?.options[Number(id.slice(10)) - 1]; if (o) answer(question, o.value); return !!o }
    switch (id) {
      case 'recibir.siguiente': move(1); break
      case 'recibir.anterior': move(-1); break
      case 'recibir.instante': goInstant(); break
      case 'recibir.elegir': onToggle(event.id); break
      case 'recibir.pregunta_siguiente': setQuestion((q) => (q + 1) % steps.length); break
      case 'recibir.pregunta_anterior': setQuestion((q) => (q - 1 + steps.length) % steps.length); break
      case 'general.deshacer': void stepHistory(match.id, 'undo'); break
      case 'general.rehacer': void stepHistory(match.id, 'redo'); break
      case 'general.guia': setGuide(true); break
      default: return false
    }
    return true
  })

  const position = list.findIndex((e) => e.id === event.id)
  const written = writtenAttributes(typeOf(tax, 'reception')!.attributes, tax.attributes)
  return (
    <div className="br" onClick={releasePointerFocus}>
      <div className="br-main">
        <ClipStage className="br-stage" stage={stage} match={match} asset={asset} range={range} scene={scene} itemKey={event.id} keyOf={keyOf}
          onPrev={() => move(-1)} onNext={() => move(1)} prevLabel={t('editor.at_recepcion_anterior')} nextLabel={t('editor.at_recepcion_siguiente')}
          onFrame={(now) => {
            pauses.onFrame(now)
            if (stopAtReception && stage.time.playing && crosses(last.current, now, at)) stage.player.current?.pause()
            last.current = now
          }}
          overlay={(box) => layers.annotations.on && <AnnotationLayer box={box} time={stage.time} state={annotations} opacity={layers.annotations.opacity} onAskText={setTextAt} />}
          banner={<Countdown time={stage.time} at={at} />}
          tools={<>
            {synced.length > 1 && <Select className="ed-asset" aria-label={t('editor.que_video')} value={asset.id} onChange={(e) => { setCamera(e.target.value); e.currentTarget.blur() }}>{synced.map((a, i) => <option key={a.id} value={a.id}>{a.label || t('editor.video_n', { n: i + 1 })}</option>)}</Select>}
            <Button variant="ghost" aria-label={t('editor.br_parar_al_recibir')} title={t('editor.br_parar_al_recibir')} pressed={stopAtReception} icon={<OctagonPause size={18} />} onClick={() => set({ stopAtReception: !stopAtReception })} />
            <Button variant="ghost" aria-label={t('editor.dibujar')} pressed={drawing} icon={<Pencil size={17} />} onClick={() => setDrawing(!drawing)} />
            <LayersMenu />
            <Button variant="ghost" aria-label={t('editor.at_guia')} icon={<Keyboard size={18} />} onClick={() => setGuide(true)} />
          </>} />
        <ReceptionBar time={stage.time} window={win} at={at} onSeek={(v) => stage.player.current?.seek(v)} />
        {drawing && <AnnotationBar state={annotations} time={stage.time} onUse={() => stage.player.current?.pause()} onClose={() => setDrawing(false)} />}
        <div className="br-head-row">
          <strong className="num">{event.clock.label}</strong>
          <span className="small muted">{position < 0 ? t('editor.br_fuera_de_filtro') : t('editor.br_posicion', { a: position + 1, b: list.length })}</span>
          <Button size="sm" onClick={goInstant}>{t('editor.at_instante')} <Kbd>{keyOf('recibir.instante')}</Kbd></Button>
          <Seconds label={t('editor.br_antes')} value={before} onChange={(v) => set({ before: v })} /><Seconds label={t('editor.br_despues_de')} value={after} onChange={(v) => set({ after: v })} />
          {(win.missingBefore > 0.05 || win.missingAfter > 0.05) && <Status tone="info">{t(win.missingBefore > 0.05 ? 'editor.br_corta_antes' : 'editor.br_corta_despues')}</Status>}
          {event.review_status === 'proposed' && <><Status tone="idle">{t('editor.estado_proposed')}</Status><Button size="sm" variant="primary" icon={<Check size={14} />} onClick={() => save({ review_status: 'confirmed' })}>{t('editor.confirmar')}</Button></>}
          <span className="grow" />
          <Link className="small muted" to={editorUrl(match.id, { asset: event.asset_id, t: event.t, evento: event.id })}>{t('editor.rv_abrir_editor')}</Link>
        </div>
        <div ref={ask} className="br-ask">
          {steps.map((s, i) => (
            // Al soltar y no al pulsar: las teclas que salen en la pregunta activa corren los botones, y el clic caería fuera. En captura, para que después mande la respuesta.
            <div key={s.id} className={cx('br-question', i === question && 'on')} onClickCapture={() => setQuestion(i)}>
              <span className="small">{s.label}</span>
              <div className="ed-choice" role="group" aria-label={s.label}>
                {s.options.map((o, k) => { const on = answerOf(event, s.id) === o.value; return <button key={String(o.value)} type="button" className={cx(on && 'on', o.value === UNSEEN && 'unseen')} aria-pressed={on} onClick={() => answer(i, o.value)}>{i === question && k < 9 && <Kbd>{keyOf(`respuesta.${k + 1}`)}</Kbd>}{o.label}</button> })}
              </div>
            </div>
          ))}
          {written.map((id) => <div key={id} className="br-question"><span className="small">{tax.attributes[id].label}</span><AttrInput key={event.id} def={tax.attributes[id]} value={event.attrs[id]} onChange={(v) => save({ attrs: { [id]: v } })} /></div>)}
        </div>
      </div>
      {side(onGo)}
      <TextPrompt at={textAt} state={annotations} onClose={() => setTextAt(null)} />
      {guide && <ShortcutGuide bindings={bindings} onClose={() => setGuide(false)} />}
    </div>
  )
}

function Seconds({ label, value, onChange }: { label: string; value: number; onChange: (v: number) => void }) {
  return <label className="row xs muted">{label}<Select className="br-seconds num" value={String(value)} onChange={(e) => { onChange(Number(e.target.value)); e.currentTarget.blur() }}>{[2, 3, 5, 8, 10, 15].map((s) => <option key={s} value={s}>{t('comun.segundos', { n: s })}</option>)}</Select></label>
}

/** Recuentos con su denominador. Cada valor es también un filtro. */
export function Summary({ events, steps, filter, onFilter }: { events: MatchEvent[]; steps: RefineStep[]; filter: Filter; onFilter: (f: Filter) => void }) {
  const counted = events.filter((e) => e.counts), out = events.length - counted.length
  const scan = steps.find((s) => s.id === 'scan'), looked = scan && tally(counted, scan)
  return (
    <div className="ed-panel-scroll">
      <Notice tone="info">{t('editor.br_aviso')}</Notice>
      {looked && <p className="br-lead">{looked.known ? t('editor.br_miro', { a: looked.values.find((v) => v.value === 'yes')?.n ?? 0, b: tn('editor.br_recepciones_vistas', looked.known) }) : t('editor.br_miro_nada')}{looked.unseen > 0 && ` ${t('editor.br_miro_no_se_ve', { n: looked.unseen })}`}{looked.blank > 0 && ` ${t('editor.br_miro_falta', { n: looked.blank })}`}</p>}
      {out > 0 && <Status tone="idle">{tn('editor.br_no_cuentan', out)}</Status>}
      {steps.map((s) => {
        const r = tally(counted, s)
        const row = (value: string, n: number, of: number | null, label: string) => {
          const on = filter[s.id]?.includes(value) ?? false
          return <button key={value} type="button" className={cx('br-value', on && 'on')} aria-pressed={on} disabled={!n && !on} onClick={() => onFilter(toggleFilter(filter, s.id, value))}>
            <span className="truncate">{label}</span><span className="br-meter" aria-hidden>{of !== null && of > 0 && <i style={{ width: `${(n / of) * 100}%` }} />}</span><span className="num">{of === null ? n : t('editor.br_n_de', { a: n, b: of })}</span></button>
        }
        return (
          <section key={s.id} className="ed-block"><h4>{s.label}</h4>
            {r.known > 0 ? r.values.map((v) => row(v.value, v.n, r.known, valueLabel(steps, s.id, v.value))) : <span className="xs muted">{t('editor.br_nada_anotado')}</span>}
            {(r.unseen > 0 || r.blank > 0) && <div className="br-rest">{r.unseen > 0 && row(UNSEEN, r.unseen, null, t('comun.no_se_ve'))}{r.blank > 0 && row(BLANK, r.blank, null, t('editor.br_sin_marcar'))}</div>}
          </section>
        )
      })}
    </div>
  )
}

function SelectionBar({ match, ids, visible, onChange, name }: { match: MatchDetail; ids: Id[]; visible: Id[]; onChange: (ids: Id[]) => void; name: string }) {
  const { before, after } = usePrefs()
  const [open, setOpen] = useState(false), [title, setTitle] = useState('')
  const everything = visible.length > 0 && visible.every((id) => ids.includes(id))
  const create = useAction(() => api.clipsFromEvents({ event_ids: ids, before_s: before, after_s: after, merge_overlaps: false, collection_name: title.trim() }), {
    onSuccess: (r) => { refresh(['clips'], ['collections']); refreshMatch(match.id); setOpen(false); onChange([]); toast(tn('editor.br_coleccion_hecha', r.clips.length), r.collection_id ? { action: { label: t('comun.ver'), run: () => void import('@/router').then((m) => m.router.navigate(`/clips/${r.collection_id}`)) } } : undefined) },
  })
  return (
    <footer className="br-select">
      <Button size="sm" variant="ghost" icon={<SquareCheck size={15} />} onClick={() => onChange(everything ? [] : [...new Set([...ids, ...visible])])}>{t(everything ? 'editor.quitar_seleccion' : 'editor.br_elegir_todas')}</Button>
      <span className="grow" />{ids.length > 0 && <Chip outline>{tn('editor.seleccionados', ids.length)}</Chip>}
      <Button size="sm" variant="primary" disabled={!ids.length} icon={<Layers3 size={15} />} onClick={() => { setTitle(t('editor.br_coleccion_nombre', { x: name })); setOpen(true) }}>{t('editor.br_crear_coleccion')}</Button>
      {open && (
        <Modal open title={t('editor.br_crear_coleccion')} onClose={() => setOpen(false)} footer={<><Button onClick={() => setOpen(false)}>{t('comun.cancelar')}</Button><Button variant="primary" disabled={!title.trim()} busy={create.isPending} onClick={() => create.mutate()}>{tn('editor.br_crear_con', ids.length)}</Button></>}>
          <Field label={t('editor.br_coleccion_titulo')} hint={t('editor.br_coleccion_ayuda', { a: fmtNumber(before, 0), b: fmtNumber(after, 0) })}>{(p) => <input {...p} ref={focusFirst} className="input" value={title} onChange={(e) => setTitle(e.target.value)} />}</Field>
          <p className="xs muted row"><Eye size={14} aria-hidden />{t('editor.br_aviso')}</p>
        </Modal>
      )}
    </footer>
  )
}
