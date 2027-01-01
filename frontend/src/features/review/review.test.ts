import { expect, it } from 'vitest'
import type { ReviewItem } from '@/api/types'
import { clock, match, period } from '@/features/editor/pruebas'
import { isBounce, loopOf, markSpan, nextAfter, priority, queueOf, spanKind, spanLacks, type Span } from './review'

const m = match({ periods: [period('p1', 1), period('p2', 2)] })
const item = (id: string, impact: number, uncertainty: number, period_s: number, extra: Partial<ReviewItem> = {}) =>
  ({ id, kind: 'event_proposal', asset_id: 'v1', impact, uncertainty, t_start: period_s, t_end: period_s + 1, clock: clock('', { period_s }), payload: {}, ...extra }) as unknown as ReviewItem

const goal = item('gol', 1, 0.2, 900), pass = item('pase', 0.2, 1, 100), loss = item('perdida', 0.8, 0.9, 500), twin = item('repe', 0.8, 0.9, 200, { kind: 'duplicate' })

it('primero lo que más pesa y más dudas tiene; a igualdad, por orden de partido', () => {
  expect(priority(goal)).toBeCloseTo(0.6)
  expect(queueOf(m, [goal, pass, loss, twin], 'priority', '').map((i) => i.id)).toEqual(['repe', 'perdida', 'gol', 'pase'])
  expect(queueOf(m, [goal, pass, loss, twin], 'time', '').map((i) => i.id)).toEqual(['pase', 'repe', 'perdida', 'gol'])
  expect(queueOf(m, [goal, twin], 'priority', 'duplicate').map((i) => i.id)).toEqual(['repe'])
})
it('un peso alto nunca queda detrás de uno medio, por muchas dudas que tenga', () => {
  const sure = item('alto', 0.7, 0, 900), unsure = item('medio', 0.6, 1, 100)
  expect(priority(sure)).toBeLessThan(priority(unsure))
  expect(queueOf(m, [unsure, sure], 'priority', '').map((i) => i.id)).toEqual(['alto', 'medio'])
})
it('al responder se pasa al siguiente, y desde el último al anterior', () => {
  const q = [goal, pass, loss]
  expect([nextAfter(q, 'gol'), nextAfter(q, 'perdida'), nextAfter([goal], 'gol')]).toEqual(['pase', 'pase', null])
})
it('el bucle tiene un segundo de aire por lado y no se sale del vídeo', () => {
  expect(loopOf({ t_start: 10, t_end: 12 }, 100)).toEqual({ start: 9, end: 13 })
  expect(loopOf({ t_start: 0.2, t_end: 0.2 }, 100)).toEqual({ start: 0, end: 2 })
  expect(loopOf({ t_start: 99.5, t_end: 99.8 }, 100)).toEqual({ start: 98.5, end: 100 })
})

it('un tramo se puede marcar en cualquier orden, y si queda del revés se vuelve a pedir el otro extremo', () => {
  const none: Span = { kind: 'identity', start: null, end: null, trackId: 't1', who: 'yo' }
  expect(spanLacks(none)).toBe('editor.rv_tramo_falta')
  const end = markSpan(none, 'end', 12)
  expect(spanLacks(end)).toBeNull()       // hasta aquí, desde donde empiece su seguimiento
  expect(markSpan(end, 'start', 10)).toMatchObject({ start: 10, end: 12 })
  expect(markSpan(end, 'start', 15)).toMatchObject({ start: 15, end: null })
  expect(spanLacks({ ...end, trackId: null })).toBe('editor.rv_tramo_senala')
  expect(spanLacks({ ...end, who: null })).toBe('editor.rv_tramo_sin_quien')
})
it('solo hay tramo que corregir si detrás hay un seguimiento o un corte', () => {
  expect(spanKind(item('x', 1, 1, 0, { kind: 'cut' }))).toBe('segment')
  expect(spanKind(item('x', 1, 1, 0, { kind: 'identity_lost' }))).toBe('identity')
  expect(spanKind(item('x', 1, 1, 0))).toBeNull()
  expect(spanKind(item('x', 1, 1, 0, { kind: 'low_calibration' }))).toBeNull()
})
it('un rebote es la misma respuesta, en otro asunto y enseguida', () => {
  const last = { target: 'a', action: 'accept', at: 1000 }
  expect(isBounce(last, 'b', 'accept', 1200)).toBe(true)
  expect(isBounce(last, 'b', 'accept', 1400)).toBe(false)
  expect(isBounce(last, 'b', 'reject', 1200)).toBe(false)
  expect(isBounce(last, 'a', 'accept', 1200)).toBe(false)
  expect(isBounce(null, 'a', 'accept', 0)).toBe(false)
})
