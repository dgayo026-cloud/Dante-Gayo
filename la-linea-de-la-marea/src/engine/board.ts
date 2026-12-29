// Tablero compilado: índices sobre un escenario para no recorrer listas en cada consulta.
// Las listas van ordenadas por ID, de modo que el orden en que vengan los datos no cambia ningún resultado.
import type {
  EventDef, FeederDef, GateDef, Id, PumpDef, Scenario, SectorDef, SourceDef, StationDef, TrackDef, TrainDef, WaterLinkDef, ZoneDef,
} from './types.ts'

export interface Board {
  scenario: Scenario
  zones: ZoneDef[]; links: WaterLinkDef[]; sources: SourceDef[]; stations: StationDef[]; tracks: TrackDef[]
  gates: GateDef[]; pumps: PumpDef[]; sectors: SectorDef[]; feeders: FeederDef[]; trains: TrainDef[]; events: EventDef[]
  zone: Map<Id, ZoneDef>; station: Map<Id, StationDef>; track: Map<Id, TrackDef>; gate: Map<Id, GateDef>; pump: Map<Id, PumpDef>
  sector: Map<Id, SectorDef>; feeder: Map<Id, FeederDef>; train: Map<Id, TrainDef>; source: Map<Id, SourceDef>; event: Map<Id, EventDef>
  /** Tramos que tocan cada estación. */
  at: Map<Id, TrackDef[]>
  gatesOfTrack: Map<Id, GateDef[]>
  gatesOfLink: Map<Id, GateDef[]>
  refuges: StationDef[]
}

const byId = <T extends { id: Id }>(list: readonly T[]): T[] => [...list].sort((p, q) => (p.id < q.id ? -1 : p.id > q.id ? 1 : 0))
const index = <T extends { id: Id }>(list: readonly T[]): Map<Id, T> => new Map(list.map(x => [x.id, x]))

const cache = new WeakMap<Scenario, Board>()

export function compile(scenario: Scenario): Board {
  const known = cache.get(scenario)
  if (known) return known
  const zones = byId(scenario.zones), links = byId(scenario.links), sources = byId(scenario.sources)
  const stations = byId(scenario.stations), tracks = byId(scenario.tracks), gates = byId(scenario.gates), pumps = byId(scenario.pumps)
  const sectors = byId(scenario.sectors), feeders = byId(scenario.feeders), trains = byId(scenario.trains), events = byId(scenario.events)
  const at = new Map<Id, TrackDef[]>(stations.map(s => [s.id, []]))
  for (const t of tracks) { at.get(t.a)?.push(t); if (t.b !== t.a) at.get(t.b)?.push(t) }
  const gatesOfTrack = new Map<Id, GateDef[]>(), gatesOfLink = new Map<Id, GateDef[]>()
  for (const g of gates) {
    if (g.track) gatesOfTrack.set(g.track, [...(gatesOfTrack.get(g.track) ?? []), g])
    if (g.link) gatesOfLink.set(g.link, [...(gatesOfLink.get(g.link) ?? []), g])
  }
  const board: Board = {
    scenario, zones, links, sources, stations, tracks, gates, pumps, sectors, feeders, trains, events,
    zone: index(zones), station: index(stations), track: index(tracks), gate: index(gates), pump: index(pumps),
    sector: index(sectors), feeder: index(feeders), train: index(trains), source: index(sources), event: index(events),
    at, gatesOfTrack, gatesOfLink, refuges: stations.filter(s => s.refuge),
  }
  cache.set(scenario, board)
  return board
}

export function must<T>(map: Map<Id, T>, id: Id): T {
  const x = map.get(id)
  if (x === undefined) throw new Error(`Referencia desconocida: ${id}`)
  return x
}
export const otherEnd = (t: TrackDef, station: Id): Id => (t.a === station ? t.b : t.a)
