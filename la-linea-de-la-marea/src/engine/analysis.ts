// Lectura de una partida terminada: el primer suceso que pesó y una alternativa comprobada con el motor.
import type { Board } from './board.ts'
import { isField, rescued } from './orders.ts'
import { initialState } from './state.ts'
import { resolveTurn } from './turn.ts'
import type { GameEvent, GameState, Id, Order, StopMode } from './types.ts'

const HEAVY = new Set<GameEvent['type']>(['aislada', 'parado', 'refugio-lleno', 'estacion-inundada', 'via-cortada', 'corte', 'subestacion-inundada'])

/** Primer suceso con consecuencias: el primero que dejó gente fuera o un tren detenido y, si no lo hubo, el primer corte. */
export function turningPoint(s: GameState): GameEvent | null {
  return s.log.find(e => (e.type === 'aislada' || e.type === 'parado' || e.type === 'refugio-lleno') && (e.n ?? 0) > 0)
    ?? s.log.find(e => HEAVY.has(e.type)) ?? null
}

/** Reproduce una partida saltándose las órdenes que ya no valgan. */
export function replayLenient(b: Board, turns: readonly (readonly Order[])[]): { state: GameState; dropped: number } {
  let s = initialState(b), dropped = 0
  for (let i = 0; i < b.scenario.turns && s.phase === 'jugando'; i++) {
    let queue = (turns[i] ?? []).filter(o => o.type !== 'fin')
    let r = resolveTurn(b, s, queue)
    while (!r.ok) {
      const bad = new Set(r.issues.map(x => x.index))
      // Si sobran intervenciones se quita la última; las rutas no gastan y se quedan.
      const spare = bad.has(-1) ? queue.map(isField).lastIndexOf(true) : -1
      const next = queue.filter((_, k) => k !== spare && !bad.has(k))
      dropped += queue.length - next.length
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
)

/** Prueba a cambiar una sola decisión dejando igual todas las demás, y devuelve el cambio que más gente salva.
 *  El supuesto es importante: con otra compuerta el jugador habría movido los trenes de otra manera. */
export function bestAlternative(b: Board, turns: readonly (readonly Order[])[]): Alternative | null {
  const base = rescued(replayLenient(b, turns).state)
  const n = b.scenario.turns
  let best: Alternative | null = null
  const consider = (changed: (readonly Order[])[], make: (g: { gain: number; people: number; dropped: number }) => Alternative) => {
    const r = replayLenient(b, changed), people = rescued(r.state)
    const alt = make({ gain: people - base, people, dropped: r.dropped })
    if (alt.gain > 0 && (!best || alt.gain > best.gain || (alt.gain === best.gain && alt.dropped < best.dropped))) best = alt
  }
  const padded = (): Order[][] => Array.from({ length: n }, (_, i) => [...(turns[i] ?? [])])
  for (const g of b.gates) {
    if (g.closed) continue
    const at = turns.findIndex(q => q.some(o => o.type === 'compuerta' && o.gate === g.id && o.action === 'cerrar'))
    const without = padded()
    if (at >= 0) {
      without[at] = without[at]!.filter(o => !(o.type === 'compuerta' && o.gate === g.id))
      consider(without, x => ({ type: 'compuerta-sin-cerrar', gate: g.id, from: at + 1, ...x }))
    }
    for (let k = 0; k < n; k++) {
      if (k === at) continue
      const moved = without.map(q => [...q])
      moved[k]!.unshift({ type: 'compuerta', gate: g.id, action: 'cerrar' })
      consider(moved, x => at >= 0
        ? { type: 'compuerta-otro-turno', gate: g.id, from: at + 1, to: k + 1, ...x }
        : { type: 'compuerta-cerrar', gate: g.id, to: k + 1, ...x })
    }
  }
  for (const p of b.pumps) for (let k = 0; k < n; k++) {
    const more = padded()
    more[k]!.push({ type: 'bomba', pump: p.id })
    consider(more, x => ({ type: 'bomba', pump: p.id, to: k + 1, ...x }))
  }
  for (const f of b.feeders) {
    const given = turns.flatMap((q, i) => (q.some(o => o.type === 'cesion' && o.feeder === f.id) ? [i] : []))
    for (const at of [undefined, ...given]) for (let k = 0; k < n; k++) {
      if (given.includes(k)) continue
      const moved = padded()
      if (at !== undefined) moved[at] = moved[at]!.filter(o => !(o.type === 'cesion' && o.feeder === f.id))
      moved[k]!.push({ type: 'cesion', feeder: f.id })
      consider(moved, x => ({ type: 'cesion', feeder: f.id, from: at === undefined ? undefined : at + 1, to: k + 1, ...x }))
    }
  }
  const modes: readonly StopMode[] = b.stations.some(st => st.waiting.some(g => g.kind === 'prioritario')) ? ['para', 'pasa', 'prioritario'] : ['para', 'pasa']
  turns.forEach((queue, i) => queue.forEach((o, k) => {
    if (o.type !== 'ruta') return
    o.legs.forEach((leg, j) => {
      if (b.station.get(leg.to)?.refuge) return
      for (const mode of modes) if (mode !== leg.mode) {
        const changed = padded()
        changed[i]![k] = { ...o, legs: o.legs.map((l, h) => (h === j ? { ...l, mode } : l)) }
        consider(changed, x => ({ type: 'parada', train: o.train, station: leg.to, turn: i + 1, was: leg.mode, mode, ...x }))
      }
    })
  }))
  return best
}
