import { fireEvent, render, screen, within } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { event, tax } from '@/features/editor/pruebas'
import { refineSteps } from '@/features/editor/tagging'
import { crosses, matches, receptionWindow, tally, toggleFilter } from './receiving'
import { Summary } from './Receiving'

const steps = refineSteps(tax, tax.types[0]), scan = steps.find((s) => s.id === 'scan')!, turned = steps.find((s) => s.id === 'turned')!

describe('ventana de cada recepción', () => {
  it('cinco segundos por lado', () => expect(receptionWindow(100, 5, 5, 6000)).toEqual({ start: 95, end: 105, missingBefore: 0, missingAfter: 0 }))
  it('al principio y al final del vídeo se recorta y se dice cuánto falta', () => {
    expect(receptionWindow(2, 5, 5, 6000)).toEqual({ start: 0, end: 7, missingBefore: 3, missingAfter: 0 })
    expect(receptionWindow(5998, 5, 5, 6000)).toEqual({ start: 5993, end: 6000, missingBefore: 0, missingAfter: 3 })
  })
  it('para al cruzar el instante reproduciendo; no al saltar ni en la vuelta del bucle', () => {
    expect(crosses(99.97, 100.01, 100)).toBe(true)
    expect(crosses(95, 100.2, 100)).toBe(false)
    expect(crosses(105, 95, 100)).toBe(false)
    expect(crosses(100, 100.04, 100)).toBe(false)
  })
})

// El ejemplo del encargo: 13 recepciones; en 9 se ve la cabeza y miró en 6; en 4 no se ve. Y 2 sin contestar.
const answers = [...Array(6).fill('yes'), ...Array(3).fill('no'), ...Array(4).fill('unknown'), null, null] as (string | null)[]
const events = answers.map((v, i) => event(`r${i}`, i * 10, { attrs: v ? { scan: v } : {} }))

describe('resumen', () => {
  it('el denominador son solo las que se ven y se han contestado', () => {
    expect(tally(events, scan)).toEqual({ known: 9, values: [{ value: 'yes', n: 6 }, { value: 'no', n: 3 }], unseen: 4, blank: 2 })
  })
  it('«no giró» cuenta como contestado', () => {
    const r = tally([event('a', 1, { attrs: { turned: false } }), event('b', 2, { attrs: { turned: true } }), event('c', 3)], turned)
    expect(r).toEqual({ known: 2, values: [{ value: 'true', n: 1 }, { value: 'false', n: 1 }], unseen: 0, blank: 1 })
  })
  it('se lee con su denominador y con lo que no se sabe', () => {
    render(<Summary events={events} steps={steps} filter={{}} onFilter={vi.fn()} />)
    expect(screen.getByText(/^Miró por encima del hombro en/).textContent).toBe('Miró por encima del hombro en 6 de 9 recepciones en que se ve la cabeza. En 4 no se ve. Faltan 2 por contestar.')
  })
  it('una propuesta sin confirmar no entra en el recuento y se avisa', () => {
    render(<Summary events={[...events, event('x', 500, { attrs: { scan: 'yes' }, counts: false, review_status: 'proposed' })]} steps={steps} filter={{}} onFilter={vi.fn()} />)
    expect(screen.getByText(/^Miró por encima del hombro en 6 de 9/)).toBeTruthy()
    expect(screen.getByText(/^1 recepción no entra/)).toBeTruthy()
  })
  it('sin nada anotado no dice cero', () => {
    render(<Summary events={[event('a', 1)]} steps={steps} filter={{}} onFilter={vi.fn()} />)
    expect(screen.getByText(/^Aún no has anotado/)).toBeTruthy()
    expect(screen.queryByText(/ 0 de /)).toBeNull()
  })
  it('pulsar un valor filtra por él', () => {
    const onFilter = vi.fn()
    render(<Summary events={events} steps={steps} filter={{}} onFilter={onFilter} />)
    const section = screen.getByText('Miró por encima del hombro').closest('section')!
    fireEvent.click(within(section).getByText('No se ve'))
    expect(onFilter).toHaveBeenCalledExactlyOnceWith({ scan: ['unknown'] })
  })
})

describe('filtros', () => {
  it('dentro de un atributo suman; entre atributos se cruzan', () => {
    const e = event('a', 1, { attrs: { scan: 'no', turned: true } })
    expect(matches(e, { scan: ['yes', 'no'] })).toBe(true)
    expect(matches(e, { scan: ['yes', 'no'], turned: ['false'] })).toBe(false)
    expect(matches(event('b', 1), { scan: ['blank'] })).toBe(true)
    expect(matches(event('b', 1), { scan: ['unknown'] })).toBe(false)
  })
  it('quitar el último valor quita el filtro', () => expect(toggleFilter({ scan: ['yes'] }, 'scan', 'yes')).toEqual({}))
})
