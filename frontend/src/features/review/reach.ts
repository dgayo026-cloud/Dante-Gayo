/** A cuántas jugadas toca una respuesta, y cuáles. Con muchas, se enseñan antes de guardar. */
import { api } from '@/api/client'
import type { Id, MatchEvent } from '@/api/types'

/** A partir de cuántas jugadas se pregunta antes de guardar. */
export const MANY = 10
/** Margen que usa el servidor para buscar a quién le llega un pase dado dentro del tramo. */
const RECEIVE_S = 6, EPS = 1e-6

export type Change =
  /** Una pista pasa a ser de un jugador, o deja de serlo. Sin extremos, el trozo que rodea a `t`. */
  | { kind: 'is' | 'is_not'; assetId: Id; trackId: Id; playerId: Id; t?: number; t_start?: number; t_end?: number }
  /** Un trozo pasa a ser repetición: lo de dentro deja de contar. */
  | { kind: 'replay'; assetId: Id; t_start: number; t_end: number }
export interface Reach { change: Change; n: number; events: MatchEvent[]; t_start: number; t_end: number }

const load = async (matchId: Id, assetId: Id, t_from: number, t_to: number, source?: string[]) =>
  (await api.events({ match_id: [matchId], asset_id: assetId, t_from, t_to, source, limit: 5000 })).events

export async function reachOf(matchId: Id, change: Change): Promise<Reach> {
  if (change.kind === 'replay') {
    const { t_start, t_end } = change
    const events = (await load(matchId, change.assetId, t_start, t_end)).filter((e) => e.counts && e.t < t_end)
    return { change, n: events.length, events, t_start, t_end }
  }
  const { trackId, playerId, t, t_start, t_end } = change
  const p = await api.previewLink(change.assetId, { track_id: trackId, player_id: playerId, t, t_start, t_end })
  const reach = { change, n: p.affected_events ?? 0, events: [], t_start: p.t_start, t_end: p.t_end }
  if (reach.n < MANY) return reach
  const near = await load(matchId, change.assetId, p.t_start, p.t_end + RECEIVE_S, ['auto'])
  return { ...reach, events: near.filter((e) => (e.evidence.track_id === trackId ? e.t <= p.t_end + EPS : e.evidence.other_track_id === trackId)) }
}

/** Lo que la persona ya revisó no cambia de autor, salvo que no tuviera ninguno. */
export const staysSame = (change: Change, e: Pick<MatchEvent, 'review_status' | 'player_id'>) => change.kind !== 'replay' && e.review_status !== 'proposed' && e.player_id !== null
