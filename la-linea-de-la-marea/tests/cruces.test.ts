import { expect, it } from 'vitest'
import { compile, initialState, rescued, resolveTurn } from '../src/engine/index.ts'
import { cruces, esperas, ordenes } from './cruces.ts'
import { checkInvariants, shuffled } from './engine/fixtures.ts'

it.each([['tal cual', cruces], ['con las listas barajadas', shuffled(cruces, 'otra')]])('tres trenes por vía única esperan a quien toca, %s', (_, source) => {
  const b = compile(source)
  let s = initialState(b)
  const waits: unknown[] = []
  for (const orders of ordenes) {
    const r = resolveTurn(b, s, orders)
    if (!r.ok) throw new Error(JSON.stringify(r.issues))
    s = r.state
    checkInvariants(b, s)
    waits.push(...r.events.filter(e => e.type === 'espera').map(e => [s.turn, e.train, e.reason, e.other]).sort())
  }
  expect(waits).toEqual(esperas)
  expect(rescued(s)).toBe(80)
})
