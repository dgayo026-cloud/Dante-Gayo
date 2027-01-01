/** Bandeja de revisión: un asunto cada vez, el vídeo en bucle y una tecla para cada respuesta. */
import { Check, Clock3, Crosshair, GitMerge, Keyboard, MoveHorizontal, Pencil, X } from 'lucide-react'
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { Link, useNavigate } from 'react-router'
import { api } from '@/api/client'
import { queryClient, refreshMatch, useAction, useEvents } from '@/api/queries'
import type { EventInput, Id, MatchDetail, MatchEvent, ReviewItem, ReviewItemKind, TaxonomyDef } from '@/api/types'
import { ClipStage, useStage } from '@/features/editor/ClipStage'
import { stepHistory } from '@/features/editor/edits'
import { EventFields, PersonSelect, TypeSelect } from '@/features/editor/EventFields'
import { VideoSurface } from '@/features/editor/IdentityTool'
import { trackUnder } from '@/features/editor/layers'
import { editorUrl } from '@/features/editor/openInEditor'
import { usePeople } from '@/features/editor/people'
import { usePrefs } from '@/features/editor/prefs'
import { makeKeyOf } from '@/features/editor/QuickBar'
import { ShortcutGuide } from '@/features/editor/ShortcutGuide'
import { applyPatch } from '@/features/editor/tagging'
import { typeOf } from '@/features/editor/taxonomy'
import { useBindings, releasePointerFocus, useShortcuts } from '@/features/editor/useShortcuts'
import { useTrackWindows } from '@/features/editor/useTrackWindows'
import { VirtualList } from '@/features/editor/VirtualList'
import { fmtNumber, t, tn } from '@/i18n'
import { usePlace } from '@/lib/session'
import { Button, cx, ErrorBox, Kbd, Loading, Select, Status, toast, toastError } from '@/ui'
import { Affected } from './Affected'
import { MANY, reachOf, type Change, type Reach } from './reach'
import { ACTIONS, countByKind, doneText, isBounce, isIdentity, level, loopOf, markSpan, nextAfter, queueOf, spanKind, spanLacks, type Answered, type Order, type Span } from './review'
import { SpanFix } from './SpanFix'
import './review.css'

type Resolution = Parameters<typeof api.resolveReview>[1]
/** Lo hecho en esta visita, para deshacerlo. Un tramo no responde al asunto: es un paso del partido. */
interface Done { target: Id; step?: Id }
/** La otra versión de una jugada repetida, cuando está en otro vídeo. */
type Spot = Pick<ReviewItem, 'asset_id' | 't_start' | 't_end'>

export function ReviewDesk({ match, tax, items, itemsKey, deferred, onDeferred, summary }: {
  match: MatchDetail; tax: TaxonomyDef; items: ReviewItem[]; itemsKey: readonly unknown[]; deferred: boolean; onDeferred: (v: boolean) => void
  /** Lo que va encima de la bandeja. Recibe cuál se está viendo y cómo abrir otro. */
  summary?: (current: Id | null, open: (id: Id) => void) => ReactNode
}) {
  const nav = useNavigate()
  const people = usePeople(match)
  const stage = useStage(true)
  const [order, setOrder] = useState<Order>('priority'), [kind, setKind] = useState<ReviewItemKind | ''>('')
  const queue = useMemo(() => queueOf(match, items, order, kind), [match, items, order, kind])
  const counts = useMemo(() => countByKind(items), [items])
  const [{ asunto: currentId }, setPlace] = usePlace(`revision.${match.id}`, ['asunto'])
  const setCurrentId = useCallback((asunto: Id | null) => setPlace({ asunto }), [setPlace])
  const item = queue.find((i) => i.id === currentId) ?? queue[0] ?? null
  const [correcting, setCorrecting] = useState(false), [pointing, setPointing] = useState(false), [guide, setGuide] = useState(false)
  const [active, setActive] = useState(0), [keep, setKeep] = useState<Id | null>(null), [other, setOther] = useState<Spot | null>(null)
  const [span, setSpan] = useState<Span | null>(null), [asking, setAsking] = useState<{ reach: Reach; go: () => void } | null>(null)
  const done = useRef<Done[]>([]), last = useRef<Answered | null>(null), checking = useRef(false)
  const [resolved, setResolved] = useState(0)
  useEffect(() => { setCorrecting(false); setPointing(false); setActive(0); setKeep(null); setOther(null); setSpan(null) }, [item?.id])

  const bindings = useBindings('revision')
  const keyOf = useMemo(() => makeKeyOf(bindings.keyOf), [bindings.keyOf])
  const asset = match.assets.find((a) => a.id === (other ?? item)?.asset_id) ?? match.assets[0]
  const tracking = useTrackWindows(match.id, asset, stage.time)
  const layers = usePrefs().layers
  const candidates = useMemo(() => item?.payload.candidates ?? [], [item])
  const ownTeamId = match.own_side === 'away' ? match.away_team_id : match.home_team_id
  const playerId = item?.payload.player_id ?? item?.event?.player_id ?? null
  /** De quién se habla al marcar un tramo. Puede ser alguien que no estaba entre los candidatos. */
  const spanTrack = span?.kind === 'identity' ? span.trackId : null
  const spanName = people.find((p) => p.id === span?.who)?.name ?? '?'
  const scene = useMemo(() => ({
    data: tracking.data, layers: { ...layers, marker: { ...layers.marker, on: true } }, playerId, ownTeamId, labels: { proposed: t('editor.capa_propuesta') },
    candidates: [
      ...candidates.map((c, i) => ({ trackId: c.track_id, name: String(i + 1), active: spanTrack ? c.track_id === spanTrack : i === active })),
      ...(spanTrack && !candidates.some((c) => c.track_id === spanTrack) ? [{ trackId: spanTrack, name: spanName, active: true }] : []),
    ],
  }), [tracking.data, layers, playerId, ownTeamId, candidates, active, spanTrack, spanName])

  const move = (dir: 1 | -1) => { if (!item) return; const i = queue.indexOf(item) + dir; if (queue[i]) setCurrentId(queue[i].id) }
  /** Abre un asunto aunque ahora no entre en el filtro. */
  const open = (id: Id) => { if (!queue.some((i) => i.id === id)) setKind(''); setCurrentId(id) }
  /** Quita lo último que se ha hecho o, desde su aviso, algo concreto. */
  const undo = useCallback(async (what = done.current.at(-1)) => {
    if (!what) { toast(t('editor.nada_que_deshacer'), { tone: 'info' }); return }
    const forget = () => { done.current = done.current.filter((x) => x !== what); setResolved(done.current.length); setCurrentId(what.target) }
    if (what.step) { await stepHistory(match.id, 'undo', what.step); forget(); return }
    try {
      await api.resolveReview(what.target, { action: 'reopen' })
      forget(); toast(t('editor.rv_reabierto'))
    } catch (e) { toastError(e) } finally { refreshMatch(match.id) }
  }, [match.id, setCurrentId])
  const finish = (what: Done, text: string) => {
    done.current.push(what); setResolved(done.current.length)
    toast(text, { ms: 4000, action: { label: t('comun.deshacer'), run: () => void undo(what) } })
  }
  const resolve = useAction(({ target, body }: { target: ReviewItem; body: Resolution }) => api.resolveReview(target.id, body), {
    // Se pasa al siguiente sin esperar al servidor. Si falla, el asunto vuelve a su sitio.
    onMutate: ({ target }) => { setCurrentId(nextAfter(queue, target.id)); queryClient.setQueryData<ReviewItem[]>(itemsKey, (d) => d?.filter((i) => i.id !== target.id)) },
    onSuccess: (_, { target, body }) => finish({ target: target.id }, t(doneText(target.kind, body.action))),
    onError: (e, { target }) => { toastError(e); setCurrentId(target.id) },
    onSettled: () => refreshMatch(match.id),
  })
  // Un tramo no quita el asunto de la lista: eso lo decide el servidor al volver a mirar qué queda sin aclarar.
  const fix = useAction(async ({ save }: { target: ReviewItem; save: () => Promise<unknown>; text: string }) => { await save(); return api.history(match.id, 1).catch(() => []) }, {
    onMutate: ({ target }) => { setSpan(null); setCurrentId(nextAfter(queue, target.id)) },
    onSuccess: (steps, { target, text }) => finish({ target: target.id, step: steps[0]?.id }, text),
    onError: (e, { target }) => { toastError(e); setCurrentId(target.id) },
    onSettled: () => refreshMatch(match.id),
  })
  /** Todo lo que se guarda pasa por aquí: una pulsación, un asunto, y si toca muchas jugadas primero se enseñan. */
  const send = (action: string, change: Change | null, run: () => void) => {
    if (!item || checking.current || isBounce(last.current, item.id, action, performance.now())) return
    const go = () => { last.current = { target: item.id, action, at: performance.now() }; run() }
    if (!change) { go(); return }
    checking.current = true
    void reachOf(match.id, change).then((reach) => { if (reach.n >= MANY) setAsking({ reach, go }); else go() }, toastError).finally(() => { checking.current = false })
  }
  const act = (body: Resolution, change: Change | null = null) => { if (item) send(body.action, change, () => resolve.mutate({ target: item, body })) }
  const options = item ? ACTIONS[item.kind] : {}
  /** La pista pasa a ser de ese jugador: en el trozo propuesto o, si se ha señalado a otro, en el que rodea a ese instante. */
  const isPlayer = (trackId: Id, player: Id | null, at?: number): Change | null => {
    const c = candidates.find((x) => x.track_id === trackId)
    return player ? { kind: 'is', assetId: asset.id, trackId, playerId: player, ...(c ? { t_start: c.t_start, t_end: c.t_end } : { t: at }) } : null
  }
  const accept = (i = active) => {
    const c = candidates[i], replay = match.segments.find((s) => s.id === item?.payload.segment_id && s.kind === 'replay')
    act({ action: 'accept', ...(c && { track_id: c.track_id }) }, c ? isPlayer(c.track_id, playerId) : replay ? { kind: 'replay', assetId: replay.asset_id, t_start: replay.t_start, t_end: replay.t_end } : null)
  }
  const merge = () => { const ids = item?.payload.event_ids ?? []; act({ action: 'merge', keep_id: keep ?? ids[0] }) }

  // Con el tramo abierto se puede ver hasta el final del vídeo: el bucle del asunto no dejaría salir de él. El reproductor
  // vuelve al principio cuando le cambian el rango, así que después se le devuelve al instante en el que estaba.
  const stay = useRef<number | null>(null), spanning = !!span
  useEffect(() => { if (stay.current !== null) { stage.player.current?.seek(stay.current); stay.current = null } }, [spanning, stage.player])
  const openSpan = (): Span | null => {
    const kind = item && spanKind(item)
    if (!item || !kind) return null
    stage.player.current?.pause(); setCorrecting(false); setPointing(false); stay.current = stage.time.t
    return kind === 'segment' ? { kind, start: item.t_start, end: item.t_end, trackId: null, who: null }
      : { kind, start: null, end: null, trackId: candidates[active]?.track_id ?? (item.event?.evidence.track_id as Id | undefined) ?? null, who: playerId }
  }
  const mark = (side: 'start' | 'end') => {
    const at = stage.time.t, s = span ?? openSpan()
    if (s) setSpan(markSpan(s, side, at))
    return !!s
  }
  const saveSpan = (what: 'is' | 'is_not') => {
    if (!item || !span) return
    const lacks = spanLacks(span)
    if (lacks) { toast(t(lacks), { tone: 'info' }); return }
    const reach = { ...(span.start !== null && { t_start: span.start }), ...(span.end !== null && { t_end: span.end }) }
    const action = what === 'is' ? 'accept' : 'reject'
    if (span.kind === 'segment') {
      const segment = match.segments.find((s) => s.id === item.payload.segment_id), limits = { t_start: span.start!, t_end: span.end! }
      send(action, segment?.kind === 'replay' ? { kind: 'replay', assetId: asset.id, ...limits } : null,
        () => fix.mutate({ target: item, text: t('editor.rv_tramo_corte_hecho'), save: () => api.updateSegment(item.payload.segment_id!, { ...limits, review_status: 'confirmed' }) }))
      return
    }
    const link = { track_id: span.trackId!, player_id: span.who!, ...reach }
    send(action, { kind: what, assetId: asset.id, trackId: span.trackId!, playerId: span.who!, ...reach }, () => fix.mutate({
      target: item, text: t(what === 'is' ? 'editor.id_aplicado' : 'editor.id_rechazado', { x: spanName }), save: () => api.linkTrack(asset.id, { ...link, status: what === 'is' ? 'confirmed' : 'rejected' }),
    }))
  }
  const startCorrect = () => { if (item && isIdentity(item.kind)) { stage.player.current?.pause(); setPointing(true) } setSpan(null); setCorrecting(true) }
  const abroad = item && editorUrl(match.id, { asset: item.asset_id, t: item.t_start, evento: item.payload.event_id })

  const pick = async (x: number, y: number) => {
    const at = stage.time.t
    if (!pointing && span?.kind !== 'identity') {
      const hit = trackUnder(tracking.data, at, x, y), i = candidates.findIndex((c) => c.track_id === hit?.id)
      if (i >= 0) setActive(i); else stage.player.current?.toggle()
      return
    }
    try {
      const { track } = await api.pickTrack(asset.id, { t: at, x, y })
      if (!track) toast(t('editor.rv_nadie_ahi'), { tone: 'info' })
      else if (span) setSpan((s) => s && { ...s, trackId: track.id })
      else act({ action: 'correct', track_id: track.id, ...(playerId && { player_id: playerId }) }, isPlayer(track.id, playerId, at))
    } catch (e) { toastError(e) }
  }

  /** Con un tramo abierto, elegir a un candidato dice de quién es el tramo; si no, responde al asunto. */
  const choose = (i: number) => { if (span?.kind === 'identity') setSpan({ ...span, trackId: candidates[i].track_id }); else accept(i) }

  useShortcuts(bindings, (id) => {
    if (stage.runShortcut(id)) return true
    if (id === 'general.guia') { setGuide(true); return true }
    if (id === 'general.deshacer') { void undo(); return true }
    if (id === 'general.rehacer') { void stepHistory(match.id, 'redo'); return true }
    if (!item) return false
    if (id.startsWith('candidato.')) { const i = Number(id.slice(10)) - 1; if (candidates[i]) choose(i); return !!candidates[i] }
    if (span && (id === 'revision.aceptar' || (id === 'revision.rechazar' && span.kind === 'identity'))) { saveSpan(id === 'revision.aceptar' ? 'is' : 'is_not'); return true }
    switch (id) {
      case 'revision.tramo': if (span) setSpan(null); else setSpan(openSpan()); return !!spanKind(item)
      case 'rango.inicio': return mark('start')
      case 'rango.fin': return mark('end')
      case 'rango.quitar': if (!span && !pointing && !correcting) return false; setSpan(null); setPointing(false); setCorrecting(false); break
      case 'revision.abrir': void nav(abroad!); break
      case 'revision.aceptar': if (candidates.length || options.accept) accept(); else return false; break
      case 'revision.corregir': if (options.correct) startCorrect(); else return false; break
      case 'revision.fusionar': if (options.merge) merge(); else return false; break
      case 'revision.rechazar': act({ action: 'reject' }); break
      case 'revision.aplazar': act({ action: 'defer' }); break
      case 'revision.anterior': move(-1); break
      case 'revision.siguiente': move(1); break
      default: return false
    }
    return true
  })

  const see = (e: MatchEvent) => { if (e.asset_id === asset.id) stage.player.current?.seek(e.t); else setOther({ asset_id: e.asset_id, t_start: e.t, t_end: e.t }) }
  const loop = item && loopOf(other ?? item, asset.duration_s ?? item.t_end + 1)
  return (
    <div className="rv" onClick={releasePointerFocus}>
      {summary?.(item?.id ?? null, open)}
      {item && (
        <ClipStage stage={stage} match={match} asset={asset} range={span ? { start: loop!.start, end: asset.duration_s ?? loop!.end } : loop!} scene={scene} itemKey={`${item.id} ${asset.id}`} keyOf={keyOf}
          onPrev={() => move(-1)} onNext={() => move(1)} prevLabel={t('editor.at_elemento_anterior')} nextLabel={t('editor.at_elemento_siguiente')}
          overlay={(box) => <VideoSurface box={box} pointing={pointing || span?.kind === 'identity'} onClick={(x, y) => void pick(x, y)} onBox={() => toast(t('editor.rv_sin_recuadro'), { tone: 'info' })} />}
          banner={span?.kind === 'identity' && !span.trackId ? <div className="ed-banner"><Crosshair size={16} aria-hidden /><span>{t('editor.rv_tramo_senala')}</span></div> : pointing && <div className="ed-banner"><Crosshair size={16} aria-hidden /><span>{t('editor.rv_senala')}</span><Button size="sm" onClick={() => { setPointing(false); setCorrecting(false) }}>{t('comun.cancelar')}</Button></div>}
          tools={<Button variant="ghost" aria-label={t('editor.at_guia')} icon={<Keyboard size={18} />} onClick={() => setGuide(true)} />} />
      )}
      <aside className="rv-side">
        {item && (
          <section className="rv-item" aria-live="polite">
            <div className="row between"><span className="small muted">{t(`editor.rv_clase_${item.kind}`)}</span><span className="num rv-clock">{item.clock.label}</span></div>
            <h3>{item.title}</h3>
            {item.description && <p className="small">{item.description}</p>}
            <p className="xs muted">{t('editor.rv_niveles', { a: t(`editor.nivel_${level(item.impact)}`), b: t(`editor.nivel_${level(item.uncertainty)}`) })}{item.event?.confidence != null && ` · ${t('editor.confianza')}: ${t('editor.confianza_valor', { n: fmtNumber(item.event.confidence * 100, 0) })}`}</p>

            {/* Una propuesta tiene un solo candidato y su explicación ya está arriba. */}
            {candidates.length > 0 && item.kind !== 'identity_proposal' && (
              <ol className="rv-candidates" aria-label={t('editor.rv_candidatos')}>
                {candidates.map((c, i) => (
                  <li key={c.track_id} className={cx((spanTrack ? c.track_id === spanTrack : i === active) && 'on')} onPointerEnter={() => setActive(i)}>
                    <Kbd>{keyOf(`candidato.${i + 1}`)}</Kbd><span className="grow"><span className="small">{t('editor.rv_parecido', { n: fmtNumber(c.score * 100, 0) })}</span><span className="xs muted">{c.reasons.join(' · ')}</span></span>
                    <Button size="sm" onClick={() => choose(i)} onFocus={() => setActive(i)}>{t('editor.rv_es_este')}</Button>
                  </li>
                ))}
              </ol>
            )}
            {item.kind === 'duplicate' && <Duplicates item={item} match={match} keep={keep ?? item.payload.event_ids?.[0] ?? null} onKeep={setKeep} onSee={see} />}
            {correcting && item.event && <CorrectEvent key={item.id} event={item.event} tax={tax} match={match} people={people} now={() => stage.time.t} onCancel={() => setCorrecting(false)} onSave={(patch) => act({ action: 'correct', patch })} />}
            {correcting && isIdentity(item.kind) && candidates.length > 0 && <OtherPlayer people={people} match={match} onChoose={(player) => act({ action: 'correct', track_id: candidates[active].track_id, player_id: player }, isPlayer(candidates[active].track_id, player))} />}
            {span && <SpanFix span={span} match={match} assetId={asset.id} people={people} keyOf={keyOf} onMark={mark} onWho={(who) => setSpan({ ...span, who })} onSave={saveSpan} onCancel={() => setSpan(null)} />}
            {item.kind === 'low_calibration' && <Link className="btn sm" to={`/partido/${match.id}/campo`}>{t('editor.rv_calibrar')}</Link>}

            {!span && !(correcting && item.event) && (
              <div className="rv-actions">
                {options.accept && candidates.length < 2 && <Button variant="primary" icon={<Check size={16} />} onClick={() => accept()}>{t(options.accept)} <Kbd>{keyOf('revision.aceptar')}</Kbd></Button>}
                {options.merge && <Button variant="primary" icon={<GitMerge size={16} />} onClick={merge}>{t(options.merge)} <Kbd>{keyOf('revision.fusionar')}</Kbd></Button>}
                {options.correct && <Button icon={isIdentity(item.kind) ? <Crosshair size={16} /> : <Pencil size={15} />} pressed={correcting} onClick={startCorrect}>{t(options.correct)} <Kbd>{keyOf('revision.corregir')}</Kbd></Button>}
                {spanKind(item) && <Button icon={<MoveHorizontal size={16} />} onClick={() => setSpan(openSpan())}>{t('editor.at_tramo')} <Kbd>{keyOf('revision.tramo')}</Kbd></Button>}
                {options.reject && <Button icon={<X size={16} />} onClick={() => act({ action: 'reject' })}>{t(options.reject)} <Kbd>{keyOf('revision.rechazar')}</Kbd></Button>}
                {!deferred && <Button variant="ghost" icon={<Clock3 size={15} />} onClick={() => act({ action: 'defer' })}>{t('editor.at_aplazar')} <Kbd>{keyOf('revision.aplazar')}</Kbd></Button>}
              </div>
            )}
            <Link className="xs muted rv-open" to={abroad!}>{t('editor.rv_abrir_editor')} <Kbd>{keyOf('revision.abrir')}</Kbd></Link>
          </section>
        )}
        <div className="rv-filters">
          <div className="row between"><strong className="small">{tn(deferred ? 'editor.rv_aplazados' : 'editor.rv_quedan', queue.length)}</strong>{resolved > 0 && <Status tone="good">{tn('editor.rv_resueltos', resolved)}</Status>}</div>
          <div className="ed-two">
            <Select aria-label={t('editor.rv_que_ver')} value={kind} onChange={(e) => setKind(e.target.value as ReviewItemKind | '')}>
              <option value="">{t('editor.rv_todo', { n: items.length })}</option>
              {[...counts].map(([k, n]) => <option key={k} value={k}>{t(`editor.rv_clase_${k}`)} ({n})</option>)}
            </Select>
            <Select aria-label={t('editor.rv_orden')} value={order} onChange={(e) => setOrder(e.target.value as Order)}><option value="priority">{t('editor.rv_orden_impacto')}</option><option value="time">{t('editor.rv_orden_tiempo')}</option></Select>
          </div>
          <Button size="sm" variant="ghost" onClick={() => onDeferred(!deferred)}>{t(deferred ? 'editor.rv_ver_pendientes' : 'editor.rv_ver_aplazados')}</Button>
        </div>
        <VirtualList items={queue} rowHeight={50} label={t('editor.rv_lista')} keyOf={(i) => i.id} current={item?.id} render={(i) => (
          <button type="button" className={cx('rv-row', i.id === item?.id && 'on')} aria-current={i.id === item?.id || undefined} onClick={() => setCurrentId(i.id)}>
            <span className="num">{i.clock.label}</span><span className="grow"><span className="truncate">{i.title}</span><span className="xs muted truncate">{t(`editor.rv_clase_${i.kind}`)}</span></span><span className="xs muted">{t('editor.rv_peso', { x: t(`editor.nivel_${level(i.impact)}`) })}</span>
          </button>
        )} />
      </aside>
      {asking && <Affected reach={asking.reach} people={people} onCancel={() => setAsking(null)} onSave={() => { setAsking(null); asking.go() }} />}
      {guide && <ShortcutGuide bindings={bindings} onClose={() => setGuide(false)} />}
    </div>
  )
}

/** Las dos versiones de una misma acción. Queda la elegida; la otra le presta lo que le falte. */
function Duplicates({ item, match, keep, onKeep, onSee }: { item: ReviewItem; match: MatchDetail; keep: Id | null; onKeep: (id: Id) => void; onSee: (e: MatchEvent) => void }) {
  const ids = item.payload.event_ids ?? []
  const q = useEvents(match.id, { ids })
  if (q.isError) return <ErrorBox error={q.error} onRetry={() => void q.refetch()} />
  if (!q.data) return <Loading height={56} />
  const pair = q.data, two = new Set(pair.map((e) => e.asset_id)).size > 1
  const video = (e: MatchEvent) => { const i = match.assets.findIndex((a) => a.id === e.asset_id); return match.assets[i]?.label || t('editor.video_n', { n: i + 1 }) }
  return (
    <fieldset className="ed-radios"><legend className="small">{t('editor.cual_se_queda')}</legend>
      {pair.map((e) => <label key={e.id} className="check"><input type="radio" name="keep" checked={keep === e.id} onChange={() => { onKeep(e.id); onSee(e) }} />{[two && video(e), e.clock.label, e.type_label, e.player_name, t(`editor.origen_${e.source}`)].filter(Boolean).join(' · ')}</label>)}
    </fieldset>
  )
}

function CorrectEvent({ event, tax, match, people, now, onSave, onCancel }: { event: MatchEvent; tax: TaxonomyDef; match: MatchDetail; people: Parameters<typeof EventFields>[0]['people']; now: () => number; onSave: (p: Partial<EventInput>) => void; onCancel: () => void }) {
  const [patch, setPatch] = useState<Partial<EventInput>>({})
  const draft = applyPatch({ ...event, ...patch, outcome: patch.outcome !== undefined ? patch.outcome : event.outcome, attrs: event.attrs, participants: (patch.participants as MatchEvent['participants'] | undefined) ?? event.participants }, { attrs: patch.attrs as Record<string, unknown> | undefined })
  const add = (p: Partial<EventInput>) => setPatch((old) => ({ ...old, ...p, ...((old.attrs || p.attrs) && { attrs: { ...old.attrs, ...p.attrs } }) }))
  return (
    <div className="rv-correct">
      <TypeSelect aria-label={t('editor.tipo')} tax={tax} value={draft.type} onChange={(type) => add({ type })} />
      <EventFields event={draft} type={typeOf(tax, draft.type)} tax={tax} match={match} people={people} onPatch={add} />
      <Button size="sm" onClick={() => add({ t: now() })}>{t(patch.t === undefined ? 'editor.rv_usar_instante' : 'editor.rv_instante_puesto')}</Button>
      <div className="row rv-save"><Button variant="primary" onClick={() => onSave(patch)}>{t('editor.rv_guardar_corregido')}</Button><Button variant="ghost" onClick={onCancel}>{t('comun.cancelar')}</Button></div>
    </div>
  )
}

function OtherPlayer({ people, match, onChoose }: { people: Parameters<typeof PersonSelect>[0]['people']; match: MatchDetail; onChoose: (id: Id) => void }) {
  const [who, setWho] = useState<Id | null>(null)
  return <div className="row"><PersonSelect aria-label={t('editor.id_quien_es')} people={people} match={match} value={who} onChange={setWho} empty={t('editor.id_elige')} /><Button size="sm" disabled={!who} onClick={() => onChoose(who!)}>{t('comun.guardar')}</Button></div>
}
