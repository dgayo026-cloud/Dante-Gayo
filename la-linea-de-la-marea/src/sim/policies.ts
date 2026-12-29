// Políticas sencillas de referencia. Juegan con lo mismo que ve una persona: la previsión y las rutas de la interfaz.
import {
  CLASSES, canOpenDoors, compile, count, fieldCount, forecast, initialState, must, planRoutes, reachable, rescued, resolveTurn, routeOrigin, score, stationFlooded,
  toLegs, validateOrders,
  type Board, type Forecast, type GameState, type Id, type Order, type RouteOption, type Scenario,
} from '../engine/index.ts'

export type PolicyName = 'cercana' | 'riesgo' | 'compuertas'
export const POLICIES: Record<PolicyName, string> = {
  cercana: 'Va siempre al embarque más próximo y nunca toca una compuerta.',
  riesgo: 'Va primero a la estación que antes se corta y nunca toca una compuerta.',
  compuertas: 'Como «riesgo», y cierra una compuerta cuando ya no queda nadie al otro lado o el agua está a punto de cortar un refugio.',
}

export interface PolicyRun { policy: PolicyName; state: GameState; orders: Order[][]; rescued: number; score: number; win: boolean }

export function runPolicy(source: Scenario | Board, policy: PolicyName): PolicyRun {
  const b = 'scenario' in source ? source : compile(source)
  let s = initialState(b)
  const orders: Order[][] = []
  while (s.phase === 'jugando') {
    const queue = decide(b, s, policy)
    const r = resolveTurn(b, s, queue)
    if (!r.ok) { // una política nunca debería proponer algo inválido; si ocurre, pasa turno
      const pass = resolveTurn(b, s, [])
      if (!pass.ok) break
      s = pass.state; orders.push([]); continue
    }
    s = r.state
    orders.push(queue)
  }
  return { policy, state: s, orders, rescued: rescued(s), score: score(b, s).total, win: !!s.outcome?.win }
}

export function decide(b: Board, s: GameState, policy: PolicyName): Order[] {
  const queue: Order[] = []
  if (policy === 'compuertas') queue.push(...closeGates(b, s))
  const promised: Record<Id, number> = {}
  for (const d of b.trains) {
    const t = s.trains[d.id]!
    if (t.route.length || t.place.kind === 'track') {
      const goal = t.route.at(-1)?.to ?? (t.place.kind === 'track' ? t.place.to : null)
      if (goal && s.waiting[goal]) promised[goal] = (promised[goal] ?? 0) + CLASSES[d.cls].capacity - count(t.onboard)
    }
  }
  for (const d of b.trains) {
    const t = s.trains[d.id]!
    if (t.place.kind === 'track' || t.route.length) continue
    const f = forecast(b, s, queue)
    const option = choose(b, s, f, d.id, policy, promised)
    if (!option || !option.legs.length) continue
    queue.push({ type: 'ruta', train: d.id, legs: toLegs(b, s, option.legs), here: 'para' })
    const goal = option.legs.at(-1)!.to
    if (s.waiting[goal]) promised[goal] = (promised[goal] ?? 0) + CLASSES[d.cls].capacity - count(t.onboard)
  }
  return queue
}

function choose(b: Board, s: GameState, f: Forecast, train: Id, policy: PolicyName, promised: Record<Id, number>): RouteOption | null {
  const t = s.trains[train]!, cls = must(b.train, train).cls, aboard = count(t.onboard), room = CLASSES[cls].capacity - aboard
  const from = routeOrigin(t), left = b.scenario.turns - s.turn
  const route = (to: Id): RouteOption | null => {
    const p = planRoutes(b, s, f, train, to)
    return p.ok ? p.options.find(o => o.safe) ?? null : null
  }
  const refuges = b.refuges.filter(r => canOpenDoors(r, cls) && !stationFlooded(b, s, r.id) && r.refuge!.capacity > count(s.sheltered[r.id]!))
    .map(r => ({ r, o: route(r.id) })).filter((x): x is { r: typeof x.r; o: RouteOption } => !!x.o)
    .sort((p, q) => p.o.turns - q.o.turns || (p.r.id < q.r.id ? -1 : 1))
  const home = refuges[0]
  // Nadie manda un tren adonde la previsión ya enseña que no habrá vuelta. Más allá del horizonte, la política no sabe nada.
  const returns = (st: Id, turns: number): boolean => {
    const seen = f.steps[Math.max(0, Math.min(turns, f.horizon) - 1)]?.state ?? s
    const zone = reachable(b, seen, st, cls)
    return b.refuges.some(r => zone.has(r.id) && canOpenDoors(r, cls) && !stationFlooded(b, seen, r.id))
  }
  const pickups = room <= 0 ? [] : b.stations.filter(st => {
    const w = count(s.waiting[st.id] ?? [])
    return st.id !== from && w - (promised[st.id] ?? 0) > 0 && canOpenDoors(st, cls) && !stationFlooded(b, s, st.id)
  }).map(st => ({ st, o: route(st.id) })).filter((x): x is { st: typeof x.st; o: RouteOption } => !!x.o && x.o.turns * 2 <= left + 2 && returns(x.st.id, x.o.turns))
  // Con más de medio tren, a descargar; si no, a por la siguiente recogida.
  if (home && aboard > 0 && (aboard >= CLASSES[cls].capacity * 0.6 || !pickups.length || home.o.turns + 1 >= left - 1)) return home.o
  if (!pickups.length) return aboard > 0 ? home?.o ?? null : null
  const urgency = (id: Id) => f.floodAt[id] ?? Infinity
  pickups.sort((p, q) => {
    if (policy !== 'cercana') {
      const ur = urgency(p.st.id) - urgency(q.st.id)
      if (Number.isFinite(ur) ? ur !== 0 : urgency(p.st.id) !== urgency(q.st.id)) return urgency(p.st.id) < urgency(q.st.id) ? -1 : 1
      const mp = p.st.cota - s.levels[p.st.zone]!, mq = q.st.cota - s.levels[q.st.zone]!
      if (mp !== mq) return mp - mq
    }
    return p.o.turns - q.o.turns || count(s.waiting[q.st.id]!) - count(s.waiting[p.st.id]!) || (p.st.id < q.st.id ? -1 : 1)
  })
  return pickups[0]!.o
}

/** Cierra si simular el cierre ahora aísla a menos gente que dejarla abierta. */
function closeGates(b: Board, s: GameState): Order[] {
  const out: Order[] = []
  for (const g of b.gates) {
    const order: Order = { type: 'compuerta', gate: g.id, action: 'cerrar' }
    if (validateOrders(b, s, [...out, order]).length || fieldCount([...out, order]) > b.scenario.interventions) continue
    if (cost(b, forecast(b, s, [...out, order], 4)) < cost(b, forecast(b, s, out, 4))) out.push(order)
  }
  return out
}
function cost(b: Board, f: Forecast): number {
  const last = f.steps.at(-1)?.state
  if (!last) return 0
  let n = 0
  for (const id of last.isolated) n += count(last.waiting[id]!)
  for (const t of b.trains) if (last.trains[t.id]!.hold?.reason === 'agua') n += count(last.trains[t.id]!.onboard) + 10
  for (const r of b.refuges) if (stationFlooded(b, last, r.id)) n += 60
  n += Object.keys(f.cutAt).length * 3
  return n
}
