/**
 * Claves de caché y refresco. Regla: cualquier edición de un partido llama a `refreshMatch(id)`,
 * que invalida todo lo que depende de él (eventos, métricas, clips, informes). Nada se queda viejo.
 */
import { QueryClient, useMutation, useQuery, type UseMutationOptions } from '@tanstack/react-query'
import { toastError } from '@/ui'
import { api } from './client'
import type { EventFilters, Id, Job } from './types'

export const queryClient = new QueryClient({ defaultOptions: { queries: { staleTime: 15_000, retry: 1, refetchOnWindowFocus: false } } })

export const keys = {
  projects: ['projects'] as const,
  matches: (filters: object = {}) => ['matches', filters] as const,
  match: (id: Id) => ['match', id] as const,
  /** Todo lo derivado de un partido cuelga de ['m', id, …]. */
  derived: (id: Id, ...rest: unknown[]) => ['m', id, ...rest] as const,
  events: (matchId: Id, filters: EventFilters = {}) => ['m', matchId, 'events', filters] as const,
  teams: (projectId: Id) => ['teams', projectId] as const,
  players: (projectId: Id, filters: object = {}) => ['players', projectId, filters] as const,
  player: (id: Id, filters: object = {}) => ['player', id, filters] as const,
  clips: (filters: object = {}) => ['clips', filters] as const,
  collections: (projectId: Id) => ['collections', projectId] as const,
  collection: (id: Id) => ['collection', id] as const,
  exports: (filters: object = {}) => ['exports', filters] as const,
  reports: (filters: object = {}) => ['reports', filters] as const,
  report: (id: Id) => ['report', id] as const,
  compare: (body: object) => ['compare', body] as const,
  taxonomies: (projectId: Id) => ['taxonomies', projectId] as const,
  metricCards: ['metric-cards'] as const,
  formats: ['formats'] as const,
  /** Todo lo que sale del calendario importado: fuentes, filtros, grupos, encuentros y sugerencias. */
  catalog: (...rest: unknown[]) => ['catalog', ...rest] as const,
  teamCalendar: (teamId: Id, filters: object = {}) => ['season', 'calendar', teamId, filters] as const,
  seasonOptions: (q: object) => ['season', 'options', q] as const,
  teamSeason: (teamId: Id, filters: object = {}) => ['season', 'team', teamId, filters] as const,
}

const DERIVED = ['matches', 'player', 'clips', 'collections', 'collection', 'exports', 'reports', 'report', 'compare', 'patterns', 'objectives', 'catalog', 'season']
export function refreshMatch(id: Id) {
  void queryClient.invalidateQueries({ queryKey: ['match', id] })
  void queryClient.invalidateQueries({ queryKey: ['m', id] })
  for (const k of DERIVED) void queryClient.invalidateQueries({ queryKey: [k] })
}
export const refresh = (...queryKeys: readonly (readonly unknown[])[]) => queryKeys.forEach((queryKey) => void queryClient.invalidateQueries({ queryKey }))
/** Importar un calendario o vincular algo con él cambia equipos, partidos, fichas y temporada, no solo el catálogo. */
export const refreshCatalog = () => refresh(['catalog'], ['season'], ['teams'], ['matches'], ['match'], ['m'], ['player'], ['players'])

export const useProject = () => {
  const q = useQuery({ queryKey: keys.projects, queryFn: api.projects, staleTime: 60_000 })
  return { ...q, project: q.data?.[0] ?? null }
}
const active = (jobs?: Job[]) => jobs?.some((j) => j.status === 'queued' || j.status === 'running')
/** Partido completo. Se refresca solo mientras haya trabajos en marcha. */
export const useMatch = (id: Id) => useQuery({ queryKey: keys.match(id), queryFn: () => api.match(id), refetchInterval: (q) => (active(q.state.data?.jobs) ? 1200 : false) })
export const useFormats = () => useQuery({ queryKey: keys.formats, queryFn: api.formats, staleTime: Infinity })
export const useMetricCards = () => useQuery({ queryKey: keys.metricCards, queryFn: api.metricCards, staleTime: Infinity })
export const useTaxonomies = (projectId?: Id) => useQuery({ queryKey: keys.taxonomies(projectId ?? ''), queryFn: () => api.taxonomies(projectId!), enabled: !!projectId, staleTime: 60_000 })
export const useEvents = (matchId: Id, filters: EventFilters = {}) =>
  useQuery({ queryKey: keys.events(matchId, filters), queryFn: ({ signal }) => api.events({ match_id: [matchId], ...filters, limit: 5000 }, signal), select: (d) => d.events })

/** Mutación con aviso de error por defecto. */
export function useAction<V = void, R = unknown>(fn: (v: V) => Promise<R>, opts: Omit<UseMutationOptions<R, unknown, V>, 'mutationFn'> = {}) {
  return useMutation<R, unknown, V>({ mutationFn: fn, onError: (e) => toastError(e), ...opts })
}
