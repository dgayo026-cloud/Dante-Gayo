import { useQuery } from '@tanstack/react-query'
import { SquarePen } from 'lucide-react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link } from 'react-router'
import { api } from '@/api/client'
import { keys, useEvents, useFormats, useMetricCards } from '@/api/queries'
import type { Id, MatchDetail, MatchEvent, PitchData, Sequence, VideoAsset } from '@/api/types'
import { attacksRight } from '@/features/editor/MiniPitch'
import { editorUrl } from '@/features/editor/openInEditor'
import { outcomeLabel, useTaxonomy } from '@/features/editor/taxonomy'
import { EvidenceDrawer, type EvidenceRequest } from '@/features/evidence/EvidenceDrawer'
import { dimsOf, heatMax, nearest, passNodes, shown, turnGrid, type Dims, type Shown } from '@/features/pitch/coords'
import { Connections, Heat, PointLegend, Points } from '@/features/pitch/layers'
import { activeAt, LAYERS, positionAt, positionShown, sequencePoints, typesOf, type Layer } from '@/features/pitch/model'
import { Pitch } from '@/features/pitch/Pitch'
import { byMatchOrder, clockAt } from '@/features/player/matchClock'
import { TimeSource, useAtTime } from '@/features/player/timeSource'
import { ClockReadout, Transport } from '@/features/player/Transport'
import { VideoPlayer, type PlayerHandle } from '@/features/player/VideoPlayer'
import { MetricStatusTag } from '@/features/stats/MetricStatusTag'
import { FilterBar, useSubjectName } from '@/features/stats/FilterBar'
import { activeFilters, filterLabel, filterValueLabel, ownTeamId, useFilters } from '@/features/stats/filters'
import { fmtNumber, t, tn } from '@/i18n'
import { Button, Check, cx, Empty, ErrorBox, Loading, Notice, Segmented, Select } from '@/ui'
import { useMatchContext } from './AppShell'

type View = 'ataque' | 'camara'
type Basis = 'positions' | 'events'

export function Component() {
  const match = useMatchContext()
  const state = useFilters(match)
  const { filters, query, params, setParam } = state
  const tax = useTaxonomy(match.project_id).taxonomy
  const formats = useFormats().data, zones = useMetricCards().data?.zones ?? []
  const events = useEvents(match.id)
  const byId = useMemo(() => new Map(events.data?.map((e) => [e.id, e])), [events.data])
  const subjectName = useSubjectName(match)(filters.subject)

  const layer: Layer = LAYERS.includes(params.get('capa') as Layer) ? (params.get('capa') as Layer) : 'toques'
  const view: View = params.get('vista') === 'camara' ? 'camara' : 'ataque'
  const isPlayer = filters.subject.kind === 'player'
  const basis: Basis = params.get('mapa') === 'acciones' || !isPlayer ? 'events' : 'positions'
  const proposed = params.get('propuestas') === 'si'
  // En el móvil las capas no caben en una línea: la elegida tiene que quedar a la vista.
  const tab = useRef<HTMLButtonElement>(null)
  // Con llaves: en los navegadores donde scrollIntoView devuelve una promesa, React la tomaría por la función de limpieza y la pantalla se caería.
  useEffect(() => { void tab.current?.scrollIntoView({ block: 'nearest', inline: 'center' }) }, [layer])
  const types = typesOf(layer, tax)

  const pitch = useQuery({
    queryKey: keys.derived(match.id, 'pitch', query, types, proposed), enabled: layer !== 'calor' && !!types, placeholderData: (old) => old,
    queryFn: () => api.pitch({ ...query, event_types: types, ...(proposed && layer !== 'conexiones' ? { include_proposed: true } : {}) }),
  })
  const heat = useQuery({
    queryKey: keys.derived(match.id, 'heat', query, basis, types), enabled: layer === 'calor' && !!types, placeholderData: (old) => old,
    queryFn: () => api.heatmap({ ...query, basis, ...(basis === 'events' ? { event_types: types } : {}) }),
  })
  const sequences = useQuery({ queryKey: keys.derived(match.id, 'sequences'), queryFn: () => api.sequences(match.id), enabled: layer === 'secuencias' })
  const playerId = filters.subject.kind === 'player' ? filters.subject.id : null
  const teamId = filters.subject.kind === 'team' ? filters.subject.id : match.participations.find((p) => p.player_id === playerId)?.team_id ?? null
  // Una secuencia sin equipo indicado cuenta como del propio, igual que en los datos.
  const ownerOf = (s: Sequence) => s.team_id ?? ownTeamId(match)
  const shownSequences = sequences.data?.filter((s) => (!teamId || ownerOf(s) === teamId) && (!filters.period || clockAt(match, s.asset_id, s.t_start).period?.id === filters.period) && (!filters.phase || s.phase === filters.phase)) ?? []
  const sequence = shownSequences.find((s) => s.id === params.get('secuencia')) ?? shownSequences[0] ?? null
  const sequenceTeam = sequence && (ownerOf(sequence) ?? byId.get(sequence.event_ids[0])?.team_id ?? null)

  // ── Vídeo ──
  const player = useRef<PlayerHandle>(null)
  const [time] = useState(() => new TimeSource())
  const [assetId, setAssetId] = useState<Id | null>(null)
  const [initial, setInitial] = useState(0)
  const [chosen, setChosen] = useState<Id | null>(null)
  const [near, setNear] = useState<Id | null>(null)
  const [rate, setRate] = useState(1)
  const [muted, setMuted] = useState(false)
  const [evidence, setEvidence] = useState<EvidenceRequest | null>(null)
  const [connection, setConnection] = useState<string | null>(null)
  const asset = match.assets.find((a) => a.id === assetId) ?? match.assets[0]

  // ── Puntos ──
  const format = formats?.find((f) => f.id === (pitch.data?.format ?? match.format))
  const own = dimsOf(match, format)
  const ref: Dims | null = pitch.data ? { length: pitch.data.field_length_m, width: pitch.data.field_width_m } : own
  // La parte sale del reloj: `period_id` solo está puesto si se fijó a mano. En una secuencia, todo está en el sentido de su equipo.
  const turns = useCallback((e: MatchEvent | undefined) => view === 'camara' && !!e && attacksRight(match, layer === 'secuencias' ? sequenceTeam : e.team_id, e.clock.period_id) === false, [match, view, layer, sequenceTeam])
  const route = useMemo(() => (layer === 'secuencias' && sequence && own && ref ? sequencePoints(sequence, byId, own, ref, sequenceTeam) : null), [layer, sequence, sequenceTeam, byId, own?.length, own?.width, ref?.length, ref?.width]) // eslint-disable-line react-hooks/exhaustive-deps
  // En el orden del partido: con varios archivos, los segundos de vídeo vuelven a empezar en cada uno.
  const order = useMemo(() => new Map([...byId.values()].sort(byMatchOrder(match, (e) => e.t)).map((e, i) => [e.id, i])), [byId, match])
  const points: Shown[] = useMemo(() => {
    const raw = layer === 'secuencias' ? route?.points ?? [] : layer === 'calor' || layer === 'conexiones' ? [] : pitch.data?.points ?? []
    return ref ? raw.map((p) => shown(p, ref, turns(byId.get(p.event_id)))).sort((a, b) => (order.get(a.event_id) ?? 0) - (order.get(b.event_id) ?? 0) || a.t - b.t) : []
  }, [layer, route, pitch.data, turns, byId, order, ref?.length, ref?.width]) // eslint-disable-line react-hooks/exhaustive-deps
  const active = useAtTime(time, (at) => activeAt(points, asset?.id ?? null, at, chosen))

  const goTo = useCallback((id: Id | null, asset_id: Id | null, at: number) => {
    if (!asset_id) return
    setChosen(id)
    if (asset_id === asset?.id) player.current?.seek(at); else { setAssetId(asset_id); setInitial(at) }
    time.set(at)
  }, [asset?.id, time])
  const pick = (p: Shown) => goTo(p.event_id, p.asset_id, p.t)
  const step = (dir: 1 | -1) => {
    const i = points.findIndex((p) => p.event_id === (active ?? chosen))
    const to = points[i < 0 ? (dir === 1 ? 0 : points.length - 1) : (i + dir + points.length) % points.length]
    if (to) pick(to)
  }

  // Quién se sigue, si el campo está calibrado.
  const positions = useQuery({
    queryKey: keys.derived(match.id, 'positions', asset?.id, playerId), enabled: !!playerId && !!asset && asset.duration_s !== null, staleTime: 60_000,
    queryFn: () => api.positions(match.id, { asset_id: asset!.id, t_from: 0, t_to: asset!.duration_s!, player_id: playerId!, hz: 5 }),
  })

  // ── Mapa de calor en la vista de cámara: las partes con sentidos opuestos no se pueden sumar en un solo dibujo ──
  const periods = match.periods.filter((p) => !filters.period || p.id === filters.period)
  const directions = new Set(periods.map((p) => attacksRight(match, teamId, p.id)))
  const oneWay = directions.size === 1 ? [...directions][0] : null
  const mixedHeat = layer === 'calor' && view === 'camara' && oneWay === null
  const attack = view === 'ataque' && (layer === 'calor' || pitch.data?.normalized !== false) ? 'right' : oneWay === null ? null : oneWay ? 'right' : 'left'

  const source = layer === 'calor' ? heat : pitch
  const nodes = useMemo(() => new Map([...passNodes(pitch.data?.points ?? [])].map(([id, p]) => [id, ref && view === 'camara' && oneWay === false ? { ...p, x: ref.length - p.x, y: ref.width - p.y } : p])), [pitch.data, view, oneWay, ref?.length, ref?.width]) // eslint-disable-line react-hooks/exhaustive-deps
  const what = t(`analisis.capa_${layer}`)
  const scope = [subjectName, ...activeFilters(filters).map((k) => `${filterLabel(k).toLocaleLowerCase()}: ${filterValueLabel(k, filters[k]!, match, zones)}`)].join(' · ')
  const label = `${what}. ${scope}`
  const hovered = points.find((p) => p.event_id === (near ?? active))

  if (!match.n_events && events.data) return <div className="st-page"><Empty title={t('analisis.sin_eventos')} action={<Link className="btn primary" to="../editor">{t('analisis.ir_al_editor')}</Link>}>{t('analisis.campo_vacio')}</Empty></div>
  return (
    <div className="st-page">
      <FilterBar match={match} state={state} />
      <div className="pp-layers" role="group" aria-label={t('analisis.capas')}>{LAYERS.map((l) => <button key={l} ref={l === layer ? tab : undefined} type="button" aria-pressed={l === layer} onClick={() => { setParam('capa', l); setConnection(null) }}>{t(`analisis.capa_${l}`)}</button>)}</div>
      <div className="pp">
        <div className="pp-left">
          <div className="pp-bar">
            <Segmented label={t('analisis.vista')} value={view} onChange={(v) => setParam('vista', v === 'camara' ? v : null)} options={[{ value: 'ataque', label: t('analisis.vista_ataque') }, { value: 'camara', label: t('analisis.vista_camara') }]} />
            {layer === 'calor' && isPlayer && <Segmented label={t('analisis.mapa_de')} value={basis} onChange={(v) => setParam('mapa', v === 'events' ? 'acciones' : null)} options={[{ value: 'positions', label: t('analisis.mapa_posiciones') }, { value: 'events', label: t('analisis.mapa_acciones') }]} />}
            {layer !== 'calor' && layer !== 'conexiones' && layer !== 'secuencias' && <Check label={t('analisis.ver_propuestas')} checked={proposed} onChange={(e) => setParam('propuestas', e.target.checked ? 'si' : null)} />}
            {layer === 'secuencias' && shownSequences.length > 0 && <Select aria-label={t('analisis.secuencia')} value={sequence?.id} onChange={(e) => { setParam('secuencia', e.target.value); const s = shownSequences.find((x) => x.id === e.target.value); if (s) goTo(null, s.asset_id, s.t_start) }}>{shownSequences.map((s) => <option key={s.id} value={s.id}>{s.clock.label} · {s.title || t(`analisis.fase_${s.phase}`)}</option>)}</Select>}
          </div>
          <Facts layer={layer} data={pitch.data} heat={heat.data} scope={scope} missing={route?.missing ?? 0} count={points.length} />
          {source.isError ? <ErrorBox error={source.error} onRetry={() => void source.refetch()} /> : !ref || (!source.data && layer !== 'secuencias') ? <Loading height={380} /> : (
            <div className={cx('pp-draw', source.isPlaceholderData && 'st-refetching')}>
              <Pitch dims={ref} format={format} label={label} attack={attack} onStep={points.length ? step : undefined}
                onPoint={(at, reach, kind) => {
                  const hit = nearest(points, at, reach)
                  if (kind === 'click' && hit) pick(hit)
                  if (kind === 'move') setNear(hit?.event_id ?? null)
                }} onLeave={() => setNear(null)}
                overlay={(at) => hovered && <Tip point={hovered} at={at(hovered)} dims={ref} result={outcomeLabel(tax, hovered.outcome)} name={byId.get(hovered.event_id)?.player_name ?? null} />}>
                {layer === 'calor' && heat.data && !mixedHeat && <Heat heat={heat.data} dims={ref} values={view === 'camara' && oneWay === false ? turnGrid(heat.data.values) : heat.data.values} />}
                {layer === 'conexiones' && pitch.data && <Connections connections={pitch.data.connections} nodes={nodes} dims={ref} active={connection} />}
                {layer === 'secuencias' && points.length > 1 && <polyline points={points.map((p) => `${p.x},${p.y}`).join(' ')} fill="none" stroke="var(--ink-2)" strokeWidth={0.2} strokeDasharray="0.8 0.8" />}
                <Points points={points} dims={ref} active={active} near={near} />
                {own && positions.data && positions.data.length > 0 && <Me time={time} list={positions.data} match={match} asset={asset!} teamId={teamId} own={own} dims={ref} view={view} />}
              </Pitch>
              {layer === 'secuencias' ? sequences.data && !shownSequences.length && <Empty title={t('analisis.sin_secuencias')}>{t('analisis.sin_secuencias_texto')}</Empty>
                : layer !== 'calor' && pitch.data?.n_total === 0 && !points.length && <Empty title={t('analisis.sin_puntos')}>{t('analisis.sin_puntos_texto')}</Empty>}
            </div>
          )}
          {layer === 'calor' ? mixedHeat ? <Notice>{t('analisis.calor_camara_mezcla')}</Notice> : heat.data && <HeatScale max={heatMax(heat.data)} unit={heat.data.unit} /> : <PointLegend points={points} />}
          {layer === 'calor' && heat.data && <p className="small muted">{heat.data.source_note}</p>}
          {pitch.data && layer !== 'calor' && !pitch.data.normalized && <Notice tone="warn" action={<Link className="btn sm" to="../configurar">{t('analisis.marcar_sentido')}</Link>}>{t('analisis.sin_sentido')}</Notice>}
          {layer === 'conexiones' && pitch.data && <ConnectionList data={pitch.data} active={connection} onActive={setConnection} onEvidence={setEvidence} />}
          {layer === 'secuencias' && sequences.isError && <ErrorBox error={sequences.error} onRetry={() => void sequences.refetch()} />}
        </div>
        <div className="pp-right">
          {asset ? (
            <div className="pp-video">
              <div className="pp-stage"><VideoPlayer key={asset.id} ref={player} asset={asset} rate={rate} muted={muted} initialTime={asset.id === assetId ? initial : 0} onFrame={(at) => time.set(at)} onPlayState={(on) => time.setPlaying(on)} /></div>
              <Transport player={player} time={time} rate={rate} onRate={setRate} muted={muted} onMuted={setMuted} onPrev={points.length ? () => step(-1) : undefined} onNext={points.length ? () => step(1) : undefined}
                prevLabel={t('analisis.punto_anterior')} nextLabel={t('analisis.punto_siguiente')} clock={<ClockReadout time={time} match={match} assetId={asset.id} />} />
            </div>
          ) : <Empty title={t('analisis.sin_video')} />}
          {playerId && positions.data && !positions.data.length && <p className="xs muted">{t('analisis.sin_posiciones')}</p>}
          {points.length > 0 && <PointList points={points} active={active ?? chosen} byId={byId} matchId={match.id} result={(id) => outcomeLabel(tax, id)} onPick={pick} />}
          {points.length > 0 && <Button size="sm" onClick={() => setEvidence({ title: `${what} · ${subjectName}`, event_ids: points.map((p) => p.event_id) })}>{tn('informes.ver_jugadas', points.length)}</Button>}
        </div>
      </div>
      <EvidenceDrawer request={evidence} onClose={() => setEvidence(null)} />
    </div>
  )
}

/** Siempre a la vista: qué unidad, de quién y cuándo, y cuánto se queda fuera del dibujo. */
function Facts({ layer, data, heat, scope, missing, count }: { layer: Layer; data?: PitchData; heat?: { status: 'ok' | 'zero' | 'partial' | 'pending' | 'unavailable'; reason: string | null; unit: string; minutes: number | null; n: number }; scope: string; missing: number; count: number }) {
  // El total del servidor son las confirmadas: las propuestas dibujadas se cuentan aparte, nunca dentro.
  const proposed = data?.points.filter((p) => p.flags.includes('proposed')).length ?? 0
  return (
    <div className="pp-facts" aria-live="polite">
      <span>{scope}</span>
      {layer === 'calor' ? heat && <>
        <MetricStatusTag status={heat.status} />
        <span>{t('analisis.unidad')}: <strong>{t(heat.unit === 'min' ? 'analisis.unidad_minutos' : 'analisis.unidad_acciones')}</strong></span>
        {heat.minutes !== null && <span><strong className="num">{fmtNumber(heat.minutes)}</strong> {t(heat.unit === 'min' ? 'analisis.minutos_calibrados' : 'analisis.minutos_revisados')}</span>}
        {heat.reason && <span>{heat.reason}</span>}
      </> : layer === 'secuencias' ? <>
        <span><strong className="num">{count}</strong> {t('analisis.dibujadas')}</span>{missing > 0 && <span>{tn('analisis.sin_ubicacion', missing)}</span>}
      </> : data && <>
        <span><strong className="num">{fmtNumber(layer === 'conexiones' ? data.connections.reduce((n, c) => n + c.n, 0) : data.points.length - proposed)}</strong> {t(layer === 'conexiones' ? 'analisis.pases_con_receptor' : 'analisis.dibujadas')} {t('analisis.de_total', { n: fmtNumber(data.n_total) })}</span>
        {proposed > 0 && <span>{tn('analisis.propuestas', proposed)}</span>}
        {data.n_without_location > 0 && <span>{tn('analisis.sin_ubicacion', data.n_without_location)}</span>}
        {data.n_without_direction > 0 && <span>{tn('analisis.sin_direccion', data.n_without_direction)}</span>}
      </>}
    </div>
  )
}

function Tip({ point: p, at, dims, result, name }: { point: Shown; at: { left: string; top: string }; dims: Dims; result: string | null; name: string | null }) {
  return <div className={cx('pp-tip', p.y < dims.width * 0.2 && 'low', p.x < dims.length * 0.15 && 'start', p.x > dims.length * 0.85 && 'end')} style={at} role="status"><strong>{p.label}{result && ` · ${result}`}</strong><span className="num">{p.clock}</span>{name && ` · ${name}`}</div>
}

function HeatScale({ max, unit }: { max: number; unit: string }) {
  const text = unit === 'min' ? t('analisis.escala_min', { n: fmtNumber(max * 60) }) : t('analisis.escala_acciones', { n: fmtNumber(max) })
  return <div className="pp-scale"><span className="num">0</span><span data-ramp aria-hidden>{[1, 2, 3, 4, 5, 6].map((s) => <i key={s} style={{ background: `var(--seq-${s})` }} />)}</span><span className="num">{text}</span></div>
}

/** Dónde está la persona en el fotograma que se ve, si el campo está calibrado ahí. */
function Me({ time, list, match, asset, teamId, own, dims, view }: { time: TimeSource; list: Parameters<typeof positionAt>[0]; match: MatchDetail; asset: VideoAsset; teamId: Id | null; own: Dims; dims: Dims; view: View }) {
  const p = useAtTime(time, (t) => positionAt(list, t))
  if (!p) return null
  const right = attacksRight(match, teamId, clockAt(match, asset.id, p.t).period?.id ?? null)
  if (view === 'ataque' && right === null) return null
  const at = positionShown(p, own, dims, view === 'ataque' && right === false)
  return <g className="pp-me"><circle cx={at.x} cy={at.y} r={dims.length / 70} strokeWidth={2} vectorEffect="non-scaling-stroke"><title>{t('analisis.posicion_ahora')}</title></circle></g>
}

function PointList({ points, active, byId, matchId, result, onPick }: { points: Shown[]; active: Id | null; byId: Map<Id, MatchEvent>; matchId: Id; result: (id: string | null) => string | null; onPick: (p: Shown) => void }) {
  const current = useRef<HTMLButtonElement>(null)
  useEffect(() => { const li = current.current, ol = li?.closest('ol'); if (li && ol) ol.scrollTop = li.offsetTop - ol.offsetTop - ol.clientHeight / 2 }, [active])
  const chosen = points.find((p) => p.event_id === active)
  return (
    <>
      <ol className="pp-list" aria-label={t('analisis.lista_puntos')}>
        {points.map((p) => <li key={p.event_id}><button type="button" ref={p.event_id === active ? current : undefined} className={cx(p.event_id === active && 'on')} aria-current={p.event_id === active || undefined} disabled={!p.asset_id} onClick={() => onPick(p)}><span className="num">{p.clock}</span><span className="truncate">{p.label}{byId.get(p.event_id)?.player_name && <span className="muted"> · {byId.get(p.event_id)!.player_name}</span>}</span><span className="xs muted">{result(p.outcome)}</span></button></li>)}
      </ol>
      {chosen?.asset_id && <Link className="btn sm" to={editorUrl(matchId, { asset: chosen.asset_id, t: chosen.t, evento: chosen.event_id })}><SquarePen size={14} aria-hidden />{t('analisis.ev_abrir_editor')}</Link>}
    </>
  )
}

function ConnectionList({ data, active, onActive, onEvidence }: { data: PitchData; active: string | null; onActive: (k: string | null) => void; onEvidence: (r: EvidenceRequest) => void }) {
  if (!data.connections.length) return <Empty title={t('analisis.sin_conexiones')}>{t('analisis.sin_conexiones_texto')}</Empty>
  return (
    <ol className="pp-list" aria-label={t('analisis.capa_conexiones')}>{data.connections.map((c) => {
      const key = `${c.from}>${c.to}`, title = t('analisis.conexion', { a: c.from_name, b: c.to_name })
      return <li key={key}><button type="button" className={cx(active === key && 'on')} onMouseEnter={() => onActive(key)} onMouseLeave={() => onActive(null)} onFocus={() => onActive(key)} onBlur={() => onActive(null)} onClick={() => onEvidence({ title, event_ids: c.event_ids })}><strong className="num">{fmtNumber(c.n)}</strong><span className="truncate">{title}</span></button></li>
    })}</ol>
  )
}
