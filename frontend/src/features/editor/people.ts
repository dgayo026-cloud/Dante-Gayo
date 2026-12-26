import { useQuery } from '@tanstack/react-query'
import { useMemo } from 'react'
import { api } from '@/api/client'
import { keys } from '@/api/queries'
import type { Id, MatchDetail, Player } from '@/api/types'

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

export const personLabel = (p: Pick<Person, 'name' | 'number'>) => (p.number === null ? p.name : `${p.number} · ${p.name}`)
