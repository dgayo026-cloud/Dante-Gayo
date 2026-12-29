import { describe, expect, it } from 'vitest'
import { fingerprint } from '../src/engine/index.ts'
import { Session } from '../src/game/session.ts'
import { salinas } from '../src/scenarios/salinas.ts'

const open = () => new Session({ scenario: salinas, mode: 'campana', difficulty: 'guardia' })
const go = { type: 'ruta', train: 'gaviota', legs: [{ track: 'eje', to: 'mercado', mode: 'para' }], here: 'para' } as const

describe('sesión', () => {
  it('no resuelve dos veces mientras se presenta un turno', () => {
    const s = open()
    s.put({ ...go, legs: [...go.legs] })
    expect(s.advance()).not.toBeNull()
    const print = fingerprint(s.state)
    expect(s.advance()).toBeNull()
    expect(s.advance()).toBeNull()
    expect(s.state.turn).toBe(1)
    expect(fingerprint(s.state)).toBe(print)
    s.settle()
    expect(s.advance()).not.toBeNull()
    expect(s.state.turn).toBe(2)
  })
  it('deshacer devuelve la cola anterior, también cuando una orden sustituyó a otra', () => {
    const s = open()
    s.put({ ...go, legs: [...go.legs] })
    s.put({ type: 'compuerta', gate: 'compuerta', action: 'cerrar' })
    s.put({ type: 'ruta', train: 'gaviota', legs: [{ track: 'norte', to: 'hospital', mode: 'para' }], here: 'para' })
    expect(s.queue).toHaveLength(2)
    s.undo()
    expect(s.queue[0]).toMatchObject({ legs: [{ to: 'mercado' }] })
    s.undo()
    expect(s.queue).toHaveLength(1)
    s.undo()
    expect(s.queue).toHaveLength(0)
    expect(s.undo()).toBe(false)
  })
  it('una orden que no vale deja la cola intacta', () => {
    const s = open()
    s.put({ ...go, legs: [...go.legs] })
    const issues = s.put({ type: 'ruta', train: 'gaviota', legs: [{ track: 'puente', to: 'parque', mode: 'para' }], here: 'para' })
    expect(issues[0]?.code).toBe('ruta-rota')
    expect(s.queue).toHaveLength(1)
  })
  it('planificar y mirar la previsión no cambia el estado', () => {
    const s = open(), print = fingerprint(s.state)
    s.put({ ...go, legs: [...go.legs] })
    expect(s.forecast.steps.length).toBeGreaterThan(3)
    expect(fingerprint(s.state)).toBe(print)
  })
})
