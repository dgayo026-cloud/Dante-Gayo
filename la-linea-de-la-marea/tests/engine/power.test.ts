import { describe, expect, it } from 'vitest'
import { forecast, sectorPowered, trainStatus, validateOrders, type Order, type Scenario } from '../../src/engine/index.ts'
import { Play, refuge, route, scenario, st, tk, tn, zone } from './fixtures.ts'

const cede = (feeder: string): Order => ({ type: 'cesion', feeder })
const sector = (id: string, powered = true) => ({ id, name: id, powered })
const long = (parts: Partial<Scenario> = {}): Scenario => scenario({
  sectors: [sector('x'), sector('y', false)], stations: [st('A'), refuge('R', 100), st('fuera', { waiting: [{ n: 1 }] })], tracks: [tk('ar', 'A', 'R', { time: 4, sector: 'x' })],
  trains: [tn('T', 'A', { onboard: [{ n: 31 }, { n: 4, kind: 'prioritario' }] }), tn('U', 'R', { priority: 0 })], turns: 20, ...parts,
})

describe('trenes sin corriente', () => {
  it('uno que se queda parado a mitad de tramo conserva carga, avance y vía, y sigue desde donde estaba', () => {
    const p = new Play(long({ events: [{ id: 'c', type: 'corte', sector: 'x', turn: 2, notice: 0 }, { id: 'r', type: 'restablece', sector: 'x', turn: 5, notice: 0 }] }))
    p.turn('T R')
    p.pass()
    expect(p.events('parado')).toMatchObject([{ train: 'T', reason: 'corriente', n: 35 }])
    expect(trainStatus(p.b, p.state, 'T')).toEqual({ kind: 'varado', reason: 'corriente' })
    const kept = structuredClone(p.train('T').onboard)
    for (let k = 0; k < 3; k++) {
      p.pass()
      expect(p.where('T')).toBe('ar>R@2/4')
      expect(p.train('T').onboard).toEqual(kept)
      expect(p.events('parado'), 'se avisa una vez').toHaveLength(0)
    }
    p.pass()
    expect(p.events('reanuda')).toMatchObject([{ train: 'T' }])
    expect(p.where('T')).toBe('ar>R@3/4')
    p.pass()
    expect(p.where('T')).toBe('R')
    expect(p.sheltered('R')).toBe(35)
  })

  it('otro tren respeta la vía ocupada por el que está parado', () => {
    const p = new Play(long({ events: [{ id: 'c', type: 'corte', sector: 'x', turn: 1, notice: 0 }, { id: 'r', type: 'restablece', sector: 'x', turn: 3, notice: 0 }] }))
    p.turn('T R')
    p.turn('U A')
    expect(p.train('U').hold, 'mientras no hay corriente, ese es el motivo').toMatchObject({ reason: 'corriente' })
    p.pass(2)
    expect(p.train('U').hold).toMatchObject({ reason: 'via-ocupada', by: 'T' })
    while (p.where('T') !== 'R') p.pass()
    p.pass()
    expect(p.where('U')).toBe('ar>A@1/4')
  })

  it('el agua lo deja varado igual, con la gente a bordo contada aparte, y lo suelta al bajar', () => {
    const p = new Play(long({
      zones: [zone('z', 0, 3)], tracks: [tk('ar', 'A', 'R', { time: 4, zone: 'z', cota: 2 })], pumps: [{ id: 'b', name: 'b', zone: 'z', rate: 1, duration: 2, uses: 1 }],
      events: [{ id: 'o', type: 'oleada', amount: 1, turn: 2, notice: 0 }],
    }))
    p.turn('T R')
    p.pass()
    expect(p.events('parado')).toMatchObject([{ reason: 'agua', n: 35 }])
    p.pass()
    expect(p.where('T')).toBe('ar>R@2/4')
    p.turn({ type: 'bomba', pump: 'b' })
    p.pass()
    expect(p.state.levels.z).toBe(1)
    p.pass(2)
    expect(p.sheltered('R')).toBe(35)
  })

  // Fallo corregido: la orden borraba el motivo del parón y el suceso «reanuda» no salía nunca.
  it('dar una orden nueva a un tren parado no se come el aviso de que vuelve a moverse', () => {
    const p = new Play(long({ events: [{ id: 'c', type: 'corte', sector: 'x', turn: 1, notice: 0 }, { id: 'r', type: 'restablece', sector: 'x', turn: 2, notice: 0 }] }))
    p.turn('T R')
    p.pass()
    p.turn(route(p.b, p.state, 'T', ['A']))
    expect(p.events('reanuda')).toHaveLength(1)
    expect(p.where('T')).toBe('ar>R@2/4')
  })
})

describe('cesiones', () => {
  const two = (parts: Partial<Scenario> = {}): Scenario => long({
    tracks: [tk('ar', 'A', 'R', { time: 4, sector: 'y' }), tk('otra', 'A', 'R', { sector: 'x' })],
    feeders: [{ id: 'xy', name: 'xy', from: 'x', to: 'y', duration: 3 }], ...parts,
  })

  it('enciende un sector y apaga el otro los turnos que dice, y avisa uno antes', () => {
    const p = new Play(two())
    const lit = () => [sectorPowered(p.b, p.state, 'x'), sectorPowered(p.b, p.state, 'y')]
    expect(lit()).toEqual([true, false])
    p.turn(cede('xy'), { type: 'ruta', train: 'T', here: 'para', legs: [{ track: 'ar', to: 'R', mode: 'para' }] }, { type: 'ruta', train: 'U', here: 'para', legs: [{ track: 'otra', to: 'A', mode: 'para' }] })
    expect(p.where('T'), 'vale para salir el mismo turno').toBe('ar>R@1/4')
    expect(p.train('U').hold).toMatchObject({ reason: 'corriente' })
    expect(lit()).toEqual([false, true])
    p.pass()
    expect(p.events('cesion-aviso')).toHaveLength(1)
    p.pass()
    expect(p.events('cesion-off')).toHaveLength(1)
    expect(p.events('parado')).toMatchObject([{ train: 'T', reason: 'corriente' }])
    expect(p.where('T'), 'tres turnos justos de avance').toBe('ar>R@3/4')
    expect(lit()).toEqual([true, false])
    p.pass()
    expect(p.where('U')).toBe('A')
    p.turn(cede('xy'))
    expect(p.where('T')).toBe('R')
  })

  it('se rechaza si el que cede no tiene, si ya hay otra en marcha o si se cruzan', () => {
    const p = new Play(two({
      sectors: [sector('x'), sector('y', false), sector('z')], interventions: 3,
      feeders: [{ id: 'xy', name: 'xy', from: 'x', to: 'y', duration: 3 }, { id: 'yz', name: 'yz', from: 'y', to: 'z', duration: 3 }, { id: 'zx', name: 'zx', from: 'z', to: 'x', duration: 3 }],
    }))
    const codes = (...q: Order[]) => validateOrders(p.b, p.state, q).map(i => i.code)
    expect(codes(cede('yz'))).toEqual(['sin-corriente'])
    expect(codes(cede('xy'), cede('zx'))).toEqual(['cesion-cruzada'])
    expect(codes(cede('zx'), cede('xy'))).toEqual(['cesion-cruzada'])
    p.turn(cede('xy'))
    expect(codes(cede('xy'))).toEqual(['ya-activa'])
    expect(codes(cede('zx'))).toEqual(['cesion-cruzada'])
  })

  it('si se inunda la subestación que cede, los dos se quedan a oscuras', () => {
    const p = new Play(two({
      zones: [zone('z', 1)], sources: [{ id: 'f', name: 'f', zone: 'z', flow: 1, every: 1 }], sectors: [{ ...sector('x'), substation: { zone: 'z', cota: 3 } }, sector('y', false)],
    }))
    p.turn(cede('xy'))
    p.pass()
    expect(p.events('subestacion-inundada')).toMatchObject([{ sector: 'x' }])
    expect([sectorPowered(p.b, p.state, 'x'), sectorPowered(p.b, p.state, 'y')]).toEqual([false, false])
  })

  it('una bomba sin corriente no achica ni gasta autonomía', () => {
    const p = new Play(two({
      zones: [zone('z', 9)], pumps: [{ id: 'p', name: 'p', zone: 'z', rate: 1, duration: 3, uses: 1, sector: 'x' }],
    }))
    p.turn({ type: 'bomba', pump: 'p' })
    p.turn(cede('xy'))
    expect([p.state.levels.z, p.state.pumps.p!.left]).toEqual([8, 2])
    p.pass(2)
    expect([p.state.levels.z, p.state.pumps.p!.left]).toEqual([8, 2])
    p.pass(2)
    expect([p.state.levels.z, p.state.pumps.p!.left]).toEqual([6, 0])
  })

  it('la previsión señala el turno en el que un sector se queda a oscuras', () => {
    const p = new Play(two())
    expect(forecast(p.b, p.state, [cede('xy')]).darkAt).toEqual({ y: 3 })
    const cut = new Play(long({ events: [{ id: 'c', type: 'corte', sector: 'x', turn: 2, notice: 2 }] }))
    expect(forecast(cut.b, cut.state, []).darkAt).toEqual({ x: 2 })
  })
})

describe('cesiones y bombas en la misma cola', () => {
  const net = (powered: boolean): Scenario => scenario({
    sectors: [sector('x'), sector('y', powered)], zones: [zone('baja', 3)], stations: [st('A'), st('B')], tracks: [tk('ab', 'A', 'B')],
    pumps: [{ id: 'p', name: 'p', zone: 'baja', rate: 1, duration: 2, uses: 1, sector: 'y' }],
    feeders: [{ id: 'xy', name: 'xy', from: 'x', to: 'y', duration: 3 }, { id: 'yx', name: 'yx', from: 'y', to: 'x', duration: 3 }],
  })
  const pump: Order = { type: 'bomba', pump: 'p' }

  it('una cesión que da corriente a la bomba vale desde ese turno, en cualquier orden', () => {
    for (const queue of [[cede('xy'), pump], [pump, cede('xy')]]) {
      const p = new Play(net(false))
      expect(validateOrders(p.b, p.state, [pump])).toMatchObject([{ code: 'sin-corriente' }])
      p.turn(...queue)
      expect(p.state.levels.baja).toBe(2)
    }
  })
  it('una que se la quita no deja gastar el uso para nada', () => {
    const p = new Play(net(true))
    expect(validateOrders(p.b, p.state, [pump])).toEqual([])
    expect(validateOrders(p.b, p.state, [cede('yx'), pump])).toMatchObject([{ index: 1, code: 'sin-corriente' }])
  })
  it('un tren que se queda sin corriente por una cesión de ese turno sale en el parte', () => {
    const p = new Play(long({ feeders: [{ id: 'xy', name: 'xy', from: 'x', to: 'y', duration: 2 }] }))
    p.turn('T R')
    p.turn(cede('xy'))
    expect(p.events('parado')).toMatchObject([{ train: 'T', reason: 'corriente', n: 35 }])
    p.pass()
    expect(p.events('parado')).toHaveLength(0)
  })
})
