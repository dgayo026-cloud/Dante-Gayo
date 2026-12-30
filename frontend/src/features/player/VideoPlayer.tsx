/**
 * Reproductor base. Una sola fuente de verdad para el tiempo: el del ORIGINAL.
 * El proxy tiene los mismos fotogramas y los mismos timestamps, así que `currentTime` del proxy = t.
 * El fotograma presentado llega por requestVideoFrameCallback, y las capas se dibujan con ese instante
 * (no con `currentTime`, que va por delante de lo que se ve).
 */
import { useQuery } from '@tanstack/react-query'
import { forwardRef, useCallback, useEffect, useImperativeHandle, useRef, useState, type ReactNode } from 'react'
import type { VideoAsset } from '@/api/types'
import { t } from '@/i18n'
import { frameAt, seekPoint } from '@/lib/time'
import { toast } from '@/ui'
import { VideoTrouble } from './VideoTrouble'

export interface PlayerHandle {
  play(): void; pause(): void; toggle(): void
  seek(t: number): void
  /** Avanza o retrocede fotogramas reales, también en vídeo de frecuencia variable. */
  step(n: number): void
  setRate(r: number): void
  /** Instante del fotograma que se está viendo. */
  time(): number
  playing(): boolean
  element(): HTMLVideoElement | null
}
export interface VideoBox { left: number; top: number; width: number; height: number }
export interface VideoPlayerProps {
  asset: VideoAsset
  /** Rango activo. Con `loop`, vuelve al inicio; sin él, se detiene al final. */
  range?: { start: number; end: number } | null
  loop?: boolean
  rate?: number
  muted?: boolean
  autoPlay?: boolean
  initialTime?: number
  /** Se llama con cada fotograma presentado. Barato: no metas setState de árboles grandes aquí. */
  onFrame?: (t: number) => void
  onPlayState?: (playing: boolean) => void
  onEnded?: () => void
  /** Capas sobre el vídeo. Reciben la caja real de la imagen (sin bandas negras), en píxeles CSS. */
  children?: (box: VideoBox) => ReactNode
  className?: string
}

export function useFrames(asset: VideoAsset | null | undefined) {
  return useQuery({
    queryKey: ['frames', asset?.id, asset?.n_frames], enabled: !!asset?.frames_url, staleTime: Infinity, gcTime: 10 * 60_000,
    queryFn: async () => new Float64Array(await (await fetch(asset!.frames_url!)).arrayBuffer()),
  })
}

export const VideoPlayer = forwardRef<PlayerHandle, VideoPlayerProps>(function VideoPlayer(p, ref) {
  const video = useRef<HTMLVideoElement>(null)
  const wrap = useRef<HTMLDivElement>(null)
  const shown = useRef(p.initialTime ?? 0)
  const pending = useRef<number | null>(p.initialTime ?? null)
  /** Parado tras un salto: manda `currentTime`, no el último fotograma avisado. */
  const landed = useRef(false)
  /** Último fotograma del que ha avisado el navegador. */
  const seen = useRef<number | null>(null)
  const frames = useFrames(p.asset).data
  const live = useRef(p)
  live.current = p
  const [box, setBox] = useState<VideoBox>({ left: 0, top: 0, width: 0, height: 0 })
  const [failed, setFailed] = useState(false)
  // Al volver a prepararlo cambia la dirección o el estado: se prueba otra vez.
  useEffect(() => { setFailed((f) => { if (f) video.current?.load(); return false }) }, [p.asset.play_url, p.asset.status])

  const table = useRef(frames)
  table.current = frames
  const report = useCallback((given: number) => {
    const v = video.current
    let t = given
    // El aviso de un fotograma puede llegar tarde, con el salto ya terminado, y entonces no habrá otro: el nuevo ya se pintó.
    // Sin esto el reloj se quedaba en 0 con la imagen en su sitio, y la jugada se guardaba donde no era.
    if (v && landed.current && v.paused && !v.seeking) {
      const f = table.current
      if (f?.length) t = f[frameAt(f, v.currentTime)]
      else if (t > v.currentTime + 1e-3 || t < v.currentTime - 0.1) t = v.currentTime
    }
    // Con otro salto en curso, este fotograma ya es viejo: no debe pisar el instante pedido.
    if (!v?.seeking) shown.current = t
    const { range, loop, onFrame, onEnded } = live.current
    onFrame?.(t)
    if (v && range && !v.paused && t >= range.end - 1e-3) {
      if (loop) v.currentTime = range.start
      else { v.pause(); onEnded?.() }
    }
  }, [])

  // Fotograma presentado → tiempo exacto.
  useEffect(() => {
    const v = video.current
    if (!v) return
    let handle = 0, stopped = false
    if ('requestVideoFrameCallback' in v) {
      const tick = (_: number, meta: { mediaTime: number }) => { if (stopped) return; seen.current = meta.mediaTime; report(meta.mediaTime); handle = v.requestVideoFrameCallback(tick) }
      handle = v.requestVideoFrameCallback(tick)
      return () => { stopped = true; v.cancelVideoFrameCallback(handle) }
    }
    const el = v as HTMLVideoElement
    const tick = () => { if (stopped) return; if (el.currentTime !== shown.current) report(el.currentTime); handle = requestAnimationFrame(tick) }
    handle = requestAnimationFrame(tick)
    return () => { stopped = true; cancelAnimationFrame(handle) }
  }, [report, p.asset.id])

  const seek = useCallback((t: number) => {
    const v = video.current
    if (!v) return
    const clamped = Math.max(0, Math.min(t, (live.current.asset.usable_until_s ?? live.current.asset.duration_s ?? Infinity) - 0.001))
    const i = frames?.length ? frameAt(frames, clamped) : -1
    shown.current = i >= 0 ? frames![i] : clamped   // dos saltos seguidos suman aunque el primero no se haya pintado
    if (v.readyState < 1) { pending.current = clamped; return }
    v.currentTime = i >= 0 ? seekPoint(frames!, i) : clamped
  }, [frames])

  /** Fin de un salto: el instante es el del fotograma al que se ha ido, haya llegado o no su aviso. */
  const settle = useCallback(() => {
    const v = video.current
    if (!v || v.seeking) return
    landed.current = v.paused
    if (v.paused) report(seen.current ?? shown.current)
  }, [report])
  // Los tiempos de los fotogramas pueden llegar después de colocar el vídeo.
  useEffect(() => { if (frames?.length && landed.current) settle() }, [frames, settle])

  const play = useCallback(() => {
    const v = video.current, { range } = live.current
    if (!v) return
    // Al final de un rango, reproducir es volver a verlo: si no, se pararía en el mismo fotograma.
    if (range && shown.current >= range.end - 0.05) seek(range.start)
    // Safari no deja seguir solo con un vídeo en el que nadie ha pulsado todavía: se dice, en vez de parecer que se ha roto.
    void v.play().catch((e: unknown) => { if (e instanceof DOMException && e.name === 'NotAllowedError') toast(t('comun.video_pulsa'), { tone: 'warn' }) })
  }, [seek])

  const handle = useCallback((): PlayerHandle => ({
    play,
    pause: () => video.current?.pause(),
    toggle: () => { const v = video.current; if (v) { if (v.paused) play(); else v.pause() } },
    seek,
    step: (n) => {
      const v = video.current
      if (!v) return
      v.pause()
      if (frames?.length) {
        const i = Math.max(0, Math.min(frames.length - 1, frameAt(frames, shown.current) + n))
        shown.current = frames[i]            // encadena pulsaciones rápidas sin esperar al pintado
        v.currentTime = seekPoint(frames, i)
      } else v.currentTime = Math.max(0, shown.current + n / (live.current.asset.fps_avg ?? 25))
    },
    setRate: (r) => { if (video.current) video.current.playbackRate = r },
    time: () => shown.current,
    playing: () => !!video.current && !video.current.paused,
    element: () => video.current,
  }), [frames, play, seek])
  useImperativeHandle(ref, handle, [handle])

  useEffect(() => { if (video.current) video.current.playbackRate = p.rate ?? 1 }, [p.rate, p.asset.id])
  useEffect(() => { if (p.range) seek(p.range.start) }, [p.range?.start, p.range?.end]) // eslint-disable-line react-hooks/exhaustive-deps

  // Caja real de la imagen dentro del contenedor (object-fit: contain).
  useEffect(() => {
    const el = wrap.current
    if (!el) return
    const measure = () => {
      const { width: W, height: H } = el.getBoundingClientRect()
      const ratio = (p.asset.width || 16) / (p.asset.height || 9)
      const width = Math.min(W, H * ratio), height = width / ratio
      setBox((b) => { const n = { left: (W - width) / 2, top: (H - height) / 2, width, height }; return Math.abs(b.width - n.width) + Math.abs(b.left - n.left) + Math.abs(b.top - n.top) < 0.5 ? b : n })
    }
    const ro = new ResizeObserver(measure)
    ro.observe(el); measure()
    return () => ro.disconnect()
  }, [p.asset.width, p.asset.height])

  return (
    <div ref={wrap} className={p.className} style={{ position: 'relative', background: '#000', overflow: 'hidden', width: '100%', height: '100%', minHeight: 0 }}>
      <video ref={video} key={p.asset.id} src={p.asset.play_url ?? undefined} poster={p.asset.poster_url ?? undefined} preload="auto" playsInline muted={p.muted} autoPlay={p.autoPlay}
        onLoadedMetadata={() => { const v = video.current; if (v) v.playbackRate = live.current.rate ?? 1; const t = pending.current; pending.current = null; if (t !== null) seek(t) }}
        onPlay={() => { landed.current = false; p.onPlayState?.(true) }} onPause={() => p.onPlayState?.(false)} onEnded={() => p.onEnded?.()} onError={() => setFailed(true)}
        onSeeked={settle}
        style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', objectFit: 'contain' }} />
      {(failed || !p.asset.play_url) && <div style={{ position: 'absolute', inset: 0, zIndex: 1, display: 'grid', placeItems: 'center', padding: 24, overflow: 'auto', background: 'var(--bg)' }}><VideoTrouble asset={p.asset} /></div>}
      {p.children && box.width > 0 && <div style={{ position: 'absolute', left: box.left, top: box.top, width: box.width, height: box.height, pointerEvents: 'none' }}>{p.children(box)}</div>}
    </div>
  )
})
