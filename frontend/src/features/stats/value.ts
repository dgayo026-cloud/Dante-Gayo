/** Cómo se escribe el valor de una métrica. Una sola regla para todas las pantallas: null nunca se convierte en 0. */
import { Ban, CheckCircle2, CircleDashed, CircleSlash2, Contrast, type LucideIcon } from 'lucide-react'
import type { MetricStatus, MetricValue, Role } from '@/api/types'
import { fmtNumber, t } from '@/i18n'

export const NO_VALUE = '–'
/** Unidades que se escriben pegadas al número en vez de detrás del nombre. */
const SHORT = new Set(['%', 'min', 's', 'm', 'km/h', 'm/s', 'm/s²', '°', '× largo'])
const WHOLE = new Set(['%'])

/** Con los decimales de siempre, salvo que el redondeo convirtiera en 0 algo que sí se ha observado: entonces, los que hagan falta. */
export const fmtSeen = (v: number, digits = 1): string => fmtNumber(v, v !== 0 && Math.abs(v) < 0.5 / 10 ** digits ? Math.ceil(-Math.log10(Math.abs(v))) : digits)
export const fmtFigure = (value: number | null, unit: string): string => (value === null ? NO_VALUE : fmtSeen(value, WHOLE.has(unit) ? 0 : 1))
/** Una parte de un desglose. Son recuentos o llevan su unidad en el nombre («Centro (min)»): la de la métrica, que puede ser %, no les vale. */
export const fmtPart = (value: number | null): string => fmtFigure(value, '')
export const shortUnit = (unit: string): string => (SHORT.has(unit) ? unit : '')
export const withUnit = (value: number | null, unit: string): string => {
  const u = shortUnit(unit)
  return value === null ? NO_VALUE : u ? `${fmtFigure(value, unit)} ${u}` : fmtFigure(value, unit)
}
/** «18 de 24». null si la métrica no tiene los dos términos o no se conocen. Los recuentos son enteros: con decimales, son minutos. */
export const fmtRatio = (m: Pick<MetricValue, 'numerator' | 'denominator'>): string | null =>
  m.numerator === null || m.denominator === null ? null : t(Number.isInteger(m.numerator) && Number.isInteger(m.denominator) ? 'analisis.n_de_m' : 'analisis.min_de_min', { n: fmtSeen(m.numerator), m: fmtSeen(m.denominator) })
export const fmtMinutes = (min: number | null): string => (min === null ? t('comun.no_disponible') : t('comun.minutos', { n: fmtSeen(min) }))
/** «31,4 de 80 min». Lo que no consta se dice. */
export function fmtCoverage(c: MetricValue['coverage']): string | null {
  if (c.observed_min === null) return null
  return c.scope_min === null ? t('comun.minutos', { n: fmtSeen(c.observed_min) }) : t('analisis.min_de_min', { n: fmtSeen(c.observed_min), m: fmtSeen(c.scope_min) })
}
/** «561,6 por 90 min del tramo observado (2,1 de 2,7 min), muestra pequeña». Si lo que explica la tasa ya se lee al lado, solo «561,6 por 90 min». */
export const fmtRate = (rate: MetricValue['rate'], known: string | null = null): string | null =>
  !rate ? null : rate.value === null ? (rate.label !== known && rate.label) || null : rate.label && rate.label !== known ? `${fmtSeen(rate.value)} ${rate.label}` : t('analisis.tasa', { v: fmtSeen(rate.value), n: rate.per_min })

/** Lo que repiten más de la mitad de las filas: se escribe una vez para todas y cada fila enseña solo lo que tenga de distinto. */
export function commonText(texts: (string | null | undefined)[]): string | null {
  const times = new Map<string, number>()
  for (const x of texts) if (x) times.set(x, (times.get(x) ?? 0) + 1)
  const [text, n] = [...times].sort((a, b) => b[1] - a[1])[0] ?? [null, 0]
  return n > 1 && n * 2 > texts.length ? text : null
}
/** El motivo sin la frase de los minutos, para donde esos minutos ya tienen su propia columna. */
export const beyondMinutes = (reason: string | null): string | null => reason?.replace(/^(Observado|Cero en lo observado): [\d.,]+ de [\d.,]+ min\.\s*/, '') || null
export const capital = (text: string): string => text.charAt(0).toLocaleUpperCase() + text.slice(1)
/** La posición tal como la escribió la persona, con mayúscula inicial; sin ella, el rol. */
export const positionText = (p: { position_label: string; role: Role | null }): string | null => (p.position_label ? capital(p.position_label) : p.role && t(`biblioteca.rol_${p.role}`))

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
