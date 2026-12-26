/** Recuadro del encuadre sobre la imagen. Se arrastra, o se mueve con las flechas; cada cambio deja una clave en ese instante. */
import { useRef, type KeyboardEvent, type PointerEvent } from 'react'
import type { ClipRender, VideoAsset } from '@/api/types'
import { useAtTime, type TimeSource } from '@/features/player/timeSource'
import type { VideoBox } from '@/features/player/VideoPlayer'
import { fmtNumber, t } from '@/i18n'
import { clampCenter, cropAt, cropWidth, setKey } from './crop'
import './clips.css'

export function CropOverlay({ render, asset, box, time, onChange, onGrab }: {
  render: ClipRender; asset: Pick<VideoAsset, 'width' | 'height'>; box: VideoBox; time: TimeSource
  /** Sin esto solo enseña el encuadre. */
  onChange?: (crop: NonNullable<ClipRender['crop']>) => void
  onGrab?: () => void
}) {
  const w = cropWidth(render.aspect, asset.width ?? 16, asset.height ?? 9)
  const cx = useAtTime(time, (at) => clampCenter(cropAt(render.crop, at), w))
  const grab = useRef<{ x: number; cx: number } | null>(null)
  if (w >= 1 || !box.width) return null
  const put = (center: number) => onChange?.(setKey(render.crop, time.t, clampCenter(center, w)))
  const down = (e: PointerEvent) => { e.preventDefault(); e.stopPropagation(); e.currentTarget.setPointerCapture(e.pointerId); onGrab?.(); grab.current = { x: e.clientX, cx } }
  const drag = (e: PointerEvent) => { if (grab.current) put(grab.current.cx + (e.clientX - grab.current.x) / box.width) }
  const keys = (e: KeyboardEvent) => {
    const d = e.key === 'ArrowLeft' ? -1 : e.key === 'ArrowRight' ? 1 : 0
    if (!d) return
    e.preventDefault(); e.stopPropagation()
    onGrab?.()
    put(cx + d * (e.shiftKey ? 0.05 : 0.01))
  }
  const left = (cx - w / 2) * box.width, wide = w * box.width
  return (
    <div className="cr">
      <i style={{ left: 0, width: left }} /><i style={{ left: left + wide, right: 0 }} />
      {onChange ? <div className="cr-box" style={{ left, width: wide }} role="slider" tabIndex={0} aria-label={t('informes.encuadre')} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(cx * 100)} aria-valuetext={t('informes.encuadre_valor', { n: fmtNumber(cx * 100, 0) })}
        onPointerDown={down} onPointerMove={drag} onPointerUp={() => { grab.current = null }} onPointerCancel={() => { grab.current = null }} onKeyDown={keys} /> : <div className="cr-box" style={{ left, width: wide }} />}
    </div>
  )
}
