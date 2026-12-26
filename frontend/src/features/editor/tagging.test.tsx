import { act, renderHook, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { api } from '@/api/client'
import type { MatchEvent } from '@/api/types'
import { event, tax } from './pruebas'
import { answerOf, applyPatch, eventDraft, nextStep, refinePatch, refineSteps } from './tagging'
import { useTagging } from './useTagging'

const [reception, press] = tax.types
const ctx = { t: 12.48, assetId: 'v1', playerId: 'yo' }

describe('qué se crea y qué se pregunta', () => {
  it('un evento puntual va al fotograma actual aunque haya un rango marcado; un episodio ocupa el rango', () => {
    const range = { start: 10, end: 14 }
    expect(eventDraft(reception, { ...ctx, range })).toMatchObject({ t: 12.48, t_end: null, player_id: 'yo' })
    expect(eventDraft(press, { ...ctx, range })).toMatchObject({ t: 10, t_end: 14 })
  })
  it('pregunta resultado y atributos de elegir; ni los calculables ni los de escribir', () => {
    expect(refineSteps(tax, reception).map((s) => s.id)).toEqual(['outcome', 'scan', 'turned'])
  })
  it('en un sí o no, «No se ve» se ofrece solo donde el servidor lo admite', () => {
    const only = (attr: string, extra: object) => refineSteps({ ...tax, attributes: { [attr]: { label: attr, type: 'bool', ...extra } } } as typeof tax, { ...reception, outcomes: [], attributes: [attr] })[0].options.map((o) => o.value)
    expect(only('turned', { unknown: true })).toEqual([true, false, 'unknown'])
    expect(only('propio', {})).toEqual([true, false])
  })
  it('responder no pisa los demás atributos y borrar deja el dato sin contestar, no en falso', () => {
    const e = { outcome: null, attrs: { scan: 'yes' } as Record<string, unknown> }
    const turned = applyPatch(e, refinePatch('turned', false))
    expect(turned.attrs).toEqual({ scan: 'yes', turned: false })
    expect(answerOf(applyPatch(turned, refinePatch('turned', null)), 'turned')).toBeNull()
  })
  it('«no» es una respuesta: no se vuelve a preguntar', () => {
    const steps = refineSteps(tax, reception)
    expect(nextStep(steps, { outcome: 'success', attrs: { turned: false } })).toBe(1)
    expect(nextStep(steps, { outcome: 'success', attrs: { turned: false, scan: 'no' } })).toBe(-1)
  })
})

describe('refinar lo último con el teclado', () => {
  beforeEach(() => vi.restoreAllMocks())
  const setup = () => {
    let release: (e: MatchEvent) => void = () => undefined
    const create = vi.spyOn(api, 'createEvent').mockImplementation(() => new Promise((ok) => { release = ok }))
    const update = vi.spyOn(api, 'updateEvent').mockImplementation(async (id, p) => event(id, 12.48, { attrs: { ...(p.attrs as object) } }))
    const { result } = renderHook(() => useTagging('m', tax))
    return { result, create, update, release: (id: string) => act(async () => release(event(id, 12.48))) }
  }

  it('se puede responder antes de que el servidor conteste; los cambios salen después y en orden', async () => {
    const { result, update, release } = setup()
    act(() => result.current.create(reception, ctx))
    await act(async () => undefined)
    act(() => result.current.answerNth(1))                    // resultado: completado
    act(() => result.current.answerNth(2))                    // miró: no
    expect(result.current.last).toMatchObject({ outcome: 'success', attrs: { scan: 'no' }, step: 2 })
    expect(update).not.toHaveBeenCalled()
    await release('e1')
    await waitFor(() => expect(update).toHaveBeenCalledTimes(2))
    expect(update.mock.calls).toEqual([['e1', { outcome: 'success' }], ['e1', { attrs: { scan: 'no' } }]])
  })

  it('con otro evento creado, las respuestas van al nuevo', async () => {
    const { result, update, release } = setup()
    act(() => result.current.create(reception, ctx))
    await act(async () => undefined); await release('e1')
    act(() => result.current.create(reception, { ...ctx, t: 20 }))
    await act(async () => undefined); await release('e2')
    act(() => result.current.answerNth(2))
    await waitFor(() => expect(update).toHaveBeenCalledExactlyOnceWith('e2', { outcome: 'fail' }))
  })

  it('una opción que no existe no hace nada, y saltar pasa a la siguiente sin guardar', async () => {
    const { result, update, release } = setup()
    act(() => result.current.create(reception, ctx))
    await act(async () => undefined); await release('e1')
    act(() => result.current.answerNth(9))
    expect(result.current.last?.step).toBe(0)
    act(() => result.current.skip())
    expect(result.current.last?.step).toBe(1)
    expect(update).not.toHaveBeenCalled()
  })

  it('la misma tecla cierra el episodio abierto en vez de empezar otro', async () => {
    const { result, create, update, release } = setup()
    act(() => result.current.create(press, ctx))
    await act(async () => undefined); await release('q1')
    expect(result.current.last?.open).toBe(true)
    act(() => result.current.create(press, { ...ctx, t: 17 }))
    await waitFor(() => expect(update).toHaveBeenCalledExactlyOnceWith('q1', { t_end: 17 }))
    expect(create).toHaveBeenCalledTimes(1)
    expect(result.current.last?.open).toBe(false)
  })

  it('si la creación falla, no se intenta guardar respuestas de un evento que no existe', async () => {
    vi.spyOn(api, 'createEvent').mockRejectedValue(new Error('sin conexión'))
    const update = vi.spyOn(api, 'updateEvent')
    const { result } = renderHook(() => useTagging('m', tax))
    act(() => { result.current.create(reception, ctx); result.current.answerNth(1) })
    await waitFor(() => expect(result.current.last).toBeNull())
    expect(update).not.toHaveBeenCalled()
  })
})
