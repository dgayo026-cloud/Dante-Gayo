/** Las cifras de una temporada, en este orden y solo las que traiga el servidor. */
import type { MetricValue, SeasonMatchRow } from '@/api/types'
import { fmtDate } from '@/features/library/format'
import { hasValue } from '@/features/stats/value'
import { t } from '@/i18n'

export const SEASON = ['receptions', 'passes', 'passes_completed', 'pass_pct', 'losses', 'recoveries', 'shots', 'scan_pct']
/** Primero las de la temporada; detrás, las de su posición. */
export const pickMetrics = (metrics: MetricValue[], extra: string[] = []): MetricValue[] => [...new Set([...SEASON, ...extra])].flatMap((id) => metrics.find((m) => m.id === id) ?? [])
/** Las que tienen columna. El porcentaje ya se lee en «completados» y «Antes de recibir» tiene la suya, que lleva a esa vista. */
export function tableMetrics(metrics: MetricValue[]): MetricValue[] {
  const all = pickMetrics(metrics), completed = all.some((m) => m.id === 'passes_completed')
  return all.filter((m) => m.id !== 'scan_pct' && !(completed && m.id === 'pass_pct'))
}
export const metricOf = (row: Pick<SeasonMatchRow, 'metrics'>, id: string) => row.metrics.find((m) => m.id === id) ?? null
/** Tiene algo que enseñar: un cero observado también. */
export const known = (m: MetricValue | null): m is MetricValue & { value: number } => !!m && hasValue(m)

/** «J4 · Norte B». Sin jornada ni rival, el título y el día. */
export function matchName({ match: m, matchday, rival_name }: Pick<SeasonMatchRow, 'match' | 'matchday' | 'rival_name'>): string {
  return [matchday !== null && t('temporada.jornada_corta', { n: matchday }), rival_name ?? m.title, matchday === null && m.date && fmtDate(m.date)].filter(Boolean).join(' · ')
}
