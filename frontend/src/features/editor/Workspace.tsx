/** Mesa de trabajo: vídeo, etiquetado rápido, cronología y panel. Une las piezas; cada una vive en su archivo. */
import { Crosshair, Keyboard, LocateFixed, PanelRightClose, PanelRightOpen, Pencil, RotateCcw } from 'lucide-react'
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from 'react'
import { api } from '@/api/client'
import { refresh, refreshMatch, useAction } from '@/api/queries'
import type { EventTypeDef, Id, MatchDetail, MatchEvent, PresetDef, TaxonomyDef } from '@/api/types'
import { AnnotationBar, TextPrompt } from '@/features/annotations/AnnotationBar'
import { AnnotationLayer } from '@/features/annotations/AnnotationLayer'
import type { Geometry } from '@/features/annotations/geometry'
import { useAnnotations, useDrawnPauses } from '@/features/annotations/useAnnotations'
import { useProposals } from '@/features/jobs/Proposals'
import { isActive } from '@/features/jobs/useJobs'
import { labelAt, mapRange, mapTime } from '@/features/player/matchClock'
import { TimeSource, useAtTime } from '@/features/player/timeSource'
import { ClockReadout, runVideoShortcut, Transport, useFullscreen } from '@/features/player/Transport'
import { VideoPlayer, type PlayerHandle } from '@/features/player/VideoPlayer'
import { fmtNumber, t, tn } from '@/i18n'
import { readSession, writeSession } from '@/lib/session'
import { fmtTime } from '@/lib/time'
import { Button, cx, Select, Status, toast, toastError } from '@/ui'
import { ClipsPanel } from './ClipsPanel'
import { EditorProvider, useEditor, type EditorContextValue } from './context'
import { ControlDialog } from './ControlDialog'
import { CoverageDialog, useCoverageText } from './CoverageDialog'
import { refreshSoon, saveEvent, toastUndo } from './edits'
import { RangeLabel } from './EventForm'
import { EventsPanel } from './EventsPanel'
import { canPointAgain, gapReason } from './gaps'
import { IdentityCard, VideoSurface, type Picked } from './IdentityTool'
import { followAt, trackUnder, type LayerData } from './layers'
import { LayersMenu } from './LayersMenu'
import { locateTarget } from './locate'
import { AskLoose, looseEvents } from './LooseEvents'
import { NotesPanel } from './NotesPanel'
import { Palette, type PaletteItem } from './Palette'
import { personLabel, sideLabel, sidesOf, usePeople } from './people'
import { usePrefs } from './prefs'
import { makeKeyOf, RefineBar, TypeBar } from './QuickBar'
import { SequenceDialog, useSequences } from './SequenceDialog'
import { ShortcutGuide } from './ShortcutGuide'
import type { TimeRange } from './tagging'
import { Timeline, type TimelineHandle, type TimelineItem } from './Timeline'
import { neighbour } from './timelineView'
import { TracksPanel } from './TracksPanel'
import { useBindings, releasePointerFocus, useShortcuts } from './useShortcuts'
import { useTagging } from './useTagging'
import { useTimelineModel } from './useTimelineModel'
import { useTrackWindows } from './useTrackWindows'
import { readTarget, useUrlState } from './useUrlState'
import { VideoLayers } from './VideoLayers'
import { perMinute, useWorkMeter } from './workMeter'
import { hasTarget, type EditorTarget } from './openInEditor'

type Tab = 'eventos' | 'pistas' | 'notas' | 'clips'
type Dialog = 'guide' | 'types' | 'players' | 'commands' | 'coverage' | null

export function Workspace({ match, tax, events }: { match: MatchDetail; tax: TaxonomyDef; events: MatchEvent[] }) {
  const people = usePeople(match)
  const placeKey = `editor.${match.id}`
  const initial = useMemo(() => {
    const asked = readTarget(new URLSearchParams(window.location.search))
    return locateTarget(match, events, hasTarget(asked) ? asked : { ...readSession<EditorTarget>(placeKey), ...(asked.jugador && { jugador: asked.jugador }) })
  }, []) // eslint-disable-line react-hooks/exhaustive-deps
  const time = useMemo(() => { const s = new TimeSource(); s.t = initial.t; return s }, [initial])
  const player = useRef<PlayerHandle>(null), timeline = useRef<TimelineHandle>(null), stage = useRef<HTMLDivElement>(null)

  const [start, setStart] = useState({ assetId: initial.assetId, t: initial.t })
  const [selectedId, setSelectedId] = useState<Id | null>(initial.eventId)
  const [playerId, setPlayerId] = useState<Id | null>(initial.playerId ?? match.main_player_id)
  const [teamId, setTeamId] = useState<Id | null>(null)          // equipo de las jugadas sin jugador
  const previous = useRef<{ player: Id | null; team: Id | null }>({ player: null, team: null })
  const [askLoose, setAskLoose] = useState(false)
  const [range, setRange] = useState<TimeRange | null>(null)
  const [loop, setLoop] = useState(false), [rate, setRate] = useState(1)
  const [tab, setTab] = useState<Tab>('eventos')
  const [dialog, setDialog] = useState<Dialog>(null)
  // Balón o secuencia abiertos: uno tocado en la cronología, o uno nuevo con el rango marcado (sin `id`).
  const [item, setItem] = useState<{ kind: TimelineItem['kind']; id: Id | null } | null>(null)
  const sequences = useSequences(match.id)
  const [pointing, setPointing] = useState(false), [picked, setPicked] = useState<Picked | null>(null)
  const [drawing, setDrawing] = useState(false), [textAt, setTextAt] = useState<Geometry | null>(null)
  const { muted, showPanel, showTypes, layers, set: setPrefs } = usePrefs()
  const fullscreen = useFullscreen(stage)

  const asset = match.assets.find((a) => a.id === start.assetId) ?? match.assets[0]
  const ownTeamId = match.own_side === 'away' ? match.away_team_id : match.home_team_id
  const selected = events.find((e) => e.id === selectedId) ?? null
  const person = people.find((p) => p.id === playerId) ?? null, sides = sidesOf(match)
  const placed = useCallback((e: MatchEvent, at = e.t) => mapTime(match.assets, e.asset_id, asset.id, at), [match.assets, asset.id])

  const switchTo = useCallback((assetId: Id, t: number) => {
    setPicked(null); time.set(t); setStart({ assetId, t })
    // El rango señala un momento del partido, no unos segundos de archivo: pasa a la otra cámara y, si allí no existe, desaparece.
    if (!range) return
    const there = mapRange(match.assets, asset.id, assetId, range)
    setRange(there); if (!there) setLoop(false)
  }, [asset.id, match.assets, range, time])
  const goTo = useCallback((t: number, assetId?: Id | null) => {
    const here = assetId ? mapTime(match.assets, assetId, asset.id, t) : t
    // La otra cámara puede no haber grabado ese momento: entonces se abre el vídeo que sí lo tiene.
    if (here !== null && (!assetId || (here >= 0 && here <= (asset.duration_s ?? Infinity)))) player.current?.seek(here)
    else if (assetId) switchTo(assetId, t)
  }, [asset.id, asset.duration_s, match.assets, switchTo])

  const here = (): EditorTarget => ({ asset: match.assets.length > 1 ? asset.id : null, t: time.t, evento: selectedId, jugador: playerId === match.main_player_id ? null : playerId })
  // Al salir se apunta dónde se estaba, aunque el vídeo siguiera en marcha: al volver por la pestaña se retoma ahí.
  const leaving = useRef(here)
  leaving.current = here
  useEffect(() => () => writeSession(placeKey, leaving.current()), [placeKey])
  const markUrl = useUrlState(
    here,
    (target: EditorTarget) => {
      const to = locateTarget(match, events, { ...target, asset: target.asset ?? asset.id })
      setSelectedId(to.eventId); if (to.playerId) setPlayerId(to.playerId)
      if (to.assetId === asset.id) player.current?.seek(to.t); else switchTo(to.assetId, to.t)
    },
  )
  const select = useCallback((id: Id | null, opts: { seek?: boolean } = {}) => {
    setSelectedId(id)
    if (id) {
      setTab('eventos')
      const e = events.find((x) => x.id === id)
      if (e && opts.seek !== false) goTo(e.t, e.asset_id)
    }
    markUrl()
  }, [events, goTo, markUrl])
  const choosePlayer = (id: Id | null, team: Id | null = null) => {
    if (id !== playerId || team !== teamId) previous.current = { player: playerId, team: teamId }
    // Solo se pregunta al pasar de «nadie» a alguien: cambiar de un jugador a otro no dice nada de las sueltas.
    if (id && !playerId && looseEvents(events).length) setAskLoose(true)
    setPlayerId(id); setTeamId(id ? null : team)
  }
  useEffect(() => { markUrl() }, [playerId, asset.id, markUrl])

  const isPlaying = useCallback(() => time.playing, [time])
  const meter = useWorkMeter(match.id, isPlaying)
  const tagging = useTagging(match.id, tax, meter.addEvent)
  const annotations = useAnnotations(match.id, asset.id, time, selectedId)
  const pauses = useDrawnPauses(annotations.items, player, layers.annotations.on && !drawing)
  const tracking = useTrackWindows(match.id, asset, time)
  const bindings = useBindings('editor', tax)
  const keyOf = useMemo(() => makeKeyOf(bindings.keyOf), [bindings.keyOf])

  const context = useMemo((): EditorContextValue => ({
    match, asset, tax, events, people, time, playerId, range, setRange, goTo, select,
    timeIn: (id) => (id ? mapTime(match.assets, asset.id, id, time.t) : time.t), pause: () => player.current?.pause(),
  }), [match, asset, tax, events, people, time, playerId, range, goTo, select])

  // ── Etiquetar ──
  const tag = (type: EventTypeDef, preset?: PresetDef) => {
    tagging.create(type, { t: time.t, assetId: asset.id, playerId, teamId, range }, preset)
    if (range && type.kind === 'episode') setRange(null)
  }
  const usePreset = (p: PresetDef) => { const type = tax.types.find((x) => x.id === p.type); if (type) tag(type, p) }
  const remove = useCallback(async (e: Pick<MatchEvent, 'id' | 'type_label' | 'clock'>) => {
    try {
      await api.deleteEvent(e.id)
      setSelectedId((id) => (id === e.id ? null : id)); refreshSoon(match.id, 0)
      void toastUndo(match.id, t('editor.borrado', { x: `${e.type_label} ${e.clock.label}` }))
    } catch (err) { toastError(err) }
  }, [match.id])

  // ── Moverse por los eventos ──
  const sorted = useMemo(() => events.flatMap((e) => { const at = e.review_status === 'rejected' ? null : placed(e); return at === null ? [] : [{ id: e.id, t: at }] }).sort((a, b) => a.t - b.t), [events, placed])
  const jump = (dir: 1 | -1) => { const e = neighbour(sorted, time.t, dir, selectedId); if (e) select(e.id) }

  // ── Rango y bucle ──
  const eventRange = useMemo(() => {
    if (!selected) return null
    const a = placed(selected, selected.clip.t_start), b = placed(selected, selected.clip.t_end)
    return a !== null && b !== null ? { start: a, end: b } : null
  }, [selected, placed])
  const looped = loop ? range ?? eventRange : null
  const toggleLoop = () => { if (!loop && !range && !eventRange) toast(t('editor.bucle_sin_rango'), { tone: 'info' }); else setLoop(!loop) }
  const mark = (side: 'start' | 'end') => {
    const at = time.t, end = asset.duration_s ?? at
    setRange((r) => (side === 'start' ? { start: at, end: r && r.end > at ? r.end : Math.min(end, at + 10) } : { start: r && r.start < at ? r.start : Math.max(0, at - 10), end: at }))
  }
  const createClip = useAction(() => api.createClip({ match_id: match.id, asset_id: asset.id, t_start: range!.start, t_end: range!.end, title: t('editor.clip_titulo', { t: labelAt(match, asset.id, range!.start) }), player_id: playerId }), {
    onSuccess: () => { refresh(['clips']); refreshMatch(match.id); toast(t('editor.clip_creado')); setTab('clips'); setPrefs({ showPanel: true }) },
  })
  const exclude = useAction(() => api.createSegment(match.id, { asset_id: asset.id, kind: 'excluded', t_start: range!.start, t_end: range!.end }), {
    onSuccess: () => { refreshMatch(match.id); setRange(null); void toastUndo(match.id, t('editor.rango_excluido')) },
  })

  // ── Señalar jugadores ──
  const pick = async (x: number, y: number) => {
    const at = time.t
    try { const r = await api.pickTrack(asset.id, { t: at, x, y }); setPicked({ t: at, x, y, track: r.track, box: r.box, drawn: false }) } catch (e) { toastError(e) }
  }
  const startPointing = useCallback(() => { player.current?.pause(); setDrawing(false); setPicked(null); setPointing(true) }, [])
  const onSurface = (x: number, y: number) => {
    if (pointing || (!time.playing && trackUnder(tracking.data, time.t, x, y))) void pick(x, y)
    else if (picked) setPicked(null)
    else { pauses.release(); player.current?.toggle() }
  }

  const back = () => {
    if (picked || pointing) { setPicked(null); setPointing(false) } else if (drawing) setDrawing(false)
    else if (range) { setRange(null) } else if (selectedId) select(null); else return false
    return true
  }
  const run = (id: string): boolean => {
    if (id.startsWith('tipo.')) { const x = tax.types.find((y) => y.id === id.slice(5)); if (x) tag(x); return !!x }
    if (id.startsWith('preset.')) { const x = tax.presets.find((y) => y.id === id.slice(7)); if (x) usePreset(x); return !!x }
    if (/^matiz\.\d$/.test(id)) { tagging.answerNth(Number(id.slice(6))); return true }
    if (id.startsWith('video.')) {
      pauses.release()
      return runVideoShortcut(id, { player: player.current, rate, setRate, toggleMuted: () => setPrefs({ muted: !muted }), toggleFullscreen: fullscreen.toggle, toggleLoop })
    }
    switch (id) {
      case 'matiz.saltar': tagging.skip(); break
      case 'evento.anterior': jump(-1); break
      case 'evento.siguiente': jump(1); break
      case 'evento.buscar_tipo': setDialog('types'); break
      case 'evento.ficha': if (!selectedId && !tagging.last?.id) return false; setPrefs({ showPanel: true }); select(selectedId ?? tagging.last!.id, { seek: false }); break
      case 'evento.borrar': { const e = selected ?? events.find((x) => x.id === tagging.last?.id); if (!e) return false; void remove(e); if (e.id === tagging.last?.id) tagging.dismiss(); break }
      case 'rango.inicio': mark('start'); break
      case 'rango.fin': mark('end'); break
      case 'rango.quitar': return back()
      case 'rango.clip': if (range) createClip.mutate(); else toast(t('editor.marca_un_rango'), { tone: 'info' }); break
      case 'rango.revisado': setDialog('coverage'); break
      case 'zoom.mas': timeline.current?.zoom(1.6); break
      case 'zoom.menos': timeline.current?.zoom(1 / 1.6); break
      case 'zoom.todo': timeline.current?.fit(); break
      case 'jugador.elegir': setDialog('players'); break
      case 'jugador.anterior': choosePlayer(previous.current.player, previous.current.team); break
      case 'jugador.senalar': if (pointing) setPointing(false); else startPointing(); break
      case 'general.deshacer': void tagging.travel('undo'); break
      case 'general.rehacer': void tagging.travel('redo'); break
      case 'general.ordenes': setDialog('commands'); break
      case 'general.guia': setDialog('guide'); break
      default: return false
    }
    return true
  }
  useShortcuts(bindings, run)
  const proposals = useProposals(match, asset.id)

  const typeItems = (): PaletteItem[] => [
    ...tax.types.map((x): PaletteItem => ({ id: `tipo.${x.id}`, label: x.label, group: tax.families.find((f) => f.id === x.family)?.label ?? x.family, key: keyOf(`tipo.${x.id}`), run: () => tag(x) })),
    ...tax.presets.map((x): PaletteItem => ({ id: `preset.${x.id}`, label: x.label, group: t('editor.preajuste'), key: keyOf(`preset.${x.id}`), run: () => usePreset(x) })),
  ]
  const playerItems = (): PaletteItem[] => [
    ...people.map((p): PaletteItem => ({ id: p.id, label: personLabel(p), hint: match.teams.find((x) => x.id === p.teamId)?.name, group: match.teams.find((x) => x.id === p.teamId)?.name ?? t('editor.no_apuntados'), run: () => choosePlayer(p.id) })),
    ...sides.map((s): PaletteItem => ({ id: `equipo.${s.id}`, label: sideLabel(s), hint: s.name, group: s.name, run: () => choosePlayer(null, s.id) })),
    { id: 'nadie', label: t(sides.length ? 'editor.sin_jugador_ni_equipo' : 'editor.sin_jugador'), group: '', run: () => choosePlayer(null) },
  ]
  const commandItems = (): PaletteItem[] => [
    ...bindings.defs.filter((d) => !/^(tipo|preset|matiz|zoom)\./.test(d.id) && d.id !== 'general.ordenes').map((d): PaletteItem => ({ id: d.id, label: d.label, group: t(`editor.grupo_${d.group}`), key: keyOf(d.id), run: () => run(d.id) })),
    ...(proposals.tracked.length && !(proposals.job && isActive(proposals.job)) ? [{ id: 'proponer', label: t('biblioteca.proponer'), group: t('editor.analisis'), run: () => proposals.start.mutate() }] : []),
  ]

  const scene = useMemo(() => ({ data: tracking.data, layers, playerId, ownTeamId, labels: { proposed: t('editor.capa_propuesta') } }), [tracking.data, layers, playerId, ownTeamId])
  const speed = perMinute(meter.work)

  return (
    <EditorProvider value={context}>
      <div className={cx('ed', !showPanel && 'no-panel')} onClick={releasePointerFocus}>
        <div ref={stage} className="ed-stage">
          <div className="ed-video">
            <VideoPlayer key={asset.id} ref={player} asset={asset} initialTime={start.t} rate={rate} muted={muted} range={looped} loop={loop}
              onFrame={(at) => { time.set(at); pauses.onFrame(at); if (!time.playing) markUrl() }} onPlayState={(on) => { time.setPlaying(on); if (!on) markUrl() }}>
              {(box) => (
                <>
                  <VideoLayers box={box} time={time} scene={scene} />
                  <VideoSurface box={box} pointing={pointing} onClick={onSurface} onBox={(b) => setPicked({ t: time.t, x: b.x + b.w / 2, y: b.y, track: null, box: b, drawn: true })} />
                  {layers.annotations.on && <AnnotationLayer box={box} time={time} state={annotations} opacity={layers.annotations.opacity} onAskText={setTextAt} />}
                  {picked && <IdentityCard key={`${picked.t}|${picked.x}|${picked.y}`} picked={picked} box={box} onClose={() => { setPicked(null); setPointing(false) }} />}
                </>
              )}
            </VideoPlayer>
            <div className="ed-over">
              {pointing && !picked && <div className="ed-banner"><Crosshair size={16} aria-hidden /><span>{t('editor.senalar_ayuda')}</span><Button size="sm" onClick={() => setPointing(false)}>{t('comun.cancelar')}</Button></div>}
              {pauses.holding && <div className="ed-banner"><Status tone="info">{t('editor.pausa_dibujada', { n: fmtNumber(pauses.holding.geometry.hold_s ?? 2, 1) })}</Status><Button size="sm" onClick={() => { pauses.release(); player.current?.play() }}>{t('comun.continuar')}</Button></div>}
              {!pointing && !picked && !drawing && layers.marker.on && playerId && <FollowNotice time={time} data={tracking.data} playerId={playerId} name={person?.name ?? ''} onPoint={startPointing} />}
            </div>
          </div>
          {drawing && <div className="ed-draw"><div><AnnotationBar state={annotations} time={time} onUse={() => player.current?.pause()} onClose={() => setDrawing(false)} /></div></div>}
          <Transport player={player} time={time} rate={rate} onRate={setRate} muted={muted} onMuted={(m) => setPrefs({ muted: m })} loop={loop} onLoop={toggleLoop} loopLabel={t(range ? 'editor.bucle_rango' : 'editor.bucle_evento')}
            onPrev={() => jump(-1)} onNext={() => jump(1)} fullscreen={fullscreen} keyOf={keyOf} clock={<ClockReadout time={time} match={match} assetId={asset.id} />}>
            {match.assets.length > 1 && (
              <Select className="ed-asset" aria-label={t('editor.que_video')} value={asset.id} onChange={(e) => { switchTo(e.target.value, mapTime(match.assets, asset.id, e.target.value, time.t) ?? 0); e.currentTarget.blur() }}>
                {match.assets.map((a, i) => <option key={a.id} value={a.id}>{a.label || t('editor.video_n', { n: i + 1 })}{a.id !== asset.id && mapTime(match.assets, asset.id, a.id, 0) !== null ? ` · ${t('editor.misma_jugada')}` : ''}</option>)}
              </Select>
            )}
            <Button variant="ghost" aria-label={t('editor.at_jugador_senalar')} title={`${t('editor.at_jugador_senalar')} (${keyOf('jugador.senalar')})`} pressed={pointing} icon={<Crosshair size={18} />} onClick={() => (pointing ? setPointing(false) : startPointing())} />
            <Button variant="ghost" aria-label={t('editor.dibujar')} pressed={drawing} icon={<Pencil size={17} />} onClick={() => { setPointing(false); setDrawing(!drawing) }} />
            <LayersMenu />
            <Button variant="ghost" aria-label={t('editor.at_guia')} title={`${t('editor.at_guia')} (${keyOf('general.guia')})`} icon={<Keyboard size={18} />} onClick={() => setDialog('guide')} />
            <Button variant="ghost" className="ed-panel-toggle" aria-label={t(showPanel ? 'editor.ocultar_panel' : 'editor.mostrar_panel')} icon={showPanel ? <PanelRightClose size={18} /> : <PanelRightOpen size={18} />} onClick={() => setPrefs({ showPanel: !showPanel })} />
          </Transport>
          <TypeBar tax={tax} keyOf={keyOf} player={person} side={sides.find((s) => s.id === teamId) ?? null} onPlayer={() => setDialog('players')} onType={(x) => tag(x)} onPreset={usePreset} onSearch={() => setDialog('types')} open={showTypes} onToggle={() => setPrefs({ showTypes: !showTypes })} />
          <RefineBar last={tagging.last} clock={tagging.last ? labelAt(match, tagging.last.assetId, tagging.last.t) : ''} keyOf={keyOf} onAnswer={tagging.answer} onSkip={tagging.skip} onStep={tagging.goStep} onUndo={() => void tagging.travel('undo')} onOpen={() => run('evento.ficha')} />
        </div>

        <aside className="ed-panel" aria-label={t('editor.panel')}>
          <div className="ed-tabs" role="tablist">
            {(['eventos', 'pistas', 'notas', 'clips'] as const).map((x) => <button key={x} type="button" role="tab" aria-selected={tab === x} onClick={() => setTab(x)}>{t(`editor.pestana_${x}`)}</button>)}
          </div>
          <div className="ed-panel-body" role="tabpanel">
            {tab === 'eventos' && <EventsPanel selected={selected} createdId={tagging.last?.id ?? null} onDelete={(e) => void remove(e)} />}
            {tab === 'pistas' && <TracksPanel onPoint={startPointing} />}
            {tab === 'notas' && <NotesPanel annotations={annotations} onDraw={() => setDrawing(true)} />}
            {tab === 'clips' && <ClipsPanel onCreate={() => createClip.mutate()} onPlay={(c) => { goTo(c.t_start, c.asset_id); if (c.asset_id === asset.id) { setRange({ start: c.t_start, end: c.t_end }); setLoop(true); player.current?.play() } }} />}
          </div>
          <footer className="ed-meter xs muted" title={t('editor.medidor_ayuda')}>
            <span className="num">{t('editor.medidor_tiempo', { t: fmtTime(meter.work.activeMs / 1000) })}</span><span className="num">{tn('editor.n_eventos', meter.work.events)}</span>
            <span className="num">{speed === null ? t('editor.medidor_pronto') : t('editor.medidor_ritmo', { n: fmtNumber(speed, 1) })}</span><span className="grow" />
            <Button size="sm" variant="ghost" aria-label={t('editor.medidor_reiniciar')} icon={<RotateCcw size={13} />} onClick={meter.reset} />
          </footer>
        </aside>

        <TimelineDock match={match} tax={tax} events={events} playerId={playerId} ownTeamId={ownTeamId} handle={timeline} selectedId={selectedId}
          onRange={setRange} onSeek={(at) => { pauses.release(); player.current?.seek(at) }} onSelect={(id) => select(id)} onItem={setItem}
          onClipEdges={(id, clip) => { const e = events.find((x) => x.id === id), at = e && placed(e); if (e && at !== null && at !== undefined) void saveEvent(match.id, id, { clip_start: Math.max(0, clip.start + e.t - at), clip_end: clip.end + e.t - at }) }}
          toolbar={range ? (
            <>
              <RangeLabel start={range.start} end={range.end} />
              <Button size="sm" pressed={loop} onClick={toggleLoop}>{t('editor.repetir')}</Button>
              <Button size="sm" busy={createClip.isPending} onClick={() => createClip.mutate()}>{t('editor.crear_clip')}</Button>
              <Button size="sm" onClick={() => setItem({ kind: 'sequence', id: null })}>{t('editor.sec_crear')}</Button>
              <Button size="sm" onClick={() => setItem({ kind: 'control', id: null })}>{t('editor.balon_marcar')}</Button>
              <Button size="sm" onClick={() => setDialog('coverage')}>{t('editor.marcar_revisado')}</Button>
              <Button size="sm" busy={exclude.isPending} title={t('editor.excluir_ayuda')} onClick={() => exclude.mutate()}>{t('editor.excluir_rango')}</Button>
              <Button size="sm" variant="ghost" onClick={() => { setRange(null); setLoop(false) }}>{t('editor.at_rango_quitar')}</Button>
            </>
          ) : <><Button size="sm" variant="ghost" onClick={() => setDialog('coverage')}>{t('editor.marcar_revisado')}…</Button><span className="xs muted ed-with-keys">{t('editor.cronologia_ayuda')}</span></>} />

        {dialog === 'guide' && <ShortcutGuide bindings={bindings} onClose={() => setDialog(null)} />}
        {dialog === 'types' && <Palette title={t('editor.at_buscar_tipo')} items={typeItems()} onClose={() => setDialog(null)} />}
        {dialog === 'players' && <Palette title={t('editor.at_jugador_elegir')} items={playerItems()} onClose={() => setDialog(null)} />}
        {dialog === 'commands' && <Palette title={t('editor.at_ordenes')} items={commandItems()} onClose={() => setDialog(null)} />}
        {dialog === 'coverage' && <CoverageDialog onClose={() => setDialog(null)} />}
        {item?.kind === 'control' && <ControlDialog id={item.id} onClose={() => setItem(null)} />}
        {item?.kind === 'sequence' && (!item.id || sequences.some((s) => s.id === item.id)) && <SequenceDialog sequence={sequences.find((s) => s.id === item.id)} onClose={() => setItem(null)} />}
        {askLoose && person && <AskLoose matchId={match.id} events={looseEvents(events)} player={person} onClose={() => setAskLoose(false)} />}
        <TextPrompt at={textAt} state={annotations} onClose={() => setTextAt(null)} />
      </div>
    </EditorProvider>
  )
}

/** Aparte porque necesita el contexto, y para no recalcular la cronología con cada cambio del panel. */
function TimelineDock({ match, tax, events, playerId, ownTeamId, handle, ...rest }: {
  match: MatchDetail; tax: TaxonomyDef; events: MatchEvent[]; playerId: Id | null; ownTeamId: Id | null; handle: RefObject<TimelineHandle | null>; selectedId: Id | null
  onRange: (r: TimeRange | null) => void; onSeek: (t: number) => void; onSelect: (id: Id) => void; onItem: (item: TimelineItem) => void; onClipEdges: (id: Id, clip: TimeRange) => void; toolbar: ReactNode
}) {
  const { asset, time, range } = useEditor()
  const model = useTimelineModel(match, asset, tax, events, playerId, ownTeamId, useCoverageText())
  return <Timeline ref={handle} model={model} time={time} range={range} {...rest} />
}

/** Aviso cuando no se ve al jugador activo: por qué, y qué se puede hacer. */
function FollowNotice({ time, data, playerId, name, onPoint }: { time: TimeSource; data: LayerData; playerId: Id; name: string; onPoint: () => void }) {
  const state = useAtTime(time, (at) => {
    const f = followAt(data, playerId, at)
    return f.kind === 'gap' ? `gap:${f.gap.reason}` : f.kind
  })
  if (state === 'visible' || state === 'loading') return null
  // Sin ningún seguimiento de este jugador no hay hueco que avisar: se ofrece señalarlo y nada más.
  const reason = state.startsWith('gap:') ? state.slice(4) : null
  if (reason === null && !data.tracks.length) return null
  return (
    <div className="ed-banner quiet"><Status tone="idle">{reason === null || reason === 'unlinked' ? t('editor.jugador_no_senalado', { x: name }) : t('editor.jugador_no_visible', { x: name, motivo: gapReason(reason) })}</Status>
      {(reason === null || canPointAgain(reason)) && <Button size="sm" icon={<LocateFixed size={14} />} onClick={onPoint}>{t(reason === null ? 'editor.senalar_en_video' : 'editor.senalar_otra_vez')}</Button>}</div>
  )
}
