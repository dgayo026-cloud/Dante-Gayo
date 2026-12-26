import { useEffect, useRef } from 'react'
import { useAtTime, type TimeSource } from '@/features/player/timeSource'
import { t } from '@/i18n'
import { cx } from '@/ui'
import type { ReceptionWindow } from './receiving'

/** Cuenta atrás sobre el vídeo. Negativo antes de recibir, positivo después. */
export function Countdown({ time, at }: { time: TimeSource; at: number }) {
  const tenths = useAtTime(time, (now) => Math.round((now - at) * 10))
  const here = Math.abs(tenths) <= 1
  const text = here ? t('editor.br_recibe') : tenths < 0 ? t('editor.br_faltan', { n: fmtFixed(-tenths / 10) }) : t('editor.br_despues', { n: fmtFixed(tenths / 10) })
  return <div className={cx('br-count num', here && 'now')}>{text}</div>
}
const fmtFixed = (n: number) => n.toLocaleString('es', { minimumFractionDigits: 1, maximumFractionDigits: 1 })

/** Línea del trozo: dónde empieza y acaba, el instante de recibir y dónde estás. */
export function ReceptionBar({ time, window: w, at, onSeek }: { time: TimeSource; window: ReceptionWindow; at: number; onSeek: (t: number) => void }) {
  const head = useRef<HTMLDivElement>(null), root = useRef<HTMLDivElement>(null)
  const span = Math.max(0.1, w.end - w.start), pct = (v: number) => `${(Math.min(1, Math.max(0, (v - w.start) / span)) * 100).toFixed(2)}%`
  useEffect(() => {
    const move = (now: number) => { if (head.current) head.current.style.left = pct(now); root.current?.setAttribute('aria-valuenow', (now - at).toFixed(1)) }
    move(time.t)
    return time.subscribe(move)
  }, [time, w.start, w.end, at]) // eslint-disable-line react-hooks/exhaustive-deps
  const seek = (e: React.PointerEvent) => { const r = root.current!.getBoundingClientRect(); onSeek(w.start + Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)) * span) }
  const marks: number[] = []
  // Las marcas pegadas a los bordes no caben y ya las dicen los extremos.
  for (let s = Math.ceil(w.start - at); s <= w.end - at; s++) if (s && at + s - w.start > span * 0.02 && w.end - at - s > span * 0.02) marks.push(s)
  return (
    <div ref={root} className="br-bar" role="slider" tabIndex={0} aria-label={t('editor.br_barra')} aria-valuemin={Number((w.start - at).toFixed(1))} aria-valuemax={Number((w.end - at).toFixed(1))} aria-valuenow={0}
      onPointerDown={(e) => { e.currentTarget.setPointerCapture?.(e.pointerId); seek(e) }} onPointerMove={(e) => { if (e.buttons & 1) seek(e) }}>
      <div className="br-before" style={{ width: pct(at) }} />
      {marks.map((s) => <i key={s} style={{ left: pct(at + s) }}><span className="num">{s > 0 ? `+${s}` : `−${-s}`}</span></i>)}
      <div className="br-line" style={{ left: pct(at) }}><span>{t('editor.br_recibe')}</span></div>
      <div ref={head} className="br-head" />
    </div>
  )
}
