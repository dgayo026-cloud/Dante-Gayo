// Estado de vías, estaciones y suministro. Solo consultas: nada de aquí cambia la partida.
import { must, otherEnd, type Board } from './board.ts'
import type { GameState, HoldReason, Id, StationDef, TrackDef, TrainClass, TrainState } from './types.ts'

export const level = (s: GameState, zone: Id): number => s.levels[zone] ?? 0

export const trackFlooded = (b: Board, s: GameState, id: Id): boolean => { const t = must(b.track, id); return level(s, t.zone) >= t.cota }
export const stationFlooded = (b: Board, s: GameState, id: Id): boolean => { const t = must(b.station, id); return level(s, t.zone) >= t.cota }

export function substationFlooded(b: Board, s: GameState, sector: Id): boolean {
  const sub = b.sector.get(sector)?.substation
  return !!sub && level(s, sub.zone) >= sub.cota
}
/** El sector tiene suministro propio, sin contar cesiones. */
export const sectorAlive = (b: Board, s: GameState, sector: Id): boolean => !!s.sectors[sector]?.base && !substationFlooded(b, s, sector)

export function sectorPowered(b: Board, s: GameState, sector: Id): boolean {
  let ceding = false
  for (const f of b.feeders) {
    if ((s.feeders[f.id]?.left ?? 0) <= 0) continue
    if (f.to === sector && sectorAlive(b, s, f.from)) return true
    if (f.from === sector) ceding = true
  }
  return sectorAlive(b, s, sector) && !ceding
}

/** Motivo por el que ningún tren puede entrar ahora en el tramo, sin contar otros trenes. */
export function trackBlock(b: Board, s: GameState, id: Id): Exclude<HoldReason, 'via-ocupada' | 'anden-lleno'> | null {
  if (trackFlooded(b, s, id)) return 'agua'
  for (const g of b.gatesOfTrack.get(id) ?? []) if (s.gates[g.id] !== 'abierta') return 'compuerta'
  const st = s.tracks[id]!
  if (st.crossings !== null && st.crossings <= 0) return 'aguante'
  if (st.blocked > 0) return 'obstaculo'
  if (!sectorPowered(b, s, must(b.track, id).sector)) return 'corriente'
  return null
}

/** Motivo por el que un tren que ya está dentro no puede seguir. */
export function trackStall(b: Board, s: GameState, id: Id): 'agua' | 'corriente' | null {
  if (trackFlooded(b, s, id)) return 'agua'
  return sectorPowered(b, s, must(b.track, id).sector) ? null : 'corriente'
}

export const classAllowed = (t: TrackDef, cls: TrainClass): boolean => !t.classes || t.classes.includes(cls)
export const canOpenDoors = (st: StationDef, cls: TrainClass): boolean => cls !== 'evacuacion' || st.long

export const trainsOn = (s: GameState, track: Id): TrainState[] =>
  Object.values(s.trains).filter(t => t.place.kind === 'track' && t.place.track === track).sort((p, q) => (p.id < q.id ? -1 : 1))
export const trainsAt = (s: GameState, station: Id): TrainState[] =>
  Object.values(s.trains).filter(t => t.place.kind === 'station' && t.place.station === station).sort((p, q) => (p.id < q.id ? -1 : 1))

export type TrainStatus =
  | { kind: 'libre' }
  | { kind: 'listo' }
  | { kind: 'en-marcha' }
  | { kind: 'varado'; reason: 'agua' | 'corriente' }
  | { kind: 'espera'; reason: HoldReason; track: Id; by?: Id }

export function trainStatus(b: Board, s: GameState, id: Id): TrainStatus {
  const t = s.trains[id]!
  if (t.place.kind === 'track') {
    const stall = trackStall(b, s, t.place.track)
    return stall ? { kind: 'varado', reason: stall } : t.hold?.reason === 'anden-lleno' ? { kind: 'espera', ...t.hold } : { kind: 'en-marcha' }
  }
  if (t.route.length === 0) return { kind: 'libre' }
  return t.hold ? { kind: 'espera', ...t.hold } : { kind: 'listo' }
}

/** Impedimentos que no se arreglan solos: agua, compuertas y puentes agotados. La falta de corriente es temporal. */
function passable(b: Board, s: GameState, t: TrackDef): boolean {
  if (trackFlooded(b, s, t.id)) return false
  for (const g of b.gatesOfTrack.get(t.id) ?? []) if (s.gates[g.id] !== 'abierta' && !g.reversible) return false
  return s.tracks[t.id]!.crossings !== 0
}

/** Estaciones a las que puede llegar una clase de tren desde un punto, por vías físicamente transitables. */
export function reachable(b: Board, s: GameState, from: Id, cls: TrainClass): Set<Id> {
  const seen = new Set([from]), queue = [from]
  for (let i = 0; i < queue.length; i++) {
    const here = queue[i]!
    for (const t of b.at.get(here) ?? []) {
      const to = otherEnd(t, here)
      if (!seen.has(to) && classAllowed(t, cls) && passable(b, s, t)) { seen.add(to); queue.push(to) }
    }
  }
  return seen
}

/** Estaciones a las que llega algún tren que después pueda alcanzar un refugio, y trenes que ya no sirven a nadie. */
function service(b: Board, s: GameState): { served: Set<Id>; cut: Id[] } {
  const served = new Set<Id>()
  // Dónde puede abrir puertas cada tren que todavía se mueve.
  let idle = b.trains.map(def => {
    const t = s.trains[def.id]!
    if (t.place.kind === 'track' && trackFlooded(b, s, t.place.track)) return { id: def.id, stops: [] }
    const from = t.place.kind === 'station' ? t.place.station : t.place.to
    return { id: def.id, stops: [...reachable(b, s, from, def.cls)].map(id => must(b.station, id)).filter(st => canOpenDoors(st, def.cls) && !stationFlooded(b, s, st.id)) }
  })
  // Un tren sirve si alcanza un refugio o un transbordo que otro tren ya sirve.
  for (let left = -1; left !== idle.length;) {
    left = idle.length
    idle = idle.filter(({ stops }) => {
      if (!stops.some(st => st.refuge || (st.transfer && served.has(st.id)))) return true
      for (const st of stops) served.add(st.id)
      return false
    })
  }
  return { served, cut: idle.map(x => x.id) }
}

/** Lo que ya no tiene salida: estaciones con gente a la que ningún tren puede llevar a un refugio, ni con transbordos, y
 *  trenes con gente a bordo que no alcanzan uno. Los que están varados en el agua no cuentan aquí: ya tienen su aviso. */
export function deadEnds(b: Board, s: GameState): { stations: Id[]; trains: Id[] } {
  const { served, cut } = service(b, s)
  return {
    stations: b.stations.filter(st => (s.waiting[st.id]?.length ?? 0) > 0 && (stationFlooded(b, s, st.id) || !served.has(st.id))).map(st => st.id),
    trains: cut.filter(id => { const t = s.trains[id]!; return t.onboard.length > 0 && !(t.place.kind === 'track' && trackFlooded(b, s, t.place.track)) }),
  }
}
