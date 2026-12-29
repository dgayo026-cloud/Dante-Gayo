// Búsqueda de rutas. Dijkstra por turno de llegada, con las esperas por vías ocupadas que ya se conocen.
//
// Los empates se resuelven siempre igual: menos tramos y, si persiste, el orden alfabético de los IDs.
import { must, otherEnd, type Board } from './board.ts'
import { travelTime } from './constants.ts'
import { announced, type Forecast } from './forecast.ts'
import { classAllowed, sectorPowered, trackBlock, trackStall } from './network.ts'
import { routeOrigin } from './orders.ts'
import type { GameState, HoldReason, Id, Leg, StopMode, TrackDef, TrainClass } from './types.ts'

export interface PlannedLeg {
  track: Id
  from: Id
  to: Id
  /** Turno en el que entra y turno al final del cual llega. */
  enter: number
  arrive: number
  /** Turnos que espera antes de entrar. */
  wait: number
  /** La previsión dice que este tramo se corta o se queda sin corriente antes de que el tren salga de él. */
  risk: 'agua' | 'corriente' | 'compuerta' | null
}
export interface RouteOption {
  kind: 'rapida' | 'segura' | 'alternativa'
  legs: PlannedLeg[]
  arrive: number
  /** Turnos desde ahora hasta llegar. */
  turns: number
  safe: boolean
}
export type RouteFailure =
  | { reason: HoldReason | 'tren-parado'; track: Id }
  | { reason: 'clase'; track: Id }
  | { reason: 'sin-conexion' }
export type RoutePlan = { ok: true; options: RouteOption[] } | { ok: false; failure: RouteFailure }

interface Context { b: Board; s: GameState; f: Forecast; train: Id; cls: TrainClass; busy: Map<string, Set<number>>; stuck: Set<Id>; start: number }

const slotOf = (t: TrackDef, from: Id): string => (t.double ? `${t.id}>${from}` : t.id)

/** Vías ocupadas por otros trenes, turno a turno, según la previsión. */
function context(b: Board, s: GameState, f: Forecast, train: Id): Context {
  const busy = new Map<string, Set<number>>()
  for (const step of f.steps) for (const m of step.moves) {
    if (m.train === train) continue
    const key = slotOf(must(b.track, m.track), m.from)
    if (!busy.has(key)) busy.set(key, new Set())
    busy.get(key)!.add(step.turn)
  }
  // Un tren parado dentro de una vía al final de la previsión la deja ocupada sin fecha.
  const stuck = new Set<Id>()
  const last = f.steps.at(-1)?.state ?? s
  for (const t of Object.values(last.trains)) if (t.id !== train && t.place.kind === 'track' && t.hold) stuck.add(t.place.track)
  const t = s.trains[train]!
  const start = t.place.kind === 'station' ? s.turn : s.turn + (t.place.total - t.place.progress)
  return { b, s, f, train, cls: must(b.train, train).cls, busy, stuck, start }
}

const duringTurn = (c: Context, turn: number): GameState => c.f.during[Math.max(0, Math.min(turn - c.s.turn - 1, c.f.during.length - 1))] ?? c.s

/** Impedimento para entrar en un tramo en un turno dado. Un obstáculo tiene fecha de retirada conocida. */
function blockAt(c: Context, t: TrackDef, at: GameState, enter: number): HoldReason | 'esperar' | null {
  const block = trackBlock(c.b, at, t.id)
  if (block !== 'obstaculo') return block
  if (enter - c.s.turn <= (c.s.tracks[t.id]?.blocked ?? 0)) return 'esperar'
  return sectorPowered(c.b, at, t.sector) ? null : 'corriente'
}

/** Primer paso posible por un tramo saliendo después de `label`.
 *  Con `foresee` solo valen pasos que la previsión da por buenos; sin él se supone que todo sigue como ahora
 *  y se anota en `risk` lo que la previsión contradice. */
function traverse(c: Context, t: TrackDef, from: Id, label: number, foresee: boolean): PlannedLeg | null {
  if (!classAllowed(t, c.cls) || c.stuck.has(t.id)) return null
  const d = travelTime(t, c.cls), busy = c.busy.get(slotOf(t, from))
  const first = c.s.turn + 1
  const near = c.s.turn + c.f.horizon + 1 // último turno cuyo estado de partida se conoce
  for (let enter = label + 1; enter <= c.b.scenario.turns + 6; enter++) {
    const block = blockAt(c, t, duringTurn(c, foresee ? Math.min(enter, near) : first), enter)
    if (block === 'esperar') continue
    if (block) { if (foresee && enter < near) continue; return null }
    let free = true
    for (let k = enter; k < enter + d; k++) if (busy?.has(k)) { free = false; break }
    if (!free) continue
    let risk: PlannedLeg['risk'] = null
    if (enter > first && enter <= near) {
      const later = blockAt(c, t, duringTurn(c, enter), enter)
      if (later === 'agua' || later === 'corriente' || later === 'compuerta') risk = later
    }
    for (let k = enter + 1; k < enter + d && k <= near && !risk; k++) risk = trackStall(c.b, duringTurn(c, k), t.id)
    if (foresee && risk) { if (enter < near) continue; return null }
    return { track: t.id, from, to: otherEnd(t, from), enter, arrive: enter + d - 1, wait: enter - label - 1, risk }
  }
  return null
}

interface Label { station: Id; at: number; legs: PlannedLeg[]; key: string }
const better = (p: Label, q: Label): boolean =>
  p.at !== q.at ? p.at < q.at : p.legs.length !== q.legs.length ? p.legs.length < q.legs.length : p.key < q.key

function search(c: Context, from: Id, to: Id, foresee: boolean, avoid?: Id): PlannedLeg[] | null {
  const best = new Map<Id, Label>([[from, { station: from, at: c.start, legs: [], key: '' }]])
  const done = new Set<Id>()
  for (;;) {
    let here: Label | null = null
    for (const l of best.values()) if (!done.has(l.station) && (!here || better(l, here))) here = l
    if (!here) return null
    if (here.station === to) return here.legs
    done.add(here.station)
    for (const t of c.b.at.get(here.station) ?? []) {
      const next = otherEnd(t, here.station)
      if (t.id === avoid || done.has(next)) continue
      const leg = traverse(c, t, here.station, here.at, foresee)
      if (!leg) continue
      const label: Label = { station: next, at: leg.arrive, legs: [...here.legs, leg], key: `${here.key}/${t.id}` }
      const known = best.get(next)
      if (!known || better(label, known)) best.set(next, label)
    }
  }
}

/** Rutas razonables hasta un destino, sin repetidas. La primera es la recomendada: la más rápida de las que llegan
 *  según la previsión o, si ninguna es segura, la más rápida a secas. `f` debe calcularse sin la orden de este tren. */
export function planRoutes(b: Board, s: GameState, f: Forecast, train: Id, to: Id): RoutePlan {
  const c = context(b, s, f, train)
  const from = routeOrigin(s.trains[train]!)
  if (from === to) return { ok: true, options: [{ kind: 'rapida', legs: [], arrive: c.start, turns: c.start - s.turn, safe: true }] }
  const options: RouteOption[] = []
  const add = (kind: RouteOption['kind'], legs: PlannedLeg[] | null) => {
    if (!legs) return
    const key = legs.map(l => l.track).join('/')
    if (options.some(o => o.legs.map(l => l.track).join('/') === key)) return
    const arrive = legs.at(-1)!.arrive
    options.push({ kind, legs, arrive, turns: arrive - s.turn, safe: legs.every(l => !l.risk) })
  }
  const fast = search(c, from, to, false), safe = search(c, from, to, true)
  const fastIsSafe = !!fast && fast.every(l => !l.risk)
  if (!fastIsSafe) add('segura', safe)
  add('rapida', fast)
  if (!options.length) add('segura', safe)
  if (!options.length) return { ok: false, failure: explain(c, from, to) }
  // Una alternativa de verdad: la mejor que evita algún tramo de la recomendada.
  const main = options[0]!
  let alt: PlannedLeg[] | null = null
  for (const l of main.legs) {
    const other = search(c, from, to, true, l.track) ?? search(c, from, to, false, l.track)
    if (other && (!alt || other.at(-1)!.arrive < alt.at(-1)!.arrive)) alt = other
  }
  if (alt && alt.at(-1)!.arrive - main.arrive <= 4) add('alternativa', alt)
  return { ok: true, options: options.slice(0, 3) }
}

/** Por qué no hay camino: se busca el más corto sin impedimentos y se devuelve el primero que lo corta. */
function explain(c: Context, from: Id, to: Id): RouteFailure {
  const { b, cls } = c
  const now = duringTurn(c, c.s.turn + 1)
  const blocked = (t: TrackDef): RouteFailure | null => {
    if (!classAllowed(t, cls)) return { reason: 'clase', track: t.id }
    if (c.stuck.has(t.id)) return { reason: 'tren-parado', track: t.id }
    const r = trackBlock(b, now, t.id)
    return r ? { reason: r, track: t.id } : null
  }
  // Coste: primero menos impedimentos, luego menos tiempo.
  const best = new Map<Id, { cost: number; via: TrackDef[] }>([[from, { cost: 0, via: [] }]])
  const done = new Set<Id>()
  for (;;) {
    let here: Id | null = null
    for (const [id, l] of best) if (!done.has(id) && (here === null || l.cost < best.get(here)!.cost)) here = id
    if (here === null) return { reason: 'sin-conexion' }
    if (here === to) break
    done.add(here)
    for (const t of b.at.get(here) ?? []) {
      const next = otherEnd(t, here), cost = best.get(here)!.cost + (blocked(t) ? 1000 : 0) + t.time
      if (!best.has(next) || cost < best.get(next)!.cost) best.set(next, { cost, via: [...best.get(here)!.via, t] })
    }
  }
  for (const t of best.get(to)!.via) { const x = blocked(t); if (x) return x }
  return { reason: 'sin-conexion' }
}

/** Qué hacer por defecto en cada estación: abrir puertas si sirve de algo. */
export function defaultMode(b: Board, s: GameState, station: Id): StopMode {
  const st = must(b.station, station)
  return st.refuge || (s.waiting[station]?.length ?? 0) > 0 || announced(b, s).some(e => e.type === 'personas' && e.station === station) ? 'para' : 'pasa'
}

export function toLegs(b: Board, s: GameState, planned: readonly PlannedLeg[]): Leg[] {
  return planned.map((l, i) => ({ track: l.track, to: l.to, mode: i === planned.length - 1 ? 'para' : defaultMode(b, s, l.to) }))
}

/** Ruta por varios puntos en orden, tomando la opción recomendada de cada uno. */
export function planVia(b: Board, s: GameState, f: Forecast, train: Id, points: readonly Id[]): RoutePlan {
  const c = context(b, s, f, train)
  const legs: PlannedLeg[] = []
  let from = routeOrigin(s.trains[train]!), at = c.start
  for (const to of points) {
    if (to === from) continue
    const part = search({ ...c, start: at }, from, to, true) ?? search({ ...c, start: at }, from, to, false)
    if (!part) return { ok: false, failure: explain(c, from, to) }
    legs.push(...part)
    at = part.at(-1)!.arrive
    from = to
  }
  return { ok: true, options: [{ kind: 'rapida', legs, arrive: at, turns: at - s.turn, safe: legs.every(l => !l.risk) }] }
}
