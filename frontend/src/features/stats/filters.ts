/** Filtros de Datos y Campo. Viven en la dirección: se comparten, sobreviven al recargar y pasan de una pestaña a otra. */
import { useCallback, useMemo } from 'react'
import { useSearchParams } from 'react-router'
import type { Id, MatchDetail, MetricQuery } from '@/api/types'
import { t, type TextKey } from '@/i18n'

export type Subject = { kind: 'player' | 'team'; id: Id } | { kind: 'all' }
export interface Filters { subject: Subject; period: Id | null; zone: string | null; pressure: string | null; phase: string | null; score: 'winning' | 'drawing' | 'losing' | null }
export type FilterKey = 'period' | 'zone' | 'pressure' | 'phase' | 'score'

export const PRESSURES = ['any', 'none', 'near', 'tight'] as const
export const PHASES = ['build_up', 'attack', 'defence', 'transition_off', 'transition_def', 'set_piece'] as const
export const SCORES = ['winning', 'drawing', 'losing'] as const
const PARAM: Record<FilterKey, string> = { period: 'parte', zone: 'zona', pressure: 'presion', phase: 'fase', score: 'marcador' }
const LABEL: Record<FilterKey, TextKey> = { period: 'analisis.f_parte', zone: 'analisis.f_zona', pressure: 'analisis.f_presion', phase: 'analisis.f_fase', score: 'analisis.f_marcador' }

type SubjectMatch = Pick<MatchDetail, 'main_player_id' | 'own_side' | 'home_team_id' | 'away_team_id'>
export const ownTeamId = (m: SubjectMatch): Id | null => (m.own_side === 'home' ? m.home_team_id : m.own_side === 'away' ? m.away_team_id : null)
/** Sin elegir nada: la persona seguida; si no hay, el equipo propio; si tampoco, todo el partido. */
export function defaultSubject(m: SubjectMatch): Subject {
  const team = ownTeamId(m)
  return m.main_player_id ? { kind: 'player', id: m.main_player_id } : team ? { kind: 'team', id: team } : { kind: 'all' }
}

export const subjectValue = (s: Subject) => (s.kind === 'all' ? 'todos' : `${s.kind === 'player' ? 'j' : 'e'}:${s.id}`)
export function parseSubject(text: string | null): Subject | null {
  if (text === 'todos') return { kind: 'all' }
  const m = /^([je]):(.+)$/.exec(text ?? '')
  return m ? { kind: m[1] === 'j' ? 'player' : 'team', id: m[2] } : null
}
const among = <V extends string>(list: readonly V[], v: string | null): V | null => (list.includes(v as V) ? (v as V) : null)

export function readFilters(p: URLSearchParams, match: SubjectMatch & Pick<MatchDetail, 'periods'>): Filters {
  const period = p.get(PARAM.period)
  return {
    subject: parseSubject(p.get('quien')) ?? defaultSubject(match),
    period: match.periods.some((x) => x.id === period) ? period : null, zone: p.get(PARAM.zone) || null,
    pressure: among(PRESSURES, p.get(PARAM.pressure)), phase: among(PHASES, p.get(PARAM.phase)), score: among(SCORES, p.get(PARAM.score)),
  }
}

/** Lo elegido en pantalla, para la consulta y para el archivo que se descarga: las cifras tienen que ser las mismas. */
export function scopeOf(f: Filters) {
  return {
    ...(f.subject.kind === 'player' ? { player_id: f.subject.id } : f.subject.kind === 'team' ? { team_id: f.subject.id } : {}),
    ...(f.period && { period_ids: [f.period] }), ...(f.zone && { zone: f.zone }), ...(f.pressure && { pressure: f.pressure }),
    ...(f.phase && { phase: f.phase }), ...(f.score && { score_state: f.score }),
  }
}
export const toQuery = (matchId: Id, f: Filters): MetricQuery => ({ match_ids: [matchId], ...scopeOf(f) })

export function useFilters(match: MatchDetail) {
  const [params, setParams] = useSearchParams()
  const filters = useMemo(() => readFilters(params, match), [params, match])
  const setParam = useCallback((key: string, value: string | null) => setParams((old) => {
    const p = new URLSearchParams(old)
    if (value) p.set(key, value); else p.delete(key)
    return p
  }, { replace: true }), [setParams])
  return {
    filters, query: useMemo(() => toQuery(match.id, filters), [match.id, filters]), params, setParam,
    setSubject: (s: Subject) => setParam('quien', subjectValue(s)),
    setFilter: (key: FilterKey, value: string | null) => setParam(PARAM[key], value),
    clear: () => setParams((old) => { const p = new URLSearchParams(old); Object.values(PARAM).forEach((k) => p.delete(k)); return p }, { replace: true }),
  }
}
export type FilterState = ReturnType<typeof useFilters>

/** Nombre visible de un valor de filtro. */
export function filterValueLabel(key: FilterKey, value: string, match: Pick<MatchDetail, 'periods'>, zones: { id: string; label: string }[]): string {
  if (key === 'period') return match.periods.find((p) => p.id === value)?.name ?? value
  if (key === 'zone') return zones.find((z) => z.id === value)?.label ?? value
  return t(`analisis.${key === 'pressure' ? 'presion' : key === 'phase' ? 'fase' : 'marcador'}_${value}` as TextKey)
}
export const activeFilters = (f: Filters): FilterKey[] => (Object.keys(PARAM) as FilterKey[]).filter((k) => f[k])
export const filterLabel = (key: FilterKey) => t(LABEL[key])
