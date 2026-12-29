// Lectura de una partida terminada: el primer suceso que pesó y una alternativa comprobada con el motor.
import type { Board } from './board.ts'
import { isField, rescued } from './orders.ts'
import { initialState } from './state.ts'
import { resolveTurn } from './turn.ts'
import type { GameEvent, GameState, Order } from './types.ts'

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
)

/** Prueba cambios de una sola orden de campo dejando igual todas las demás, y devuelve el que más gente salva.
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
  return best
}
