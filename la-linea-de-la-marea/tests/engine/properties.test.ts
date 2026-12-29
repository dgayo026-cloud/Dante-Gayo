// Partidas pseudoaleatorias: órdenes cualesquiera, comprobando en cada turno lo que nunca puede dejar de ser cierto.
import { describe, expect, it } from 'vitest'
import {
  announced, compile, fingerprint, forecast, initialState, replay, resolveTurn, Rng,
  type Board, type GameState, type Order, type Scenario,
} from '../../src/engine/index.ts'
import { salinas } from '../../src/scenarios/salinas.ts'
import { checkInvariants, deepFreeze, randomQueue, shuffled, VARIED } from './fixtures.ts'

const GAMES = 50
const ALL: readonly Scenario[] = [salinas, ...VARIED]

function play(b: Board, seed: string, each: (before: GameState, queue: Order[], after: GameState) => void = () => {}): { states: GameState[]; orders: Order[][] } {
  const rng = new Rng(seed), states = [initialState(b)], orders: Order[][] = []
  for (let s = states[0]!; s.phase === 'jugando'; s = states.at(-1)!) {
    const queue = randomQueue(b, s, rng), r = resolveTurn(b, s, queue)
    if (!r.ok) throw new Error(`${seed}, turno ${s.turn + 1}: ${JSON.stringify(r.issues)}`)
    each(s, queue, r.state)
    states.push(r.state)
    orders.push(queue)
  }
  return { states, orders }
}

describe.each(ALL.map(s => [s.id, s] as const))('partidas al azar en %s', (id, source) => {
  // Cada partida con su semilla: si no, los sucesos con probabilidad saldrían siempre igual.
  const board = (seed: string) => compile({ ...source, seed })

  it('conserva las reglas en cada turno y se repite igual', () => {
    const seen = new Set<string>()
    for (let k = 0; k < GAMES; k++) {
      const b = board(`${id}-${k}`), { states, orders } = play(b, `${id}-${k}`)
      for (const s of states) { checkInvariants(b, s); for (const e of s.log) seen.add(e.type) }
      const again = replay(b, initialState(b), orders)
      expect(again.ok).toBe(true)
      expect(again.states.map(fingerprint)).toEqual(states.map(fingerprint))
      expect(again.states.at(-1)).toEqual(states.at(-1))
    }
    // Si las partidas no llegan a las situaciones difíciles, lo anterior no demuestra nada.
    for (const type of EXPECTED[id]!) expect(seen, `ninguna partida pasó por «${type}»`).toContain(type)
  })

  it('el orden de los datos del escenario no cambia nada', () => {
    for (let k = 0; k < 12; k++) {
      const b = board(`${id}-orden-${k}`), { states, orders } = play(b, `${id}-orden-${k}`)
      const mixed = compile(shuffled(b.scenario, `baraja-${k}`)), other = replay(mixed, initialState(mixed), orders)
      expect(other.ok).toBe(true)
      expect(other.states.map(fingerprint)).toEqual(states.map(fingerprint))
      expect(other.states).toEqual(states)
    }
  })

  it('ni resolver ni prever modifican el estado de partida', () => {
    const b = board(`${id}-hielo`)
    play(b, `${id}-hielo`, (s, queue) => {
      deepFreeze(s)
      deepFreeze(queue)
      resolveTurn(b, s, queue)
      forecast(b, s, queue)
    })
  })

  it('la previsión del próximo turno se cumple cuando todo está anunciado', () => {
    let checked = 0
    for (let k = 0; k < 15; k++) { const b = board(`${id}-prevista-${k}`); play(b, `${id}-prevista-${k}`, (s, queue, after) => {
      const known = announced(b, s).filter(e => (e.chance ?? 100) >= 100)
      if (b.events.some(e => e.turn === s.turn + 1 && !known.includes(e))) return
      const f = forecast(b, s, queue)
      expect(f.issues).toEqual([])
      expect(fingerprint(f.steps[0]!.state)).toBe(fingerprint(after))
      expect(f.steps[0]!.events).toEqual(after.log.slice(s.log.length))
      checked++
    }) }
    expect(checked).toBeGreaterThan(100)
  })
})

const EXPECTED: Record<string, string[]> = {
  salinas: ['espera', 'aislada', 'via-cortada', 'sube', 'baja', 'caudal'],
  anillo: ['compuerta-orden', 'compuerta-abierta', 'bomba-off', 'agua-baja', 'parado', 'reanuda', 'oleada', 'falsa-alarma', 'reconectada', 'sin-puertas'],
  cesiones: ['cesion-aviso', 'cesion-off', 'corte', 'restablece', 'parado', 'reanuda', 'refugio-lleno', 'transbordo', 'subestacion-inundada'],
  cruces: ['espera', 'transbordo', 'refugio-lleno', 'personas'],
  puentes: ['puente-agotado', 'obstaculo', 'obstaculo-fin', 'falsa-alarma', 'compuerta-abierta', 'via-cortada'],
}
