/** Qué partidos de un jugador entran en su ficha. Los filtros viven en la dirección, como en Datos. */
import type { Id, Match, PlayerProfile } from '@/api/types'

export interface PlayerFilters { matches: Id[]; role: string | null; rival: Id | null; venue: 'home' | 'away' | null }
type Played = PlayerProfile['matches']
const PARAM = { matches: 'partido', role: 'rol', rival: 'rival', venue: 'sede' } as const

export function readPlayerFilters(p: URLSearchParams): PlayerFilters {
  const venue = p.get(PARAM.venue)
  return { matches: p.getAll(PARAM.matches), role: p.get(PARAM.role), rival: p.get(PARAM.rival), venue: venue === 'home' || venue === 'away' ? venue : null }
}
export function writePlayerFilters(old: URLSearchParams, f: PlayerFilters): URLSearchParams {
  const p = new URLSearchParams(old)
  Object.values(PARAM).forEach((k) => p.delete(k))
  f.matches.forEach((m) => p.append(PARAM.matches, m))
  for (const k of ['role', 'rival', 'venue'] as const) if (f[k]) p.set(PARAM[k], f[k])
  return p
}
export const NO_FILTERS: PlayerFilters = { matches: [], role: null, rival: null, venue: null }
export const isFiltered = (f: PlayerFilters): boolean => f.matches.length > 0 || !!(f.role || f.rival || f.venue)

/** De qué lado jugó. Si su equipo no es ninguno de los dos, el que se marcó como propio; null si no consta. */
export function sideOf(m: Pick<Match, 'home_team_id' | 'away_team_id' | 'own_side'>, team: Id | null): 'home' | 'away' | null {
  return team && team === m.home_team_id ? 'home' : team && team === m.away_team_id ? 'away' : m.own_side
}
export function rivalOf(m: Pick<Match, 'home_team_id' | 'away_team_id' | 'own_side'>, team: Id | null): Id | null {
  const side = sideOf(m, team)
  return side === 'home' ? m.away_team_id : side === 'away' ? m.home_team_id : null
}
export const pickMatches = (played: Played, team: Id | null, f: PlayerFilters): Played => played.filter((x) =>
  (!f.matches.length || f.matches.includes(x.match.id)) && (!f.role || x.role === f.role) && (!f.rival || rivalOf(x.match, team) === f.rival) && (!f.venue || sideOf(x.match, team) === f.venue))
