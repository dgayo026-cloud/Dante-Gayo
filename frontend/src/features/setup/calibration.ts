/** Lectura en cristiano de una calibración y rangos de validez habituales. */
import type { Calibration, CalibrationPoint, Match, Segment } from '@/api/types'
import { fmtNumber, t } from '@/i18n'
import type { Tone } from '@/ui'
import { isLive } from './clock'

export const MIN_FIT = 4
export const fitPoints = (points: CalibrationPoint[]) => points.filter((p) => p.use === 'fit')
export const metres = (v: number) => (v < 0.1 ? t('biblioteca.menos_de_10_cm') : v < 1 ? t('biblioteca.centimetros', { n: Math.round(v * 100) }) : t('biblioteca.metros', { n: fmtNumber(v) }))

/** El servidor sustituye la calibración que ya hubiera en el mismo fotograma: hay que avisar antes. */
export const sameFrame = (a: number, b: number) => Math.abs(a - b) < 0.02

export const CAL_TONE: Record<Calibration['status'], Tone> = { draft: 'idle', valid: 'good', low_quality: 'warn', invalid: 'bad' }

/** Frases que explican el error. Con cuatro puntos justos el ajuste sale perfecto siempre, y eso no prueba nada. */
export function explainErrors(c: Pick<Calibration, 'points' | 'fit_rms_m' | 'fit_max_m' | 'check_rms_m' | 'check_max_m' | 'n_check'>): string[] {
  if (c.fit_rms_m === null) return []          // no llegó a ajustarse: el motivo ya lo dice todo
  const out: string[] = []
  const fit = fitPoints(c.points).length
  if (fit === MIN_FIT) out.push(t('biblioteca.error_cuatro'))
  else out.push(t('biblioteca.error_ajuste', { n: fit, media: metres(c.fit_rms_m), peor: metres(c.fit_max_m ?? c.fit_rms_m) }))
  if (c.n_check > 0 && c.check_rms_m !== null) out.push(t(c.n_check === 1 ? 'biblioteca.error_comprobacion_uno' : 'biblioteca.error_comprobacion', { n: c.n_check, media: metres(c.check_rms_m), peor: metres(c.check_max_m ?? c.check_rms_m) }))
  else out.push(t('biblioteca.error_sin_comprobar'))
  return out
}

export type RangePreset = 'part' | 'moment' | 'video'
/** Rango en el que vale una calibración: la parte donde está el fotograma, diez segundos alrededor, o todo el vídeo. */
export function presetRange(preset: RangePreset, tRef: number, segments: Segment[], assetId: string, duration: number): { t_start: number; t_end: number } {
  if (preset === 'moment') return { t_start: Math.max(0, tRef - 10), t_end: Math.min(duration, tRef + 10) }
  const part = segments.find((s) => s.kind === 'play' && s.asset_id === assetId && isLive(s) && s.t_start <= tRef && tRef <= s.t_end)
  return preset === 'part' && part ? { t_start: part.t_start, t_end: part.t_end } : { t_start: 0, t_end: duration }
}
/** Con trípode no hace falta seguir el movimiento; si no se sabe, mejor seguirlo. */
export const cameraMoves = (m: Pick<Match, 'camera_kind'>) => m.camera_kind !== 'stand_fixed'
