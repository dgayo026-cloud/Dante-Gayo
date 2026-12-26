import { QueryClientProvider } from '@tanstack/react-query'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { api } from '@/api/client'
import { queryClient } from '@/api/queries'
import type { AssistantAnswer, MatchEvent, Project, Taxonomy, TaxonomyDef } from '@/api/types'
import { chipsOf, without } from './answer'
import { AssistantBox } from './AssistantBox'

const tax = { types: [], families: [], presets: [], outcomes: {}, attributes: { body: { label: 'Orientación corporal', options: [] } } } as unknown as TaxonomyDef
const answer: AssistantAnswer = {
  question: 'Enséñame las recepciones de espaldas', understood: true, created_collection_id: null, suggestions: [], missing: [],
  interpretation: [{ label: 'Pregunta', value: 'Enseñar jugadas' }, { label: 'Qué', value: 'Recepción' }, { label: 'Orientación corporal', value: 'De espaldas' }],
  filters: { match_id: ['m'], type: ['reception'], attr: ['body:back', 'foot:left'] } as AssistantAnswer['filters'],
  statements: [{ id: 's', text: 'Hay 1 recepción de espaldas.', tone: 'neutral', refs: [{ kind: 'event', id: 'e1', label: '00:54 · Recepción' }] }],
  events: [{ id: 'e1' }] as MatchEvent[],
}
const box = () => render(<QueryClientProvider client={queryClient}><MemoryRouter><AssistantBox matchIds={['m']} playerId="yo" onEvidence={vi.fn()} /></MemoryRouter></QueryClientProvider>)

beforeEach(() => { queryClient.clear(); vi.spyOn(api, 'taxonomies').mockResolvedValue([{ id: 'base', archived: false, definition: tax }] as unknown as Taxonomy[]); vi.spyOn(api, 'projects').mockResolvedValue([{ id: 'p' }] as unknown as Project[]) })
afterEach(() => vi.restoreAllMocks())

describe('filtros de una respuesta', () => {
  it('solo se puede quitar lo que de verdad es un filtro', () => {
    const chips = chipsOf(answer, tax)
    expect(chips.map((c) => c.keys)).toEqual([[], ['type'], ['attr']])
    expect(without(answer.filters, chips[1])).toEqual({ match_id: ['m'], attr: ['body:back', 'foot:left'] })
    // Quitar un detalle no se lleva los demás.
    expect(without(answer.filters, chips[2]).attr).toEqual(['foot:left'])
  })
})

describe('preguntar', () => {
  it('enseña lo que ha entendido y, al quitar un filtro, vuelve a buscar sin él', async () => {
    const ask = vi.spyOn(api, 'ask').mockResolvedValue(answer)
    const events = vi.spyOn(api, 'events').mockResolvedValue({ events: [{ id: 'e1', counts: true }, { id: 'e2', counts: true }, { id: 'propuesta', counts: false }] } as unknown as Awaited<ReturnType<typeof api.events>>)
    box()
    await userEvent.type(screen.getByRole('textbox'), `${answer.question}{Enter}`)
    expect(await screen.findByText('Hay 1 recepción de espaldas.')).toBeTruthy()
    expect(ask).toHaveBeenCalledWith({ question: answer.question, match_ids: ['m'], player_id: 'yo', team_id: null })
    await userEvent.click(screen.getByRole('button', { name: 'Quitar Qué: Recepción' }))
    expect(await screen.findByText('2 jugadas confirmadas con estos filtros.')).toBeTruthy()
    expect(events.mock.calls[0][0]).toMatchObject({ match_id: ['m'], attr: ['body:back', 'foot:left'] })
    expect(events.mock.calls[0][0].type).toBeUndefined()
    // La frase de antes ya no vale con otros filtros.
    expect(screen.queryByText('Hay 1 recepción de espaldas.')).toBeNull()
    // La colección se llama como lo que contiene, no como la pregunta de antes.
    const create = vi.spyOn(api, 'clipsFromEvents').mockResolvedValue({ clips: [], collection_id: 'c' })
    await userEvent.click(screen.getByRole('button', { name: 'Guardar como colección' }))
    expect(create).toHaveBeenCalledWith({ event_ids: ['e1', 'e2'], merge_overlaps: true, collection_name: 'De espaldas' })
    expect((await screen.findByRole('link', { name: 'Abrir la colección' })).getAttribute('href')).toBe('/clips/c')
    await userEvent.click(screen.getByRole('button', { name: 'Volver a la respuesta' }))
    expect(screen.queryByRole('link', { name: 'Abrir la colección' })).toBeNull()
  })
  it('una colección propuesta deja de decir que no está guardada en cuanto se guarda', async () => {
    const draft = { ...answer, statements: [{ id: 'collection:draft', text: 'Es una propuesta: la colección todavía no está guardada.', tone: 'neutral' as const, refs: [] }] }
    vi.spyOn(api, 'ask').mockImplementation(async (b) => ({ ...draft, created_collection_id: b.create_collection ? 'c' : null }))
    box()
    await userEvent.type(screen.getByRole('textbox'), 'hazme una colección{Enter}')
    expect(await screen.findByText(/todavía no está guardada/)).toBeTruthy()
    await userEvent.click(screen.getByRole('button', { name: 'Guardar como colección' }))
    expect(await screen.findByText('La colección ya está guardada.')).toBeTruthy()
    expect(screen.queryByText(/todavía no está guardada/)).toBeNull()
  })
  it('si no la entiende lo dice, sin inventar una respuesta', async () => {
    vi.spyOn(api, 'ask').mockResolvedValue({ ...answer, understood: false, interpretation: [], statements: [], events: [], suggestions: ['¿Qué pasó tras mis pérdidas?'] })
    box()
    await userEvent.type(screen.getByRole('textbox'), 'cuánto cuesta el pan{Enter}')
    await waitFor(() => expect(screen.getByText(/No he sabido qué buscar/)).toBeTruthy())
    expect(screen.queryByRole('button', { name: /Ver las/ })).toBeNull()
    expect(screen.getByRole('button', { name: '¿Qué pasó tras mis pérdidas?' })).toBeTruthy()
  })
})
