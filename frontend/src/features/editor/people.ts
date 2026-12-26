import { useQuery } from '@tanstack/react-query'
import { useMemo } from 'react'
import { api } from '@/api/client'
import { keys } from '@/api/queries'
import type { Id, MatchDetail, Player } from '@/api/types'
import { t } from '@/i18n'

export interface Person { id: Id; name: string; number: number | null; teamId: Id | null; inMatch: boolean }

/** Quién juega este partido, y detrás el resto del proyecto por si falta apuntarlo. */
export function peopleOf(match: Pick<MatchDetail, 'participations'>, players: Player[]): Person[] {
  const inMatch = match.participations.map((p): Person => ({ id: p.player_id, name: p.player_name, number: p.number, teamId: p.team_id, inMatch: true }))
  const known = new Set(inMatch.map((p) => p.id))
  const order = (a: Person, b: Person) => (a.number ?? 999) - (b.number ?? 999) || a.name.localeCompare(b.name, 'es')
  return [...inMatch.sort(order), ...players.filter((p) => !known.has(p.id)).map((p): Person => ({ id: p.id, name: p.name, number: p.default_number, teamId: p.team_id, inMatch: false })).sort(order)]
}

export function usePeople(match: MatchDetail): Person[] {
  const players = useQuery({ queryKey: keys.players(match.project_id), queryFn: () => api.players({ project_id: match.project_id }), staleTime: 60_000 }).data
  return useMemo(() => peopleOf(match, players ?? []), [match, players])
}

export interface Side { id: Id; name: string; /** null si no se ha dicho cuál es el equipo propio. */ own: boolean | null }
/** Los dos equipos del partido, el propio primero. */
export function sidesOf(match: Pick<MatchDetail, 'home_team_id' | 'away_team_id' | 'own_side' | 'teams'>): Side[] {
  const side = (id: Id | null, which: 'home' | 'away'): Side[] => (id ? [{ id, name: match.teams.find((x) => x.id === id)?.name ?? '', own: match.own_side === null ? null : match.own_side === which }] : [])
  return [...side(match.home_team_id, 'home'), ...side(match.away_team_id, 'away')].sort((a, b) => Number(b.own ?? false) - Number(a.own ?? false))
}
/** «Mi equipo (Norte), sin jugador»: para lo que hace el equipo o el rival y no importa quién. */
export const sideLabel = (s: Side) => t(s.own === null ? 'editor.equipo_sin_jugador' : s.own ? 'editor.propio_sin_jugador' : 'editor.rival_sin_jugador', { x: s.name })

export const personLabel = (p: Pick<Person, 'name' | 'number'>) => (p.number === null ? p.name : `${p.number} · ${p.name}`)
