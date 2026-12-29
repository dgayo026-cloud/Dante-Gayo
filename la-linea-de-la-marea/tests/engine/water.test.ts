import { describe, expect, it } from 'vitest'
import type { Scenario } from '../../src/engine/index.ts'
import { close, Play, scenario, shuffled, st, tk, tn, zone } from './fixtures.ts'

const basin = (parts: Partial<Scenario>): Scenario =>
  scenario({ stations: [st('A'), st('B')], tracks: [tk('ab', 'A', 'B')], trains: [tn('T', 'A')], turns: 30, ...parts })
const sum = (p: Play) => Object.values(p.state.levels).reduce((n, x) => n + x, 0)
const link = (id: string, a: string, b: string, sill = 0, rate = 9) => ({ id, a, b, sill, rate })

describe('agua', () => {
  it('en un ciclo de zonas se reparte sin crearse ni perderse, hasta igualarse', () => {
    const source = basin({
      zones: [zone('n', 12), zone('e'), zone('s'), zone('o')], links: [link('1', 'n', 'e'), link('2', 'e', 's'), link('3', 's', 'o'), link('4', 'o', 'n')],
    })
    const p = new Play(source), q = new Play(shuffled(source, 'ciclo'))
    p.pass()
    // De la zona alta salen 6 hacia cada vecina a la vez: las dos cuentas parten de la misma foto.
    expect(p.state.levels).toMatchObject({ n: 0, e: 6, s: 0, o: 6 })
    q.pass()
    for (let k = 0; k < 12; k++) {
      expect(sum(p)).toBe(12)
      expect(q.state.levels).toEqual(p.state.levels)
      p.pass()
      q.pass()
    }
    const flat = ['n', 'e', 's', 'o'].map(z => p.state.levels[z]!)
    expect(Math.max(...flat) - Math.min(...flat)).toBeLessThanOrEqual(6)
  })

  it('el agua que entra este turno no sigue hasta la zona de al lado en el mismo turno', () => {
    const p = new Play(basin({
      zones: [zone('a'), zone('b'), zone('c')], links: [link('x', 'a', 'b'), link('y', 'b', 'c')], sources: [{ id: 'f', name: 'f', zone: 'a', flow: 8, every: 1 }],
    }))
    const rows = [1, 2, 3].map(() => { const { a, b, c } = p.pass().state.levels; return [a, b, c] })
    expect(rows).toEqual([[8, 0, 0], [12, 4, 0], [16, 6, 2]])
  })

  it('una zona no reparte más agua de la que tenía, aunque tenga muchas salidas', () => {
    const source = basin({
      zones: [zone('alta', 2), ...['a', 'b', 'c', 'd'].map(id => zone(id))], links: ['a', 'b', 'c', 'd'].map(id => link(`k${id}`, 'alta', id)),
    })
    for (const s of [source, ...['1', '2', '3', '4'].map(seed => shuffled(source, seed))]) {
      const p = new Play(s)
      p.pass()
      expect(p.state.levels, 'si no llega para todos, por ID del paso').toMatchObject({ alta: 0, a: 1, b: 1, c: 0, d: 0 })
      expect(sum(p)).toBe(2)
    }
  })

  it('respeta el umbral, el caudal del paso y el punto medio', () => {
    const after = (hi: number, lo: number, sill: number, rate: number) => {
      const p = new Play(basin({ zones: [zone('a', hi), zone('b', lo)], links: [link('x', 'b', 'a', sill, rate)] }))
      p.pass()
      return [p.state.levels.a, p.state.levels.b]
    }
    expect(after(4, 0, 4, 9), 'justo en el umbral no pasa').toEqual([4, 0])
    expect(after(5, 0, 4, 9)).toEqual([3, 2])
    expect(after(9, 0, 0, 2)).toEqual([7, 2])
    expect(after(5, 4, 0, 9), 'por un nivel no se iguala').toEqual([5, 4])
  })

  it('una zona aislada solo cambia por lo que entra en ella y por las oleadas a las que está expuesta', () => {
    const p = new Play(basin({
      zones: [zone('mar', 9), zone('vecina'), zone('aparte', 2, 2), zone('cubierta', 1)], links: [link('x', 'mar', 'vecina', 0, 1)],
      sources: [{ id: 'pozo', name: 'pozo', zone: 'aparte', flow: 1, every: 3 }],
      events: [{ id: 'o', type: 'oleada', amount: 2, turn: 4, notice: 1 }, { id: 'c', type: 'caudal', source: 'pozo', flow: 0, turn: 5, notice: 1 }],
    }))
    const row = Array.from({ length: 7 }, () => p.pass().state.levels.aparte)
    // Entra 1 en el turno 3; la oleada suma 2 × 2 en el 4; el caudal pasa a cero desde el 6, que era cuando tocaba.
    expect(row).toEqual([2, 2, 3, 7, 7, 7, 7])
    expect(p.state.levels.cubierta).toBe(1)
  })

  it('la bomba achica los turnos que dice, nunca por debajo de cero, y puede volver a arrancar', () => {
    const p = new Play(basin({
      zones: [zone('z', 3)], pumps: [{ id: 'p', name: 'p', zone: 'z', rate: 2, duration: 2, uses: 2 }],
      sources: [{ id: 'f', name: 'f', zone: 'z', flow: 5, every: 4 }],
    }))
    p.turn({ type: 'bomba', pump: 'p' })
    expect([p.state.levels.z, p.state.pumps.p!.left]).toEqual([1, 1])
    p.pass()
    expect([p.state.levels.z, p.state.pumps.p!.left]).toEqual([0, 0])
    expect(p.events('bomba-off')).toHaveLength(1)
    p.pass(2)
    expect(p.state.levels.z).toBe(5)
    p.turn({ type: 'bomba', pump: 'p' })
    expect(p.state.levels.z).toBe(3)
    p.pass()
    expect(() => p.turn({ type: 'bomba', pump: 'p' })).toThrow('sin-usos')
  })

  it('varios pasos hacia la misma zona se asientan en vez de pasarse el agua sin parar', () => {
    const twice = new Play(basin({ zones: [zone('a', 6), zone('b')], links: [link('1', 'a', 'b', 0, 2), link('2', 'a', 'b', 0, 2)] }))
    twice.pass(3)
    expect(twice.state.levels).toMatchObject({ a: 3, b: 3 })
    const three = new Play(basin({ zones: [zone('a', 4), zone('b', 4), zone('c', 4), zone('n')], links: [link('1', 'a', 'n', 0, 2), link('2', 'b', 'n', 0, 2), link('3', 'c', 'n', 0, 2)] }))
    three.pass(6)
    const still = { ...three.state.levels }
    expect(three.pass().state.levels).toEqual(still)
    expect(Object.values(still).reduce((p, q) => p + q, 0)).toBe(12)
  })

  it('dos bombas en un ciclo con entrada: el nivel queda igual con cualquier orden de los datos', () => {
    const source = basin({
      zones: [zone('a', 6, 1), zone('b', 2), zone('c', 4)], links: [link('1', 'a', 'b', 1, 2), link('2', 'b', 'c', 1, 2), link('3', 'c', 'a', 1, 2)],
      sources: [{ id: 'f', name: 'f', zone: 'b', flow: 2, every: 1 }],
      pumps: [{ id: 'p', name: 'p', zone: 'a', rate: 3, duration: 4, uses: 1 }, { id: 'q', name: 'q', zone: 'c', rate: 1, duration: 9, uses: 1 }],
      gates: [{ id: 'g', name: 'g', link: '2', delay: 1, reversible: false }], events: [{ id: 'o', type: 'oleada', amount: 1, turn: 3, notice: 1 }], interventions: 3,
    })
    const run = (s: Scenario) => {
      const p = new Play(s), rows = [p.turn({ type: 'bomba', pump: 'p' }, { type: 'bomba', pump: 'q' }).state.levels]
      rows.push(p.turn(close('g')).state.levels)
      for (let k = 0; k < 10; k++) rows.push(p.turn().state.levels)
      return rows
    }
    const base = run(source)
    for (const seed of ['1', '2', '3', '4', '5']) expect(run(shuffled(source, seed))).toEqual(base)
    // Turno 1 a mano: a→b min(2, 2), c→b nada porque b ya ha recibido 2, a→c min(2, 1), fuente +2 en b, bombas −3 en a y −1 en c.
    expect(base[0]).toMatchObject({ a: 0, b: 6, c: 4 })
  })

  it('las cotas cortan justo al alcanzarse, y los avisos salen una vez', () => {
    const p = new Play(basin({
      zones: [zone('z', 1)], sources: [{ id: 'f', name: 'f', zone: 'z', flow: 1, every: 1 }],
      stations: [st('A'), st('B', { zone: 'z', cota: 3 })], tracks: [tk('ab', 'A', 'B', { zone: 'z', cota: 2 })],
    }))
    p.pass()
    expect(p.events('via-cortada')).toHaveLength(1)
    expect(p.events('estacion-inundada')).toHaveLength(0)
    p.pass()
    expect(p.events('via-cortada')).toHaveLength(0)
    expect(p.events('estacion-inundada')).toHaveLength(1)
    expect(p.state.stats.everFlooded).toEqual(['B'])
  })
})
