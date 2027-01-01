import { QueryClientProvider } from '@tanstack/react-query'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { api } from '@/api/client'
import { queryClient } from '@/api/queries'
import type { ImportInspection, ImportResult } from '@/api/types'
import { EditorProvider, type EditorContextValue } from './context'
import { ImportEvents } from './ImportEvents'
import { draftOf, lacks, mappingOf, parseOffset, renames, setColumn } from './importMapping'
import { asset, match, period, tax } from './pruebas'

// Archivo sintético de un programa inventado. «Marca Roja» se llama igual que alguien del partido: aun así hay que decirlo.
const inspection = (extra: Partial<ImportInspection> = {}): ImportInspection => ({
  format: 'csv', ours: false, total: 3,
  columns: [{ name: 'Start', suggestion: 't', samples: ['12.5', '30'] }, { name: 'Code', suggestion: 'type', samples: ['Pase', 'Raro'] }, { name: 'Who', suggestion: 'player', samples: ['Marca Roja'] }, { name: 'Side', suggestion: 'team', samples: ['Norte'] }],
  values: { teams: ['Norte'], players: ['Marca Roja', 'Marca Azul'], types: ['Pase', 'Raro'] },
  suggestion: { provider: '', columns: { Start: 't', Code: 'type', Who: 'player', Side: 'team' }, clock: 'video', clock_offset_s: 0, teams: { Norte: 'a' }, players: { 'Marca Roja': 'yo', 'Marca Azul': null }, types: { Pase: { type: 'pass', outcome: null }, Raro: null } },
  ...extra,
})
const result = (extra: Partial<ImportResult> = {}): ImportResult => ({ dry_run: true, total: 3, created: 2, updated: 0, skipped: 1, errors: [], warnings: [], ...extra })
const m = match({ teams: [{ id: 'a', name: 'Norte' }, { id: 'b', name: 'Sur' }] as never, home_team_id: 'a', away_team_id: 'b' })
const people = [{ id: 'yo', name: 'Marca Roja', number: 7, teamId: 'a', inMatch: true }, { id: 'otra', name: 'Marca Verde', number: 9, teamId: 'a', inMatch: true }]
const editor = { match: m, asset: asset('v1'), tax, people } as unknown as EditorContextValue
const close = vi.fn()

async function open() {
  render(<MemoryRouter><QueryClientProvider client={queryClient}><EditorProvider value={editor}><ImportEvents matchId="m" assetId="v1" onClose={close} /></EditorProvider></QueryClientProvider></MemoryRouter>)
  fireEvent.change(document.querySelector('input[type=file]')!, { target: { files: [new File(['Start,Code,Who,Side\n'], 'ajeno.csv')] } })
  return await screen.findByRole('region', { name: 'Quién es cada uno' })
}
const click = (name: string | RegExp) => act(async () => { fireEvent.click(screen.getByRole('button', { name })) })
const field = (name: string | RegExp) => screen.getByLabelText(name) as HTMLSelectElement

beforeEach(() => {
  vi.restoreAllMocks(); queryClient.clear(); close.mockClear()
  HTMLDialogElement.prototype.showModal = function () { this.open = true }
  vi.spyOn(api, 'history').mockResolvedValue([])
  vi.spyOn(api, 'inspectEvents').mockResolvedValue(inspection())
})

describe('un archivo de otro programa', () => {
  it('quien se llama igual se sugiere, pero nadie queda elegido hasta decirlo', async () => {
    const send = vi.spyOn(api, 'importEvents').mockResolvedValue(result())
    await open()
    expect(field('Quién es «Marca Roja»').value).toBe('')
    expect(field('Qué equipo es «Norte»').value).toBe('')
    expect(screen.getByText('¿Es 7 · Marca Roja?')).toBeTruthy()
    expect(send).not.toHaveBeenCalled()
    fireEvent.change(field('Programa o servicio'), { target: { value: 'Programa Inventado' } })
    await click('Comprobar')
    await waitFor(() => expect(send).toHaveBeenCalledOnce())
    expect(send.mock.calls[0][1]).toMatchObject({ dry_run: true, mapping: { provider: 'Programa Inventado', teams: { Norte: null }, players: { 'Marca Roja': null, 'Marca Azul': null } } })
  })
  it('lo que se confirma es lo que se guarda, y al volver a las columnas sigue puesto', async () => {
    const send = vi.spyOn(api, 'importEvents').mockResolvedValue(result())
    await open()
    fireEvent.change(field('Programa o servicio'), { target: { value: 'Programa Inventado' } })
    await click('Sí, es 7 · Marca Roja')
    fireEvent.change(field('Quién es «Marca Azul»'), { target: { value: 'otra' } })
    fireEvent.change(field('Desfase, en segundos'), { target: { value: '-3,5' } })
    await click('Comprobar')
    await screen.findByText('2 eventos nuevos · 1 no se importa o ya está igual')
    expect(screen.getByText(/Entran como propuestas/)).toBeTruthy()
    await click('Cambiar qué es cada columna')
    expect(field('Quién es «Marca Roja»').value).toBe('yo')
    await click('Comprobar'); await screen.findByText(/Entran como propuestas/)
    await click('Importar 2 eventos')
    const last = send.mock.lastCall![1]
    expect(last.dry_run).toBe(false)
    expect(last.mapping).toMatchObject({ clock_offset_s: -3.5, players: { 'Marca Roja': 'yo', 'Marca Azul': 'otra' }, types: { Pase: { type: 'pass', outcome: null }, Raro: null } })
    await waitFor(() => expect(close).toHaveBeenCalled())
  })
  it('enseña los posibles duplicados con la jugada que ya hay, y los errores de cada fila', async () => {
    vi.spyOn(api, 'importEvents').mockResolvedValue(result({ possible_duplicates: [{ row: 2, event_id: 'ya', message: 'Puede ser la misma que «Pase».' }], errors: [{ row: 4, field: 't', message: 'Cae fuera del vídeo.' }] }))
    await open()
    fireEvent.change(field('Programa o servicio'), { target: { value: 'Programa Inventado' } })
    await click('Comprobar')
    const twin = (await screen.findByText(/Puede ser la misma/)).closest('li')!
    expect(twin.textContent).toContain('Fila 2:')
    const link = within(twin).getByRole('link', { name: /Verla en el vídeo/ })
    expect([link.getAttribute('href'), link.getAttribute('target')]).toEqual(['/partido/m/editor?evento=ya', '_blank'])
    expect(screen.getByText('1 puede estar ya en el partido')).toBeTruthy()
    expect(screen.getByText('Cae fuera del vídeo.')).toBeTruthy()
  })
  it('sin saber de dónde sale o qué columna es el tiempo no se puede comprobar, y se dice', async () => {
    await open()
    expect(screen.getByText('Di de qué programa sale el archivo.')).toBeTruthy()
    fireEvent.change(field('Programa o servicio'), { target: { value: 'X' } })
    fireEvent.change(field('Qué es «Start»'), { target: { value: '' } })
    expect(screen.getByText('Di qué columna tiene el tiempo o el minuto.')).toBeTruthy()
    expect((screen.getByRole('button', { name: 'Comprobar' }) as HTMLButtonElement).disabled).toBe(true)
  })
  it('si cambia la columna de los nombres, se vuelven a leer del archivo', async () => {
    const look = vi.mocked(api.inspectEvents)
    await open()
    look.mockResolvedValue(inspection({ values: { teams: ['Norte'], players: ['Dorsal 7'], types: ['Pase'] } }))
    fireEvent.change(field('Qué es «Who»'), { target: { value: 'player_number' } })
    expect(await screen.findByLabelText('Quién es «Dorsal 7»')).toBeTruthy()
    expect(look).toHaveBeenLastCalledWith('m', { format: 'csv', content: 'Start,Code,Who,Side\n', columns: { Start: 't', Code: 'type', Who: 'player_number', Side: 'team' } })
  })
})

describe('mapeo', () => {
  it('cada dato sale de una sola columna, y el tiempo no se lee de dos sitios', () => {
    const before = { A: 't', B: 'type', C: null }
    expect(setColumn(before, 'C', 'type')).toEqual({ A: 't', B: null, C: 'type' })
    expect(setColumn(before, 'C', 'minute')).toEqual({ A: null, B: 'type', C: 'minute' })
    expect(setColumn({ A: 'minute', B: 'second', C: null }, 'C', 't')).toEqual({ A: null, B: null, C: 't' })
    expect(renames(before, setColumn(before, 'C', 'notes'))).toBe(false)
    expect(renames(before, setColumn(before, 'C', 'team'))).toBe(true)
  })
  it('el desfase admite coma y signo, y no se traga lo que no es un número', () => {
    expect(['', '8', '-3,5', '+2.25', '1:08', 'ocho'].map(parseOffset)).toEqual([0, 8, -3.5, 2.25, null, null])
  })
  it('un reloj por parte necesita saber la parte, salvo que solo haya una', () => {
    const i = inspection(), d = { ...draftOf(i), provider: 'X', clock: 'period' as const }
    expect(lacks(d, i, 2)).toEqual(['editor.falta_parte'])
    expect(lacks(d, i, [period('p1', 1)].length)).toEqual([])
  })
  it('un tipo que se dice que no se importa va como null aunque hubiera propuesta', () => {
    const i = inspection()
    expect(mappingOf({ ...draftOf(i), types: { Pase: null, Raro: { type: 'shot', outcome: 'goal' } } }, i).types).toEqual({ Pase: null, Raro: { type: 'shot', outcome: 'goal' } })
  })
})
