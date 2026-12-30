import { QueryClientProvider } from '@tanstack/react-query'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import type { ReactNode } from 'react'
import { MemoryRouter } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { api, ApiError } from '@/api/client'
import { queryClient } from '@/api/queries'
import type { Job } from '@/api/types'
import { Toasts } from '@/ui'
import { FoldersSection } from './FoldersSection'
import { BackupsSection } from './SystemSections'

const show = (node: ReactNode) => render(<MemoryRouter><QueryClientProvider client={queryClient}>{node}<Toasts /></QueryClientProvider></MemoryRouter>)
beforeEach(() => queryClient.clear())
afterEach(() => vi.restoreAllMocks())

describe('carpetas de tus vídeos', () => {
  const FIXED = { path: '/u/Movies', fixed: true, exists: true }
  /** Un servidor de mentira que guarda lo añadido. */
  const server = (own: string[]) => {
    const view = () => ({ dirs: [FIXED, ...own.map((path) => ({ path, fixed: false, exists: path !== '/Volumes/Disco' }))] })
    vi.spyOn(api, 'importDirs').mockImplementation(async () => view())
    return vi.spyOn(api, 'setImportDirs').mockImplementation(async (paths) => { own = paths; return view() })
  }
  it('las de siempre no se quitan; de un disco sin conectar se dice que no está', async () => {
    server(['/Volumes/Disco'])
    show(<FoldersSection />)
    const [movies, disk] = await screen.findAllByRole('listitem')
    expect(within(movies).queryByRole('button')).toBeNull()
    expect(within(disk).getByText(/conéctalo/)).toBeTruthy()
    expect(within(disk).getByRole('button', { name: 'Quitar la carpeta /Volumes/Disco' })).toBeTruthy()
  })
  it('añadir y quitar mandan solo las de la persona', async () => {
    const save = server(['/Volumes/Disco'])
    show(<FoldersSection />)
    fireEvent.change(await screen.findByLabelText(/Añadir una carpeta/), { target: { value: ' D:\\Partidos ' } })
    fireEvent.click(screen.getByRole('button', { name: 'Añadir' }))
    expect(await screen.findByText('D:\\Partidos')).toBeTruthy()
    expect(save).toHaveBeenLastCalledWith(['/Volumes/Disco', 'D:\\Partidos'])
    fireEvent.click(screen.getByRole('button', { name: 'Quitar la carpeta /Volumes/Disco' }))
    await waitFor(() => expect(screen.queryByText('/Volumes/Disco')).toBeNull())
    expect(save).toHaveBeenLastCalledWith(['D:\\Partidos'])
  })
  it('si no se puede añadir, el motivo sale junto al campo y no se pierde lo escrito', async () => {
    server([]).mockRejectedValue(new ApiError(422, 'carpeta_no_valida', 'No se puede añadir el disco entero.', null))
    show(<FoldersSection />)
    const field = await screen.findByLabelText<HTMLInputElement>(/Añadir una carpeta/)
    fireEvent.change(field, { target: { value: '/' } })
    fireEvent.click(screen.getByRole('button', { name: 'Añadir' }))
    expect(await screen.findByText('No se puede añadir el disco entero.')).toBeTruthy()
    expect([field.value, field.getAttribute('aria-invalid')]).toEqual(['/', 'true'])
  })
})

describe('copia de seguridad en segundo plano', () => {
  const job = (status: Job['status'], progress = 0.4) => ({ id: 'j1', kind: 'backup', status, progress, stage: '', stages_done: [], message: '', payload: {}, result: null, error: null, match_id: null, asset_id: null, cancel_requested: false, created_at: '2026-01-01T10:00:00Z', started_at: null, finished_at: null }) as unknown as Job
  const setJobs = (jobs: Job[]) => vi.spyOn(api, 'jobs').mockResolvedValue(jobs)
  beforeEach(() => {
    vi.spyOn(api, 'backups').mockResolvedValue([])
    vi.spyOn(api, 'storage').mockRejectedValue(new Error('sin datos'))
  })
  it('enseña por dónde va, se puede cancelar y avisa al acabar', async () => {
    setJobs([])
    const start = vi.spyOn(api, 'startBackup').mockResolvedValue(job('queued', 0)), cancel = vi.spyOn(api, 'cancelJob').mockResolvedValue(job('canceled'))
    show(<BackupsSection />)
    fireEvent.click(await screen.findByLabelText(/Incluir también los vídeos/))
    setJobs([job('running')])
    fireEvent.click(screen.getByRole('button', { name: 'Crear copia' }))
    expect((await screen.findByRole('progressbar')).getAttribute('aria-valuenow')).toBe('40')
    expect(start).toHaveBeenCalledExactlyOnceWith(true)
    expect(screen.queryByRole('button', { name: 'Crear copia' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Cancelar: Copia de seguridad' }))
    await waitFor(() => expect(cancel).toHaveBeenCalledWith('j1'))
    setJobs([job('done', 1)])
    await act(async () => { await queryClient.invalidateQueries({ queryKey: ['jobs'] }) })
    expect(await screen.findByText(/Copia creada/)).toBeTruthy()
    expect(api.backups).toHaveBeenCalledTimes(2)
    expect(screen.getByRole('button', { name: 'Crear copia' })).toBeTruthy()
  })
  it('la orden de recuperar se puede pegar tal cual, con la última copia y desde cualquier carpeta', async () => {
    setJobs([])
    vi.spyOn(api, 'health').mockResolvedValue({ program_cd: "cd '/Users/u/Mis cosas/Dante-Gayo'" } as Awaited<ReturnType<typeof api.health>>)
    vi.spyOn(api, 'backups').mockResolvedValue([{ name: 'entrelineas-2.zip', url: '/b/2', created_at: '2026-12-30T10:00:00Z', size_bytes: 1, includes_video: true }] as Awaited<ReturnType<typeof api.backups>>)
    show(<BackupsSection />)
    const order = "cd '/Users/u/Mis cosas/Dante-Gayo'/backend && uv run entrelineas restaurar entrelineas-2.zip"
    expect(await screen.findByText(order)).toBeTruthy()
    expect(screen.getByText(order.replace('restaurar', 'restaurar --forzar'))).toBeTruthy()
  })
  it('un nombre con espacios va entre comillas, y sin copias se pide el archivo en vez de inventar uno', async () => {
    setJobs([])
    vi.spyOn(api, 'health').mockResolvedValue({ program_cd: 'cd /u/Dante-Gayo' } as Awaited<ReturnType<typeof api.health>>)
    const list = vi.spyOn(api, 'backups').mockResolvedValue([{ name: 'de Ana\'s (1).zip', url: '/b/2', created_at: '2026-12-30T10:00:00Z', size_bytes: 1, includes_video: true }] as Awaited<ReturnType<typeof api.backups>>)
    const { unmount } = show(<BackupsSection />)
    expect(await screen.findByText("cd /u/Dante-Gayo/backend && uv run entrelineas restaurar 'de Ana'\\''s (1).zip'")).toBeTruthy()
    unmount(); queryClient.clear(); list.mockResolvedValue([])
    show(<BackupsSection />)
    expect(await screen.findByText(/arrastra detrás tu archivo/)).toBeTruthy()
    expect(document.body.textContent).not.toContain('copia.zip')
  })
  it('una copia que ya estaba hecha al entrar no se anuncia', async () => {
    setJobs([job('done', 1)])
    show(<BackupsSection />)
    await screen.findByText('Todavía no has hecho ninguna copia.')
    expect(api.backups).toHaveBeenCalledTimes(1)
  })
})
