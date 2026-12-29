// Partidas pseudoaleatorias: órdenes cualesquiera, comprobando en cada turno lo que nunca puede dejar de ser cierto.
import { describe, expect, it } from 'vitest'
import {
  announced, compile, fingerprint, forecast, initialState, replay, resolveTurn, Rng,
  type Board, type GameState, type Order, type Scenario,
} from '../../src/engine/index.ts'
import { salinas } from '../../src/scenarios/salinas.ts'
import { checkInvariants, close, deepFreeze, Play, randomQueue, refuge, scenario, shuffled, st, tk, tn, VARIED, zone } from './fixtures.ts'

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

// Los escenarios de arriba casi nunca hacen coincidir dos cosas del mismo tipo en un turno. Aquí coinciden todas.
it('lo que pasa a la vez se anota siempre en el mismo orden, se den como se den los datos', () => {
  const two = ['1', '2', '3'], zones = two.map(k => zone(`z${k}`, 3, 1))
  const source = scenario({
    turns: 6, interventions: 12, zones,
    links: two.map(k => ({ id: `k${k}`, a: `z${k}`, b: 'seca', sill: 9, rate: 1 })), sources: two.map(k => ({ id: `f${k}`, name: k, zone: `z${k}`, flow: 1, every: 1 })),
    sectors: two.flatMap(k => [{ id: `s${k}`, name: k, powered: true, substation: { zone: `z${k}`, cota: 6 } }, { id: `t${k}`, name: k, powered: false }]),
    feeders: two.map(k => ({ id: `c${k}`, name: k, from: `s${k}`, to: `t${k}`, duration: 2 })), pumps: two.map(k => ({ id: `p${k}`, name: k, zone: `z${k}`, rate: 1, duration: 2, uses: 1 })),
    stations: [...two.flatMap(k => [st(`A${k}`, { zone: `z${k}`, cota: 6, waiting: [{ n: 5 }] }), st(`B${k}`)]), refuge('R', 99)], tracks: two.map(k => tk(`v${k}`, `A${k}`, `B${k}`, { zone: `z${k}`, cota: 5 })),
    gates: two.map(k => ({ id: `g${k}`, name: k, track: `v${k}`, delay: 1, reversible: true })), trains: two.map(k => tn(`T${k}`, `A${k}`)),
    events: two.flatMap(k => [
      { id: `o${k}`, type: 'oleada' as const, amount: 1, turn: 3, notice: 1, chance: 70 }, { id: `n${k}`, type: 'personas' as const, station: `A${k}`, n: 3, turn: 2, notice: 1 },
      { id: `x${k}`, type: 'corte' as const, sector: `s${k}`, turn: 4, notice: 1 }, { id: `q${k}`, type: 'caudal' as const, source: `f${k}`, flow: 2, turn: 2, notice: 1 },
    ]),
  })
  const run = (s: Scenario) => {
    const p = new Play(s)
    p.turn(...two.flatMap((k): Order[] => [close(`g${k}`), { type: 'bomba', pump: `p${k}` }, { type: 'cesion', feeder: `c${k}` }]))
    return p.pass(5).state
  }
  const base = run(source)
  for (const type of ['compuerta-cerrada', 'bomba-off', 'cesion-off', 'corte', 'caudal', 'personas', 'agua-sube', 'via-cortada', 'estacion-inundada', 'subestacion-inundada', 'aislada']) {
    expect(base.log.filter(e => e.type === type).length, type).toBeGreaterThanOrEqual(3)
  }
  for (let k = 0; k < 8; k++) expect(run(shuffled(source, `gemelos-${k}`))).toEqual(base)
})

const EXPECTED: Record<string, string[]> = {
  salinas: ['espera', 'aislada', 'via-cortada', 'sube', 'baja', 'caudal'],
  anillo: ['compuerta-orden', 'compuerta-abierta', 'bomba-off', 'agua-baja', 'parado', 'reanuda', 'oleada', 'falsa-alarma', 'reconectada', 'sin-puertas'],
  cesiones: ['cesion-aviso', 'cesion-off', 'corte', 'restablece', 'parado', 'reanuda', 'refugio-lleno', 'transbordo', 'subestacion-inundada'],
  cruces: ['espera', 'transbordo', 'refugio-lleno', 'personas'],
  puentes: ['puente-agotado', 'obstaculo', 'obstaculo-fin', 'falsa-alarma', 'compuerta-abierta', 'via-cortada'],
}
