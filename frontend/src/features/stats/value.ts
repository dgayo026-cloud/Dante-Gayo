/** Cómo se escribe el valor de una métrica. Una sola regla para todas las pantallas: null nunca se convierte en 0. */
import { Ban, CheckCircle2, CircleDashed, CircleSlash2, Contrast, type LucideIcon } from 'lucide-react'
import type { MetricStatus, MetricValue } from '@/api/types'
import { fmtNumber, t } from '@/i18n'

export const NO_VALUE = '–'
/** Unidades que se escriben pegadas al número en vez de detrás del nombre. */
const SHORT = new Set(['%', 'min', 's', 'm', 'km/h', 'm/s', 'm/s²', '°', '× largo'])
const WHOLE = new Set(['%'])

export const fmtFigure = (value: number | null, unit: string): string => (value === null ? NO_VALUE : fmtNumber(value, WHOLE.has(unit) ? 0 : 1))
export const shortUnit = (unit: string): string => (SHORT.has(unit) ? unit : '')
export const withUnit = (value: number | null, unit: string): string => {
  const u = shortUnit(unit)
  return value === null ? NO_VALUE : u ? `${fmtFigure(value, unit)} ${u}` : fmtFigure(value, unit)
}
/** «18 de 24». null si la métrica no tiene los dos términos o no se conocen. Los recuentos son enteros: con decimales, son minutos. */
export const fmtRatio = (m: Pick<MetricValue, 'numerator' | 'denominator'>): string | null =>
  m.numerator === null || m.denominator === null ? null : t(Number.isInteger(m.numerator) && Number.isInteger(m.denominator) ? 'analisis.n_de_m' : 'analisis.min_de_min', { n: fmtNumber(m.numerator), m: fmtNumber(m.denominator) })
export const fmtMinutes = (min: number | null): string => (min === null ? t('comun.no_disponible') : t('comun.minutos', { n: fmtNumber(min) }))
/** «31,4 de 80 min». Lo que no consta se dice. */
export function fmtCoverage(c: MetricValue['coverage']): string | null {
  if (c.observed_min === null) return null
  return c.scope_min === null ? t('comun.minutos', { n: fmtNumber(c.observed_min) }) : t('analisis.min_de_min', { n: fmtNumber(c.observed_min), m: fmtNumber(c.scope_min) })
}

export const hasValue = (m: Pick<MetricValue, 'status' | 'value'>): boolean => m.value !== null && m.status !== 'pending' && m.status !== 'unavailable'

/** Cada estado con un icono de forma distinta: se distinguen sin color. */
export const STATUS: Record<MetricStatus, { icon: LucideIcon; tone: 'good' | 'warn' | 'idle' }> = {
  ok: { icon: CheckCircle2, tone: 'good' }, zero: { icon: CircleSlash2, tone: 'good' }, partial: { icon: Contrast, tone: 'warn' },
  pending: { icon: CircleDashed, tone: 'idle' }, unavailable: { icon: Ban, tone: 'idle' },
}

/** Cifras que se ven primero según la posición. El catálogo completo va debajo. */
export const HIGHLIGHTS: Record<string, string[]> = {
  goalkeeper: ['shots_faced', 'saves', 'save_pct', 'gk_distribution_pct', 'claims'],
  centre_back: ['duels', 'duel_pct', 'interceptions', 'pass_pct', 'passes_progressive', 'losses'],
  full_back: ['passes_progressive', 'cross_pct', 'duel_pct', 'recoveries', 'losses'],
  midfielder: ['receptions', 'pass_pct', 'passes_progressive', 'receptions_under_pressure', 'recoveries', 'losses'],
  winger: ['receptions', 'dribble_pct', 'cross_pct', 'box_entries', 'shots', 'losses'],
  forward: ['shots', 'shots_on_target', 'goals', 'runs', 'pressures'],
  team: ['possession_pct', 'passes', 'pass_pct', 'passes_final_third', 'shots', 'recoveries', 'losses'],
  all: ['passes', 'pass_pct', 'shots', 'recoveries', 'losses'],
}
