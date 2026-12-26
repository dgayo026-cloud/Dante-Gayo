/** Principio y final del clip. Cada cambio se ve en el momento: el vídeo salta al borde que se está tocando. */
import { Minus, Plus } from 'lucide-react'
import type { Clip } from '@/api/types'
import type { TimeSource } from '@/features/player/timeSource'
import { fmtNumber, t } from '@/i18n'
import { fmtTime } from '@/lib/time'
import { Button } from '@/ui'
import './clips.css'

export const MIN_CLIP_S = 0.5
/** Rango corregido: dentro del vídeo y sin cruzarse. Se mueve solo el borde que se toca. */
export function trim(clip: Pick<Clip, 't_start' | 't_end'>, edge: 'start' | 'end', to: number, duration: number | null): { t_start: number; t_end: number } {
  const r = (n: number) => Math.round(n * 1000) / 1000
  return edge === 'start' ? { t_start: r(Math.max(0, Math.min(to, clip.t_end - MIN_CLIP_S))), t_end: clip.t_end }
    : { t_start: clip.t_start, t_end: r(Math.min(duration ?? Infinity, Math.max(to, clip.t_start + MIN_CLIP_S))) }
}

export function Margins({ clip, duration, time, onChange }: { clip: Clip; duration: number | null; time: TimeSource; onChange: (range: { t_start: number; t_end: number }, edge: 'start' | 'end') => void }) {
  const edge = (which: 'start' | 'end') => {
    const value = which === 'start' ? clip.t_start : clip.t_end, name = t(which === 'start' ? 'informes.margen_inicio' : 'informes.margen_fin')
    const set = (to: number) => onChange(trim(clip, which, to, duration), which)
    return (
      <div className="mg-edge" role="group" aria-label={name}>
        <span className="small muted">{name}</span>
        <Button size="sm" variant="ghost" icon={<Minus size={14} />} aria-label={t('informes.margen_menos', { x: name })} onClick={() => set(value - 0.5)} />
        <span className="num">{fmtTime(value, 1)}</span>
        <Button size="sm" variant="ghost" icon={<Plus size={14} />} aria-label={t('informes.margen_mas', { x: name })} onClick={() => set(value + 0.5)} />
        <Button size="sm" variant="ghost" onClick={() => set(time.t)}>{t('informes.margen_aqui')}</Button>
      </div>
    )
  }
  return <div className="mg">{edge('start')}{edge('end')}<span className="small muted">{t('informes.duracion', { n: fmtNumber(clip.t_end - clip.t_start) })}</span></div>
}
