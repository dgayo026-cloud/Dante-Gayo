// Movimiento de trenes. Cada turno un tren avanza una unidad del tramo en el que está.
//
// Ocupación: una vía sencilla admite un tren; una doble, uno por sentido. Quien ya va por ella manda.
// Entre los que quieren entrar, pasa antes: 1) la prioridad de la misión, 2) quien lleva más tiempo esperando, 3) el ID.
// Un tren solo sale si le quedará sitio en el andén de llegada: así nunca se bloquea la vía por delante de una estación llena.
import { must, type Board } from './board.ts'
import { travelTime } from './constants.ts'
import { trackBlock, trackStall } from './network.ts'
import type { GameEvent, GameState, HoldReason, Id, Leg, TrainMove, TrainState } from './types.ts'

type Emit = (e: Omit<GameEvent, 'turn'>) => void

const slot = (b: Board, track: Id, from: Id): string => {
  const t = must(b.track, track)
  return t.double ? `${track}>${from}` : track
}

export function comparePriority(b: Board, p: TrainState, q: TrainState): number {
  const dp = must(b.train, p.id).priority - must(b.train, q.id).priority
  if (dp) return dp
  const ds = (p.since ?? Infinity) - (q.since ?? Infinity)
  if (ds) return ds < 0 ? -1 : 1
  return p.id < q.id ? -1 : 1
}

export function moveTrains(b: Board, s: GameState, turn: number, emit: Emit): TrainMove[] {
  const all = b.trains.map(d => s.trains[d.id]!)
  const moves: TrainMove[] = []
  const occupant = new Map<string, Id>()
  const taken = new Map<Id, number>() // andenes ocupados o reservados al final del turno
  const reserve = (station: Id, n: number) => taken.set(station, (taken.get(station) ?? 0) + n)

  for (const t of all) {
    if (t.place.kind === 'track') { occupant.set(slot(b, t.place.track, t.place.from), t.id); reserve(t.place.to, 1) }
  }

  // Los que quieren salir y nada se lo impide salvo, quizá, otro tren.
  const ready: TrainState[] = []
  const held = new Map<Id, { reason: HoldReason; by?: Id }>()
  for (const t of all) {
    if (t.place.kind !== 'station') continue
    const leg = t.route[0]
    if (!leg) { reserve(t.place.station, 1); continue }
    const block = trackBlock(b, s, leg.track)
    if (block) { held.set(t.id, { reason: block }); reserve(t.place.station, 1) }
    else ready.push(t)
  }
  ready.sort((p, q) => comparePriority(b, p, q))

  // Se parte de que salen todos y se va dejando en tierra a quien no cabe, hasta que el reparto cuadra.
  let leaving: TrainState[] = []
  for (;;) {
    leaving = []
    const claimed = new Map(occupant)
    const next = new Map<Id, { reason: HoldReason; by?: Id }>()
    for (const t of ready) {
      if (held.has(t.id)) continue
      const key = slot(b, t.route[0]!.track, (t.place as { station: Id }).station)
      const by = claimed.get(key)
      if (by) next.set(t.id, { reason: 'via-ocupada', by })
      else { claimed.set(key, t.id); leaving.push(t) }
    }
    const load = new Map(taken)
    for (const t of ready) {
      const at = leaving.includes(t) ? t.route[0]!.to : (t.place as { station: Id }).station
      load.set(at, (load.get(at) ?? 0) + 1)
    }
    // El último en prioridad cede el sitio en la primera estación desbordada.
    const full = [...leaving].reverse().find(t => (load.get(t.route[0]!.to) ?? 0) > must(b.station, t.route[0]!.to).berths)
    if (!full) { for (const [id, h] of next) held.set(id, h); break }
    const station = full.route[0]!.to
    const by = all.find(o => o !== full && ((o.place.kind === 'station' && o.place.station === station && !leaving.includes(o))
      || (o.place.kind === 'track' && o.place.to === station)))?.id ?? leaving.find(o => o !== full && o.route[0]!.to === station)?.id
    held.set(full.id, { reason: 'anden-lleno', by })
  }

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

  for (const t of all) {
    if (t.place.kind === 'track') {
      const stall = trackStall(b, s, t.place.track)
      if (stall) {
        t.hold = { reason: stall, track: t.place.track }
        moves.push({ train: t.id, track: t.place.track, from: t.place.from, to: t.place.to, p0: t.place.progress / t.place.total, p1: t.place.progress / t.place.total, arrived: false })
        continue
      }
      if (t.hold) { t.hold = null; emit({ type: 'reanuda', sev: 'bueno', train: t.id, track: t.place.track }) }
      t.place.progress += 1
      advance(t)
    } else if (leaving.includes(t)) {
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
      const why = held.get(t.id)!
      const track = t.route[0]!.track
      t.hold = { reason: why.reason, track, ...(why.by ? { by: why.by } : {}) }
      t.since ??= turn
      if (why.reason === 'via-ocupada' || why.reason === 'anden-lleno') t.waited += 1
      emit({ type: 'espera', sev: 'aviso', train: t.id, station: t.place.station, track, reason: why.reason, other: why.by })
    }
  }
  return moves
}
