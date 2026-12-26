import { useEffect, useRef, useState } from 'react'
import type { MatchDetail, Segment, VideoAsset } from '@/api/types'
import { t } from '@/i18n'
import { fmtTime } from '@/lib/time'
import { cx } from '@/ui'
import { clockLabel } from './clock'
import { useFrame } from './context'

const STEP: Record<string, number> = { ArrowLeft: -1, ArrowRight: 1, PageDown: -60, PageUp: 60 }
type Sprite = NonNullable<VideoAsset['sprite']>

function Tile({ sprite, time, width }: { sprite: Sprite; time: number; width: number }) {
  const i = Math.max(0, Math.min(sprite.count - 1, Math.floor(time / sprite.interval_s)))
  const height = (width * sprite.tile_h) / sprite.tile_w
  return <i className="cfg-tile" style={{ width, height, backgroundImage: `url(${sprite.url})`, backgroundSize: `${width * sprite.cols}px ${height * sprite.rows}px`,
    backgroundPosition: `${-(i % sprite.cols) * width}px ${-Math.floor(i / sprite.cols) * height}px` }} />
}

/** Cronología del vídeo entero: tira de imágenes, partes marcadas, tramos que no cuentan y posición. */
export function Timeline({ match, asset, activeId, onSeek, onPick }: { match: MatchDetail; asset: VideoAsset; activeId: string | null; onSeek: (t: number) => void; onPick: (s: Segment) => void }) {
  const box = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(0)
  const [hover, setHover] = useState<number | null>(null)
  const duration = asset.duration_s ?? 0
  useEffect(() => {
    const el = box.current
    if (!el) return
    const ro = new ResizeObserver(() => setWidth(el.clientWidth))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  if (!duration) return null

  const pct = (x: number) => `${(100 * Math.max(0, Math.min(duration, x))) / duration}%`
  const timeAt = (e: React.PointerEvent) => { const r = box.current!.getBoundingClientRect(); return Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)) * duration }
  const own = match.segments.filter((s) => s.asset_id === asset.id && s.review_status !== 'rejected')
  const name = (s: Segment) => (s.kind === 'play' && match.periods.find((p) => p.id === s.period_id)?.name) || t(`biblioteca.tramo_${s.kind}`)
  const lane = (list: Segment[], className: string) => (
    <div className={cx('cfg-lane', className)}>
      {list.map((s) => (
        <button key={s.id} type="button" className={cx('cfg-seg', s.review_status === 'proposed' && 'proposed', s.id === activeId && 'active')} style={{ left: pct(s.t_start), width: `max(3px, calc(${pct(s.t_end)} - ${pct(s.t_start)}))` }}
          title={`${name(s)} · ${fmtTime(s.t_start)} – ${fmtTime(s.t_end)}`} onClick={() => { onPick(s); onSeek(s.t_start) }}>
          <span>{name(s)}</span>
        </button>
      ))}
    </div>
  )
  const tileW = asset.sprite ? (40 * asset.sprite.tile_w) / asset.sprite.tile_h : 0
  const tiles = tileW && width ? Math.ceil(width / tileW) : 0
  return (
    <div className="cfg-timeline">
      <div ref={box} className="cfg-strip"
        onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); onSeek(timeAt(e)) }}
        onPointerMove={(e) => { const x = timeAt(e); setHover(x); if (e.buttons & 1) onSeek(x) }} onPointerLeave={() => setHover(null)}>
        {asset.sprite && Array.from({ length: tiles }, (_, i) => <Tile key={i} sprite={asset.sprite!} time={((i + 0.5) / tiles) * duration} width={tileW} />)}
        <Playhead duration={duration} match={match} asset={asset} onSeek={onSeek} />
        {hover !== null && (
          <div className="cfg-hover" style={{ left: `clamp(80px, ${pct(hover)}, calc(100% - 80px))` }}>
            {asset.sprite && <Tile sprite={asset.sprite} time={hover} width={150} />}
            <span className="num small">{clockLabel(match, asset.id, hover)}</span>
          </div>
        )}
      </div>
      {lane(own.filter((s) => s.kind === 'play'), 'play')}
      {own.some((s) => s.kind !== 'play') && lane(own.filter((s) => s.kind !== 'play'), 'other')}
    </div>
  )
}

/** Se mueve con cada fotograma sin repintar la cronología. Es también el mando para el teclado. */
function Playhead({ duration, match, asset, onSeek }: { duration: number; match: MatchDetail; asset: VideoAsset; onSeek: (t: number) => void }) {
  const time = Math.min(useFrame((s) => s.t), duration)
  return (
    <div className="cfg-playhead" style={{ left: `${(100 * time) / duration}%` }} role="slider" tabIndex={0} data-teclas-propias aria-label={t('biblioteca.cronologia')}
      aria-valuemin={0} aria-valuemax={Math.round(duration)} aria-valuenow={Math.floor(time)} aria-valuetext={clockLabel(match, asset.id, Math.floor(time))}
      onKeyDown={(e) => {
        const to = e.key === 'Home' ? 0 : e.key === 'End' ? duration : e.key in STEP ? time + STEP[e.key] * (e.shiftKey ? 10 : 1) : null
        if (to !== null) { e.preventDefault(); onSeek(to) }
      }} />
  )
}
