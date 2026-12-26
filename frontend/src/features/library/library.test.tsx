import { QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { api, ApiError, uploadAsset } from '@/api/client'
import { queryClient } from '@/api/queries'
import { asset, match } from '@/features/setup/fixtures'
import { fmtBytes, seasonOf } from './format'
import { ImportDialog } from './ImportDialog'
import { EditMatchDialog } from './MatchDialogs'
import { nextStep, scoreLine } from './MatchRow'
import { suggestTitle } from './title'

vi.mock('@/api/client', async (original) => ({ ...(await original<typeof import('@/api/client')>()), uploadAsset: vi.fn(() => Promise.resolve({})) }))

describe('título sugerido', () => {
  it.each([
    ['Unionistas_vs_Real-Prueba.mp4', 'Unionistas vs Real Prueba', null],
    ['2025-03-02 Norte-Sur jornada 3.mp4', 'Norte-Sur jornada 3', '2025-03-02'],
    ['2025-03-02 jornada 12.MOV', 'Jornada 12', '2025-03-02'],
    ['final copa 02-03-2025.mp4', 'Final copa', '2025-03-02'],
    ['VID_20250302_113000.mp4', 'Partido del 2 de marzo de 2025', '2025-03-02'],
    ['IMG_0042.MOV', 'IMG_0042', null],
    ['/Volumes/Disco/amistoso.mp4', 'Amistoso', null],
  ])('%s', (file, title, date) => { expect(suggestTitle(file)).toEqual({ title, date }) })
  it('no toma por fecha un número imposible', () => { expect(suggestTitle('partido 20251345.mp4').date).toBeNull() })
  it('sigue al tipo de vídeo', () => { expect(suggestTitle('VID_20250302.mp4', 'training').title).toBe('Entrenamiento del 2 de marzo de 2025') })
})

it('la temporada va de agosto a julio', () => {
  expect(seasonOf('2025-03-02')).toBe('2024-25')
  expect(seasonOf('2025-08-20')).toBe('2025-26')
  expect(seasonOf('1999-10-01')).toBe('1999-00')
})
it('un tamaño desconocido no es cero', () => { expect([fmtBytes(null), fmtBytes(0), fmtBytes(5_000_000_000)]).toEqual(['–', '0 B', '5 GB']) })
it('sin marcador no inventa un 0-0', () => {
  expect(scoreLine(match({ home_team_name: 'Norte', away_team_name: 'Sur' }))).toBe('Norte – Sur')
  expect(scoreLine(match({ home_team_name: 'Norte', away_team_name: 'Sur', score_home: 0, score_away: 0 }))).toBe('Norte 0 – 0 Sur')
  expect(scoreLine(match())).toBe('')
})
it('propone lo siguiente que toca', () => {
  expect(nextStep(match({ n_assets: 0 }))).toBeNull()
  expect(nextStep(match())?.to).toBe('configurar')
  expect(nextStep(match({ n_events: 8 }))?.to).toBe('editor')
  expect(nextStep(match({ n_events: 8, n_open_reviews: 3 }))).toEqual({ to: 'revision', label: 'Revisar 3 propuestas' })
})

describe('importar', () => {
  const file = (name: string) => new File(['x'], name, { type: name.endsWith('.txt') ? 'text/plain' : 'video/mp4' })
  const imported = vi.fn()
  const open = (files: File[] = [], m: { id: string; title: string } | null = null) =>
    render(<MemoryRouter><QueryClientProvider client={queryClient}><ImportDialog projectId="pr" initial={files} match={m} onClose={() => undefined} onImported={imported} /></QueryClientProvider></MemoryRouter>)
  const title = () => screen.getByLabelText<HTMLInputElement>('Título')
  beforeEach(() => {
    HTMLDialogElement.prototype.showModal = function () { this.open = true }
    vi.spyOn(api, 'teams').mockResolvedValue([])
    vi.spyOn(api, 'formats').mockResolvedValue([])
    vi.spyOn(api, 'createMatch').mockResolvedValue(match({ id: 'nuevo' }))
    vi.spyOn(api, 'deleteMatch').mockResolvedValue(undefined as never)
  })
  afterEach(() => { vi.restoreAllMocks(); vi.mocked(uploadAsset).mockClear(); imported.mockClear(); queryClient.clear() })

  it('sugiere el título del primer archivo y sube todos al mismo partido, en orden', async () => {
    open([file('norte-sur 2.mp4'), file('norte-sur 1.mp4'), file('notas.txt')])
    await waitFor(() => expect(title().value).toBe('Norte-sur 1'))
    expect(screen.getByText(/No se han añadido: notas.txt/)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Importar' }))
    await waitFor(() => expect(imported).toHaveBeenCalledWith('nuevo'))
    expect(vi.mocked(api.createMatch).mock.calls[0][0]).toMatchObject({ project_id: 'pr', title: 'Norte-sur 1', kind: 'match', score_home: null, date: null })
    await waitFor(() => expect(uploadAsset).toHaveBeenCalledTimes(2))
    expect(vi.mocked(uploadAsset).mock.calls.map(([id, f]) => [id, f.name])).toEqual([['nuevo', 'norte-sur 1.mp4'], ['nuevo', 'norte-sur 2.mp4']])
  })
  it('respeta el título escrito aunque cambien los archivos', async () => {
    open([file('copa_norte.mp4')])
    await waitFor(() => expect(title().value).toBe('Copa norte'))
    fireEvent.change(title(), { target: { value: 'Amistoso' } })
    fireEvent.change(screen.getByTestId('archivo'), { target: { files: [file('0 otro.mp4')] } })
    await screen.findByText('0 otro.mp4')
    expect(title().value).toBe('Amistoso')
  })
  it('la fecha del nombre se va si se cambia de archivo, y la escrita a mano se queda', async () => {
    open([file('2025-03-02 derbi.mp4')])
    await waitFor(() => expect(screen.getByLabelText<HTMLInputElement>('Fecha').value).toBe('2025-03-02'))
    expect(screen.getByLabelText<HTMLInputElement>('Temporada').value).toBe('2024-25')
    fireEvent.click(screen.getByRole('button', { name: 'Quitar 2025-03-02 derbi.mp4' }))
    await waitFor(() => expect(screen.getByLabelText<HTMLInputElement>('Fecha').value).toBe(''))
    expect(screen.getByLabelText<HTMLInputElement>('Temporada').value).toBe('')
    fireEvent.change(screen.getByLabelText('Fecha'), { target: { value: '2024-11-30' } })
    fireEvent.change(screen.getByTestId('archivo'), { target: { files: [file('2025-03-02 derbi.mp4')] } })
    await waitFor(() => expect(title().value).toBe('Derbi'))
    expect(screen.getByLabelText<HTMLInputElement>('Fecha').value).toBe('2024-11-30')
  })
  it('sin vídeo o sin título no crea nada y dice qué falta', async () => {
    open()
    fireEvent.click(screen.getByRole('button', { name: 'Importar' }))
    expect(await screen.findByText('Elige al menos un vídeo.')).toBeTruthy()
    expect(screen.getByText('Pon un título para poder encontrarlo luego.')).toBeTruthy()
    expect(api.createMatch).not.toHaveBeenCalled()
  })
  it('si la ruta no existe, quita el partido recién creado y enseña el motivo', async () => {
    vi.spyOn(api, 'importFromPath').mockRejectedValue(new ApiError(404, 'no_existe', 'No encuentro ese archivo.', null))
    open()
    fireEvent.click(screen.getByText('Usar una ruta de este equipo'))
    fireEvent.change(screen.getByLabelText(/Ruta del archivo/), { target: { value: '/videos/derbi.mp4' } })
    fireEvent.click(screen.getByText('Dejarlo donde está'))
    await waitFor(() => expect(title().value).toBe('Derbi'))
    fireEvent.click(screen.getByRole('button', { name: 'Importar' }))
    expect(await screen.findByText('No encuentro ese archivo.')).toBeTruthy()
    expect(api.importFromPath).toHaveBeenCalledWith('nuevo', { path: '/videos/derbi.mp4', storage: 'linked' })
    expect(api.deleteMatch).toHaveBeenCalledWith('nuevo')
    expect(imported).not.toHaveBeenCalled()
  })
  it('con un partido abierto solo añade vídeo', async () => {
    open([file('segunda.mp4')], { id: 'm9', title: 'Derbi' })
    await screen.findByText('segunda.mp4')
    expect(screen.queryByLabelText('Título')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Añadir al partido' }))
    await waitFor(() => expect(imported).toHaveBeenCalledWith('m9'))
    expect(api.createMatch).not.toHaveBeenCalled()
  })
})

describe('vídeos de un partido', () => {
  const m = match({ id: 'm1', n_assets: 2, assets: [asset({ id: 'v1', filename: 'una.mp4' }), asset({ id: 'v2', filename: 'dos.mp4', storage: 'linked' })] })
  beforeEach(() => {
    HTMLDialogElement.prototype.showModal = function () { this.open = true }
    vi.spyOn(api, 'match').mockResolvedValue(m)
    vi.spyOn(api, 'formats').mockResolvedValue([])
    vi.spyOn(api, 'deleteAsset').mockResolvedValue(undefined as never)
    vi.spyOn(api, 'updateAsset').mockResolvedValue(asset())
    render(<MemoryRouter><QueryClientProvider client={queryClient}><EditMatchDialog match={m} onClose={() => undefined} /></QueryClientProvider></MemoryRouter>)
  })
  afterEach(() => { vi.restoreAllMocks(); queryClient.clear() })

  it('no borra hasta confirmar, y dice que el original enlazado no se toca', async () => {
    fireEvent.click(await screen.findByRole('button', { name: 'Borrar el vídeo dos.mp4' }))
    expect(screen.getByText(/Tu archivo original no se toca/)).toBeTruthy()
    expect(api.deleteAsset).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Borrar vídeo' }))
    await waitFor(() => expect(api.deleteAsset).toHaveBeenCalledWith('v2'))
  })
  it('guarda el nombre al salir del campo, solo si cambia', async () => {
    const name = await screen.findByLabelText('Nombre para una.mp4')
    fireEvent.blur(name)
    fireEvent.blur(name, { target: { value: ' Primera parte ' } })
    await waitFor(() => expect(api.updateAsset).toHaveBeenCalledTimes(1))
    expect(api.updateAsset).toHaveBeenCalledWith('v1', { label: 'Primera parte' })
  })
})
