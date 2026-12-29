import { describe, expect, it } from 'vitest'
import { announced, arrivals, fingerprint, forecast, nextRandom, trackDanger, type Scenario } from '../../src/engine/index.ts'
import { close, deepFreeze, Play, refuge, route, scenario, st, tk, tn, zone } from './fixtures.ts'

const coast = (parts: Partial<Scenario> = {}): Scenario => scenario({
  turns: 10, horizon: 3, zones: [zone('mar', 1, 1)], sources: [{ id: 'f', name: 'f', zone: 'mar', flow: 1, every: 1 }],
  stations: [st('A', { zone: 'mar', cota: 9, waiting: [{ n: 20 }] }), refuge('R', 50)], tracks: [tk('ar', 'A', 'R', { zone: 'mar', cota: 6, time: 2 })], trains: [tn('T', 'A')],
  gates: [{ id: 'g', name: 'g', track: 'ar', delay: 1, reversible: false }], ...parts,
})

describe('previsión', () => {
  it('no cambia el estado, ni la cola, ni el azar', () => {
    const p = new Play(coast({ events: [{ id: 'o', type: 'oleada', amount: 2, turn: 1, notice: 1, chance: 50 }, { id: 'q', type: 'oleada', amount: 2, turn: 2, notice: 5, chance: 50 }] }))
    const print = fingerprint(p.state), copy = structuredClone(p.state), queue = [close('g'), route(p.b, p.state, 'T', ['R'])]
    deepFreeze(p.state)
    deepFreeze(queue)
    const f = forecast(p.b, p.state, queue)
    expect(f.issues).toEqual([])
    expect(fingerprint(p.state)).toBe(print)
    expect(p.state).toEqual(copy)
    for (const x of f.steps) expect(x.state.rng, 'los inciertos no gastan azar en la previsión').toBe(p.state.rng)
  })

  it('un suceso con probabilidad no se adelanta: se cuenta aparte, ocurra o no', () => {
    for (const seed of ['a', 'b', 'c', 'd', 'e', 'f']) {
      const p = new Play(coast({ seed, events: [{ id: 'o', type: 'oleada', amount: 2, turn: 2, notice: 2, chance: 50 }] }))
      const happens = nextRandom(p.state.rng).value * 100 < 50
      const f = forecast(p.b, p.state, [])
      expect(f.uncertain.map(e => e.id)).toEqual(['o'])
      expect(f.known).toEqual([])
      expect(f.steps.slice(0, 2).map(x => x.state.levels.mar)).toEqual([2, 3])
      expect(f.steps.flatMap(x => x.events).some(e => e.type === 'oleada' || e.type === 'falsa-alarma')).toBe(false)
      p.pass(2)
      expect(p.state.levels.mar).toBe(happens ? 5 : 3)
      expect(p.events(happens ? 'oleada' : 'falsa-alarma')).toHaveLength(1)
    }
  })

  it('cada suceso con probabilidad gasta su propia tirada', () => {
    const all = Array.from({ length: 12 }, (_, i) => i)
    const p = new Play(coast({ events: all.map(i => ({ id: `o${String(i).padStart(2, '0')}`, type: 'oleada' as const, amount: 1, turn: 1 + (i % 3), notice: 9, chance: 50 })) }))
    let rng = p.state.rng
    for (const turn of [1, 2, 3]) {
      const hits = all.filter(i => 1 + (i % 3) === turn).filter(() => { const r = nextRandom(rng); rng = r.state; return r.value * 100 < 50 })
      p.pass()
      expect(p.events('oleada').map(e => e.event)).toEqual(hits.map(i => `o${String(i).padStart(2, '0')}`))
      expect(p.state.rng).toBe(rng)
    }
  })

  it('un suceso sin anunciar no aparece hasta que toca su aviso', () => {
    const p = new Play(coast({ events: [
      { id: 'pronto', type: 'oleada', amount: 1, turn: 3, notice: 1 }, { id: 'sorpresa', type: 'oleada', amount: 1, turn: 2, notice: 0 }, { id: 'tarde', type: 'oleada', amount: 1, turn: 99, notice: 99 },
    ] }))
    const ids = () => announced(p.b, p.state).map(e => e.id)
    expect(ids()).toEqual([])
    expect(forecast(p.b, p.state, []).steps[2]!.state.levels.mar).toBe(4)
    p.pass()
    expect(ids(), 'la sorpresa no se anuncia nunca').toEqual([])
    p.pass()
    expect(ids()).toEqual(['pronto'])
    expect(p.state.levels.mar).toBe(4)
    expect(forecast(p.b, p.state, []).steps[0]!.state.levels.mar).toBe(6)
  })

  it('si todo está anunciado, la partida entera sale como decía la previsión del primer turno', () => {
    const p = new Play(coast({ events: [
      { id: 'c', type: 'caudal', source: 'f', flow: 0, turn: 3, notice: 9 }, { id: 'o', type: 'oleada', amount: 1, turn: 5, notice: 9, chance: 100 }, { id: 'n', type: 'personas', station: 'A', n: 7, turn: 4, notice: 9 },
    ] }))
    const queue = [route(p.b, p.state, 'T', ['R', 'A', 'R'])]
    const f = forecast(p.b, p.state, queue)
    expect(f.steps).toHaveLength(10)
    for (const [k, step] of f.steps.entries()) {
      const r = p.turn(...(k === 0 ? queue : []))
      expect(fingerprint(step.state)).toBe(fingerprint(r.state))
      expect(step.events).toEqual(r.events)
      expect(step.moves).toEqual(r.moves)
    }
    expect(arrivals(f, 'T')).toEqual([{ station: 'R', turn: 2 }, { station: 'A', turn: 4 }, { station: 'R', turn: 6 }])
  })

  it('con una cola que no vale explica por qué y simula el turno sin órdenes', () => {
    const p = new Play(coast({ interventions: 0 }))
    const f = forecast(p.b, p.state, [close('g'), route(p.b, p.state, 'T', ['R'])])
    expect(f.issues.map(i => i.code)).toEqual(['presupuesto'])
    expect(fingerprint(f.steps[0]!.state)).toBe(fingerprint(p.turn().state))
  })

  it('los cortes se anuncian dentro del horizonte y no más allá, y el peligro sale de ahí', () => {
    const p = new Play(coast())
    expect(forecast(p.b, p.state, []).cutAt, 'se corta en el 5 y solo se ven 3').toEqual({})
    p.pass()
    expect(trackDanger(p.b, p.state, forecast(p.b, p.state, []), 'ar')).toBe('segura')
    p.pass()
    const f = forecast(p.b, p.state, [])
    expect(f.cutAt).toEqual({ ar: 5 })
    expect(trackDanger(p.b, p.state, f, 'ar')).toBe('segura')
    p.pass()
    expect(trackDanger(p.b, p.state, forecast(p.b, p.state, []), 'ar')).toBe('riesgo')
    p.pass(2)
    expect(trackDanger(p.b, p.state, forecast(p.b, p.state, []), 'ar')).toBe('cortada')
  })

  it('enseña que un tren se queda fuera si la compuerta se cierra ese mismo turno', () => {
    const p = new Play(coast())
    const f = forecast(p.b, p.state, [route(p.b, p.state, 'T', ['R']), close('g')])
    expect(f.steps[0]!.events.find(e => e.type === 'espera')).toMatchObject({ train: 'T', reason: 'compuerta' })
    expect(arrivals(f, 'T')).toEqual([])
    expect(f.during[0]!.gates.g).toBe('cerrando')
    expect(f.during[1]!.gates.g).toBe('cerrada')
  })
})
