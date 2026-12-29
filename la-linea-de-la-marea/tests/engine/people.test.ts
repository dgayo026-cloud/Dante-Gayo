import { describe, expect, it } from 'vitest'
import { balance, type Scenario } from '../../src/engine/index.ts'
import { checkInvariants, Play, refuge, route, scenario, shuffled, st, tk, tn, zone } from './fixtures.ts'

const totals = (p: Play) => { const x = balance(p.b, p.state); checkInvariants(p.b, p.state); return x }

describe('refugios', () => {
  it('casi lleno: bajan solo los que caben y el resto sigue a bordo', () => {
    const p = new Play(scenario({
      stations: [st('A', { waiting: [{ n: 25 }, { n: 30 }] }), refuge('R', 40)], tracks: [tk('ar', 'A', 'R')], trains: [tn('T', 'A')],
    }))
    p.turn()
    p.turn('T R')
    expect([p.sheltered('R'), p.aboard('T')]).toEqual([40, 15])
    expect(p.events('baja')).toMatchObject([{ n: 40, left: 15 }])
    expect(p.events('refugio-lleno')).toMatchObject([{ n: 15 }])
    expect(p.train('T').onboard, 'bajan por orden de subida').toMatchObject([{ id: 'A#1', n: 15 }])
    expect(totals(p)).toMatchObject({ sheltered: 40, aboard: 15, total: 55 })
    p.pass()
    expect(p.sheltered('R')).toBe(40)
  })

  it('el aviso de refugio lleno no se repite mientras nada cambie', () => {
    const p = new Play(scenario({ stations: [st('A', { waiting: [{ n: 50 }] }), refuge('R', 40)], tracks: [tk('ar', 'A', 'R')], trains: [tn('T', 'A')] }))
    p.pass()
    let seen = 0
    for (const order of ['T R', '', '', 'T A', 'T R', '']) { if (order) p.turn(order); else p.pass(); seen += p.events('refugio-lleno').length }
    expect(seen).toBe(2)
  })

  it('subidas y bajadas dicen cuánta gente del grupo prioritario va', () => {
    const p = new Play(scenario({ stations: [st('A', { waiting: [{ n: 10 }, { n: 14, kind: 'prioritario' }] }), refuge('R', 90)], tracks: [tk('ar', 'A', 'R')], trains: [tn('T', 'A')] }))
    p.pass()
    expect(p.events('sube')).toMatchObject([{ n: 24, first: 14 }])
    p.turn('T R')
    expect(p.events('baja')).toMatchObject([{ n: 24, first: 14 }])
  })

  it('dos trenes a la vez en el refugio: se llena por orden de prioridad y no se pasa del aforo', () => {
    const source = scenario({
      stations: [refuge('R', 50), st('A'), st('B')], tracks: [tk('ar', 'A', 'R'), tk('br', 'B', 'R')],
      trains: [tn('T1', 'A', { priority: 2, onboard: [{ n: 30 }] }), tn('T2', 'B', { priority: 1, onboard: [{ n: 30 }] })],
    })
    for (const s of [source, shuffled(source, 'r')]) {
      const p = new Play(s)
      p.turn('T1 R', 'T2 R')
      expect([p.aboard('T1'), p.aboard('T2'), p.sheltered('R')]).toEqual([10, 0, 50])
      expect(totals(p).total).toBe(60)
    }
  })

  it('final de plazo con un tren en tránsito: los de a bordo no cuentan como a salvo ni desaparecen', () => {
    const p = new Play(scenario({
      turns: 3, objective: 10, stations: [st('A', { waiting: [{ n: 20 }] }), refuge('R', 40)], tracks: [tk('ar', 'A', 'R', { time: 3 })], trains: [tn('T', 'A')],
    }))
    p.turn()
    p.turn('T R')
    p.pass()
    expect(p.state.phase).toBe('terminada')
    expect(p.state.outcome).toEqual({ win: false, turn: 3, early: false })
    expect(p.where('T')).toBe('ar>R@2/3')
    expect(totals(p)).toMatchObject({ sheltered: 0, aboard: 20, total: 20 })
    expect(() => p.turn()).toThrow('terminada')
  })

  it('quien llega en el último turno sí cuenta', () => {
    const p = new Play(scenario({
      turns: 3, objective: 20, stations: [st('A', { waiting: [{ n: 20 }] }), refuge('R', 40)], tracks: [tk('ar', 'A', 'R', { time: 2 })], trains: [tn('T', 'A')],
    }))
    p.turn()
    p.turn('T R')
    p.pass()
    expect(p.state.outcome).toEqual({ win: true, turn: 3, early: false })
    expect(p.events('objetivo')).toHaveLength(1)
  })
})

describe('embarque', () => {
  it('la recogida va por orden de llegada, y «solo prioritarios» salta la cola', () => {
    const source = scenario({
      stations: [st('A', { waiting: [{ n: 50 }, { n: 8, kind: 'prioritario' }, { n: 20 }] }), refuge('R', 99)], tracks: [tk('ar', 'A', 'R')], trains: [tn('T', 'A')],
    })
    const all = new Play(source)
    all.turn()
    expect(all.train('T').onboard).toMatchObject([{ id: 'A#0', n: 50 }, { id: 'A#1', n: 8 }, { id: 'A#2', n: 2 }])
    expect(all.waiting('A')).toBe(18)
    const first = new Play(source)
    first.turn(route(first.b, first.state, 'T', [], 'prioritario'))
    expect(first.train('T').onboard).toMatchObject([{ id: 'A#1', n: 8 }])
    expect(first.waiting('A')).toBe(70)
    first.turn('T R:pasa')
    expect(first.sheltered('R')).toBe(0)
    first.turn(route(first.b, first.state, 'T', [], 'prioritario'))
    expect(first.sheltered('R')).toBe(8)
  })

  it('en un refugio, «solo prioritarios» baja a esos y deja al resto a bordo', () => {
    const p = new Play(scenario({
      stations: [st('A'), refuge('R', 99)], tracks: [tk('ar', 'A', 'R')], trains: [tn('T', 'A', { onboard: [{ n: 20 }, { n: 6, kind: 'prioritario' }] })],
    }))
    p.turn('T R:prioritario')
    expect([p.sheltered('R'), p.aboard('T')]).toEqual([6, 20])
    expect(p.events('baja')).toMatchObject([{ n: 6, left: 0 }])
    expect(p.events('refugio-lleno'), 'los que se quedan es por la orden, no por el aforo').toHaveLength(0)
  })

  it('andén corto o inundado: el tren pasa por allí pero nadie sube ni baja', () => {
    const p = new Play(scenario({
      zones: [zone('z', 5)], stations: [st('A', { long: false, waiting: [{ n: 9 }] }), st('B', { zone: 'z', cota: 5, waiting: [{ n: 9 }] }), refuge('R', 99, { long: false })],
      tracks: [tk('ab', 'A', 'B'), tk('br', 'B', 'R')], trains: [tn('T', 'A', { cls: 'evacuacion', onboard: [{ n: 12 }] })],
    }))
    p.turn()
    expect(p.events('sin-puertas')).toMatchObject([{ reason: 'anden-corto', station: 'A' }])
    p.turn('T B R')
    expect(p.events('sin-puertas')).toMatchObject([{ reason: 'inundada', station: 'B' }])
    p.pass()
    expect(p.events('sin-puertas')).toMatchObject([{ reason: 'anden-corto', station: 'R' }])
    expect([p.aboard('T'), p.waiting('A'), p.waiting('B'), p.sheltered('R')]).toEqual([12, 9, 9, 0])
  })

  it('dos estaciones reciben grupos en el mismo turno y todas las cuentas cuadran', () => {
    const source = scenario({
      zones: [zone('z', 5)], turns: 9, stations: [st('A', { waiting: [{ n: 10 }] }), st('B', { waiting: [{ n: 70 }] }), st('C', { zone: 'z', cota: 5, waiting: [{ n: 3 }] }), refuge('R', 45)],
      tracks: [tk('ab', 'A', 'B'), tk('br', 'B', 'R'), tk('ac', 'A', 'C')], trains: [tn('T', 'B')],
      events: [
        { id: 'uno', type: 'personas', station: 'A', n: 15, turn: 2, notice: 1 }, { id: 'dos', type: 'personas', station: 'B', n: 6, turn: 2, notice: 1 },
        { id: 'tres', type: 'personas', station: 'C', n: 4, turn: 2, notice: 0 },
      ],
    })
    for (const s of [source, shuffled(source, 'dos')]) {
      const p = new Play(s)
      expect(totals(p)).toMatchObject({ initial: 83, entered: 0, waiting: 80, isolated: 3, pending: 25, total: 83 })
      p.pass()
      p.turn('T R')
      expect(p.events('personas').map(e => [e.station, e.n]), 'por ID del suceso').toEqual([['B', 6], ['C', 4], ['A', 15]])
      expect(totals(p)).toMatchObject({ initial: 83, entered: 25, waiting: 41, isolated: 7, aboard: 15, sheltered: 45, pending: 0, total: 108 })
      expect([p.waiting('A'), p.waiting('B'), p.waiting('C')]).toEqual([25, 16, 7])
    }
  })
})

describe('transbordo', () => {
  const change = (parts: Partial<Scenario['stations'][number]> = {}): Scenario => scenario({
    stations: [st('A'), st('X', { transfer: true, platform: 40, ...parts }), st('B')], tracks: [tk('ax', 'A', 'X'), tk('bx', 'B', 'X')],
    trains: [tn('T1', 'A', { onboard: [{ n: 24 }], priority: 2 }), tn('T2', 'B', { priority: 1 })],
  })

  it('quien se deja en el andén sube a otro tren en el mismo turno, aunque ese tenga más prioridad', () => {
    for (const s of [change(), shuffled(change(), 't')]) {
      const p = new Play(s)
      p.turn('T1 X:deja', 'T2 X')
      expect([p.aboard('T1'), p.aboard('T2'), p.waiting('X')]).toEqual([0, 24, 0])
      expect(p.events('transbordo')).toMatchObject([{ train: 'T1', n: 24 }])
      expect(p.train('T2').onboard, 'conservan su origen').toMatchObject([{ origin: 'T1', n: 24 }])
      expect(totals(p).total).toBe(24)
    }
  })

  it('el andén lleno limita lo que se deja, y quien deja no vuelve a recoger', () => {
    const p = new Play(change({ waiting: [{ n: 30 }] }))
    p.turn('T1 X:deja')
    expect([p.aboard('T1'), p.waiting('X')]).toEqual([14, 40])
    p.pass()
    expect([p.aboard('T1'), p.waiting('X')]).toEqual([14, 40])
    p.turn('T2 X')
    expect([p.aboard('T1'), p.aboard('T2'), p.waiting('X')], 'primero se intenta dejar y luego sube el otro').toEqual([14, 40, 0])
    p.pass()
    expect([p.aboard('T1'), p.aboard('T2'), p.waiting('X')]).toEqual([0, 54, 0])
  })

  it('donde no hay transbordo, la orden de dejar se rechaza con su motivo', () => {
    const p = new Play(change({ transfer: false }))
    expect(() => p.turn('T1 X:deja')).toThrow('transbordo')
    expect(() => p.turn(route(p.b, p.state, 'T1', [], 'deja'))).toThrow('transbordo')
  })
})

describe('aislamiento', () => {
  it('se registra al cortarse la única vía, se recupera al bajar el agua y no pierde a nadie', () => {
    const p = new Play(scenario({
      turns: 20, zones: [zone('z', 0, 3)], stations: [st('A', { waiting: [{ n: 9 }] }), refuge('R', 50)], tracks: [tk('ar', 'A', 'R', { zone: 'z', cota: 2 })], trains: [tn('T', 'R')],
      pumps: [{ id: 'b', name: 'b', zone: 'z', rate: 1, duration: 2, uses: 1 }], events: [{ id: 'o', type: 'oleada', amount: 1, turn: 1, notice: 1 }],
    }))
    p.pass()
    expect(p.events('aislada')).toMatchObject([{ station: 'A', n: 9 }])
    expect(totals(p)).toMatchObject({ isolated: 9, waiting: 0, total: 9 })
    p.turn({ type: 'bomba', pump: 'b' })
    p.pass()
    expect(p.events('reconectada')).toMatchObject([{ station: 'A' }])
    expect(totals(p)).toMatchObject({ isolated: 0, waiting: 9 })
    p.turn('T A R')
    p.pass()
    expect(p.state.outcome).toEqual({ win: true, turn: 5, early: true })
  })

  it('la falta de corriente no aísla; una compuerta sin vuelta atrás o un puente agotado, sí', () => {
    const base = scenario({
      stations: [st('A', { waiting: [{ n: 9 }] }), refuge('R', 50)], tracks: [tk('ar', 'A', 'R', { sector: 'x', crossings: 1 })], trains: [tn('T', 'R')], sectors: [{ id: 'x', name: 'x', powered: false }],
      gates: [{ id: 'g', name: 'g', track: 'ar', delay: 1, reversible: false }],
    })
    const p = new Play(base)
    expect(p.state.isolated).toEqual([])
    p.turn({ type: 'compuerta', gate: 'g', action: 'cerrar' })
    expect(p.state.isolated).toEqual(['A'])
    const back = new Play({ ...base, gates: base.gates.map(g => ({ ...g, reversible: true })) })
    back.turn({ type: 'compuerta', gate: 'g', action: 'cerrar' })
    expect(back.state.isolated).toEqual([])
    const bridge = new Play({ ...base, sectors: [{ id: 'x', name: 'x', powered: true }] })
    bridge.turn('T A:pasa')
    expect(bridge.where('T')).toBe('A')
    expect(bridge.state.isolated).toEqual(['A'])
  })

  it('sirve quien puede ir, abrir las puertas allí y abrirlas también en un refugio en seco', () => {
    const isolated = (parts: Partial<Scenario>, train: Partial<Scenario['trains'][number]> = {}) => new Play(scenario({
      zones: [zone('z', 5)], stations: [st('A', { waiting: [{ n: 9 }] }), refuge('R', 50)], tracks: [tk('ar', 'A', 'R')], trains: [tn('T', 'R', train)], ...parts,
    })).state.isolated
    const people = { waiting: [{ n: 9 }] }
    expect(isolated({})).toEqual([])
    expect(isolated({ stations: [st('A', people), refuge('R', 50, { zone: 'z', cota: 5 })] }), 'refugio inundado').toEqual(['A'])
    expect(isolated({ stations: [st('A', { ...people, zone: 'z', cota: 5 }), refuge('R', 50)] }), 'estación inundada').toEqual(['A'])
    expect(isolated({ stations: [st('A', people), refuge('R', 50, { long: false })] }, { cls: 'evacuacion' }), 'refugio de andén corto').toEqual(['A'])
    expect(isolated({ stations: [st('A', { ...people, long: false }), refuge('R', 50)] }, { cls: 'evacuacion' }), 'estación de andén corto').toEqual(['A'])
    expect(isolated({ tracks: [tk('ar', 'A', 'R', { classes: ['ligero'] })] }), 'clase que no pasa').toEqual(['A'])
  })

  // Fallo corregido: una isla servida por un ligero y con relevo en un transbordo nacía «aislada».
  it('un transbordo cuenta como salida mientras otro tren pueda llevar a la gente desde allí', () => {
    const island = (transfer: boolean) => new Play(scenario({
      stations: [st('Isla', { waiting: [{ n: 20 }], long: false }), st('X', { transfer, long: true, berths: 2 }), refuge('R', 50, { long: true })],
      tracks: [tk('ix', 'Isla', 'X', { classes: ['ligero'] }), tk('xr', 'X', 'R', { classes: ['evacuacion'] })], trains: [tn('L', 'Isla', { cls: 'ligero' }), tn('E', 'R', { cls: 'evacuacion' })],
    })).state.isolated
    expect(island(true)).toEqual([])
    expect(island(false)).toEqual(['Isla'])
  })

  it('un tren atrapado por el agua dentro de una vía no cuenta para sacar a nadie', () => {
    const p = new Play(scenario({
      zones: [zone('z', 0, 1)], stations: [st('A', { waiting: [{ n: 9 }] }), st('B'), refuge('R', 50)], tracks: [tk('ar', 'A', 'R'), tk('ba', 'B', 'A', { time: 3, zone: 'z', cota: 2 })],
      trains: [tn('T', 'B')], events: [{ id: 'o', type: 'oleada', amount: 2, turn: 1, notice: 1 }],
    }))
    p.turn('T A')
    expect(p.where('T')).toBe('ba>A@1/3')
    expect(p.state.isolated).toEqual(['A'])
  })
})
