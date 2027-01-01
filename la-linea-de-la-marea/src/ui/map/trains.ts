// Dónde está cada tren, también a mitad de una animación. Lo comparten el plano 3D y el 2D.
import { CLASSES, count, trainStatus, type Board, type GameState, type Id, type TrainClass } from '../../engine/index.ts'
import type { Playback } from '../playback.ts'
import { lineOf } from './layout.ts'

/** Largo de cada clase, en píxeles del plano a escala 1. */
export const LENGTH: Record<TrainClass, number> = { ligero: 17, metropolitano: 36, evacuacion: 55 }

export interface TrainAt {
  id: Id; cls: TrainClass; fill: number; stalled: boolean; selected: boolean; moving: boolean
  /** En una vía, avance de `a` a `b` y sentido; o apartado junto a una estación, en qué fila. */
  on: { track: Id; p: number; forward: boolean } | { station: Id; row: number; crowded: boolean }
}

export const piles = (b: Board, s: GameState): Map<Id, Id[]> => {
  const out = new Map<Id, Id[]>()
  for (const d of b.trains) { const at = s.trains[d.id]!.place; if (at.kind === 'station') out.set(at.station, [...(out.get(at.station) ?? []), d.id]) }
  return out
}
export const isPlaying = (pb: Playback | null | undefined): pb is Playback & { turn: NonNullable<Playback['turn']> } => !!pb && pb.stage !== 'fin' && !!pb.turn

/** `u`: unidades del plano que ocupa un píxel de los símbolos. */
export function trainsAt(b: Board, state: GameState, pb: Playback | null | undefined, picked: Id | null, u: number, far: boolean): TrainAt[] {
  const playing = isPlaying(pb), rows: Record<Id, number> = {}, pile = piles(b, playing ? pb.turn.result.state : state)
  return b.trains.map(d => {
    const t = state.trains[d.id]!
    const base = { id: d.id, cls: d.cls, fill: count(t.onboard) / CLASSES[d.cls].capacity, stalled: trainStatus(b, state, d.id).kind === 'varado', selected: picked === d.id }
    const move = playing && pb.stage !== 'gente' && pb.stage !== 'agua' ? pb.turn.result.moves.find(m => m.train === d.id) : undefined
    const place = playing ? pb.turn.result.state.trains[d.id]!.place : t.place
    const along = (track: Id, from: Id, q: number, moving: boolean): TrainAt => {
      const forward = b.track.get(track)!.a === from
      // Se deja sitio a la estación en los extremos.
      const inset = Math.min(0.3, ((LENGTH[d.cls] / 2 + 20) * u) / Math.max(1, trackLength(b, track))), k = inset + q * (1 - inset * 2)
      return { ...base, moving, on: { track, p: forward ? k : 1 - k, forward } }
    }
    if (move) return along(move.track, move.from, move.p0 + (move.p1 - move.p0) * pb!.clock.move, move.p1 > move.p0)
    if (place.kind === 'track') return along(place.track, place.from, place.progress / place.total, true)
    const row = rows[place.station] ?? 0
    rows[place.station] = row + 1
    return { ...base, moving: false, on: { station: place.station, row, crowded: far && pile.get(place.station)!.length > 2 } }
  })
}

const lengths = new WeakMap<Board, Map<Id, number>>()
export function trackLength(b: Board, track: Id): number {
  let m = lengths.get(b)
  if (!m) { m = new Map(b.tracks.map(t => { const l = lineOf(b, t); return [t.id, l.reduce((n, p, i) => (i ? n + Math.hypot(p.x - l[i - 1]!.x, p.y - l[i - 1]!.y) : 0), 0)] })); lengths.set(b, m) }
  return m.get(track) ?? 1
}

/** Niveles que hay que enseñar: durante la subida del agua se interpola entre el turno anterior y el nuevo. */
export function shownLevels(state: GameState, pb: Playback | null | undefined): Record<Id, number> {
  if (!isPlaying(pb)) return state.levels
  const a = pb.turn.previous.levels, c = pb.turn.result.state.levels, k = pb.clock.water
  return Object.fromEntries(Object.keys(c).map(z => [z, (a[z] ?? 0) + ((c[z] ?? 0) - (a[z] ?? 0)) * k]))
}
