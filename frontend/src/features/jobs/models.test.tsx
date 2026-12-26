import { QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { api } from '@/api/client'
import { queryClient } from '@/api/queries'
import type { AnalysisProfile, Hardware, Job } from '@/api/types'
import { defaultProfile, ModelsDownload } from './ModelsDownload'

const profile = (id: string, available: boolean) => ({ id, available, recommended: id === 'rapido' }) as AnalysisProfile
const hardware = (installed: boolean) => ({ models: [{ id: 'a', size_mb: 20.2, installed }, { id: 'b', size_mb: 35.9, installed }] }) as unknown as Hardware
const job = (status: Job['status']) => ({ id: 'j1', kind: 'models', status, progress: 0.4, message: 'Descargando YOLOX-tiny', created_at: '2026-01-01', match_id: null, asset_id: null, error: null }) as unknown as Job
const show = (h: Hardware) => render(<MemoryRouter><QueryClientProvider client={queryClient}><ModelsDownload hardware={h} /></QueryClientProvider></MemoryRouter>)

beforeEach(() => queryClient.clear())
afterEach(() => vi.restoreAllMocks())

it('propone el recomendado si está instalado, y si no el que funcione', () => {
  expect(defaultProfile([profile('basico', true), profile('rapido', true), profile('detallado', true)]).id).toBe('rapido')
  expect(defaultProfile([profile('basico', true), profile('rapido', false)]).id).toBe('basico')
})
it('descarga los modelos que faltan con un botón y enseña cómo va', async () => {
  const jobs = vi.spyOn(api, 'jobs').mockResolvedValue([])
  const start = vi.spyOn(api, 'downloadModels').mockImplementation(async () => { jobs.mockResolvedValue([job('running')]); return job('queued') })
  show(hardware(false))
  fireEvent.click(await screen.findByRole('button', { name: 'Descargar los modelos (56 MB)' }))
  await waitFor(() => expect(start).toHaveBeenCalledOnce())
  expect(await screen.findByText('Descarga de los modelos')).toBeTruthy()
  expect(screen.queryByRole('button', { name: /Descargar los modelos/ })).toBeNull()
})
it('con todo instalado no molesta', () => {
  vi.spyOn(api, 'jobs').mockResolvedValue([])
  expect(show(hardware(true)).container.textContent).toBe('')
})
