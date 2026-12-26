import { describe, expect, it } from 'vitest'
import type { CriteriaCard, Job } from '@/api/types'
import type { ShortcutDef } from '@/features/editor/shortcuts'
import { relevantJobs } from '@/features/jobs/useJobs'
import { parseNumber, sameOverrides, withValue } from './criteria'
import { assign, clashes, keyOf, usedBy } from './keymap'
import { finalize, newTaxonomy, newType, optionsFrom, problemOf, withOutcomes } from './taxonomyDraft'

const def = (id: string, key: string, ...scopes: ShortcutDef['scopes']) => ({ id, label: id, key, group: 'video', scopes, repeat: false }) as ShortcutDef
const DEFS = [def('pase', 'p', 'editor'), def('tiro', 't', 'editor'), def('aceptar', 'p', 'revision')]

describe('atajos', () => {
  it('avisa de quién usa la tecla, solo dentro de la misma pantalla', () => {
    expect(usedBy(DEFS, {}, 'tiro', 'p').map((d) => d.id)).toEqual(['pase'])
    expect(usedBy(DEFS, {}, 'pase', 'p')).toEqual([])                       // «aceptar» también es P, pero en otra pantalla
    expect(clashes(DEFS, {}).size).toBe(0)
  })
  it('al quedarse con una tecla ocupada, la otra acción se queda sin ella', () => {
    const map = assign(DEFS, {}, 'tiro', 'p')
    expect(map).toEqual({ pase: '', tiro: 'p' })
    expect(clashes(DEFS, map).size).toBe(0)
    expect(keyOf(DEFS[0], map)).toBe('')
  })
  it('volver a la tecla de fábrica no deja rastro', () => { expect(assign(DEFS, { tiro: 'x' }, 'tiro', 't')).toEqual({}) })
  it('señala los choques que ya vengan guardados', () => { expect([...clashes(DEFS, { tiro: 'p' })].sort()).toEqual(['pase', 'tiro']) })
})

describe('criterios', () => {
  const card: CriteriaCard = { key: 'third_own_end', label: '', unit: '', description: '', group: '', default: 1 / 3 }
  it('solo guarda lo que se aparta del valor de fábrica', () => {
    expect(withValue({}, card, 0.4)).toEqual({ third_own_end: 0.4 })
    expect(withValue({ third_own_end: 0.4 }, card, 0.3333)).toEqual({})       // lo que se lee en pantalla es 0,3333
  })
  it('acepta coma y punto, y no convierte vacío en cero', () => { expect([parseNumber('0,25'), parseNumber('0.25'), parseNumber(''), parseNumber('x')]).toEqual([0.25, 0.25, null, null]) })
  it('la versión calculada no cuenta como cambio', () => { expect(sameOverrides({ version: 3, clip_before_s: 4 }, { clip_before_s: 4 })).toBe(true) })
})

describe('plantillas', () => {
  it('la de partida se puede guardar tal cual y sus ids salen del nombre', () => {
    const d = finalize(newTaxonomy())
    expect(problemOf(d)).toBeNull()
    expect(d.families).toEqual([{ id: 'entrenamiento', label: 'Entrenamiento' }])
    expect(d.types.map((x) => [x.id, x.family])).toEqual([['custom:ejercicio', 'entrenamiento'], ['custom:repeticion', 'entrenamiento']])
  })
  it('dos nombres iguales no comparten id, y lo ya guardado conserva el suyo', () => {
    const base = newTaxonomy()
    const saved = { id: 'custom:rondo', family: 'x', label: 'Rondo grande', kind: 'point' as const, outcomes: [], attributes: [] }
    const d = finalize({ ...base, families: [{ id: 'x', label: 'X' }], types: [saved, { ...newType('x'), label: 'Rondo' }, { ...newType('x'), label: 'Rondo' }] })
    expect(d.types.map((x) => x.id)).toEqual(['custom:rondo', 'custom:rondo_2', 'custom:rondo_3'])
  })
  it('las opciones conservan el id al añadir otras', () => {
    expect(optionsFrom('Izquierda,  Con presión, Izquierda', [{ id: 'izq', label: 'Izquierda' }])).toEqual([{ id: 'izq', label: 'Izquierda' }, { id: 'con_presion', label: 'Con presión' }])
  })
  it('un resultado que ya existe en otra etiqueta se reutiliza', () => {
    const base = newTaxonomy()
    const d = withOutcomes(base, base.types[0].id, 'Bien, Regular')
    expect(d.types[0].outcomes).toEqual(['good', 'regular'])
    expect(d.outcomes.regular).toBe('Regular')
  })
  it('dice qué falta', () => {
    const base = newTaxonomy()
    expect(problemOf({ ...base, types: [] })).toContain('al menos una etiqueta')
    expect(problemOf({ ...base, attributes: { a: { label: 'Pie', type: 'enum', options: [] } } })).toContain('«Pie» necesita opciones')
  })
})

describe('trabajos a la vista', () => {
  const job = (p: Partial<Job>) => ({ id: '1', kind: 'tracking', match_id: 'm', asset_id: 'v', status: 'done', created_at: '2026-01-01T10:00:00Z', ...p }) as Job
  it('un fallo desaparece cuando se repite con éxito', () => {
    const failed = job({ id: 'a', status: 'error' })
    expect(relevantJobs([failed]).map((j) => j.id)).toEqual(['a'])
    expect(relevantJobs([failed, job({ id: 'b', created_at: '2026-01-01T11:00:00Z' })])).toEqual([])
  })
  it('enseña los activos y una importación cancelada, no otras cancelaciones', () => {
    expect(relevantJobs([job({ id: 'a', status: 'running' }), job({ id: 'b', kind: 'cuts', status: 'canceled' }), job({ id: 'c', kind: 'ingest', status: 'canceled' })]).map((j) => j.id).sort()).toEqual(['a', 'c'])
  })
})
