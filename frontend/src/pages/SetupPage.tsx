import { ChevronLeft, ChevronRight, FastForward, Pause, Play, Rewind, StepBack, StepForward, Upload as UploadIcon } from 'lucide-react'
import { useQueries } from '@tanstack/react-query'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useSearchParams } from 'react-router'
import { api } from '@/api/client'
import { keys, useProject } from '@/api/queries'
import type { MatchDetail, VideoAsset } from '@/api/types'
import { keyLabel, resolveBindings, SHORTCUTS } from '@/features/editor/shortcuts'
import { useShortcuts } from '@/features/editor/useShortcuts'
import { JobRow } from '@/features/jobs/JobRow'
import { relevantJobs, useRefreshWhenDone } from '@/features/jobs/useJobs'
import { ImportDialog } from '@/features/library/ImportDialog'
import '@/features/library/library.css'
import { UploadRow } from '@/features/library/UploadRow'
import { useUploads } from '@/features/library/uploads'
import { VideoPlayer, type PlayerHandle } from '@/features/player/VideoPlayer'
import { isAnchored } from '@/features/player/matchClock'
import { isPreparing, PrepareAgain, VideoTrouble } from '@/features/player/VideoTrouble'
import { clockAt, isLive } from '@/features/setup/clock'
import { initialStep, SetupProvider, STEPS, useFrame, useSetup, type Setup, type Step } from '@/features/setup/context'
import { FieldStep } from '@/features/setup/FieldStep'
import { PeriodsStep, usePartMarks, type ActivePart } from '@/features/setup/PeriodsStep'
import { PlayerStep } from '@/features/setup/PlayerStep'
import '@/features/setup/setup.css'
import { SummaryStep } from '@/features/setup/SummaryStep'
import { TeamsStep } from '@/features/setup/TeamsStep'
import { TimeField } from '@/features/setup/TimeField'
import { Timeline } from '@/features/setup/Timeline'
import { VideoStep } from '@/features/setup/VideoStep'
import { t, tn } from '@/i18n'
import { fmtTime } from '@/lib/time'
import { Button, Empty, Notice, Select, Status, toast, type Tone } from '@/ui'
import { useMatchContext } from './AppShell'

const PARTS = ['rango.inicio', 'rango.fin']
/** Las mismas teclas que en el editor para mover el vídeo; los corchetes marcan aquí inicio y fin de parte. */
const KEYS = SHORTCUTS.filter((d) => PARTS.includes(d.id) || ['reproducir', 'fotograma_menos', 'fotograma_mas', 'menos_1', 'mas_1', 'menos_5', 'mas_5'].some((k) => d.id === `video.${k}`))

export function Component() {
  const match = useMatchContext()
  const [params, setParams] = useSearchParams()
  const player = useRef<PlayerHandle>(null)
  const [overlay, setOverlay] = useState<HTMLElement | null>(null)
  useRefreshWhenDone(match.jobs)

  const [first] = useState(() => initialStep(match))      // no cambia solo: el vídeo puede terminar de prepararse mientras se está leyendo
  const step = STEPS.find((s) => s === params.get('paso')) ?? first
  const assets = [...match.assets].sort((a, b) => a.ord - b.ord)
  const asset = assets.find((a) => a.id === params.get('video')) ?? assets[0] ?? null
  const setParam = (key: string, value: string) => setParams((p) => { p.set(key, value); return p }, { replace: true })
  const setup: Setup = { match, asset, player, overlay, goTo: (s) => setParam('paso', s) }

  return (
    <SetupProvider value={setup}>
      <div className="cfg">
        <StepNav step={step} />
        <Workspace key={asset?.id ?? 'sin-video'} step={step} assets={assets} setOverlay={setOverlay} onAsset={(id) => setParam('video', id)} />
      </div>
    </SetupProvider>
  )
}

/** Cada paso dice cómo va. Ninguno bloquea a los demás. */
export function stepState(m: MatchDetail, step: Step, calibrated: boolean): { tone: Tone; text: string } | null {
  if (step === 'video') {
    if (!m.assets.length) return { tone: 'idle', text: t('preparar.video_falta') }
    if (m.assets.some((a) => a.status === 'error')) return { tone: 'bad', text: t('preparar.video_mal') }
    if (!m.assets.some((a) => a.play_url)) return { tone: 'busy', text: t('preparar.video_preparando') }
    return { tone: 'good', text: tn('preparar.video_n', m.assets.length) }
  }
  if (step === 'partes') {
    const marked = m.segments.filter((s) => s.kind === 'play' && isLive(s))
    if (!marked.length) return { tone: 'idle', text: t('biblioteca.paso_pendiente') }
    return marked.some((s) => isAnchored(s, m.assets)) ? { tone: 'good', text: t('biblioteca.paso_hecho') } : { tone: 'warn', text: t('preparar.falta_minuto') }
  }
  if (step === 'equipos') {
    // El sentido solo se puede decir de lo que está en el vídeo: una parte sin grabar no deja el paso a medias.
    const filmed = m.periods.filter((p) => m.segments.some((s) => s.kind === 'play' && s.period_id === p.id && isLive(s)))
    const teams = !!m.home_team_id && !!m.away_team_id, directions = filmed.length > 0 && filmed.every((p) => p.home_attacks)
    if (!teams && !directions) return { tone: 'idle', text: t('biblioteca.paso_pendiente') }
    const missing = !teams ? 'equipos' : !m.own_side ? 'propio' : !directions ? 'sentido' : null
    return missing ? { tone: 'warn', text: t(`biblioteca.paso_falta_${missing}`) } : { tone: 'good', text: t('biblioteca.paso_hecho') }
  }
  if (step === 'jugador') return m.main_player_id ? { tone: 'good', text: m.main_player_name ?? t('biblioteca.paso_hecho') } : { tone: 'idle', text: t('biblioteca.paso_pendiente') }
  if (step === 'campo') return calibrated ? { tone: 'good', text: t('biblioteca.paso_hecho') } : { tone: 'idle', text: t('biblioteca.paso_opcional') }
  return null
}

/** Si algún vídeo del partido tiene el campo bien situado. */
function useCalibrated(match: MatchDetail) {
  return useQueries({ queries: match.assets.map((a) => ({ queryKey: keys.derived(match.id, 'calibrations', a.id), queryFn: () => api.calibrations(a.id) })) })
    .some((q) => q.data?.some((c) => c.status === 'valid'))
}

function StepNav({ step }: { step: Step }) {
  const { match, goTo } = useSetup()
  const calibrated = useCalibrated(match)
  const nav = useRef<HTMLElement>(null)
  useEffect(() => { void nav.current?.querySelector('[aria-current]')?.scrollIntoView({ block: 'nearest', inline: 'center' }) }, [step])
  return (
    <nav ref={nav} className="cfg-steps" aria-label={t('biblioteca.pasos')}>
      {STEPS.map((s) => {
        const state = stepState(match, s, calibrated)
        return (
          <button key={s} type="button" aria-current={s === step ? 'step' : undefined} onClick={() => goTo(s)}>
            <strong>{t(`biblioteca.paso_${s}`)}</strong>
            {state && <Status tone={state.tone}>{state.text}</Status>}
          </button>
        )
      })}
    </nav>
  )
}

function Workspace({ step, assets, setOverlay, onAsset }: { step: Step; assets: VideoAsset[]; setOverlay: (e: HTMLElement | null) => void; onAsset: (id: string) => void }) {
  const { match, asset, player, goTo } = useSetup()
  const [active, setActive] = useState<ActivePart>({ slot: null, segment: null })
  const overrides = useProject().project?.settings.shortcuts
  const bindings = useMemo(() => resolveBindings(KEYS, overrides), [overrides])
  const { mark } = usePartMarks(active, setActive)
  useShortcuts(bindings, (id) => {
    const p = player.current
    if (!p) return false
    if (PARTS.includes(id)) { if (step !== 'partes') return false; mark(id === 'rango.inicio' ? 'start' : 'end') }
    else if (id === 'video.reproducir') p.toggle()
    else if (id === 'video.fotograma_menos') p.step(-1)
    else if (id === 'video.fotograma_mas') p.step(1)
    else p.seek(p.time() + { 'video.menos_1': -1, 'video.mas_1': 1, 'video.menos_5': -5, 'video.mas_5': 5 }[id]!)
  })
  const i = STEPS.indexOf(step)
  const done = stepState(match, step, useCalibrated(match))?.tone === 'good'
  return (
    <div className="cfg-body">
      <section className="cfg-stage" aria-label={t('biblioteca.video')}>
        {assets.length > 1 && (
          <Select className="cfg-auto" aria-label={t('biblioteca.video_cual')} value={asset?.id} onChange={(e) => onAsset(e.target.value)}>
            {assets.map((a, n) => <option key={a.id} value={a.id}>{a.label || t('biblioteca.video_n', { n: n + 1 })} · {a.filename}</option>)}
          </Select>
        )}
        {asset ? <Stage asset={asset} setOverlay={setOverlay} /> : <NoVideo />}
        {asset && <Timeline match={match} asset={asset} activeId={active.segment} onSeek={(x) => player.current?.seek(x)} onPick={(s) => { if (s.kind === 'play') setActive({ slot: s.period_id, segment: s.id }) }} />}
      </section>
      <section className="cfg-panel" aria-label={t(`biblioteca.paso_${step}`)}>
        <div className="cfg-panel-body">
          <h2>{t(`biblioteca.paso_${step}_titulo`)}</h2>
          {step === 'video' && <VideoStep />}
          {step === 'partes' && <PeriodsStep active={active} setActive={setActive} keyNames={{ start: keyLabel(bindings.keyOf.get('rango.inicio')), end: keyLabel(bindings.keyOf.get('rango.fin')) }} />}
          {step === 'equipos' && <TeamsStep />}
          {step === 'jugador' && <PlayerStep />}
          {step === 'campo' && <FieldStep />}
          {step === 'resumen' && <SummaryStep />}
        </div>
        <footer className="cfg-foot">
          {i > 0 && <Button icon={<ChevronLeft size={16} />} onClick={() => goTo(STEPS[i - 1])}>{t('comun.volver')}</Button>}
          <span className="grow" />
          {step !== 'resumen' && <Button variant={done ? 'primary' : undefined} onClick={() => goTo(STEPS[i + 1])}>{t(done ? 'comun.continuar' : 'comun.saltar')}<ChevronRight size={16} aria-hidden /></Button>}
        </footer>
      </section>
    </div>
  )
}

function Stage({ asset, setOverlay }: { asset: VideoAsset; setOverlay: (e: HTMLElement | null) => void }) {
  const { match, player } = useSetup()
  const jobs = relevantJobs(match.jobs).filter((j) => j.asset_id === asset.id && j.kind === 'ingest')
  useEffect(() => useFrame.setState({ t: 0, playing: false }), [asset.id])
  return (
    <>
      <div className="cfg-video">
        {asset.play_url ? (
          <VideoPlayer ref={player} asset={asset} onFrame={(x) => useFrame.setState({ t: x })} onPlayState={(playing) => useFrame.setState({ playing })} initialTime={0}>
            {() => <div ref={setOverlay} className="cfg-overlay" />}
          </VideoPlayer>
        ) : <div className="cfg-novideo">{jobs.length || isPreparing(asset) ? <><Status tone={asset.status === 'error' ? 'bad' : 'busy'}>{asset.error?.message ?? t('biblioteca.video_preparando')}</Status>{asset.error?.usable && <p className="small muted">{asset.error.usable}</p>}</> : <VideoTrouble asset={asset} />}</div>}
      </div>
      {jobs.map((j) => <JobRow key={j.id} job={j} />)}
      {asset.status === 'partial' && <Notice tone="warn" action={!jobs.length && <PrepareAgain asset={asset} size="sm" />}>{asset.error?.message} {asset.error?.usable}</Notice>}
      {asset.notices?.map((n) => <Notice key={n.code} tone="warn">{n.message}</Notice>)}
      {asset.origin === 'synthetic' && <Notice>{t('biblioteca.sintetico_ayuda')}</Notice>}
      {asset.play_url && <Transport />}
    </>
  )
}

function Transport() {
  const { player } = useSetup()
  const playing = useFrame((s) => s.playing)
  const jump = (s: number) => () => player.current?.seek(player.current.time() + s)
  return (
    <div className="cfg-transport">
      <Clock />
      <div className="row">
        <Button variant="ghost" aria-label={t('biblioteca.menos_minuto')} icon={<Rewind size={17} />} onClick={jump(-60)} />
        <Button variant="ghost" aria-label={t('biblioteca.fotograma_anterior')} icon={<StepBack size={17} />} onClick={() => player.current?.step(-1)} />
        <Button aria-label={t(playing ? 'biblioteca.pausa' : 'biblioteca.reproducir')} icon={playing ? <Pause size={18} /> : <Play size={18} />} onClick={() => player.current?.toggle()} />
        <Button variant="ghost" aria-label={t('biblioteca.fotograma_siguiente')} icon={<StepForward size={17} />} onClick={() => player.current?.step(1)} />
        <Button variant="ghost" aria-label={t('biblioteca.mas_minuto')} icon={<FastForward size={17} />} onClick={jump(60)} />
        <Select className="cfg-auto" aria-label={t('biblioteca.velocidad')} defaultValue="1" onChange={(e) => player.current?.setRate(Number(e.target.value))}>
          {[0.5, 1, 2, 4, 8].map((r) => <option key={r} value={r}>{r}×</option>)}
        </Select>
      </div>
      <VideoTime />
    </div>
  )
}
/** El reloj que tendrán las jugadas marcadas en este fotograma. */
function Clock() {
  const { match, asset } = useSetup()
  const time = useFrame((s) => s.t)
  const c = clockAt(match, asset!.id, time)
  return (
    <div className="cfg-clock">
      <span className="num">{c.text ?? '––:––'}</span>
      <span className="small muted">{c.period?.name ?? t('biblioteca.reloj_fuera')}{c.blocked && ` · ${t(`biblioteca.tramo_${c.blocked}`)}`}</span>
    </div>
  )
}
function VideoTime() {
  const { player } = useSetup()
  const { t: time, playing } = useFrame()
  return <label className="row small muted cfg-goto">{t('biblioteca.tiempo_video')}{playing ? <span className="num cfg-time">{fmtTime(time, 2)}</span> : <TimeField label={t('biblioteca.tiempo_video')} value={time} onCommit={(x) => player.current?.seek(x)} />}</label>
}

function NoVideo() {
  const { match, goTo } = useSetup()
  const uploads = useUploads().filter((u) => u.matchId === match.id)
  const [open, setOpen] = useState(false)
  return (
    <>
      {uploads.length > 0 ? uploads.map((u) => <UploadRow key={u.id} upload={u} />)
        : <Empty title={t('biblioteca.sin_video_titulo')} action={<Button variant="primary" icon={<UploadIcon size={16} />} onClick={() => setOpen(true)}>{t('biblioteca.anadir_video')}</Button>}>{t('biblioteca.sin_video_texto')}</Empty>}
      {open && <ImportDialog projectId={match.project_id} initial={NO_FILES} match={match} onClose={() => setOpen(false)} onImported={() => { setOpen(false); goTo('video'); toast(t('biblioteca.importado')) }} />}
    </>
  )
}
const NO_FILES: File[] = []
