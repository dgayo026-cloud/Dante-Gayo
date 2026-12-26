/** Qué se dibuja en cada capa y qué parte se resalta al reproducir. Sin React: se prueba con números. */
import type { FieldPosition, Id, MatchEvent, PitchPoint, Sequence, TaxonomyDef } from '@/api/types'
import { turn, type Dims } from './coords'

export const LAYERS = ['toques', 'calor', 'pases', 'conexiones', 'tiros', 'recuperaciones', 'perdidas', 'secuencias'] as const
export type Layer = (typeof LAYERS)[number]

const TYPES: Partial<Record<Layer, string[]>> = { pases: ['pass'], conexiones: ['pass'], tiros: ['shot'], recuperaciones: ['recovery', 'interception'], perdidas: ['loss'] }
/** Acciones con balón según la taxonomía. undefined mientras no se ha cargado: pedirlas sin tipo mezclaría todo. */
export function typesOf(layer: Layer, tax: TaxonomyDef | null): string[] | undefined {
  return TYPES[layer] ?? tax?.types.filter((x) => x.touch).map((x) => x.id)
}

/** Cuánto antes y después del instante marcado se considera que «está pasando». */
const BEFORE = 0.6, AFTER = 1.6
/** Acción que se está viendo. La que se ha pulsado manda mientras dure, aunque haya otra pegada. */
export function activeAt<P extends { event_id: Id; asset_id: Id | null; t: number }>(points: P[], assetId: Id | null, t: number, chosen: Id | null): Id | null {
  let best: Id | null = null, d = Infinity
  for (const p of points) {
    if (p.asset_id !== assetId || t < p.t - BEFORE || t > p.t + AFTER) continue
    if (p.event_id === chosen) return chosen
    if (Math.abs(t - p.t) < d) { best = p.event_id; d = Math.abs(t - p.t) }
  }
  return best
}

/** Posición seguida más cercana al instante. Con un hueco mayor de medio segundo no se sabe dónde estaba. */
export function positionAt(list: FieldPosition[], t: number): FieldPosition | null {
  let lo = 0, hi = list.length
  while (lo < hi) { const m = (lo + hi) >> 1; if (list[m].t < t) lo = m + 1; else hi = m }
  const near = [list[lo - 1], list[lo]].filter(Boolean).sort((a, b) => Math.abs(a.t - t) - Math.abs(b.t - t))[0]
  return near && Math.abs(near.t - t) <= 0.5 ? near : null
}

/**
 * Los puntos de una secuencia, en orden de juego (pueden venir de dos cámaras) y con `team` atacando hacia la derecha. Cada jugada
 * viene girada al ataque de su propio equipo: las del rival se giran otra vez, o la recuperación que corta un pase saldría en la otra
 * punta del campo. Los eventos sin sitio no se inventan: se cuentan aparte.
 */
export function sequencePoints(s: Sequence, events: Map<Id, MatchEvent>, own: Dims, ref: Dims, team: Id | null): { points: PitchPoint[]; missing: number } {
  const found = s.event_ids.flatMap((id) => events.get(id) ?? []).sort((a, b) => (a.clock.period_s ?? a.t) - (b.clock.period_s ?? b.t)), kx = ref.length / own.length, ky = ref.width / own.width
  const points = found.flatMap((e): PitchPoint[] => {
    if (e.attack_x === null || e.attack_y === null) return []
    const place = (x: number, y: number) => { const p = team && e.team_id !== team ? turn({ x, y }, own) : { x, y }; return { x: p.x * kx, y: p.y * ky } }
    const at = place(e.attack_x, e.attack_y), end = e.attack_end_x === null || e.attack_end_y === null ? null : place(e.attack_end_x, e.attack_end_y)
    return [{
      event_id: e.id, type: e.type, outcome: e.outcome, ...at, end_x: end?.x ?? null, end_y: end?.y ?? null,
      label: e.type_label, clock: e.clock.label, match_id: e.match_id, t: e.t, asset_id: e.asset_id, player_id: e.player_id, receiver_id: null, flags: [],
    }]
  })
  return { points, missing: s.event_ids.length - points.length }
}

export const positionShown = (p: FieldPosition, own: Dims, ref: Dims, turned: boolean) => {
  const at = turned ? turn(p, own) : p
  return { x: (at.x * ref.length) / own.length, y: (at.y * ref.width) / own.width }
}
