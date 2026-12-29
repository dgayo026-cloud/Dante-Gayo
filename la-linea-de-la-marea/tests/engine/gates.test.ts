import { describe, expect, it } from 'vitest'
import { fingerprint, resolveTurn, validateOrders, type GateDef, type Scenario } from '../../src/engine/index.ts'
import { close, open, Play, refuge, scenario, st, tk, tn, zone } from './fixtures.ts'

/** Un paso de agua y una vía cruzan la misma compuerta. Sin cerrarla, el agua pasa un nivel por turno. */
const setup = (gate: Partial<GateDef> = {}) => new Play(scenario({
  zones: [zone('mar', 9), zone('casco')], links: [{ id: 'paso', a: 'mar', b: 'casco', sill: 0, rate: 1 }],
  stations: [st('A'), st('B')], tracks: [tk('ab', 'A', 'B', { time: 3 })],
  gates: [{ id: 'g', name: 'g', track: 'ab', link: 'paso', delay: 0, reversible: false, ...gate }],
  trains: [tn('T', 'A', { onboard: [{ n: 7 }] })],
}))
const codes = (p: Play, ...orders: Parameters<typeof validateOrders>[2]) => validateOrders(p.b, p.state, orders).map(i => i.code)

describe('compuertas', () => {
  it('no se cierran sobre un tren que está dentro, y el estado queda intacto', () => {
    for (const delay of [0, 1] as const) {
      const p = setup({ delay })
      p.turn('T B')
      const before = structuredClone(p.state), print = fingerprint(p.state)
      const r = resolveTurn(p.b, p.state, [close('g')])
      expect(r).toEqual({ ok: false, issues: [{ index: 0, code: 'tren-dentro', refs: { gate: 'g', train: 'T', track: 'ab' } }] })
      expect(p.state).toEqual(before)
      expect(fingerprint(p.state)).toBe(print)
      p.pass(2)
      expect(p.where('T')).toBe('B')
      p.turn(close('g'))
      expect(p.state.gates.g).toBe(delay ? 'cerrando' : 'cerrada')
    }
  })

  it('una cola con una orden que no vale no aplica ninguna', () => {
    const p = setup()
    p.turn('T B')
    const r = resolveTurn(p.b, p.state, [{ type: 'ruta', train: 'T', legs: [], here: 'pasa' }, close('g')])
    expect(r.ok).toBe(false)
    expect(p.train('T').mode).toBe('para')
  })

  it('cerrarla manda sobre una salida del mismo turno, sea cual sea el orden de la cola', () => {
    for (const flip of [false, true]) for (const delay of [0, 1] as const) {
      const p = setup({ delay })
      const go = { type: 'ruta' as const, train: 'T', legs: [{ track: 'ab', to: 'B', mode: 'para' as const }], here: 'para' as const }
      p.turn(...(flip ? [close('g'), go] : [go, close('g')]))
      expect(p.where('T')).toBe('A')
      expect(p.train('T').hold).toEqual({ reason: 'compuerta', track: 'ab' })
      expect(p.aboard('T')).toBe(7)
    }
  })

  it('con cierre inmediato el agua se corta en el mismo turno', () => {
    const p = setup()
    expect(p.pass().state.levels.casco).toBe(1)
    p.turn(close('g'))
    expect(p.state.levels.casco).toBe(1)
    expect(p.last!.flows).toEqual([])
    expect(p.pass(3).state.levels.casco).toBe(1)
  })

  it('con demora, el agua pasa el turno de la orden y se corta en el siguiente', () => {
    const p = setup({ delay: 1 })
    p.turn(close('g'))
    expect(p.state.gates.g).toBe('cerrando')
    expect(p.state.levels.casco).toBe(1)
    expect(p.events('compuerta-orden')).toHaveLength(1)
    p.turn('T B')
    expect(p.state.gates.g).toBe('cerrada')
    expect(p.events('compuerta-cerrada')).toHaveLength(1)
    expect(p.where('T'), 'cerrándose ya no deja entrar').toBe('A')
    expect(p.pass(2).state.levels.casco).toBe(1)
  })

  it('una reversible se abre en el acto para trenes y agua; una normal no se vuelve a abrir', () => {
    const p = setup({ reversible: true })
    p.turn(close('g'))
    expect(codes(p, close('g'))).toEqual(['ya-cerrada'])
    p.turn(open('g'), 'T B')
    expect(p.where('T')).toBe('ab>B@1/3')
    expect(p.state.levels.casco).toBe(1)
    expect(codes(p, open('g'))).toEqual(['ya-abierta'])
    const fixed = setup()
    fixed.turn(close('g'))
    expect(codes(fixed, open('g'))).toEqual(['no-reversible'])
    const slow = setup({ reversible: true, delay: 1 })
    slow.turn(close('g'))
    expect(codes(slow, close('g')), 'ya se está cerrando').toEqual(['ya-cerrada'])
    slow.turn(open('g'))
    expect(slow.state.gates.g).toBe('abierta')
  })

  it('solo corta lo suyo: sin vía no frena trenes y sin paso no frena agua', () => {
    const dry = setup({ link: undefined })
    dry.turn(close('g'), 'T B')
    expect(dry.where('T')).toBe('A')
    expect(dry.state.levels.casco).toBe(1)
    const wet = setup({ track: undefined })
    wet.turn(close('g'), 'T B')
    expect(wet.where('T')).toBe('ab>B@1/3')
    expect(wet.state.levels.casco).toBe(0)
  })

  it('con dos compuertas en el mismo paso basta con una cerrada', () => {
    const p = new Play(scenario({
      zones: [zone('mar', 9), zone('casco')], links: [{ id: 'paso', a: 'mar', b: 'casco', sill: 0, rate: 1 }], stations: [st('A'), st('B')], tracks: [tk('ab', 'A', 'B')],
      gates: ['g', 'h'].map(id => ({ id, name: id, link: 'paso', delay: 0, reversible: true })), trains: [tn('T', 'A')],
    }))
    expect(p.turn(close('h')).flows).toEqual([])
    expect(p.turn(close('g'), open('h')).flows).toEqual([])
    expect(p.turn(open('g')).flows).toHaveLength(1)
  })

  it('el presupuesto y las repetidas se rechazan con su motivo', () => {
    const p = new Play({ ...setup().b.scenario, interventions: 1, pumps: [{ id: 'p', name: 'p', zone: 'casco', rate: 1, duration: 2, uses: 1 }] })
    expect(codes(p, close('g'), { type: 'bomba', pump: 'p' })).toEqual(['presupuesto'])
    expect(codes(p, close('g'), close('g'))).toEqual(['presupuesto', 'repetida'])
    expect(codes(p, close('zz'))).toEqual(['no-existe'])
    expect(codes(p, { type: 'fin' })).toEqual(['objetivo-pendiente'])
  })
})

describe('trenes sin salida', () => {
  // Dos orillas unidas por un túnel con compuerta. El refugio está en la de arriba.
  const net = (parts: Partial<Scenario> = {}): Scenario => scenario({
    stations: [st('A', { waiting: [{ n: 10 }] }), st('B'), refuge('R', 100)], tracks: [tk('ab', 'A', 'B'), tk('br', 'B', 'R')],
    gates: [{ id: 'g', name: 'g', track: 'ab', reversible: false, delay: 0 }], trains: [tn('T', 'A'), tn('U', 'B')], ...parts,
  })
  it('cerrar con gente a bordo al otro lado se avisa una vez, y queda dicho cuántos son', () => {
    const p = new Play(net())
    p.pass()
    expect(p.state.trapped).toEqual([])
    p.turn(close('g'))
    expect(p.events('atrapado')).toMatchObject([{ train: 'T', station: 'A', n: 10, sev: 'grave' }])
    expect(p.state.trapped).toEqual(['T'])
    p.pass()
    expect(p.events('atrapado')).toHaveLength(0)
  })
  it('vacío no cuenta, y con la compuerta reversible tampoco: se puede volver a abrir', () => {
    const empty = new Play(net({ stations: [st('A'), st('B', { waiting: [{ n: 1 }] }), refuge('R', 100)] }))
    empty.turn(close('g'))
    expect(empty.state.trapped).toEqual([])
    const back = new Play(net({ gates: [{ id: 'g', name: 'g', track: 'ab', reversible: true, delay: 0 }] }))
    back.pass().turn(close('g'))
    expect(back.state.trapped).toEqual([])
  })
})
