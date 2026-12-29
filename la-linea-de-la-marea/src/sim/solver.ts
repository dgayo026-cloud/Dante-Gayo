// Buscador de buenas partidas: búsqueda en haz sobre órdenes reales del motor.
// Sirve para calibrar misiones y comprobar que tienen solución. No es óptimo ni juega como una persona:
// conoce todos los sucesos, incluidos los que no se anuncian.
import {
  CLASSES, canOpenDoors, classAllowed, compile, count, fieldCount, fingerprint, initialState, must, otherEnd, reachable, rescued, resolveTurn,
  score, stationFlooded, trackBlock, travelTime, validateOrders,
  type Board, type GameState, type Id, type Order, type Scenario, type StopMode, type TrainClass,
} from '../engine/index.ts'

export interface SolveOptions {
  /** Estados que se conservan por turno. */
  width?: number
  /** Compuertas fijadas: turno en el que se cierran, o null para no cerrarlas nunca. */
  gates?: Record<Id, number | null>
  /** Permite órdenes de campo. Por defecto, sí. */
  fields?: boolean
  /** Además de «para», prueba a pasar de largo o recoger solo prioritarios. */
  modes?: boolean
  /** Lo que se maximiza. Por defecto, la puntuación de la misión. */
  value?: (b: Board, s: GameState) => number
}
export interface Solution { orders: Order[][]; state: GameState; rescued: number; score: number }

const INF = 99

/** Turnos desde cada estación hasta el refugio más cercano para una clase, con las vías transitables ahora. */
function refugeDistance(b: Board, s: GameState, cls: TrainClass): Record<Id, number> {
  const dist: Record<Id, number> = {}
  for (const st of b.stations) {
    const open = st.refuge && !stationFlooded(b, s, st.id) && canOpenDoors(st, cls) && st.refuge.capacity > count(s.sheltered[st.id]!)
    dist[st.id] = open ? 0 : INF
  }
  for (let changed = true, k = 0; changed && k < b.stations.length; k++) {
    changed = false
    for (const t of b.tracks) {
      if (!classAllowed(t, cls)) continue
      const block = trackBlock(b, s, t.id)
      if (block && block !== 'corriente' && block !== 'obstaculo') continue
      const d = travelTime(t, cls) + (block ? 2 : 0)
      if (dist[t.b]! + d < dist[t.a]!) { dist[t.a] = dist[t.b]! + d; changed = true }
      if (dist[t.a]! + d < dist[t.b]!) { dist[t.b] = dist[t.a]! + d; changed = true }
    }
  }
  return dist
}

function heuristic(b: Board, s: GameState, value: (b: Board, s: GameState) => number): number {
  let v = value(b, s)
  if (s.phase === 'terminada') return v
  const left = b.scenario.turns - s.turn
  const memo: Partial<Record<TrainClass, Record<Id, number>>> = {}
  for (const d of b.trains) {
    const t = s.trains[d.id]!, dist = (memo[d.cls] ??= refugeDistance(b, s, d.cls))
    const at = t.place.kind === 'station' ? t.place.station : t.place.to
    const rest = t.place.kind === 'station' ? 0 : t.place.total - t.place.progress
    const n = count(t.onboard), far = dist[at]! + rest
    if (n && far <= left && t.hold?.reason !== 'agua') v += n * (8.5 - 0.35 * far)
    // Con sitio libre, interesa estar cerca de quien espera.
    const room = CLASSES[d.cls].capacity - n
    if (room > 0) {
      let pull = 0
      for (const st of b.stations) {
        const w = count(s.waiting[st.id] ?? [])
        if (!w || s.isolated.includes(st.id)) continue
        const back = dist[st.id]!
        if (back + rest + 1 <= left) pull = Math.max(pull, Math.min(w, room) * (3 - 0.1 * back) - (st.id === at ? 0 : 3))
      }
      v += pull
    }
  }
  for (const st of b.stations) {
    const w = count(s.waiting[st.id] ?? [])
    if (w && !s.isolated.includes(st.id)) v += w * 1.2
  }
  return v
}

interface Node { state: GameState; orders: Order[][]; h: number }

export function solve(source: Scenario | Board, options: SolveOptions = {}): Solution {
  const b = 'scenario' in source ? source : compile(source)
  const width = options.width ?? 300
  const value = options.value ?? ((bb, s) => score(bb, s).total)
  const start = initialState(b)
  let beam: Node[] = [{ state: start, orders: [], h: 0 }]
  let best: Node | null = null
  for (let turn = 0; turn < b.scenario.turns; turn++) {
    const next = new Map<string, Node>()
    for (const node of beam) {
      for (const queue of queues(b, node.state, options)) {
        const r = resolveTurn(b, node.state, queue)
        if (!r.ok) continue
        const orders = [...node.orders, queue]
        r.state.log = []
        if (r.state.phase === 'terminada') {
          const h = value(b, r.state)
          if (!best || h > best.h) best = { state: r.state, orders, h }
          continue
        }
        const key = fingerprint(r.state), h = heuristic(b, r.state, value)
        const known = next.get(key)
        if (!known || h > known.h) next.set(key, { state: r.state, orders, h })
      }
    }
    beam = [...next.values()].sort((p, q) => q.h - p.h).slice(0, width)
    if (!beam.length) break
  }
  const done = best ?? beam[0]!
  return { orders: done.orders, state: done.state, rescued: rescued(done.state), score: score(b, done.state).total }
}

function queues(b: Board, s: GameState, options: SolveOptions): Order[][] {
  const perTrain: Order[][] = b.trains.map(d => trainOptions(b, s, d.id, !!options.modes))
  let combos: Order[][] = [[]]
  for (const list of perTrain) combos = combos.flatMap(c => (list.length ? list.map(o => (o.type === 'ruta' && o.legs.length === 0 && o.here === 'para' ? c : [...c, o])) : [c]))
  const fields = fieldOptions(b, s, options)
  return fields.flatMap(f => combos.map(c => [...f, ...c]))
}

function trainOptions(b: Board, s: GameState, train: Id, modes: boolean): Order[] {
  const t = s.trains[train]!, cls = must(b.train, train).cls
  if (t.place.kind === 'track' || t.route.length) return []
  const at = t.place.station
  const here = (mode: StopMode): Order => ({ type: 'ruta', train, legs: [], here: mode })
  const out: Order[] = [here('para')]
  const useful = reachable(b, s, at, cls)
  for (const track of b.at.get(at) ?? []) {
    if (!classAllowed(track, cls)) continue
    const block = trackBlock(b, s, track.id)
    if (block && block !== 'corriente') continue
    const to = otherEnd(track, at)
    if (!useful.has(to)) continue
    const go = (mode: StopMode): Order => ({ type: 'ruta', train, legs: [{ track: track.id, to, mode }], here: 'para' })
    out.push(go('para'))
    if (modes) {
      const st = must(b.station, to), waiting = s.waiting[to] ?? []
      if (st.refuge ? t.onboard.length : waiting.length) out.push(go('pasa'))
      if (st.refuge ? t.onboard.some(g => g.kind === 'prioritario') : waiting.some(g => g.kind === 'prioritario')) out.push(go('prioritario'))
      if (st.transfer && t.onboard.length) out.push(go('deja'))
    }
  }
  return out
}

function fieldOptions(b: Board, s: GameState, options: SolveOptions): Order[][] {
  const out: Order[][] = [[]]
  const forced: Order[] = []
  const free: Order[] = []
  for (const g of b.gates) {
    const order: Order = { type: 'compuerta', gate: g.id, action: 'cerrar' }
    const plan = options.gates?.[g.id]
    if (plan !== undefined) {
      if (plan !== null && s.turn + 1 >= plan && !validateOrders(b, s, [order]).length) forced.push(order)
      continue
    }
    if (options.fields !== false) free.push(order)
  }
  if (options.fields !== false) {
    for (const p of b.pumps) free.push({ type: 'bomba', pump: p.id })
    for (const f of b.feeders) free.push({ type: 'cesion', feeder: f.id })
  }
  const ok = free.filter(o => !validateOrders(b, s, [o]).length)
  for (const o of ok) out.push([o])
  if (b.scenario.interventions >= 2) for (let i = 0; i < ok.length; i++) for (let j = i + 1; j < ok.length; j++) out.push([ok[i]!, ok[j]!])
  return out.map(q => [...forced, ...q]).filter(q => fieldCount(q) <= b.scenario.interventions)
}
