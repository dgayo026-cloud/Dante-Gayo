import { QueryClientProvider } from '@tanstack/react-query'
import { render, screen } from '@testing-library/react'
import { createMemoryRouter, Outlet, RouterProvider } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { api } from '@/api/client'
import { queryClient } from '@/api/queries'
import type { AnalysisRun, MatchDetail } from '@/api/types'
import { tax } from '@/features/editor/pruebas'
import { asset, match } from '@/features/setup/fixtures'
import { Component as BeforeReceivingPage } from './BeforeReceivingPage'
import { Component as EditorPage } from './EditorPage'
import { Component as ReviewPage } from './ReviewPage'

const run = (kind: string, stats: object = {}) => ({ id: kind, asset_id: 'v1', kind, status: 'done', is_active: true, profile: 'equilibrado', t_start: 0, t_end: 60, stats }) as unknown as AnalysisRun
const open = (Page: () => React.ReactNode, m: MatchDetail = match()) => {
  const router = createMemoryRouter([{ element: <Outlet context={m} />, children: [{ path: '/', element: <Page /> }] }])
  render(<QueryClientProvider client={queryClient}><RouterProvider router={router} /></QueryClientProvider>)
}
beforeEach(() => {
  queryClient.clear()
  for (const k of Object.keys(api) as (keyof typeof api)[]) if (!k.endsWith('Url')) vi.spyOn(api, k as 'projects').mockImplementation(() => new Promise(() => undefined))
  vi.spyOn(api, 'taxonomies').mockResolvedValue([{ id: 't', archived: false, definition: tax }] as never); vi.spyOn(api, 'reviewItems').mockResolvedValue([])
})
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals() })

describe('Revisión vacía', () => {
  it.each([
    ['sin seguimiento', [], 'Todavía no hay nada que revisar', null],
    ['con seguimiento y sin buscar', [run('tracking')], 'Todavía no se han buscado jugadas', 'Proponer jugadas'],
    ['buscado y sin encontrar', [run('tracking'), run('proposals', { proposed: 0, found: 0, ball_visible_s: 9 })], 'No hay jugadas que revisar', 'Buscar jugadas otra vez'],
    ['todo contestado', [run('tracking'), run('proposals', { proposed: 4, found: 4 })], 'Nada pendiente', 'Buscar jugadas otra vez'],
  ])('%s', async (_, runs, title, button) => {
    vi.spyOn(api, 'runs').mockResolvedValue(runs)
    open(ReviewPage)
    expect(await screen.findByText(title)).toBeTruthy()
    if (button) expect(screen.getByRole('button', { name: button })).toBeTruthy()
    else expect(screen.getByRole('link', { name: 'Seguir a los jugadores' }).getAttribute('href')).toBe('/partido/m/configurar?paso=jugador')
  })
})

describe.each([['Editor', EditorPage], ['Antes de recibir', BeforeReceivingPage]])('%s sin vídeo que ver', (_, Page) => {
  it('si no se pudo preparar, dice por qué y deja reintentarlo', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { status: 409 })))
    open(Page, match({ assets: [asset({ play_url: null, status: 'error', error: { message: 'El archivo está dañado.', usable: '' } as never })] }))
    expect(await screen.findByText(/El archivo está dañado/)).toBeTruthy()
    expect(await screen.findByRole('button', { name: 'Volver a preparar el vídeo' })).toBeTruthy()
  })
})
