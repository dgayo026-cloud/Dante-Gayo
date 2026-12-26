import type { Id, MatchDetail, MatchEvent } from '@/api/types'
import type { EditorTarget } from './openInEditor'

/**
 * De lo que pide la dirección a un sitio real. Manda el evento si no se da un instante; sin nada,
 * se abre en el comienzo de la primera parte, no en el calentamiento.
 */
export function locateTarget(match: Pick<MatchDetail, 'assets' | 'segments'>, events: MatchEvent[], target: EditorTarget): { assetId: Id; t: number; eventId: Id | null; playerId: Id | null } {
  const event = events.find((e) => e.id === target.evento) ?? null
  const exists = (id: Id | null | undefined) => match.assets.find((a) => a.id === id)
  const order = (id: Id) => match.assets.findIndex((a) => a.id === id)
  const kickoff = match.segments.filter((s) => s.kind === 'play' && s.review_status !== 'rejected' && exists(s.asset_id) && (!exists(target.asset) || s.asset_id === target.asset))
    .sort((a, b) => order(a.asset_id) - order(b.asset_id) || a.t_start - b.t_start)[0]
  const asset = exists(target.asset) ?? (target.t == null ? exists(event?.asset_id) ?? exists(kickoff?.asset_id) : exists(event?.asset_id)) ?? match.assets[0]
  const t = target.t ?? (event?.asset_id === asset.id ? event.t : kickoff?.asset_id === asset.id ? kickoff.t_start : 0)
  return { assetId: asset.id, t: Math.min(t, asset.duration_s ?? t), eventId: event?.id ?? null, playerId: target.jugador ?? null }
}
