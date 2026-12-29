// Lectura de una partida terminada: el primer suceso que pesó y una alternativa comprobada con el motor.
import type { Board } from './board.ts'
import { isField, rescued, routeOrigin } from './orders.ts'
import { count, initialState } from './state.ts'
import { resolveTurn } from './turn.ts'
import type { GameEvent, GameState, Id, Order, StopMode } from './types.ts'

const HEAVY = new Set<GameEvent['type']>(['aislada', 'atrapado', 'parado', 'refugio-lleno', 'estacion-inundada', 'via-cortada', 'corte', 'subestacion-inundada'])

/** Primer suceso con consecuencias importantes: el que dejó a más gente que al final sigue en ese andén o en ese tren y, si hay
 *  empate, el primero. Si todos acabaron saliendo, el primero que detuvo algo; y si no lo hubo, el primer corte. */
export function turningPoint(s: GameState): GameEvent | null {
  let worst: GameEvent | null = null, most = 0
  const stops = s.log.filter(e => (e.type === 'aislada' || e.type === 'atrapado' || e.type === 'parado' || e.type === 'refugio-lleno') && (e.n ?? 0) > 0)
  for (const e of stops) {
    const n = Math.min(e.n!, count(e.type === 'aislada' ? s.waiting[e.station!] ?? [] : s.trains[e.train!]?.onboard ?? []))
    if (n > most) { most = n; worst = e }
  }
  return worst ?? stops[0] ?? s.log.find(e => HEAVY.has(e.type)) ?? null
}

/** Reproduce una partida saltándose las órdenes que ya no valgan. Con `close` también cierra el servicio cuando lo cerró
 *  el jugador, si para entonces el objetivo está cumplido. */
export function replayLenient(b: Board, turns: readonly (readonly Order[])[], close = false): { state: GameState; dropped: number } {
  let s = initialState(b), dropped = 0
  for (let i = 0; i < b.scenario.turns && s.phase === 'jugando'; i++) {
    let queue = (turns[i] ?? []).filter(o => close || o.type !== 'fin')
    let r = resolveTurn(b, s, queue)
    while (!r.ok) {
      const bad = new Set(r.issues.map(x => x.index))
      // Si sobran intervenciones se quita la última; las rutas no gastan y se quedan.
      const spare = bad.has(-1) ? queue.map(isField).lastIndexOf(true) : -1
      const next = queue.filter((_, k) => k !== spare && !bad.has(k))
      dropped += queue.filter(o => o.type !== 'fin').length - next.filter(o => o.type !== 'fin').length
      queue = next
      r = resolveTurn(b, s, queue)
    }
    s = r.state
  }
  return { state: s, dropped }
}

export type Alternative = { gain: number; people: number; dropped: number } & (
  | { type: 'compuerta-otro-turno'; gate: string; from: number; to: number }
  | { type: 'compuerta-sin-cerrar'; gate: string; from: number }
  | { type: 'compuerta-cerrar'; gate: string; to: number }
  | { type: 'bomba'; pump: string; to: number }
  | { type: 'cesion'; feeder: Id; from?: number; to: number }
  | { type: 'parada'; train: Id; station: Id; turn: number; was: StopMode; mode: StopMode }
  | { type: 'salida-despues'; train: Id; station: Id; turn: number }
  | { type: 'sin-cerrar'; turn: number }
)

type Gain = { gain: number; people: number; dropped: number }
/** Una partida con una sola decisión cambiada, y cómo contarla. */
type Variant = [turns: (readonly Order[])[], make: (g: Gain) => Alternative]

function* variants(b: Board, turns: readonly (readonly Order[])[]): Generator<Variant> {
  const n = b.scenario.turns
  const padded = (): Order[][] => Array.from({ length: n }, (_, i) => [...(turns[i] ?? [])])
  const ended = turns.findIndex(q => q.some(o => o.type === 'fin'))
  if (ended >= 0) yield [turns.map(q => q.filter(o => o.type !== 'fin')), x => ({ type: 'sin-cerrar', turn: ended + 1, ...x })]
  for (const g of b.gates) {
    if (g.closed) continue
    const at = turns.findIndex(q => q.some(o => o.type === 'compuerta' && o.gate === g.id && o.action === 'cerrar'))
    const without = padded()
    if (at >= 0) {
      without[at] = without[at]!.filter(o => !(o.type === 'compuerta' && o.gate === g.id))
      yield [without, x => ({ type: 'compuerta-sin-cerrar', gate: g.id, from: at + 1, ...x })]
    }
    for (let k = 0; k < n; k++) {
      if (k === at) continue
      const moved = without.map(q => [...q])
      moved[k]!.unshift({ type: 'compuerta', gate: g.id, action: 'cerrar' })
      yield [moved, x => at >= 0
        ? { type: 'compuerta-otro-turno', gate: g.id, from: at + 1, to: k + 1, ...x }
        : { type: 'compuerta-cerrar', gate: g.id, to: k + 1, ...x }]
    }
  }
  for (const p of b.pumps) for (let k = 0; k < n; k++) {
    const more = padded()
    more[k]!.push({ type: 'bomba', pump: p.id })
    yield [more, x => ({ type: 'bomba', pump: p.id, to: k + 1, ...x })]
  }
  for (const f of b.feeders) {
    const given = turns.flatMap((q, i) => (q.some(o => o.type === 'cesion' && o.feeder === f.id) ? [i] : []))
    for (const at of [undefined, ...given]) for (let k = 0; k < n; k++) {
      if (given.includes(k)) continue
      const moved = padded()
      if (at !== undefined) moved[at] = moved[at]!.filter(o => !(o.type === 'cesion' && o.feeder === f.id))
      moved[k]!.push({ type: 'cesion', feeder: f.id })
      yield [moved, x => ({ type: 'cesion', feeder: f.id, from: at === undefined ? undefined : at + 1, to: k + 1, ...x })]
    }
  }
  const priority = b.stations.some(st => st.waiting.some(g => g.kind === 'prioritario'))
  // Dónde estaba cada tren al dar cada orden: la parada que hacía y si podía haber salido un turno después.
  const states = replayStates(b, turns)
  for (const [i, queue] of turns.entries()) for (const [k, o] of queue.entries()) {
    const t = o.type === 'ruta' ? states[i]?.trains[o.train] : undefined
    if (o.type !== 'ruta' || !t) continue
    const swap = (next: Order) => { const all = padded(); all[i]![k] = next; return all }
    const stops: [station: Id, was: StopMode, make: (m: StopMode) => Order][] = [
      [routeOrigin(t), o.here, here => ({ ...o, here })],
      ...o.legs.map((leg, j): [Id, StopMode, (m: StopMode) => Order] => [leg.to, leg.mode, mode => ({ ...o, legs: o.legs.map((l, h) => (h === j ? { ...l, mode } : l)) })]),
    ]
    for (const [station, was, make] of stops) {
      const st = b.station.get(station)
      if (!st) continue
      const modes: StopMode[] = st.refuge ? ['para'] : ['para', 'pasa', ...(priority ? ['prioritario' as const] : []), ...(st.transfer ? ['deja' as const] : [])]
      for (const mode of modes) if (mode !== was) yield [swap(make(mode)), x => ({ type: 'parada', train: o.train, station, turn: i + 1, was, mode, ...x })]
    }
    if (o.legs.length && t.place.kind === 'station' && i + 1 < n && !turns[i + 1]?.some(x => x.type === 'ruta' && x.train === o.train)) {
      const later = swap({ ...o, legs: [], here: 'para' }), { station } = t.place
      later[i + 1]!.push(o)
      yield [later, x => ({ type: 'salida-despues', train: o.train, station, turn: i + 1, ...x })]
    }
  }
}

/** Prueba a cambiar una sola decisión dejando igual todas las demás, y acaba con el cambio que más gente salva.
 *  El supuesto es importante: con otra compuerta el jugador habría movido los trenes de otra manera.
 *  Cede después de cada intento, para que la pantalla lo pueda hacer a ratos: en un mapa enorme son miles de partidas. */
export function* searchAlternative(b: Board, turns: readonly (readonly Order[])[]): Generator<undefined, Alternative | null> {
  const base = rescued(replayLenient(b, turns, true).state)
  let best: Alternative | null = null
  for (const [changed, make] of variants(b, turns)) {
    const r = replayLenient(b, changed, true), people = rescued(r.state), gain = people - base
    if (gain > 0 && (!best || gain > best.gain || (gain === best.gain && r.dropped < best.dropped))) best = make({ gain, people, dropped: r.dropped })
    yield
  }
  return best
}
/** La búsqueda entera de una vez. */
export function bestAlternative(b: Board, turns: readonly (readonly Order[])[]): Alternative | null {
  const search = searchAlternative(b, turns)
  for (;;) { const x = search.next(); if (x.done) return x.value }
}

/** Estado al empezar cada turno de una partida tal como se jugó. */
function replayStates(b: Board, turns: readonly (readonly Order[])[]): GameState[] {
  const out = [initialState(b)]
  for (const queue of turns) {
    const r = resolveTurn(b, out.at(-1)!, queue)
    if (!r.ok) break
    out.push(r.state)
  }
  return out
}
