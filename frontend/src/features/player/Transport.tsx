/** Mandos del vídeo. Se repiten en el editor, la revisión y «Antes de recibir». */
import { ChevronFirst, ChevronLast, ChevronsLeft, ChevronsRight, Maximize, Minimize, Pause, Play, Repeat, StepBack, StepForward, Volume2, VolumeX } from 'lucide-react'
import { useEffect, useState, type ReactNode, type RefObject } from 'react'
import type { Id } from '@/api/types'
import { fmtNumber, t } from '@/i18n'
import { fmtTime } from '@/lib/time'
import { Button, Select } from '@/ui'
import { clockAt, type ClockMatch } from './matchClock'
import { usePlaying, useShownTime, type TimeSource } from './timeSource'
import type { PlayerHandle } from './VideoPlayer'
import './player.css'

export const RATES = [0.25, 0.5, 0.75, 1, 1.25, 1.5, 2]
/** Velocidad contigua en la lista. */
export function stepRate(rate: number, dir: 1 | -1): number {
  const i = RATES.findIndex((r) => r >= rate - 1e-6)
  return RATES[Math.max(0, Math.min(RATES.length - 1, (i < 0 ? RATES.length - 1 : i) + dir))]
}

export function useFullscreen(ref: RefObject<HTMLElement | null>) {
  const [on, setOn] = useState(false)
  useEffect(() => {
    const change = () => setOn(!!ref.current && document.fullscreenElement === ref.current)
    document.addEventListener('fullscreenchange', change)
    return () => document.removeEventListener('fullscreenchange', change)
  }, [ref])
  const toggle = () => { if (document.fullscreenElement) void document.exitFullscreen(); else void ref.current?.requestFullscreen?.().catch(() => undefined) }
  return { on, toggle }
}

export function ClockReadout({ time, match, assetId }: { time: TimeSource; match: ClockMatch; assetId: Id }) {
  const at = useShownTime(time), clock = clockAt(match, assetId, at)
  return (
    <span className="tr-clock">
      <strong className="num" aria-label={t('editor.reloj_partido')}>{clock.label ?? '–'}</strong>
      <span className="tr-clock-side"><span className="xs muted">{clock.period?.name ?? t('editor.fuera_de_partes')}</span><span className="num xs muted">{t('editor.reloj_video', { t: fmtTime(at, 2) })}</span></span>
    </span>
  )
}

export interface TransportProps {
  player: RefObject<PlayerHandle | null>
  time: TimeSource
  rate: number; onRate: (r: number) => void
  muted: boolean; onMuted: (m: boolean) => void
  loop?: boolean; onLoop?: (l: boolean) => void; loopLabel?: string
  onPrev?: () => void; onNext?: () => void; prevLabel?: string; nextLabel?: string
  fullscreen?: { on: boolean; toggle: () => void }
  /** Tecla de cada orden, para los títulos. */
  keyOf?: (id: string) => string
  clock?: ReactNode; children?: ReactNode
}

export function Transport(p: TransportProps) {
  const playing = usePlaying(p.time)
  const jump = (d: number) => p.player.current?.seek(p.player.current.time() + d)
  const title = (text: string, id: string) => { const k = p.keyOf?.(id); return k ? `${text} (${k})` : text }
  const icon = (label: string, id: string, I: typeof Play, run: () => void, extra = '') => <Button variant="ghost" className={extra} aria-label={label} title={title(label, id)} icon={<I size={18} />} onClick={run} />
  return (
    <div className="tr" role="toolbar" aria-label={t('editor.mandos')}>
      {p.onPrev && icon(p.prevLabel ?? t('editor.at_evento_anterior'), 'evento.anterior', ChevronFirst, p.onPrev)}
      {icon(t('editor.at_menos_5'), 'video.menos_5', ChevronsLeft, () => jump(-5))}
      {icon(t('editor.at_fotograma_menos'), 'video.fotograma_menos', StepBack, () => p.player.current?.step(-1))}
      <Button className="tr-play" aria-label={t(playing ? 'editor.pausar' : 'editor.reproducir')} title={title(t(playing ? 'editor.pausar' : 'editor.reproducir'), 'video.reproducir')} icon={playing ? <Pause size={20} /> : <Play size={20} />} onClick={() => p.player.current?.toggle()} />
      {icon(t('editor.at_fotograma_mas'), 'video.fotograma_mas', StepForward, () => p.player.current?.step(1))}
      {icon(t('editor.at_mas_5'), 'video.mas_5', ChevronsRight, () => jump(5))}
      {p.onNext && icon(p.nextLabel ?? t('editor.at_evento_siguiente'), 'evento.siguiente', ChevronLast, p.onNext)}
      {p.clock}
      <span className="grow" />
      {p.children}
      <Select className="tr-rate num" aria-label={t('editor.velocidad')} title={title(title(t('editor.velocidad'), 'video.mas_lento'), 'video.mas_rapido')} value={String(p.rate)} onChange={(e) => { p.onRate(Number(e.target.value)); e.currentTarget.blur() }}>
        {RATES.map((r) => <option key={r} value={r}>{fmtNumber(r, 2)}×</option>)}
      </Select>
      {p.onLoop && <Button variant="ghost" aria-label={p.loopLabel ?? t('editor.at_bucle')} title={title(p.loopLabel ?? t('editor.at_bucle'), 'video.bucle')} pressed={!!p.loop} icon={<Repeat size={17} />} onClick={() => p.onLoop!(!p.loop)} />}
      <Button variant="ghost" aria-label={t(p.muted ? 'editor.activar_sonido' : 'editor.quitar_sonido')} title={title(t(p.muted ? 'editor.activar_sonido' : 'editor.quitar_sonido'), 'video.silencio')} icon={p.muted ? <VolumeX size={18} /> : <Volume2 size={18} />} onClick={() => p.onMuted(!p.muted)} />
      {p.fullscreen && <Button variant="ghost" aria-label={t(p.fullscreen.on ? 'editor.salir_pantalla' : 'editor.at_pantalla')} title={title(t('editor.at_pantalla'), 'video.pantalla')} icon={p.fullscreen.on ? <Minimize size={17} /> : <Maximize size={17} />} onClick={p.fullscreen.toggle} />}
    </div>
  )
}

/** Atajos de vídeo comunes a las tres pantallas. Devuelve false si el id no es suyo. */
export function runVideoShortcut(id: string, c: { player: PlayerHandle | null; rate: number; setRate: (r: number) => void; toggleMuted: () => void; toggleFullscreen: () => void; toggleLoop?: () => void }): boolean {
  const { player } = c
  if (!player || !id.startsWith('video.')) return false
  const jump = (d: number) => player.seek(player.time() + d)
  switch (id) {
    case 'video.reproducir': player.toggle(); break
    case 'video.fotograma_menos': player.step(-1); break
    case 'video.fotograma_mas': player.step(1); break
    case 'video.menos_1': jump(-1); break
    case 'video.mas_1': jump(1); break
    case 'video.menos_5': jump(-5); break
    case 'video.mas_5': jump(5); break
    case 'video.mas_lento': c.setRate(stepRate(c.rate, -1)); break
    case 'video.mas_rapido': c.setRate(stepRate(c.rate, 1)); break
    case 'video.silencio': c.toggleMuted(); break
    case 'video.pantalla': c.toggleFullscreen(); break
    case 'video.bucle': if (!c.toggleLoop) return false; c.toggleLoop(); break
    default: return false
  }
  return true
}
