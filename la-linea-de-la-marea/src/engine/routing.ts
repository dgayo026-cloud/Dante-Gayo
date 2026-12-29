// Búsqueda de rutas. Dijkstra por turno de llegada, con las esperas por vías y andenes ocupados que ya se conocen.
//
// Un tren con ruta sale en cuanto puede: no se le puede pedir que espere por gusto. Por eso aquí solo se espera cuando
// el motor le haría esperar, y la llegada estimada es la que después sale en la previsión.
// Los empates se resuelven siempre igual: menos tramos y, si persiste, el orden alfabético de los IDs.
import { must, otherEnd, type Board } from './board.ts'
import { travelTime } from './constants.ts'
import { type Forecast } from './forecast.ts'
import { departures } from './movement.ts'
import { canOpenDoors, classAllowed, sectorPowered, stationFlooded, trackBlock, trackStall } from './network.ts'
import { routeOrigin } from './orders.ts'
import type { GameState, HoldReason, Id, Leg, Order, TrackDef, TrainClass, TrainState } from './types.ts'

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
  /** Según la previsión llega: ningún tramo tiene `risk` y ningún andén del camino sigue lleno hasta el final.
   *  Si lo que falla es un andén, `safe` es falso con todos los `risk` a null y la llegada supone que alguien lo libera. */
  safe: boolean
  /** Lo que falla cuando no es un tramo: un andén que no se despeja o un destino que ya estará bajo el agua. */
  trouble: 'anden' | 'inundada' | null
}
export type RouteFailure =
  | { reason: HoldReason | 'tren-parado'; track: Id }
  | { reason: 'clase'; track: Id }
  | { reason: 'sin-conexion' }
export type RoutePlan = { ok: true; options: RouteOption[] } | { ok: false; failure: RouteFailure }

interface Context {
  b: Board; s: GameState; f: Forecast; train: Id; cls: TrainClass
  /** Vías que siguen ocupadas por un tren parado cuando acaba la previsión. */
  stuck: Set<string>
  /** Cómo quedan los trenes cuando acaba la previsión: los que iban en marcha se dan por llegados. */
  after: GameState
  /** Respuestas de `turnedAway` ya calculadas. */
  asked: Map<string, 'via' | 'anden' | null>
  /** Cruces de puente que ya gastan los tramos anteriores de esta misma ruta. */
  spent: Map<Id, number>
  /** Turno al final del cual el tren está en una estación, o null si está parado en una vía y no se sabe cuándo saldrá. */
  start: number | null
}

const slotOf = (t: TrackDef, from: Id): string => (t.double ? `${t.id}>${from}` : t.id)

function context(b: Board, s: GameState, f: Forecast, train: Id): Context {
  const last = f.steps.at(-1)?.state ?? s
  const after: GameState = { ...last, trains: { ...last.trains } }
  const stuck = new Set<string>()
  for (const d of b.trains) {
    const t = last.trains[d.id]!, p = t.place
    if (t.id === train || p.kind === 'station') continue
    if (t.hold) stuck.add(slotOf(must(b.track, p.track), p.from))
    else after.trains[t.id] = { ...t, place: { kind: 'station', station: p.to } }
  }
  return { b, s, f, train, cls: must(b.train, train).cls, stuck, after, asked: new Map(), spent: new Map(), start: landing(s, f, train) }
}

/** Turno en el que un tren que va por una vía llega a la estación, con los parones que se ven venir. */
function landing(s: GameState, f: Forecast, train: Id): number | null {
  const p = s.trains[train]!.place
  if (p.kind === 'station') return s.turn
  let left = p.total - p.progress, turn = s.turn, stopped = false
  for (const step of f.steps.slice(0, f.horizon)) {
    if (!left) break
    const m = step.moves.find(x => x.train === train)
    stopped = !m || m.p1 === m.p0
    if (!stopped) left -= 1
    turn = step.turn
  }
  return stopped ? null : turn + left
}

const duringTurn = (c: Context, turn: number): GameState => c.f.during[Math.max(0, Math.min(turn - c.s.turn - 1, c.f.during.length - 1))] ?? c.s

/** Impedimento para entrar en un tramo en el turno `enter`, si las cosas están como en el turno `seen`.
 *  Un obstáculo tiene fecha de retirada conocida: se espera. */
function blockAt(c: Context, t: TrackDef, seen: number, enter: number): HoldReason | 'esperar' | null {
  const at = duringTurn(c, seen), block = trackBlock(c.b, at, t.id)
  if (block !== 'obstaculo') return block
  if (enter - seen < at.tracks[t.id]!.blocked) return 'esperar'
  return sectorPowered(c.b, at, t.sector) ? null : 'corriente'
}

/** Lo que impediría a este tren entrar en el tramo en el turno `enter` por culpa de otros: que tengan la vía o que no
 *  quede andén al llegar. Lo decide el mismo reparto que usa el motor, sobre la situación prevista para ese turno. */
function turnedAway(c: Context, t: TrackDef, from: Id, label: number, enter: number): 'via' | 'anden' | null {
  const since = enter > label + 1 ? label + 1 : null, key = `${t.id}>${from}@${enter}/${since}`
  const known = c.asked.get(key)
  if (known !== undefined) return known
  const at = c.f.during[enter - c.s.turn - 1] ?? c.after
  const me: TrainState = { ...c.s.trains[c.train]!, place: { kind: 'station', station: from }, route: [{ track: t.id, to: otherEnd(t, from), mode: 'para' }], since }
  const reason = departures(c.b, { ...at, trains: { ...at.trains, [c.train]: me } }, c.train).held.get(c.train)?.reason
  const answer = !reason ? null : reason === 'anden-lleno' ? 'anden' : 'via'
  c.asked.set(key, answer)
  return answer
}

/** Un tramo y si la previsión lo da por bueno de principio a fin. */
interface Step { leg: PlannedLeg; clear: boolean }

/** Primer paso posible por un tramo saliendo después de `label`.
 *  Con `foresee` solo valen pasos que la previsión da por buenos; sin él se supone que todo sigue como ahora
 *  y se anota en `risk` lo que la previsión contradice.
 *  Con `crowd`, si el andén de llegada no se libera nunca, se supone que alguien lo dejará libre. */
function traverse(c: Context, t: TrackDef, from: Id, label: number, foresee: boolean, crowd: boolean): Step | null {
  if (!classAllowed(t, c.cls)) return null
  const d = travelTime(t, c.cls)
  const first = c.s.turn + 1
  const near = c.s.turn + c.f.horizon + 1 // último turno cuyo estado de partida se conoce
  let crowded: Step | null = null // primera salida posible si no fuera por el andén
  for (let enter = label + 1; enter <= Math.max(label, c.b.scenario.turns) + 6; enter++) {
    // Los cruces de un puente los gastan rutas ya dadas, así que se saben hasta el final y no vuelven.
    const left = duringTurn(c, enter).tracks[t.id]!.crossings
    if (left !== null && left <= (c.spent.get(t.id) ?? 0)) break
    const block = blockAt(c, t, foresee ? Math.min(enter, near) : first, enter)
    if (block === 'esperar') continue
    if (block) { if (foresee && enter < near) continue; break }
    const away = turnedAway(c, t, from, label, enter)
    if (away === 'via') continue
    let risk: PlannedLeg['risk'] = null
    if (enter > first && enter <= near) {
      const later = blockAt(c, t, enter, enter)
      if (later === 'esperar') continue
      if (later === 'agua' || later === 'corriente' || later === 'compuerta') risk = later
    }
    for (let k = enter + 1; k < enter + d && k <= near && !risk; k++) risk = trackStall(c.b, duringTurn(c, k), t.id)
    const leg: PlannedLeg = { track: t.id, from, to: otherEnd(t, from), enter, arrive: enter + d - 1, wait: enter - label - 1, risk }
    const trap = foresee && risk !== null
    if (away) { if (!trap) crowded ??= { leg, clear: false }; continue }
    // Entraría en cuanto pudiera aunque fuese a quedarse dentro: no hay una salida posterior que valga.
    return trap ? null : { leg, clear: !risk }
  }
  return crowd ? crowded : null
}

interface Found { legs: PlannedLeg[]; clear: boolean }
interface Label extends Found { station: Id; at: number; key: string }
const better = (p: Label, q: Label): boolean =>
  p.at !== q.at ? p.at < q.at : p.legs.length !== q.legs.length ? p.legs.length < q.legs.length : p.key < q.key

function search(c: Context, start: number, from: Id, to: Id, foresee: boolean, avoid?: Id, crowd = !foresee): Found | null {
  const best = new Map<Id, Label>([[from, { station: from, at: start, legs: [], clear: true, key: '' }]])
  const done = new Set<Id>()
  for (;;) {
    let here: Label | null = null
    for (const l of best.values()) if (!done.has(l.station) && (!here || better(l, here))) here = l
    if (!here) return null
    if (here.station === to) return here
    done.add(here.station)
    for (const t of c.b.at.get(here.station) ?? []) {
      const next = otherEnd(t, here.station)
      if (t.id === avoid || done.has(next)) continue
      const step = traverse(c, t, here.station, here.at, foresee, crowd)
      if (!step) continue
      const label: Label = {
        station: next, at: step.leg.arrive, legs: [...here.legs, step.leg], clear: here.clear && step.clear, key: `${here.key}/${t.id}`,
      }
      const known = best.get(next)
      if (!known || better(label, known)) best.set(next, label)
    }
  }
}

/** El tren está parado dentro de una vía y no hay fecha para que siga. */
function stranded(c: Context): RoutePlan {
  const track = (c.s.trains[c.train]!.place as { track: Id }).track
  return { ok: false, failure: { reason: trackStall(c.b, duringTurn(c, c.s.turn + c.f.horizon + 1), track) ?? 'corriente', track } }
}

/** Rutas razonables hasta un destino, sin repetidas. La primera es la recomendada: la más rápida de las que llegan
 *  según la previsión o, si ninguna es segura, la más rápida a secas. Con `via`, pasando antes por esas paradas en orden:
 *  las opciones solo cambian el último trecho. `f` debe calcularse con este tren quieto (`idleOrder`). */
export function planRoutes(b: Board, s: GameState, f: Forecast, train: Id, to: Id, via: readonly Id[] = []): RoutePlan {
  const c = context(b, s, f, train)
  let from = routeOrigin(s.trains[train]!), start = c.start
  if (start === null) return stranded(c)
  const head: Found = { legs: [], clear: true }
  for (const stop of via) {
    if (stop === from) continue
    const fast = search(c, start, from, stop, false)
    const part: Found | null = fast?.clear ? fast : search(c, start, from, stop, true) ?? fast ?? search(c, start, from, stop, true, undefined, true)
    if (!part) return { ok: false, failure: explain(c, from, stop) }
    head.legs.push(...part.legs)
    head.clear &&= part.clear
    for (const l of part.legs) c.spent.set(l.track, (c.spent.get(l.track) ?? 0) + 1)
    start = part.legs.at(-1)!.arrive
    from = stop
  }
  if (from === to) return { ok: true, options: [{ kind: 'rapida', legs: head.legs, arrive: start, turns: start - s.turn, safe: head.clear, trouble: head.clear ? null : 'anden' }] }
  const options: RouteOption[] = [], tails = new Set<string>()
  const add = (kind: RouteOption['kind'], found: Found | null) => {
    const key = found?.legs.map(l => l.track).join('/')
    if (!found || tails.has(key!)) return
    tails.add(key!)
    const arrive = found.legs.at(-1)!.arrive, clear = head.clear && found.clear
    // Al llegar manda el agua que hay antes de que suba en ese turno. Más allá del horizonte no se promete nada.
    const drowned = arrive <= s.turn + f.horizon + 1 && stationFlooded(b, duringTurn(c, arrive), to)
    options.push({ kind, legs: [...head.legs, ...found.legs], arrive, turns: arrive - s.turn, safe: clear && !drowned, trouble: !clear ? 'anden' : drowned ? 'inundada' : null })
  }
  const fast = search(c, start, from, to, false)
  if (!fast?.clear) add('segura', search(c, start, from, to, true))
  add('rapida', fast)
  if (!options.length) add('rapida', search(c, start, from, to, true, undefined, true))
  if (!options.length) return { ok: false, failure: explain(c, from, to) }
  // Una alternativa de verdad: la mejor que evita algún tramo de la recomendada.
  const main = options[0]!
  let alt: Found | null = null
  for (const l of main.legs.slice(head.legs.length)) {
    const other = search(c, start, from, to, true, l.track) ?? search(c, start, from, to, false, l.track)
    if (other && (!alt || other.legs.at(-1)!.arrive < alt.legs.at(-1)!.arrive)) alt = other
  }
  if (alt && alt.legs.at(-1)!.arrive - main.arrive <= 4) add('alternativa', alt)
  return { ok: true, options: options.slice(0, 3) }
}

/** Por qué no hay camino: se busca el más corto sin impedimentos y se devuelve el primero que lo corta. */
function explain(c: Context, from: Id, to: Id): RouteFailure {
  const { b, cls } = c
  const now = duringTurn(c, c.s.turn + 1), end = duringTurn(c, b.scenario.turns)
  const blocked = (t: TrackDef, at: Id): RouteFailure | null => {
    if (!classAllowed(t, cls)) return { reason: 'clase', track: t.id }
    if (c.stuck.has(slotOf(t, at))) return { reason: 'tren-parado', track: t.id }
    const r = trackBlock(b, now, t.id) ?? (end.tracks[t.id]!.crossings === 0 ? 'aguante' : null)
    return r ? { reason: r, track: t.id } : null
  }
  // Coste: primero menos impedimentos, luego menos tiempo.
  const best = new Map<Id, { cost: number; first: RouteFailure | null }>([[from, { cost: 0, first: null }]])
  const done = new Set<Id>()
  for (;;) {
    let here: Id | null = null
    for (const [id, l] of best) if (!done.has(id) && (here === null || l.cost < best.get(here)!.cost)) here = id
    if (here === null) return { reason: 'sin-conexion' }
    const { cost: spent, first } = best.get(here)!
    if (here === to) return first ?? { reason: 'sin-conexion' }
    done.add(here)
    for (const t of b.at.get(here) ?? []) {
      const next = otherEnd(t, here), wall = blocked(t, here), cost = spent + (wall ? 1000 : 0) + t.time
      if (!best.has(next) || cost < best.get(next)!.cost) best.set(next, { cost, first: first ?? wall })
    }
  }
}

/** Los tramos de una ruta como órdenes. Parar no cuesta tiempo, así que de entrada se abren puertas en todas partes:
 *  pasar de largo es una decisión del jugador. */
export function toLegs(planned: readonly PlannedLeg[]): Leg[] {
  return planned.map(l => ({ track: l.track, to: l.to, mode: 'para' }))
}

/** Orden de no ir a ninguna parte. Con ella en cola la previsión no cuenta con la ruta que el tren trae en curso, que
 *  gastaría cruces y ocuparía vías que la ruta nueva deja libres. */
export const idleOrder = (t: TrainState): Order => ({ type: 'ruta', train: t.id, legs: [], here: t.mode })

/** Último turno en el que un tren de esa clase puede salir de una estación y llegar a un refugio, según una previsión hasta el
 *  final de la misión. Cuenta el agua, las compuertas y la corriente, no los demás trenes. Null si ni saliendo el turno
 *  siguiente a `arrive` le da tiempo. Con `until` no mira más allá de ese turno. */
export function lastWayBack(b: Board, f: Forecast, cls: TrainClass, station: Id, arrive: number, until = Infinity): number | null {
  const first = f.steps[0]?.turn ?? 1, end = f.steps.at(-1)?.turn ?? 0
  const arrives = (depart: number): boolean => {
    const at = new Map<Id, number>([[station, depart]]), done = new Set<Id>()
    for (;;) {
      let here: Id | null = null
      for (const [id, turn] of at) if (!done.has(id) && (here === null || turn < at.get(here)!)) here = id
      if (here === null) return false
      done.add(here)
      const turn = at.get(here)!, st = must(b.station, here), before = f.during[turn - first]
      if (here !== station && st.refuge && canOpenDoors(st, cls) && !stationFlooded(b, f.during[turn - 1 - first]!, here)) return true
      if (!before) continue
      for (const t of b.at.get(here) ?? []) {
        const next = otherEnd(t, here), time = travelTime(t, cls)
        if (!classAllowed(t, cls) || trackBlock(b, before, t.id) || turn + time - 1 > end) continue
        // Dentro de la vía cuenta el agua que hay al empezar cada turno.
        let clear = true
        for (let k = turn + 1; k < turn + time && clear; k++) clear = !trackStall(b, f.during[k - first]!, t.id)
        if (clear && turn + time < (at.get(next) ?? Infinity)) at.set(next, turn + time)
      }
    }
  }
  let last: number | null = null
  for (let turn = arrive + 1; turn <= Math.min(end, until) && arrives(turn); turn++) last = turn
  return last
}
