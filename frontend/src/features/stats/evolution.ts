/** De la ficha del jugador a una línea por métrica. No une lo que no se puede comparar ni rellena lo que falta. */
import type { Id, Match, MatchFormat, MetricValue } from '@/api/types'
import { t } from '@/i18n'
import { fmtRatio, fmtSeen, hasValue } from './value'

export interface EvoPoint { match_id: Id; title: string; date: string | null; matchday: number | null; format: MatchFormat; value: number | null; /** De cuánto sale: «18 de 24», «7 en 62 min». */ base: string; reason: string | null; metric: MetricValue | null }
export interface Evolution { id: string; name: string; unit: string; points: EvoPoint[]; /** Los recuentos solo se comparan por minuto; sin tasa en todos, se enseñan sueltos. */ joinable: boolean }

/** «7 en 62 min»: solo las acciones que caen en esos minutos. Las demás cuentan en el total, y la tasa dice cuántas son de las suyas. */
function baseOf(m: MetricValue): string {
  if (m.rate?.value === null && m.rate.label) return m.rate.label
  const inside = m.rate?.label.match(/(\d+) de sus \d+ acciones/)?.[1]
  return m.coverage.observed_min === null ? '' : t('analisis.evo_base', { n: fmtSeen(inside ? Number(inside) : m.value!), min: fmtSeen(m.coverage.observed_min, 0) })
}

export function evolutionOf(matches: { match: Match; matchday?: number | null; metrics: MetricValue[] }[], id: string): Evolution | null {
  const rows = [...matches].sort((a, b) => (a.match.date ?? '').localeCompare(b.match.date ?? '') || a.match.created_at.localeCompare(b.match.created_at)).map((m) => ({ ...m, metric: m.metrics.find((x) => x.id === id) ?? null }))
  const first = rows.find((r) => r.metric)?.metric
  if (!first) return null
  const seen = rows.filter((r) => r.metric && hasValue(r.metric)), percent = first.unit === '%'
  const pers = new Set(seen.map((r) => r.metric!.rate?.per_min))
  const byRate = !percent && seen.length > 0 && seen.every((r) => r.metric!.rate?.value != null) && pers.size === 1
  return {
    id, name: first.name, joinable: percent || byRate,
    unit: percent ? '%' : byRate ? t('analisis.evo_por_min', { n: [...pers][0]! }) : t('analisis.evo_total'),
    points: rows.map(({ match, matchday = null, metric: m }) => {
      const has = !!m && hasValue(m)
      return {
        match_id: match.id, title: match.title, date: match.date, matchday, format: match.format, metric: m, reason: m?.reason ?? null,
        value: !has ? null : byRate ? m.rate!.value : m.value,
        base: !has ? '' : percent ? fmtRatio(m) ?? '' : baseOf(m),
      }
    }),
  }
}

/** Tramos que se pueden unir con una línea: seguidos, con dato y del mismo formato. */
export function segmentsOf(e: Evolution): number[][] {
  if (!e.joinable) return []
  const out: number[][] = []
  e.points.forEach((p, i) => {
    if (p.value === null) return
    const last = out.at(-1)
    if (last && last.at(-1) === i - 1 && e.points[i - 1].format === p.format) last.push(i); else out.push([i])
  })
  return out.filter((s) => s.length > 1)
}
