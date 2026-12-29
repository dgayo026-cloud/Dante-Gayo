// Movimiento de trenes. Cada turno un tren avanza una unidad del tramo en el que está.
//
// Ocupación: una vía sencilla admite un tren; una doble, uno por sentido. Quien ya va por ella manda.
// Entre los que quieren entrar, pasa antes: 1) la prioridad de la misión, 2) quien lleva más tiempo esperando, 3) el ID.
// Un tren solo sale si le quedará sitio en el andén de llegada: así nunca se bloquea la vía por delante de una estación llena.
// Uno parado en la vía por el agua o sin corriente no guarda ese sitio. Si al reanudar está ocupado, espera a la entrada.
import { must, type Board } from './board.ts'
import { travelTime } from './constants.ts'
import { trackBlock, trackStall } from './network.ts'
import { count } from './state.ts'
import type { GameEvent, GameState, HoldReason, Id, Leg, TrainMove, TrainState } from './types.ts'

type Emit = (e: Omit<GameEvent, 'turn'>) => void

const slot = (b: Board, track: Id, from: Id): string => {
  const t = must(b.track, track)
  return t.double ? `${track}>${from}` : track
}

/** Tren en una estación con un tramo por delante. */
type Waiting = TrainState & { place: { kind: 'station'; station: Id }; route: [Leg, ...Leg[]] }
/** Hueco de vía que pide. */
const slotOf = (b: Board, t: Waiting): string => slot(b, t.route[0].track, t.place.station)

export function comparePriority(b: Board, p: TrainState, q: TrainState): number {
  const dp = must(b.train, p.id).priority - must(b.train, q.id).priority
  if (dp) return dp
  const ds = (p.since ?? Infinity) - (q.since ?? Infinity)
  if (ds) return ds < 0 ? -1 : 1
  return p.id < q.id ? -1 : 1
}

/** Reparto de vías y andenes de un turno: qué trenes salen y por qué esperan los demás. No modifica nada.
 *  Con `eager`, ese tren pide salir aunque su tramo esté cortado: así se sabe si, aparte de eso, tendría paso. */
export function departures(b: Board, s: GameState, eager?: Id): { leaving: ReadonlySet<Id>; held: ReadonlyMap<Id, { reason: HoldReason; by?: Id }> } {
  const all = b.trains.map(d => s.trains[d.id]!)
  const occupant = new Map<string, Id>()
  const taken = new Map<Id, number>() // andenes ocupados o reservados al final del turno
  const reserve = (station: Id, n: number) => taken.set(station, (taken.get(station) ?? 0) + n)

  for (const t of all) {
    if (t.place.kind === 'track') { occupant.set(slot(b, t.place.track, t.place.from), t.id); if (!trackStall(b, s, t.place.track)) reserve(t.place.to, 1) }
  }

  // Los que quieren salir y nada se lo impide salvo, quizá, otro tren.
  const ready: Waiting[] = []
  const held = new Map<Id, { reason: HoldReason; by?: Id }>()
  for (const t of all) {
    if (t.place.kind !== 'station') continue
    const leg = t.route[0]
    if (!leg) { reserve(t.place.station, 1); continue }
    const block = t.id === eager ? null : trackBlock(b, s, leg.track)
    if (block) { held.set(t.id, { reason: block }); reserve(t.place.station, 1) }
    else ready.push(t as Waiting)
  }
  ready.sort((p, q) => comparePriority(b, p, q))

  const goal = (t: Waiting): Id => t.route[0].to
  /** Tren que tiene la vía que pide `t`: uno que ya va por ella o uno de los que salen. */
  const rival = (t: Waiting, gone: readonly Waiting[]): Id | undefined =>
    occupant.get(slotOf(b, t)) ?? gone.find(o => slotOf(b, o) === slotOf(b, t))?.id
  /** Los cruces que le quedan al puente los gastan otros que salen a la vez, uno por sentido. */
  const worn = (t: Waiting, gone: readonly Waiting[]): boolean => {
    const { track } = t.route[0], left = s.tracks[track]!.crossings
    return left !== null && gone.filter(o => o.route[0].track === track).length >= left
  }
  const fits = (t: Waiting, gone: readonly Waiting[]): boolean => {
    let n = taken.get(goal(t)) ?? 0
    for (const o of ready) if ((gone.includes(o) ? goal(o) : o.place.station) === goal(t)) n++
    return n <= must(b.station, goal(t)).berths
  }

  // Se parte de que salen todos y se va dejando en tierra a quien no cabe, hasta que el reparto cuadra.
  let leaving: Waiting[] = []
  const grounded = new Set<Id>()
  for (;;) {
    leaving = []
    for (const t of ready) if (!grounded.has(t.id) && !rival(t, leaving) && !worn(t, leaving)) leaving.push(t)
    // El último en prioridad cede el sitio en la primera estación desbordada.
    const full = [...leaving].reverse().find(t => !fits(t, leaving))
    if (!full) break
    grounded.add(full.id)
  }

  // Dejar en tierra a uno puede haber soltado la vía o el andén que otro necesitaba, y dos trenes que solo caben si se
  // cambian el sitio se quedarían así para siempre. Por eso se repasa a los que quedan: sale quien ya quepa, junto con
  // los que tengan que salir a la vez para hacerle hueco.
  const together = (add: Waiting[]): Waiting[] | null => {
    const gone = [...leaving, ...add], full = add.find(t => !fits(t, gone))
    if (!full) return add
    for (const o of ready) {
      if (o.place.station !== goal(full) || gone.includes(o) || rival(o, gone) || worn(o, gone)) continue
      const all = together([...add, o])
      if (all) return all
    }
    return null
  }
  for (let again = true; again;) {
    again = false
    for (const t of ready) {
      if (leaving.includes(t) || rival(t, leaving) || worn(t, leaving)) continue
      const add = together([t])
      if (add) { leaving.push(...add); again = true }
    }
  }

  const out = new Set(leaving.map(t => t.id))
  for (const t of ready) {
    if (out.has(t.id)) continue
    const by = rival(t, leaving)
    if (by) held.set(t.id, { reason: 'via-ocupada', by })
    else if (worn(t, leaving)) held.set(t.id, { reason: 'aguante' })
    else {
      const there = all.find(o => (o.place.kind === 'track' ? o.place.to === goal(t) && !trackStall(b, s, o.place.track) : o.place.station === goal(t) && !out.has(o.id)))
      held.set(t.id, { reason: 'anden-lleno', by: (there ?? leaving.find(o => goal(o) === goal(t)))?.id })
    }
  }
  // Al reanudarse uno que estaba parado puede haber más trenes de camino que andenes. Entran por prioridad los que quepan,
  // contando con el sitio que dejan los que salen ahora mismo; los demás esperan a la entrada.
  const entering = all.filter(t => t.place.kind === 'track' && t.place.progress + 1 >= t.place.total && !trackStall(b, s, t.place.track)).sort((p, q) => comparePriority(b, p, q))
  const inside = new Map<Id, Id[]>()
  for (const o of all) if (o.place.kind === 'station' && !out.has(o.id)) inside.set(o.place.station, [...(inside.get(o.place.station) ?? []), o.id])
  for (const t of entering) {
    const to = (t.place as { to: Id }).to, there = inside.get(to) ?? []
    if (there.length >= must(b.station, to).berths) held.set(t.id, { reason: 'anden-lleno', by: there[0]! })
    else inside.set(to, [...there, t.id])
  }
  return { leaving: out, held }
}

export function moveTrains(b: Board, s: GameState, turn: number, emit: Emit): TrainMove[] {
  const { leaving, held } = departures(b, s)
  const moves: TrainMove[] = []
  const advance = (t: TrainState) => {
    if (t.place.kind !== 'track') return
    const { track, from, to, total } = t.place
    const p0 = (t.place.progress - 1) / total
    const arrived = t.place.progress >= total
    moves.push({ train: t.id, track, from, to, p0, p1: t.place.progress / total, arrived })
    if (arrived) {
      t.place = { kind: 'station', station: to }
      emit({ type: 'llegada', sev: 'info', train: t.id, station: to, track })
    }
  }

  for (const { id } of b.trains) {
    const t = s.trains[id]!
    if (t.place.kind === 'track') {
      const stall = trackStall(b, s, t.place.track), full = held.get(id)
      if (stall || full) {
        // Una cesión de este turno puede dejarlo sin corriente antes de moverse: eso también hay que contarlo.
        if (stall && t.hold?.reason !== stall) emit({ type: 'parado', sev: 'grave', train: t.id, track: t.place.track, reason: stall, n: count(t.onboard) })
        if (full) emit({ type: 'espera', sev: 'aviso', train: t.id, station: t.place.to, track: t.place.track, reason: full.reason, other: full.by })
        t.hold = { track: t.place.track, ...(full ?? { reason: stall! }) }
        moves.push({ train: t.id, track: t.place.track, from: t.place.from, to: t.place.to, p0: t.place.progress / t.place.total, p1: t.place.progress / t.place.total, arrived: false })
        continue
      }
      if (t.hold) { t.hold = null; emit({ type: 'reanuda', sev: 'bueno', train: t.id, track: t.place.track }) }
      t.place.progress += 1
      advance(t)
    } else if (leaving.has(id)) {
      const leg = t.route.shift() as Leg
      const def = must(b.track, leg.track), from = t.place.station
      t.hold = null
      t.since = null
      t.mode = leg.mode
      t.place = { kind: 'track', track: leg.track, from, to: leg.to, progress: 1, total: travelTime(def, must(b.train, t.id).cls) }
      const wear = s.tracks[leg.track]!
      if (wear.crossings !== null) {
        wear.crossings -= 1
        if (wear.crossings === 0) emit({ type: 'puente-agotado', sev: 'aviso', track: leg.track, train: t.id })
      }
      emit({ type: 'salida', sev: 'info', train: t.id, station: from, to: leg.to, track: leg.track })
      advance(t)
    } else if (t.route.length) {
      const why = held.get(id)!
      const track = t.route[0]!.track
      t.hold = { reason: why.reason, track, ...(why.by ? { by: why.by } : {}) }
      t.since ??= turn
      if (why.reason === 'via-ocupada' || why.reason === 'anden-lleno') t.waited += 1
      emit({ type: 'espera', sev: 'aviso', train: t.id, station: t.place.station, track, reason: why.reason, other: why.by })
    }
  }
  return moves
}
