import { describe, expect, it } from 'vitest'
import {
  bestAlternative, compile, fingerprint, forecast, initialState, originTally, outstanding, replay, replayLenient, rescued, score, secondaryStatus, turningPoint,
  type Order, type Scenario, type SecondaryDef,
} from '../../src/engine/index.ts'
import { close, Play, refuge, route, scenario, st, tk, tn, zone } from './fixtures.ts'

const goal = (d: Omit<SecondaryDef, 'id' | 'text'>) => ({ id: 's', text: '', ...d }) as SecondaryDef
const status = (p: Play, d: Omit<SecondaryDef, 'id' | 'text'>) => secondaryStatus(p.b, p.state, goal(d))

describe('objetivos', () => {
  const rumour = (seed: string, chance: number): Scenario => scenario({
    seed, turns: 6, objective: 10, secondary: [{ id: 's', type: 'evacuar-origen', station: 'A', text: '' }],
    stations: [st('A', { waiting: [{ n: 10 }] }), refuge('R', 99)], tracks: [tk('ar', 'A', 'R')], trains: [tn('T', 'A')],
    events: [{ id: 'quiza', type: 'personas', station: 'A', n: 40, turn: 3, notice: 2, chance }],
  })

  // Fallo corregido: los 40 que nunca llegaron seguían contando, así que ni el objetivo ni las tres señales eran posibles.
  it('una falsa alarma no deja un objetivo imposible ni resta señales', () => {
    const p = new Play(rumour('x', 0))
    p.turn()
    p.turn('T R')
    expect(originTally(p.b, p.state, 'A'), 'mientras no se sabe, se cuenta con ellos').toEqual({ here: 50, safe: 10 })
    expect(status(p, { type: 'evacuar-origen', station: 'A' } as SecondaryDef)).toBe('pendiente')
    p.pass()
    expect(p.events('falsa-alarma')).toHaveLength(1)
    expect(p.state.outcome).toEqual({ win: true, turn: 3, early: true })
    expect(originTally(p.b, p.state, 'A')).toEqual({ here: 10, safe: 10 })
    expect(status(p, { type: 'evacuar-origen', station: 'A' } as SecondaryDef)).toBe('cumplido')
    expect(score(p.b, p.state).signals).toBe(3)
  })

  it('si llegan de verdad, cuentan estén donde estén', () => {
    const p = new Play(rumour('x', 100))
    p.turn()
    p.turn('T R A')
    p.pass()
    expect(originTally(p.b, p.state, 'A')).toEqual({ here: 50, safe: 10 })
    p.pass()
    p.turn('T R')
    expect(p.state.outcome).toMatchObject({ win: true, early: true })
    expect(status(p, { type: 'evacuar-origen', station: 'A' } as SecondaryDef)).toBe('cumplido')
  })

  it('cada secundario se cumple, se pierde o queda pendiente cuando toca', () => {
    const p = new Play(scenario({
      turns: 6, objective: 5, zones: [zone('z', 0)], sources: [{ id: 'f', name: 'f', zone: 'z', flow: 1, every: 1 }],
      stations: [st('A', { waiting: [{ n: 5, kind: 'prioritario' }], berths: 1 }), st('B', { zone: 'z', cota: 3 }), refuge('R', 99)],
      tracks: [tk('ab', 'A', 'B'), tk('ar', 'A', 'R')], trains: [tn('T', 'A'), tn('U', 'B'), tn('V', 'R')],
      gates: [{ id: 'g', name: 'g', link: undefined, track: 'ab', delay: 0, reversible: true }],
    }))
    const now = () => [
      status(p, { type: 'trenes-fuera', stations: ['B'], tracks: ['ab'] } as SecondaryDef), status(p, { type: 'espera-maxima', turns: 2 } as SecondaryDef),
      status(p, { type: 'grupo-en-refugio', refuge: 'R', n: 5 } as SecondaryDef), status(p, { type: 'estacion-seca', station: 'B' } as SecondaryDef),
      status(p, { type: 'pocas-intervenciones', n: 0 } as SecondaryDef), status(p, { type: 'flota-a-salvo' } as SecondaryDef),
    ]
    expect(now()).toEqual(['pendiente', 'pendiente', 'pendiente', 'pendiente', 'pendiente', 'pendiente'])
    p.turn('V A', close('g'))
    p.pass()
    expect(now()).toEqual(['pendiente', 'perdido', 'pendiente', 'pendiente', 'perdido', 'pendiente'])
    p.pass()
    expect(now()[3]).toBe('perdido')
    p.turn('T R')
    expect(now(), 'U se quedó en B, inundada').toEqual(['perdido', 'perdido', 'cumplido', 'perdido', 'perdido', 'perdido'])
    expect(p.state.outcome).toMatchObject({ win: true, early: true })
  })

  it('evacuar una estación en la que nunca hubo nadie no se da por cumplido', () => {
    const p = new Play(scenario({ stations: [st('A'), refuge('R', 99)], tracks: [tk('ar', 'A', 'R')], trains: [tn('T', 'A', { onboard: [{ n: 5 }] })] }))
    p.turn('T R')
    expect(p.state.phase).toBe('terminada')
    expect(status(p, { type: 'evacuar-origen', station: 'A' } as SecondaryDef)).toBe('perdido')
  })

  it('una entrega solo cuenta para la cesión si llega de una vez y con ella en marcha', () => {
    const run = (n: number, cede: boolean) => {
      const p = new Play(scenario({
        sectors: [{ id: 'x', name: 'x', powered: true }, { id: 'y', name: 'y', powered: false }], feeders: [{ id: 'f', name: 'f', from: 'x', to: 'y', duration: 2 }],
        stations: [st('A'), refuge('R', 99)], tracks: [tk('ar', 'A', 'R')], trains: [tn('T', 'A', { onboard: [{ n }] }), tn('U', 'A', { onboard: [{ n: 7 }] })],
      }))
      if (cede) p.turn({ type: 'cesion', feeder: 'f' })
      p.turn('T R')
      p.turn('U R')
      return status(p, { type: 'entrega-en-cesion', n: 20 } as SecondaryDef)
    }
    expect([run(20, true), run(19, true), run(20, false)]).toEqual(['cumplido', 'perdido', 'perdido'])
  })

  it('las señales: una por ganar, otra por los secundarios y otra por pasar del objetivo en un quinto', () => {
    const signals = (safe: number, extra: number) => {
      const p = new Play(scenario({
        turns: 1, objective: 10, secondary: [{ id: 's', type: 'grupo-en-refugio', refuge: 'R', n: extra, text: '' }],
        stations: [st('A', { waiting: [{ n: 50 - safe }] }), refuge('R', 99)], tracks: [tk('ar', 'A', 'R')], trains: [tn('T', 'A', { cls: 'metropolitano', onboard: [{ n: safe - 1 }, { n: 1, kind: 'prioritario' }] })],
      }))
      p.turn('T R')
      return score(p.b, p.state).signals
    }
    const done = 1, missed = 2
    expect([signals(9, done), signals(10, missed), signals(11, missed), signals(12, missed), signals(10, done), signals(11, done), signals(12, done), signals(48, missed)]).toEqual([0, 1, 1, 2, 2, 2, 3, 2])
  })

  it('cerrar el servicio antes de tiempo exige el objetivo y puntúa los turnos que sobran', () => {
    const p = new Play(scenario({
      turns: 8, objective: 60, stations: [st('A', { waiting: [{ n: 70 }] }), refuge('R', 99)], tracks: [tk('ar', 'A', 'R')], trains: [tn('T', 'A')],
    }))
    p.turn()
    expect(() => p.turn({ type: 'fin' })).toThrow('objetivo-pendiente')
    p.turn('T R')
    p.turn({ type: 'fin' })
    expect(p.state.outcome).toEqual({ win: true, turn: 3, early: true })
    expect(score(p.b, p.state)).toMatchObject({ people: 600, turnsLeft: 25, total: 625 })
  })
})

describe('repetición y análisis', () => {
  const source: Scenario = scenario({
    turns: 8, interventions: 1, objective: 10, zones: [zone('mar', 16), zone('casco')], links: [{ id: 'k', a: 'mar', b: 'casco', sill: 0, rate: 1 }],
    stations: [st('A'), refuge('R', 99)], tracks: [tk('ar', 'A', 'R', { zone: 'casco', cota: 3, time: 4 })], trains: [tn('T', 'A', { onboard: [{ n: 40 }] })],
    gates: [{ id: 'g', name: 'g', link: 'k', delay: 0, reversible: false }], pumps: [{ id: 'p', name: 'p', zone: 'mar', rate: 1, duration: 1, uses: 9 }],
  })
  const b = compile(source), go = route(b, initialState(b), 'T', ['R'])

  it('la misma cola repetida da el mismo final, y se para en la primera que no vale', () => {
    const turns: Order[][] = [[close('g')], [go], [], []]
    const one = replay(b, initialState(b), turns), two = replay(structuredClone(source), initialState(structuredClone(source)), structuredClone(turns))
    expect(one.states.map(fingerprint)).toEqual(two.states.map(fingerprint))
    expect(replay(b, initialState(b), [[close('g')], [close('g')]])).toMatchObject({ ok: false, at: 1 })
  })

  // Fallo corregido: para ajustar el presupuesto se quitaba la última orden de la cola aunque fuera una ruta, que no gasta.
  it('al probar otra orden de campo no se pierden las rutas de ese turno', () => {
    const played: Order[][] = [[{ type: 'bomba', pump: 'p' }, go]]
    expect(rescued(replayLenient(b, played).state), 'la vía se corta con el tren dentro').toBe(0)
    const r = replayLenient(b, [[close('g'), ...played[0]!]])
    expect(r.dropped).toBe(1)
    expect(rescued(r.state)).toBe(40)
    expect(bestAlternative(b, played)).toMatchObject({ type: 'compuerta-cerrar', gate: 'g', gain: 40, people: 40 })
  })

  it('la alternativa también mira las paradas', () => {
    const board = compile(scenario({
      turns: 3, objective: 10, stations: [st('A'), st('B', { waiting: [{ n: 24 }] }), refuge('R', 24)], tracks: [tk('ab', 'A', 'B'), tk('br', 'B', 'R')], trains: [tn('T', 'A', { cls: 'ligero', onboard: [{ n: 4 }] })],
    }))
    const go = route(board, initialState(board), 'T', ['B', 'R']) as Order & { type: 'ruta' }
    const passing: Order[][] = [[{ ...go, legs: go.legs.map(l => (l.to === 'B' ? { ...l, mode: 'pasa' } : l)) }]]
    expect(bestAlternative(board, passing)).toMatchObject({ type: 'parada', train: 'T', station: 'B', turn: 1, was: 'pasa', mode: 'para', gain: 20, people: 24 })
    expect(bestAlternative(board, [[go]])).toBeNull()
  })

  it('la alternativa parte del final real, con el servicio cerrado antes de tiempo', () => {
    const board = compile(scenario({
      turns: 6, objective: 10, stations: [st('A'), refuge('R', 100)], tracks: [tk('ar', 'A', 'R', { time: 2 })], trains: [tn('T', 'A', { onboard: [{ n: 12 }] }), tn('U', 'A', { onboard: [{ n: 30 }] })],
    }))
    const s0 = initialState(board), played: Order[][] = [[route(board, s0, 'T', ['R']), route(board, s0, 'U', ['R'])], [], [{ type: 'fin' }]]
    expect(bestAlternative(board, played)).toMatchObject({ type: 'sin-cerrar', turn: 3, gain: 30, people: 42 })
  })
  it('salir un turno después también es una alternativa, si así se recoge a alguien', () => {
    const board = compile(scenario({
      turns: 3, objective: 1, stations: [st('A', { waiting: [{ n: 20 }] }), refuge('R', 100)], tracks: [tk('ar', 'A', 'R')], trains: [tn('T', 'A', { onboard: [{ n: 5 }] })],
    }))
    expect(bestAlternative(board, [[route(board, initialState(board), 'T', ['R'])]])).toMatchObject({ type: 'salida-despues', train: 'T', station: 'A', turn: 1, gain: 20 })
  })
  it('la tercera señal nunca pide más gente de la que cabe en los refugios', () => {
    const board = compile(scenario({ objective: 50, stations: [st('A', { waiting: [{ n: 200 }] }), refuge('R', 52)], tracks: [tk('ar', 'A', 'R')], trains: [tn('T', 'A')] }))
    expect(outstanding(board, initialState(board))).toBe(52)
  })

  it('el momento clave es lo que dejó fuera a más gente, no lo primero que pasó', () => {
    const p = new Play(scenario({
      turns: 6, zones: [zone('baja', 0)], sources: [{ id: 'm', name: 'm', zone: 'baja', flow: 1, every: 1 }],
      stations: [refuge('R', 200), st('A', { waiting: [{ n: 5 }] }), st('B', { waiting: [{ n: 60 }] })],
      tracks: [tk('ra', 'R', 'A', { zone: 'baja', cota: 2 }), tk('rb', 'R', 'B', { zone: 'baja', cota: 4 })], trains: [tn('T', 'R')],
    }))
    p.pass(6)
    expect(p.state.log.filter(e => e.type === 'aislada').map(e => e.station)).toEqual(['A', 'B'])
    expect(turningPoint(p.state)).toMatchObject({ type: 'aislada', station: 'B', n: 60 })
  })
  it('la previsión acaba donde se cierra el servicio', () => {
    const p = new Play(scenario({ turns: 8, objective: 1, stations: [st('A'), refuge('R', 100)], tracks: [tk('ar', 'A', 'R')], trains: [tn('T', 'A', { onboard: [{ n: 5 }] }), tn('U', 'A', { onboard: [{ n: 7 }] })] }))
    p.turn('T R')
    expect(forecast(p.b, p.state, [{ type: 'fin' }]).steps).toHaveLength(1)
    expect(forecast(p.b, p.state, []).steps).toHaveLength(7)
  })
})
