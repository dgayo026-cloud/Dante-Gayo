/** Una sola fila de filtros encima de todo lo que filtran. La comparten Datos y Campo. */
import { useQuery } from '@tanstack/react-query'
import { FilterX } from 'lucide-react'
import type { ReactNode } from 'react'
import { api } from '@/api/client'
import { keys, useMetricCards } from '@/api/queries'
import type { MatchDetail } from '@/api/types'
import { personLabel, usePeople } from '@/features/editor/people'
import { t } from '@/i18n'
import { Button, Select } from '@/ui'
import { activeFilters, filterLabel, filterValueLabel, parseSubject, PHASES, PRESSURES, SCORES, subjectValue, type FilterKey, type FilterState } from './filters'
import './stats.css'

/** «Nombre del jugador · 2ª parte · Zona: último tercio»: para títulos, leyendas y textos accesibles. */
export function useSubjectName(match: MatchDetail) {
  const people = usePeople(match)
  return (s: FilterState['filters']['subject']) => (s.kind === 'all' ? t('analisis.todo_el_partido')
    : (s.kind === 'player' ? people.find((p) => p.id === s.id)?.name : match.teams.find((x) => x.id === s.id)?.name) ?? t('analisis.quien_desconocido'))
}

export function FilterBar({ match, state, children }: { match: MatchDetail; state: FilterState; children?: ReactNode }) {
  const people = usePeople(match), zones = useMetricCards().data?.zones ?? []
  const { filters, setFilter, setSubject, clear } = state
  const inMatch = people.filter((p) => p.inMatch || (filters.subject.kind === 'player' && p.id === filters.subject.id))
  const teams = [match.home_team_id, match.away_team_id].flatMap((id) => match.teams.find((x) => x.id === id) ?? [])
  const options: Record<FilterKey, readonly string[]> = { period: match.periods.map((p) => p.id), zone: zones.map((z) => z.id), pressure: PRESSURES, phase: PHASES, score: SCORES }
  const all: Record<FilterKey, string> = { period: t('analisis.f_todo'), zone: t('analisis.f_zona_todas'), pressure: t('analisis.f_presion_toda'), phase: t('analisis.f_fase_todas'), score: t('analisis.f_marcador_todo') }
  return (
    <div className="st-filters" role="group" aria-label={t('analisis.filtros')}>
      <Select className="st-who" aria-label={t('analisis.f_quien')} value={subjectValue(filters.subject)} onChange={(e) => setSubject(parseSubject(e.target.value)!)}>
        {inMatch.length > 0 && <optgroup label={t('comun.nav_jugadores')}>{inMatch.map((p) => <option key={p.id} value={`j:${p.id}`}>{personLabel(p)}</option>)}</optgroup>}
        {teams.length > 0 && <optgroup label={t('comun.nav_equipos')}>{teams.map((x) => <option key={x.id} value={`e:${x.id}`}>{x.name}</option>)}</optgroup>}
        <option value="todos">{t('analisis.todo_el_partido')}</option>
      </Select>
      {(['period', 'zone', 'pressure', 'phase', 'score'] as const).map((key) => options[key].length > 0 && (
        <Select key={key} aria-label={filterLabel(key)} data-on={filters[key] ? '' : undefined} value={filters[key] ?? ''} onChange={(e) => setFilter(key, e.target.value || null)}>
          <option value="">{all[key]}</option>
          {options[key].map((v) => <option key={v} value={v}>{filterValueLabel(key, v, match, zones)}</option>)}
        </Select>
      ))}
      {activeFilters(filters).length > 0 && <Button variant="ghost" size="sm" icon={<FilterX size={15} />} onClick={clear}>{t('analisis.quitar_filtros')}</Button>}
      {children && <><span className="grow" />{children}</>}
    </div>
  )
}

export const useMetrics = (matchId: string, query: object) =>
  useQuery({ queryKey: keys.derived(matchId, 'metrics', query), queryFn: () => api.metrics(query as Parameters<typeof api.metrics>[0]), placeholderData: (old) => old })
