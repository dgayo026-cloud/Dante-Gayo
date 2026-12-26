import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { SquareDashedMousePointer, UserSearch } from 'lucide-react'
import { useRef, useState } from 'react'
import { api } from '@/api/client'
import { keys } from '@/api/queries'
import type { Id, TrackWindow } from '@/api/types'
import { t, tn } from '@/i18n'
import { fmtTime } from '@/lib/time'
import { Button, cx, Notice, Status, toast } from '@/ui'
import { AnalysisLauncher } from './AnalysisLauncher'
import { StageOverlay, useFrame, useMatchAction, useSetup } from './context'

interface Box { x: number; y: number; w: number; h: number }
type Mode = 'idle' | 'pick' | 'draw'
const SHOWN = 6

/** Decir quién es el jugador en el vídeo: tocándolo si ya hay seguimiento, o dibujando su caja si no. */
export function FindInVideo({ playerId, name }: { playerId: Id; name: string }) {
  const { match, asset, player } = useSetup()
  const [mode, setMode] = useState<Mode>('idle')
  const [box, setBox] = useState<Box | null>(null)
  const [picked, setPicked] = useState<{ track_id: Id; t: number; box: Box | null } | null>(null)
  const runs = useQuery({ queryKey: keys.derived(match.id, 'runs'), queryFn: () => api.runs(match.id) })
  const path = useQuery({ queryKey: keys.derived(match.id, 'path', playerId), queryFn: () => api.playerPath(match.id, playerId) })
  const tracking = runs.data?.filter((r) => r.asset_id === asset?.id && r.kind === 'tracking' && r.is_active && r.profile !== 'manual') ?? []
  const tracked = tracking.length > 0
  const analysed = (time: number) => tracking.some((r) => r.t_start <= time && time <= r.t_end)
  /** Un segundo dentro del primer tramo analizado: en el borde aún puede no haber nadie. */
  const goAnalysed = () => { const first = Math.min(...tracking.map((r) => r.t_start)); player.current?.seek(first + 1) }

  const preview = useQuery({
    queryKey: keys.derived(match.id, 'preview', asset?.id, picked?.track_id, picked?.t, playerId), enabled: !!picked && !!asset, retry: false,
    queryFn: () => api.previewLink(asset!.id, { track_id: picked!.track_id, player_id: playerId, t: picked!.t }),
  })
  const reset = () => { setMode('idle'); setBox(null); setPicked(null) }
  const link = useMatchAction((r: { t_start: number; t_end: number }) => api.linkTrack(asset!.id, { track_id: picked!.track_id, player_id: playerId, ...r }), () => { reset(); toast(t('biblioteca.senalar_hecho', { nombre: name })) })
  const draw = useMatchAction((b: Box) => api.manualBox(asset!.id, { player_id: playerId, boxes: [{ t: player.current!.time(), ...b }] }), (track) => {
    reset()
    toast(track.t_end - track.t_start > 0.5 ? t('biblioteca.senalar_seguido', { desde: fmtTime(track.t_start), hasta: fmtTime(track.t_end) }) : t('biblioteca.senalar_muestra', { t: fmtTime(track.t_start) }))
  })
  if (!asset?.play_url) return null

  const start = (m: Mode) => { player.current?.pause(); setBox(null); setPicked(null); setMode(m); if (m === 'pick' && !analysed(player.current?.time() ?? 0)) goAnalysed() }
  const spans = path.data?.flatMap((p) => p.spans.filter((s) => s.status === 'confirmed').map((s) => ({ ...s, asset_id: p.asset_id }))) ?? []
  const here = spans.filter((s) => s.asset_id === asset.id)
  const others = [...new Set(preview.data?.conflicts.filter((c) => c.player_id !== playerId).map((c) => c.player_name ?? '?'))]
  const reliable = path.data?.reduce((s, p) => s + p.reliable_s, 0) ?? 0
  return (
    <section className="cfg-section">
      <h4>{t('biblioteca.senalar_titulo', { nombre: name })}</h4>
      {spans.length > 0 ? <Status tone="good">{tn('biblioteca.senalar_tramos', spans.length, { tiempo: fmtTime(reliable) })}</Status> : <p className="small muted">{t('biblioteca.senalar_texto')}</p>}
      {spans.length > 0 && (
        <div className="row wrap">{here.slice(0, SHOWN).map((s) => (
          <button key={s.track_id + s.t_start} type="button" className="cfg-link num" onClick={() => player.current?.seek(s.t_start)}>{fmtTime(s.t_start)}–{fmtTime(s.t_end)}</button>
        ))}{here.length > SHOWN && <span className="small muted">{t('biblioteca.senalar_mas', { n: here.length - SHOWN })}</span>}</div>
      )}

      {mode === 'idle' && (
        <div className="row wrap">
          {tracked && <Button icon={<UserSearch size={16} />} onClick={() => start('pick')}>{t('biblioteca.senalar_tocar')}</Button>}
          <Button icon={<SquareDashedMousePointer size={16} />} onClick={() => start('draw')}>{t('biblioteca.senalar_dibujar')}</Button>
        </div>
      )}
      {mode === 'pick' && !picked && (
        <>
          <Notice action={<Button size="sm" onClick={reset}>{t('comun.cancelar')}</Button>}>{t('biblioteca.senalar_tocar_ayuda', { nombre: name })}</Notice>
          <PickOverlay assetId={asset.id} matchId={match.id} onPick={(track_id, time, at) => setPicked({ track_id, t: time, box: at })}
            onMiss={(time) => (analysed(time) ? toast(t('biblioteca.senalar_nadie'), { tone: 'warn' }) : toast(t('biblioteca.senalar_sin_analizar'), { tone: 'warn', action: { label: t('biblioteca.senalar_ir_analizado'), run: goAnalysed } }))} />
        </>
      )}
      {picked?.box && <Chosen box={picked.box} at={picked.t} />}
      {picked && (preview.isError ? <Notice tone="bad" action={<Button size="sm" onClick={reset}>{t('comun.cancelar')}</Button>}>{preview.error.message}</Notice> : preview.data && (
        <Notice tone={preview.data.conflicts.length ? 'warn' : 'info'}>
          <p>{t('biblioteca.senalar_alcance', { nombre: name, desde: fmtTime(preview.data.t_start), hasta: fmtTime(preview.data.t_end), s: Math.round(preview.data.seconds) })}</p>
          {preview.data.conflicts.some((c) => c.player_id === playerId) && <p>{t('biblioteca.senalar_ya', { nombre: name })}</p>}
          {others.length > 0 && <p>{t('biblioteca.senalar_era', { nombres: others.join(', ') })}</p>}
          <div className="row wrap" style={{ marginTop: 8 }}>
            <Button size="sm" variant="primary" busy={link.isPending} onClick={() => link.mutate({ t_start: preview.data.t_start, t_end: preview.data.t_end })}>{t('biblioteca.senalar_si', { nombre: name })}</Button>
            <Button size="sm" onClick={() => setPicked(null)}>{t('biblioteca.senalar_otro')}</Button>
          </div>
        </Notice>
      ))}
      {picked && preview.data && <div ref={showAnswer} />}
      {mode === 'draw' && (
        <>
          <Notice>{t(box ? 'biblioteca.senalar_caja_lista' : 'biblioteca.senalar_dibujar_ayuda', { nombre: name })}</Notice>
          <div className="row wrap">
            <Button variant="primary" disabled={!box} busy={draw.isPending} onClick={() => box && draw.mutate(box)}>{t('biblioteca.senalar_guardar', { nombre: name })}</Button>
            {!box && <Button onClick={() => setBox({ x: 0.48, y: 0.42, w: 0.03, h: 0.12 })}>{t('biblioteca.senalar_teclado')}</Button>}
            <Button onClick={reset}>{t('comun.cancelar')}</Button>
          </div>
          <DrawOverlay box={box} onChange={setBox} />
        </>
      )}
      <AnalysisLauncher tracked={tracked} />
    </section>
  )
}

/** La pregunta puede salir por debajo de lo que se ve: se lleva a la vista en cuanto llega. */
const showAnswer = (end: HTMLDivElement | null) => { end?.scrollIntoView?.({ block: 'nearest' }) }

/** La persona elegida sigue marcada mientras se decide: si no, hay que contestar de memoria. */
function Chosen({ box: b, at }: { box: Box; at: number }) {
  const here = useFrame((s) => Math.abs(s.t - at) < 0.05)
  return here ? <StageOverlay><div className="cfg-box mine" style={{ left: `${b.x * 100}%`, top: `${b.y * 100}%`, width: `${b.w * 100}%`, height: `${b.h * 100}%` }} /></StageOverlay> : null
}

/** Cajas de las pistas en el fotograma parado. Cada una es un botón; tocar fuera pregunta al servidor por si hay alguien cerca. */
function PickOverlay({ assetId, matchId, onPick, onMiss }: { assetId: Id; matchId: Id; onPick: (trackId: Id, t: number, box: Box | null) => void; onMiss: (t: number) => void }) {
  const { t: time, playing } = useFrame()
  const window = useQuery({
    queryKey: keys.derived(matchId, 'pick', assetId, time), enabled: !playing, placeholderData: keepPreviousData, gcTime: 10_000,
    queryFn: ({ signal }) => api.trackWindow(assetId, { t_from: Math.max(0, time - 0.4), t_to: time + 0.4 }, signal),
  })
  return (
    <StageOverlay>
      <div className="cfg-pick" onClick={async (e) => {
        if (e.target !== e.currentTarget) return
        const r = e.currentTarget.getBoundingClientRect()
        const hit = await api.pickTrack(assetId, { t: time, x: (e.clientX - r.left) / r.width, y: (e.clientY - r.top) / r.height }).catch(() => null)
        if (hit?.track) onPick(hit.track.id, time, hit.box); else onMiss(time)
      }}>
        {!playing && boxesAt(window.data, time).map((b) => (
          <button key={b.id} type="button" className="cfg-box" style={{ left: `${b.x * 100}%`, top: `${b.y * 100}%`, width: `${b.w * 100}%`, height: `${b.h * 100}%` }}
            aria-label={t('biblioteca.senalar_persona', { nombre: b.name ?? t('biblioteca.senalar_sin_nombre') })} title={b.name ?? undefined} onClick={() => onPick(b.id, time, b)} />
        ))}
      </div>
    </StageOverlay>
  )
}
/** Muestra más cercana de cada pista a ese instante; si está a más de 0,3 s, ahí no se le ve. */
export function boxesAt(w: TrackWindow | undefined, time: number): (Box & { id: Id; name: string | null })[] {
  return (w?.tracks ?? []).filter((x) => x.cls !== 'ball' && x.cls !== 'referee').flatMap((x) => {
    let i = -1
    x.t.forEach((v, k) => { if (Math.abs(v - time) <= 0.3 && (i < 0 || Math.abs(v - time) < Math.abs(x.t[i] - time))) i = k })
    return i < 0 ? [] : [{ id: x.id, name: x.player_name, x: x.x[i], y: x.y[i], w: x.w[i], h: x.h[i] }]
  })
}

const clamp = (v: number, min = 0, max = 1) => Math.min(max, Math.max(min, v))
/** Mover con flechas; con mayúsculas, cambiar el tamaño. Nunca se sale de la imagen. */
export function nudgeBox(b: Box, key: string, resize: boolean): Box | null {
  const d: Record<string, [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }
  if (!d[key]) return null
  const [dx, dy] = d[key].map((v) => v * 0.0025)
  return resize ? { ...b, w: clamp(b.w + dx, 0.004, 1 - b.x), h: clamp(b.h + dy, 0.01, 1 - b.y) } : { ...b, x: clamp(b.x + dx, 0, 1 - b.w), y: clamp(b.y + dy, 0, 1 - b.h) }
}

function DrawOverlay({ box, onChange }: { box: Box | null; onChange: (b: Box | null) => void }) {
  const from = useRef<{ x: number; y: number } | null>(null)
  const at = (e: React.PointerEvent) => { const r = e.currentTarget.getBoundingClientRect(); return { x: clamp((e.clientX - r.left) / r.width), y: clamp((e.clientY - r.top) / r.height) } }
  return (
    <StageOverlay>
      <div className="cfg-pick draw" onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); from.current = at(e); onChange(null) }}
        onPointerMove={(e) => {
          if (!from.current) return
          const p = at(e), a = from.current
          const b = { x: Math.min(a.x, p.x), y: Math.min(a.y, p.y), w: Math.abs(a.x - p.x), h: Math.abs(a.y - p.y) }
          if (b.w > 0.003 && b.h > 0.008) onChange(b)
        }} onPointerUp={() => { from.current = null }}>
        {box && (
          <div className={cx('cfg-box', 'mine')} role="application" tabIndex={0} data-teclas-propias aria-label={t('biblioteca.senalar_caja')} style={{ left: `${box.x * 100}%`, top: `${box.y * 100}%`, width: `${box.w * 100}%`, height: `${box.h * 100}%` }}
            onKeyDown={(e) => { const n = nudgeBox(box, e.key, e.shiftKey); if (n) { e.preventDefault(); onChange(n) } }} />
        )}
      </div>
    </StageOverlay>
  )
}
