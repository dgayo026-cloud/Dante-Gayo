// Política «reserva»: guarda plazas para la estación que antes se va a cortar, aunque haya gente más cerca.
import {
  canOpenDoors, CLASSES, compile, count, forecast, initialState, must, planRoutes, reachable, rescued, resolveTurn, routeOrigin, score, stationFlooded, toLegs,
  type Board, type Forecast, type GameState, type Id, type Order, type RouteOption, type Scenario, type StopMode,
} from '../engine/index.ts'
import type { PolicyRun } from './policies.ts'

/** Turnos que le quedan a una estación: los que da la previsión y, más allá, los que harían falta al ritmo de ahora. */
function margin(b: Board, s: GameState, f: Forecast, id: Id): number {
  const st = must(b.station, id), known = f.floodAt[id]
  if (known !== undefined) return known - s.turn
  const last = f.steps[Math.min(f.horizon, f.steps.length) - 1]?.state, rise = last ? (last.levels[st.zone]! - s.levels[st.zone]!) / Math.max(1, last.turn - s.turn) : 0
  return rise > 0 ? (st.cota - s.levels[st.zone]!) / rise : Infinity
}

export function decideReserve(b: Board, s: GameState): Order[] {
  const queue: Order[] = [], promised: Record<Id, number> = {}
  const left = b.scenario.turns - s.turn
  for (const d of b.trains) {
    const t = s.trains[d.id]!, seats = CLASSES[d.cls].capacity, aboard = count(t.onboard), from = routeOrigin(t)
    const goal = t.route.at(-1)?.to
    if (goal && s.waiting[goal]) promised[goal] = (promised[goal] ?? 0) + seats - aboard
    if (t.place.kind === 'track' || t.route.length) continue
    const f = forecast(b, s, queue)
    const route = (to: Id): RouteOption | null => { const p = planRoutes(b, s, f, d.id, to); return p.ok ? p.options.find(o => o.safe) ?? null : null }
    const waiting = (id: Id) => Math.max(0, count(s.waiting[id] ?? []) - (promised[id] ?? 0))
    const homes = b.refuges.filter(r => canOpenDoors(r, d.cls) && !stationFlooded(b, s, r.id) && r.refuge!.capacity > count(s.sheltered[r.id]!))
      .flatMap(r => { const o = route(r.id); return o ? [o] : [] }).sort((p, q) => p.turns - q.turns)
    // Nadie manda un tren adonde la previsión ya enseña que no habrá vuelta.
    const returns = (id: Id, turns: number): boolean => {
      const seen = f.steps[Math.max(0, Math.min(turns, f.horizon) - 1)]?.state ?? s, zone = reachable(b, seen, id, d.cls)
      return b.refuges.some(r => zone.has(r.id) && canOpenDoors(r, d.cls) && !stationFlooded(b, seen, r.id))
    }
    // Más amenazada primero, siempre que dé tiempo a llegar antes de que se corte.
    const targets = b.stations.filter(st => st.id !== from && waiting(st.id) > 0 && canOpenDoors(st, d.cls) && !stationFlooded(b, s, st.id))
      .flatMap(st => { const o = route(st.id), m = margin(b, s, f, st.id); return o && o.turns <= m && o.turns * 2 <= left + 2 && returns(st.id, o.turns) ? [{ st, o, m }] : [] })
      .sort((p, q) => p.m - q.m || p.o.turns - q.o.turns || (p.st.id < q.st.id ? -1 : 1))
    const target = targets[0], home = homes[0]
    const threatened = !!target && Number.isFinite(target.m)
    const reserved = target ? Math.min(waiting(target.st.id), seats) : 0
    const goHome = home && aboard > 0 && (!target || home.turns + 1 >= left - 1 || aboard >= seats * 0.6 || seats - aboard < Math.min(reserved, 12))
    const option = goHome ? home : target?.o
    if (!option?.legs.length) continue
    // Lo que se puede recoger de paso sin tocar las plazas reservadas.
    let spare = goHome ? seats - aboard : threatened ? seats - aboard - reserved : seats - aboard
    const mode = (id: Id): StopMode => {
      if (b.station.get(id)!.refuge) return aboard ? 'para' : 'pasa'
      const n = waiting(id)
      if (!n || n > spare) return !goHome && threatened && id !== target.st.id ? 'pasa' : 'para'
      spare -= n
      return 'para'
    }
    const here = mode(from)
    queue.push({ type: 'ruta', train: d.id, here, legs: toLegs(b, s, option.legs).map(l => ({ ...l, mode: mode(l.to) })) })
    const to = option.legs.at(-1)!.to
    if (s.waiting[to]) promised[to] = (promised[to] ?? 0) + seats - aboard
  }
  return queue
}

export function runReserve(source: Scenario | Board): Omit<PolicyRun, 'policy'> {
  const b = 'scenario' in source ? source : compile(source), orders: Order[][] = []
  let s = initialState(b)
  while (s.phase === 'jugando') {
    let queue = decideReserve(b, s), r = resolveTurn(b, s, queue)
    if (!r.ok) { queue = []; r = resolveTurn(b, s, queue); if (!r.ok) break }
    s = r.state
    orders.push(queue)
  }
  return { state: s, orders, rescued: rescued(s), score: score(b, s).total, win: !!s.outcome?.win }
}
