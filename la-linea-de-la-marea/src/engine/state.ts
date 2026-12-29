import { compile, type Board } from './board.ts'
import { hashSeed } from './rng.ts'
import type { GameState, Group, GroupDef, Id, Scenario } from './types.ts'
import { deadEnds } from './network.ts'

export function toGroups(defs: readonly GroupDef[], origin: Id): Group[] {
  return defs.filter(g => g.n > 0).map((g, i) => ({ id: `${origin}#${i}`, origin, kind: g.kind ?? 'general', n: g.n }))
}

export const count = (groups: readonly Group[]): number => { let n = 0; for (const g of groups) n += g.n; return n }
export const countKind = (groups: readonly Group[], kind: Group['kind']): number =>
  groups.reduce((n, g) => n + (g.kind === kind ? g.n : 0), 0)

export function initialState(source: Scenario | Board): GameState {
  const b = 'scenario' in source ? source : compile(source)
  const s: GameState = {
    turn: 0, phase: 'jugando', rng: hashSeed(b.scenario.seed),
    levels: {}, flows: {}, gates: {}, pumps: {}, sectors: {}, feeders: {}, tracks: {}, waiting: {}, sheltered: {}, trains: {},
    entered: 0, isolated: [], trapped: [], stats: { fieldOrders: 0, bestCessionDelivery: 0, everFlooded: [] }, log: [], outcome: null,
  }
  for (const z of b.zones) s.levels[z.id] = z.level
  for (const f of b.sources) s.flows[f.id] = f.flow
  for (const g of b.gates) s.gates[g.id] = g.closed ? 'cerrada' : 'abierta'
  for (const p of b.pumps) s.pumps[p.id] = { left: 0, uses: p.uses }
  for (const x of b.sectors) s.sectors[x.id] = { base: x.powered }
  for (const f of b.feeders) s.feeders[f.id] = { left: 0 }
  for (const t of b.tracks) s.tracks[t.id] = { crossings: t.crossings ?? null, blocked: 0 }
  for (const st of b.stations) {
    if (st.refuge) s.sheltered[st.id] = []
    else s.waiting[st.id] = toGroups(st.waiting, st.id)
    if ((s.levels[st.zone] ?? 0) >= st.cota) s.stats.everFlooded.push(st.id)
  }
  for (const t of b.trains) s.trains[t.id] = {
    id: t.id, place: { kind: 'station', station: t.at }, route: [], mode: 'para',
    onboard: toGroups(t.onboard ?? [], t.id), hold: null, since: null, waited: 0,
  }
  const lost = deadEnds(b, s)
  s.isolated = lost.stations
  s.trapped = lost.trains
  return s
}

const copyRecord = <T extends object>(r: Record<Id, T>): Record<Id, T> => {
  const out: Record<Id, T> = {}
  for (const k in r) out[k] = { ...(r[k] as T) }
  return out
}
const copyGroups = (r: Record<Id, Group[]>): Record<Id, Group[]> => {
  const out: Record<Id, Group[]> = {}
  for (const k in r) out[k] = (r[k] as Group[]).map(g => ({ ...g }))
  return out
}

/** Copia independiente. Los sucesos del registro y los tramos de ruta se comparten porque nunca se modifican. */
export function cloneState(s: GameState): GameState {
  const trains: GameState['trains'] = {}
  for (const k in s.trains) {
    const t = s.trains[k]!
    trains[k] = { ...t, place: { ...t.place }, route: [...t.route], onboard: t.onboard.map(g => ({ ...g })), hold: t.hold && { ...t.hold } }
  }
  return {
    ...s,
    levels: { ...s.levels }, flows: { ...s.flows }, gates: { ...s.gates },
    pumps: copyRecord(s.pumps), sectors: copyRecord(s.sectors), feeders: copyRecord(s.feeders), tracks: copyRecord(s.tracks),
    waiting: copyGroups(s.waiting), sheltered: copyGroups(s.sheltered), trains,
    isolated: [...s.isolated], trapped: [...s.trapped], stats: { ...s.stats, everFlooded: [...s.stats.everFlooded] },
    log: [...s.log], outcome: s.outcome && { ...s.outcome },
  }
}
