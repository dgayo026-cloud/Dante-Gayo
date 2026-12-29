// Resolución de un turno. Es una función pura: recibe un estado y devuelve otro.
//
// Orden, siempre el mismo y explicado igual en el tutorial:
//   1. Se comprueba la cola entera. Si algo no vale, no se aplica nada.
//   2. Órdenes de campo: compuertas, bombas y cesiones. Mandan sobre las salidas de este turno.
//   3. Los trenes avanzan y se reparte la ocupación.
//   4. Bajan y suben viajeros.
//   5. Sube el agua, calculada sobre la foto del turno anterior.
//   6. Sucesos programados, daños, objetivos y fin de la misión.
import { compile, must, type Board } from './board.ts'
import { exchange } from './people.ts'
import { moveTrains } from './movement.ts'
import { deadEnds, stationFlooded, substationFlooded, trackFlooded, trackStall } from './network.ts'
import { anyoneLeft } from './objectives.ts'
import { applyOrders, rescued, routeOrigin, validateOrders } from './orders.ts'
import { nextRandom } from './rng.ts'
import { cloneState, count } from './state.ts'
import type { EventDef, GameEvent, GameState, Id, Order, Scenario, TurnResult } from './types.ts'
import { stepWater } from './water.ts'

export interface TurnOptions {
  /** Sucesos que se tienen en cuenta. La previsión pasa solo los conocidos y seguros. */
  events?: readonly EventDef[]
}

export function resolveTurn(source: Scenario | Board, state: GameState, orders: readonly Order[], options: TurnOptions = {}): TurnResult {
  const b = 'scenario' in source ? source : compile(source)
  const issues = validateOrders(b, state, orders)
  if (issues.length) return { ok: false, issues }

  const s = cloneState(state)
  const turn = state.turn + 1
  const events: GameEvent[] = []
  const emit = (e: Omit<GameEvent, 'turn'>) => {
    const out: Record<string, unknown> = { turn }
    for (const [k, v] of Object.entries(e)) if (v !== undefined) out[k] = v
    events.push(out as unknown as GameEvent)
  }
  const before = {
    rescued: rescued(state),
    tracks: b.tracks.filter(t => trackFlooded(b, state, t.id)).map(t => t.id),
    stations: b.stations.filter(t => stationFlooded(b, state, t.id)).map(t => t.id),
    subs: b.sectors.filter(x => substationFlooded(b, state, x.id)).map(x => x.id),
  }

  // 2. Órdenes de campo. Las compuertas que quedaron cerrándose terminan ahora, si no hay ningún tren dentro.
  for (const g of b.gates) {
    if (s.gates[g.id] !== 'cerrando') continue
    if (g.track && b.trains.some(t => { const p = s.trains[t.id]!.place; return p.kind === 'track' && p.track === g.track })) continue
    s.gates[g.id] = 'cerrada'
    emit({ type: 'compuerta-cerrada', sev: 'aviso', gate: g.id, track: g.track })
  }
  applyOrders(b, s, orders, emit)
  const cessionActive = b.feeders.some(f => s.feeders[f.id]!.left > 0)

  // 3 y 4. Trenes y viajeros.
  const moves = moveTrains(b, s, turn, emit)
  // Un aviso que sigue igual desde que el tren llegó no se repite cada turno.
  const told = (e: Omit<GameEvent, 'turn'>): boolean => {
    if ((e.type !== 'refugio-lleno' && e.type !== 'sin-puertas') || events.some(x => x.type === 'llegada' && x.train === e.train)) return false
    const last = state.log.findLast(x => x.train === e.train && (x.type === 'llegada' || x.type === e.type))
    return last?.type === e.type && last.reason === e.reason && last.n === e.n
  }
  exchange(b, s, e => { if (!told(e)) emit(e) }, cessionActive)

  // 5. Agua. Las oleadas entran a la vez que el resto.
  const list = options.events ?? b.events
  const due: EventDef[] = []
  for (const e of list) {
    if (e.turn !== turn) continue
    if (e.chance !== undefined && e.chance < 100) {
      const r = nextRandom(s.rng)
      s.rng = r.state
      if (r.value * 100 >= e.chance) { emit({ type: 'falsa-alarma', sev: 'info', event: e.id }); continue }
    }
    due.push(e)
  }
  let surge = 0
  for (const e of due) if (e.type === 'oleada') { surge += e.amount; emit({ type: 'oleada', sev: 'aviso', n: e.amount, event: e.id }) }
  const { flows, stopped } = stepWater(b, s, turn, surge)
  for (const id of stopped) emit({ type: 'bomba-off', sev: 'aviso', pump: id, zone: must(b.pump, id).zone })
  for (const z of b.zones) {
    const d = s.levels[z.id]! - state.levels[z.id]!
    if (d) emit({ type: d > 0 ? 'agua-sube' : 'agua-baja', sev: 'info', zone: z.id, n: s.levels[z.id]! })
  }

  // 6. Sucesos, daños y objetivos.
  for (const f of b.feeders) {
    const st = s.feeders[f.id]!
    if (st.left <= 0) continue
    st.left -= 1
    if (st.left === 1) emit({ type: 'cesion-aviso', sev: 'aviso', feeder: f.id, sector: f.to })
    if (st.left === 0) emit({ type: 'cesion-off', sev: 'aviso', feeder: f.id, sector: f.to })
  }
  for (const t of b.tracks) {
    const st = s.tracks[t.id]!
    if (st.blocked > 0 && --st.blocked === 0) emit({ type: 'obstaculo-fin', sev: 'bueno', track: t.id })
  }
  for (const e of due) applyEvent(s, e, emit)

  for (const t of b.tracks) {
    const now = trackFlooded(b, s, t.id), was = before.tracks.includes(t.id)
    if (now && !was) emit({ type: 'via-cortada', sev: 'grave', track: t.id, zone: t.zone })
    if (!now && was) emit({ type: 'via-libre', sev: 'bueno', track: t.id, zone: t.zone })
  }
  for (const st of b.stations) {
    const now = stationFlooded(b, s, st.id), was = before.stations.includes(st.id)
    if (now && !s.stats.everFlooded.includes(st.id)) s.stats.everFlooded.push(st.id)
    if (now && !was) emit({ type: 'estacion-inundada', sev: 'grave', station: st.id, zone: st.zone, n: count(s.waiting[st.id] ?? []) })
    if (!now && was) emit({ type: 'estacion-seca', sev: 'bueno', station: st.id })
  }
  for (const x of b.sectors) {
    const now = substationFlooded(b, s, x.id), was = before.subs.includes(x.id)
    if (now && !was) emit({ type: 'subestacion-inundada', sev: 'grave', sector: x.id })
    if (!now && was) emit({ type: 'subestacion-seca', sev: 'bueno', sector: x.id })
  }
  for (const d of b.trains) {
    const t = s.trains[d.id]!
    if (t.place.kind !== 'track') continue
    const stall = trackStall(b, s, t.place.track)
    if (stall && t.hold?.reason !== stall) {
      t.hold = { reason: stall, track: t.place.track }
      emit({ type: 'parado', sev: 'grave', train: t.id, track: t.place.track, reason: stall, n: count(t.onboard) })
    }
  }
  const { stations: isolated, trains: trapped } = deadEnds(b, s)
  for (const id of isolated) if (!s.isolated.includes(id)) emit({ type: 'aislada', sev: 'grave', station: id, n: count(s.waiting[id]!) })
  for (const id of s.isolated) if (!isolated.includes(id) && s.waiting[id]!.length) emit({ type: 'reconectada', sev: 'bueno', station: id, n: count(s.waiting[id]!) })
  for (const id of trapped) if (!s.trapped.includes(id)) emit({ type: 'atrapado', sev: 'grave', train: id, station: routeOrigin(s.trains[id]!), n: count(s.trains[id]!.onboard) })
  s.isolated = isolated
  s.trapped = trapped

  s.turn = turn
  const safe = rescued(s), goal = b.scenario.objective
  if (before.rescued < goal && safe >= goal) emit({ type: 'objetivo', sev: 'bueno', n: safe })
  const early = turn < b.scenario.turns
  if (!early || orders.some(o => o.type === 'fin') || !anyoneLeft(b, s)) {
    s.phase = 'terminada'
    s.outcome = { win: safe >= goal, turn, early }
    emit({ type: 'fin', sev: safe >= goal ? 'bueno' : 'grave', n: safe, win: safe >= goal })
  }
  s.log.push(...events)
  return { ok: true, state: s, events, moves, flows }
}

function applyEvent(s: GameState, e: EventDef, emit: (e: Omit<GameEvent, 'turn'>) => void): void {
  switch (e.type) {
    case 'personas': {
      const queue = s.waiting[e.station]
      if (!queue) return
      queue.push({ id: e.id, origin: e.station, kind: e.kind ?? 'general', n: e.n })
      s.entered += e.n
      emit({ type: 'personas', sev: 'info', station: e.station, n: e.n, event: e.id })
      return
    }
    case 'corte': case 'restablece':
      s.sectors[e.sector]!.base = e.type === 'restablece'
      emit({ type: e.type, sev: e.type === 'corte' ? 'grave' : 'bueno', sector: e.sector, event: e.id })
      return
    case 'caudal': {
      const up = e.flow > (s.flows[e.source] ?? 0)
      s.flows[e.source] = e.flow
      emit({ type: 'caudal', sev: up ? 'aviso' : 'bueno', source: e.source, n: e.flow, event: e.id })
      return
    }
    case 'obstaculo':
      s.tracks[e.track]!.blocked = Math.max(s.tracks[e.track]!.blocked, e.turns)
      emit({ type: 'obstaculo', sev: 'aviso', track: e.track, n: e.turns, event: e.id })
      return
    case 'oleada': return
  }
}

/** Repite una partida desde el principio. Se detiene en la primera cola que no valga. */
export function replay(source: Scenario | Board, start: GameState, turns: readonly (readonly Order[])[]):
  { ok: true; state: GameState; states: GameState[] } | { ok: false; at: number; states: GameState[] } {
  const b = 'scenario' in source ? source : compile(source)
  const states: GameState[] = [start]
  let s = start
  for (let i = 0; i < turns.length; i++) {
    const r = resolveTurn(b, s, turns[i]!)
    if (!r.ok) return { ok: false, at: i, states }
    s = r.state
    states.push(s)
  }
  return { ok: true, state: s, states }
}

/** Huella corta de lo que importa de un estado. Dos partidas iguales dan la misma. */
export function fingerprint(s: GameState): string {
  const groups = (g: { id: Id; n: number }[] | undefined) => (g ?? []).map(x => `${x.id}*${x.n}`).sort().join('+')
  const keys = (o: object) => Object.keys(o).sort()
  const text = [
    s.turn, s.phase, s.rng, s.entered,
    ...keys(s.levels).map(k => `${k}=${s.levels[k]}`), ...keys(s.flows).map(k => `${k}=${s.flows[k]}`),
    ...keys(s.gates).map(k => `${k}=${s.gates[k]}`), ...keys(s.pumps).map(k => `${k}=${s.pumps[k]!.left}/${s.pumps[k]!.uses}`),
    ...keys(s.sectors).map(k => `${k}=${s.sectors[k]!.base}`), ...keys(s.feeders).map(k => `${k}=${s.feeders[k]!.left}`),
    ...keys(s.tracks).map(k => `${k}=${s.tracks[k]!.crossings}/${s.tracks[k]!.blocked}`),
    ...keys(s.waiting).map(k => `${k}=${groups(s.waiting[k])}`), ...keys(s.sheltered).map(k => `${k}=${groups(s.sheltered[k])}`),
    ...keys(s.trains).map(k => {
      const t = s.trains[k]!, p = t.place
      return `${k}=${p.kind === 'station' ? p.station : `${p.track}>${p.to}@${p.progress}/${p.total}`};${t.mode};${t.waited};${groups(t.onboard)};${t.route.map(l => l.track + l.to + l.mode).join(',')}`
    }),
  ].join('|')
  let h = 0x811c9dc5
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193)
  return (h >>> 0).toString(16).padStart(8, '0')
}
