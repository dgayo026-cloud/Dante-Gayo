/** Bandeja de revisión: un asunto cada vez, el vídeo en bucle y una tecla para cada respuesta. */
import { Check, Clock3, Crosshair, GitMerge, Keyboard, Pencil, X } from 'lucide-react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link } from 'react-router'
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
import { ACTIONS, countByKind, doneText, isIdentity, level, loopOf, nextAfter, queueOf, type Order } from './review'
import './review.css'

type Resolution = Parameters<typeof api.resolveReview>[1]

export function ReviewDesk({ match, tax, items, itemsKey, deferred, onDeferred }: {
  match: MatchDetail; tax: TaxonomyDef; items: ReviewItem[]; itemsKey: readonly unknown[]; deferred: boolean; onDeferred: (v: boolean) => void
}) {
  const people = usePeople(match)
  const stage = useStage(true)
  const [order, setOrder] = useState<Order>('priority'), [kind, setKind] = useState<ReviewItemKind | ''>('')
  const queue = useMemo(() => queueOf(match, items, order, kind), [match, items, order, kind])
  const counts = useMemo(() => countByKind(items), [items])
  const [{ asunto: currentId }, setPlace] = usePlace(`revision.${match.id}`, ['asunto'])
  const setCurrentId = useCallback((asunto: Id | null) => setPlace({ asunto }), [setPlace])
  const item = queue.find((i) => i.id === currentId) ?? queue[0] ?? null
  const [correcting, setCorrecting] = useState(false), [pointing, setPointing] = useState(false), [guide, setGuide] = useState(false)
  const [active, setActive] = useState(0), [keep, setKeep] = useState<Id | null>(null)
  const done = useRef<Id[]>([])
  const [resolved, setResolved] = useState(0)
  useEffect(() => { setCorrecting(false); setPointing(false); setActive(0); setKeep(null) }, [item?.id])

  const bindings = useBindings('revision')
  const keyOf = useMemo(() => makeKeyOf(bindings.keyOf), [bindings.keyOf])
  const asset = match.assets.find((a) => a.id === item?.asset_id) ?? match.assets[0]
  const tracking = useTrackWindows(match.id, asset, stage.time)
  const layers = usePrefs().layers
  const candidates = useMemo(() => item?.payload.candidates ?? [], [item])
  const ownTeamId = match.own_side === 'away' ? match.away_team_id : match.home_team_id
  const playerId = item?.payload.player_id ?? item?.event?.player_id ?? null
  const scene = useMemo(() => ({
    data: tracking.data, layers: { ...layers, marker: { ...layers.marker, on: true } }, playerId, ownTeamId, labels: { proposed: t('editor.capa_propuesta') },
    candidates: candidates.map((c, i) => ({ trackId: c.track_id, name: String(i + 1), active: i === active })),
  }), [tracking.data, layers, playerId, ownTeamId, candidates, active])

  const move = (dir: 1 | -1) => { if (!item) return; const i = queue.indexOf(item) + dir; if (queue[i]) setCurrentId(queue[i].id) }
  /** Reabre la última respuesta o, desde su aviso, una concreta. */
  const undo = useCallback(async (id = done.current.at(-1)) => {
    if (!id) { toast(t('editor.nada_que_deshacer'), { tone: 'info' }); return }
    try {
      await api.resolveReview(id, { action: 'reopen' })
      done.current = done.current.filter((x) => x !== id)
      setResolved(done.current.length); setCurrentId(id); toast(t('editor.rv_reabierto'))
    } catch (e) { toastError(e) } finally { refreshMatch(match.id) }
  }, [match.id, setCurrentId])
  const resolve = useAction(({ target, body }: { target: ReviewItem; body: Resolution }) => api.resolveReview(target.id, body), {
    // Se pasa al siguiente sin esperar al servidor. Si falla, el asunto vuelve a su sitio.
    onMutate: ({ target }) => { setCurrentId(nextAfter(queue, target.id)); queryClient.setQueryData<ReviewItem[]>(itemsKey, (d) => d?.filter((i) => i.id !== target.id)) },
    onSuccess: (_, { target, body }) => {
      done.current.push(target.id); setResolved(done.current.length)
      toast(t(doneText(target.kind, body.action)), { ms: 4000, action: { label: t('comun.deshacer'), run: () => void undo(target.id) } })
    },
    onError: (_, { target }) => setCurrentId(target.id),
    onSettled: () => refreshMatch(match.id),
  })
  const act = (body: Resolution) => { if (item) resolve.mutate({ target: item, body }) }
  const options = item ? ACTIONS[item.kind] : {}
  const accept = (i = active) => act({ action: 'accept', ...(candidates[i] && { track_id: candidates[i].track_id }) })
  const merge = () => { const ids = item?.payload.event_ids ?? []; act({ action: 'merge', keep_id: keep ?? ids[0] }) }
  const startCorrect = () => { if (item && isIdentity(item.kind)) { stage.player.current?.pause(); setPointing(true) } setCorrecting(true) }

  const pick = async (x: number, y: number) => {
    const at = stage.time.t
    if (!pointing) {
      const hit = trackUnder(tracking.data, at, x, y), i = candidates.findIndex((c) => c.track_id === hit?.id)
      if (i >= 0) setActive(i); else stage.player.current?.toggle()
      return
    }
    try {
      const { track } = await api.pickTrack(asset.id, { t: at, x, y })
      if (track) act({ action: 'correct', track_id: track.id, ...(playerId && { player_id: playerId }) }); else toast(t('editor.rv_nadie_ahi'), { tone: 'info' })
    } catch (e) { toastError(e) }
  }

  useShortcuts(bindings, (id) => {
    if (stage.runShortcut(id)) return true
    if (id === 'general.guia') { setGuide(true); return true }
    if (id === 'general.deshacer') { void undo(); return true }
    if (id === 'general.rehacer') { void stepHistory(match.id, 'redo'); return true }
    if (!item) return false
    if (id.startsWith('candidato.')) { const i = Number(id.slice(10)) - 1; if (candidates[i]) accept(i); return !!candidates[i] }
    switch (id) {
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

  return (
    <div className="rv" onClick={releasePointerFocus}>
      {item && (
        <ClipStage stage={stage} match={match} asset={asset} range={loopOf(item, asset.duration_s ?? item.t_end + 1)} scene={scene} itemKey={item.id} keyOf={keyOf}
          onPrev={() => move(-1)} onNext={() => move(1)} prevLabel={t('editor.at_elemento_anterior')} nextLabel={t('editor.at_elemento_siguiente')}
          overlay={(box) => <VideoSurface box={box} pointing={pointing} onClick={(x, y) => void pick(x, y)} onBox={() => toast(t('editor.rv_sin_recuadro'), { tone: 'info' })} />}
          banner={pointing && <div className="ed-banner"><Crosshair size={16} aria-hidden /><span>{t('editor.rv_senala')}</span><Button size="sm" onClick={() => { setPointing(false); setCorrecting(false) }}>{t('comun.cancelar')}</Button></div>}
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
                  <li key={c.track_id} className={cx(i === active && 'on')} onPointerEnter={() => setActive(i)}>
                    <Kbd>{keyOf(`candidato.${i + 1}`)}</Kbd><span className="grow"><span className="small">{t('editor.rv_parecido', { n: fmtNumber(c.score * 100, 0) })}</span><span className="xs muted">{c.reasons.join(' · ')}</span></span>
                    <Button size="sm" onClick={() => accept(i)} onFocus={() => setActive(i)}>{t('editor.rv_es_este')}</Button>
                  </li>
                ))}
              </ol>
            )}
            {item.kind === 'duplicate' && <Duplicates item={item} match={match} keep={keep ?? item.payload.event_ids?.[0] ?? null} onKeep={setKeep} onSee={(s) => stage.player.current?.seek(s)} />}
            {correcting && item.event && <CorrectEvent key={item.id} event={item.event} tax={tax} match={match} people={people} now={() => stage.time.t} onCancel={() => setCorrecting(false)} onSave={(patch) => act({ action: 'correct', patch })} />}
            {correcting && isIdentity(item.kind) && candidates.length > 0 && <OtherPlayer people={people} match={match} onChoose={(player) => act({ action: 'correct', track_id: candidates[active].track_id, player_id: player })} />}
            {item.kind === 'low_calibration' && <Link className="btn sm" to={`/partido/${match.id}/campo`}>{t('editor.rv_calibrar')}</Link>}

            {!(correcting && item.event) && (
              <div className="rv-actions">
                {options.accept && candidates.length < 2 && <Button variant="primary" icon={<Check size={16} />} onClick={() => accept()}>{t(options.accept)} <Kbd>{keyOf('revision.aceptar')}</Kbd></Button>}
                {options.merge && <Button variant="primary" icon={<GitMerge size={16} />} onClick={merge}>{t(options.merge)} <Kbd>{keyOf('revision.fusionar')}</Kbd></Button>}
                {options.correct && <Button icon={isIdentity(item.kind) ? <Crosshair size={16} /> : <Pencil size={15} />} pressed={correcting} onClick={startCorrect}>{t(options.correct)} <Kbd>{keyOf('revision.corregir')}</Kbd></Button>}
                {options.reject && <Button icon={<X size={16} />} onClick={() => act({ action: 'reject' })}>{t(options.reject)} <Kbd>{keyOf('revision.rechazar')}</Kbd></Button>}
                {!deferred && <Button variant="ghost" icon={<Clock3 size={15} />} onClick={() => act({ action: 'defer' })}>{t('editor.at_aplazar')} <Kbd>{keyOf('revision.aplazar')}</Kbd></Button>}
              </div>
            )}
            <Link className="xs muted" to={editorUrl(match.id, { asset: item.asset_id, t: item.t_start, evento: item.payload.event_id })}>{t('editor.rv_abrir_editor')}</Link>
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
      {guide && <ShortcutGuide bindings={bindings} onClose={() => setGuide(false)} />}
    </div>
  )
}

/** Las dos versiones de una misma acción. Queda la elegida; la otra le presta lo que le falte. */
function Duplicates({ item, match, keep, onKeep, onSee }: { item: ReviewItem; match: MatchDetail; keep: Id | null; onKeep: (id: Id) => void; onSee: (t: number) => void }) {
  const ids = item.payload.event_ids ?? []
  const q = useEvents(match.id, { ids })
  if (q.isError) return <ErrorBox error={q.error} onRetry={() => void q.refetch()} />
  if (!q.data) return <Loading height={56} />
  const pair = q.data
  return (
    <fieldset className="ed-radios"><legend className="small">{t('editor.cual_se_queda')}</legend>
      {pair.map((e) => <label key={e.id} className="check"><input type="radio" name="keep" checked={keep === e.id} onChange={() => { onKeep(e.id); onSee(e.t) }} />{[e.clock.label, e.type_label, e.player_name, t(`editor.origen_${e.source}`)].filter(Boolean).join(' · ')}</label>)}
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
