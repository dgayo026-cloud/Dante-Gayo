import { QueryClientProvider } from '@tanstack/react-query'
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { MemoryRouter } from 'react-router'
import { describe, expect, it, vi } from 'vitest'
import { queryClient } from '@/api/queries'
import type { Ref, Report, Statement } from '@/api/types'
import { hiddenOf, setText, textOf, toggleHidden, type Edits } from './edits'
import { ReportBody } from './ReportBody'
import { evidenceCount } from './StatementLine'

const ref = (kind: Ref['kind'], id: string, over: Partial<Ref> = {}): Ref => ({ kind, id, label: `${id} · Pérdida`, ...over })
const statement = (id: string, text: string, refs: Ref[]): Statement => ({ id, text, refs, tone: 'review' })
const base = {
  id: 'r', match_ids: ['m'], params: {}, edits: {},
  content: { pitch: null, sections: [
    { id: 'decisiones', title: 'Decisiones', kind: 'statements', statements: [statement('a', '2 pérdidas en tu campo.', [ref('event', 'e1'), ref('event', 'e2'), ref('metric', 'losses', { label: 'Pérdidas' })]), statement('b', '1 pase clave.', [ref('event', 'e3')])] },
    { id: 'notas', title: 'Notas', kind: 'text', text: '' },
  ] },
} as unknown as Report

/** Como la página: cada cambio sustituye a los anteriores. */
function Page({ first = {}, params = {}, editing = true, onEvidence = vi.fn() }: { first?: Edits; params?: Report['params']; editing?: boolean; onEvidence?: () => void }) {
  const [edits, setEdits] = useState<Edits>(first)
  return <QueryClientProvider client={queryClient}><MemoryRouter><ReportBody report={{ ...base, params, edits }} editing={editing} onEdits={setEdits} onEvidence={onEvidence} /><output data-testid="edits">{JSON.stringify(edits)}</output></MemoryRouter></QueryClientProvider>
}
const saved = () => JSON.parse(screen.getByTestId('edits').textContent!) as Edits

describe('cambios de un informe', () => {
  it('un texto igual o vacío vuelve al calculado en vez de guardarse', () => {
    const edits = setText({ hidden: ['x'] }, 'statement:a', '  Mi frase ', 'Calculada')
    expect(edits).toEqual({ hidden: ['x'], 'statement:a': 'Mi frase' })
    expect(textOf(edits, 'statement:a', 'Calculada')).toBe('Mi frase')
    expect(setText(edits, 'statement:a', '', 'Calculada')).toEqual({ hidden: ['x'] })
    expect(setText(edits, 'statement:a', 'Calculada ', 'Calculada')).toEqual({ hidden: ['x'] })
  })
  it('ocultar y mostrar no toca lo escrito', () => {
    const off = toggleHidden({ 'statement:a': 'Mía' }, 'section:b')
    expect([...hiddenOf(off)]).toEqual(['section:b'])
    expect(toggleHidden(off, 'section:b')).toEqual({ 'statement:a': 'Mía', hidden: [] })
  })
})

describe('editar un informe', () => {
  it('cambia una frase, oculta otra y conserva las dos cosas', async () => {
    render(<Page />)
    await userEvent.click(screen.getByRole('button', { name: 'Editar: 2 pérdidas en tu campo.' }))
    const box = screen.getByRole('textbox')
    await userEvent.clear(box); await userEvent.type(box, 'Las dos, por pasar tarde.')
    await userEvent.click(screen.getByRole('button', { name: 'Guardar' }))
    await userEvent.click(screen.getByRole('button', { name: 'Ocultar esta frase: 1 pase clave.' }))
    expect(saved()).toEqual({ 'statement:a': 'Las dos, por pasar tarde.', hidden: ['statement:b'] })
    expect(screen.getByText('Las dos, por pasar tarde.')).toBeTruthy()
    expect(screen.getByText('Texto tuyo')).toBeTruthy()
    await userEvent.click(screen.getByRole('button', { name: 'Volver al texto calculado' }))
    expect(screen.getByText('2 pérdidas en tu campo.')).toBeTruthy()
    expect(saved()).toEqual({ hidden: ['statement:b'] })
  })
  it('Escape deja el texto como estaba', async () => {
    render(<Page />)
    await userEvent.click(screen.getByRole('button', { name: 'Editar: 1 pase clave.' }))
    await userEvent.type(screen.getByRole('textbox'), ' No guardar{Escape}')
    expect(screen.queryByRole('textbox')).toBeNull()
    expect(saved()).toEqual({})
  })
  it('lo oculto desaparece al terminar de editar', () => {
    render(<Page editing={false} first={{ hidden: ['statement:b', 'section:notas'] }} />)
    expect(screen.queryByText('1 pase clave.')).toBeNull()
    expect(screen.queryByText('Notas')).toBeNull()
    expect(screen.queryByRole('button', { name: /Editar|Ocultar/ })).toBeNull()
  })
  it('si el dato cambió después de escribir, lo avisa con lo que dice ahora el cálculo', () => {
    render(<Page first={{ 'statement:a': 'Tres pérdidas.' }} params={{ review_edits: ['statement:a'] }} />)
    expect(screen.getByText(/Ahora el cálculo dice: «2 pérdidas en tu campo\.»/)).toBeTruthy()
  })
})

describe('cada frase lleva a su prueba', () => {
  it('abre exactamente las jugadas de las que sale y enlaza la métrica', async () => {
    const open = vi.fn()
    render(<Page editing={false} onEvidence={open} />)
    const line = within(screen.getByText('2 pérdidas en tu campo.').closest('.stm') as HTMLElement)
    await userEvent.click(line.getByRole('button', { name: 'Ver las 2 jugadas' }))
    expect(open).toHaveBeenCalledWith({ title: '2 pérdidas en tu campo.', refs: (base.content.sections[0].statements ?? [])[0].refs })
    expect(line.getByRole('link', { name: 'Pérdidas' }).getAttribute('href')).toBe('/partido/m/datos?metrica=losses')
    expect(screen.getByRole('button', { name: 'e3 · Pérdida' })).toBeTruthy()
  })
  it('la misma jugada citada dos veces cuenta una', () => expect(evidenceCount([ref('event', 'e1'), ref('event', 'e1'), ref('clip', 'c'), ref('match', 'm')])).toBe(2))
})
