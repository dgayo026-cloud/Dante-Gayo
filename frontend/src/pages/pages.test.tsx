import { QueryClientProvider } from '@tanstack/react-query'
import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { createMemoryRouter, Outlet, RouterProvider } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { api } from '@/api/client'
import { queryClient } from '@/api/queries'
import type { CollectionDetail, CompareResult, Match, MatchDetail, MetricValue, Player, Project, Report } from '@/api/types'
import { Toasts } from '@/ui'
import { Component as CollectionPage } from './CollectionPage'
import { Component as ComparePage } from './ComparePage'
import { Component as PitchPage } from './PitchPage'
import { Component as ReportPage } from './ReportPage'

/** Lo que una prueba no prepara se queda esperando, como con el servidor lento: así no hay errores que no vienen a cuento. */
const waiting = () => { for (const k of Object.keys(api) as (keyof typeof api)[]) if (!k.endsWith('Url')) vi.spyOn(api, k as 'projects').mockImplementation(() => new Promise(() => undefined)) }
const open = (path: string, routes: Parameters<typeof createMemoryRouter>[0]) => {
  const router = createMemoryRouter(routes, { initialEntries: [path] })
  render(<QueryClientProvider client={queryClient}><RouterProvider router={router} /><Toasts /></QueryClientProvider>)
  return router
}
beforeEach(() => { queryClient.clear(); waiting(); vi.spyOn(api, 'projects').mockResolvedValue([{ id: 'p' }] as unknown as Project[]) })
afterEach(() => vi.restoreAllMocks())

describe('Campo', () => {
  const match = { id: 'm', project_id: 'p', format: 'F11', assets: [], periods: [], segments: [], participations: [], teams: [], coverage: [], main_player_id: null, own_side: null, home_team_id: null, away_team_id: null } as unknown as MatchDetail
  it('cambia de capa y se sale aunque scrollIntoView devuelva una promesa', async () => {
    const old = Element.prototype.scrollIntoView
    Element.prototype.scrollIntoView = (() => Promise.resolve()) as unknown as typeof old
    try {
      const router = open('/campo', [{ element: <Outlet context={match} />, errorElement: <p>roto</p>, children: [{ path: 'campo', element: <PitchPage /> }, { path: 'otra', element: <p>otra pantalla</p> }] }])
      await userEvent.click(screen.getByRole('button', { name: 'Mapa de calor' }))
      expect(screen.queryByText('roto')).toBeNull()
      await act(() => router.navigate('/otra'))
      expect(screen.getByText('otra pantalla')).toBeTruthy()
    } finally { Element.prototype.scrollIntoView = old }
  })
})

describe('Colección abierta en dos pestañas', () => {
  const item = (id: string, comment = '') => ({ id: `i-${id}`, ord: 1, comment, clip: { id, match_id: 'm', asset_id: 'v', title: id, t_start: 0, t_end: 5, comment: '', tags: [], render: {}, exports: [], clock: { label: '00:10' }, match_title: 'Partido' } }) as unknown as CollectionDetail['items'][number]
  const collection = (items: CollectionDetail['items']) => ({ id: 'c', project_id: 'p', name: 'Mis clips', description: '', kind: '', n_items: items.length, duration_s: 5, items }) as unknown as CollectionDetail
  const start = async (stored: CollectionDetail['items']) => {
    let now = stored
    vi.spyOn(api, 'collection').mockImplementation(async () => collection(now))
    const put = vi.spyOn(api, 'setCollectionItems').mockImplementation(async (_, b) => { now = b.items.map((x) => ({ ...now.find((i) => i.clip.id === x.clip_id)!, comment: x.comment ?? '' })); return collection(now) })
    open('/clips/c', [{ path: '/clips/:collectionId', element: <CollectionPage /> }])
    await screen.findByLabelText(`Comentario de ${stored[0].clip.id}`)
    return { put, elsewhere: (items: CollectionDetail['items']) => { now = items } }
  }
  const sent = (put: { mock: { calls: Parameters<typeof api.setCollectionItems>[] } }) => put.mock.calls.at(-1)![1].items
  it('mover y sacar guardan lo que se ve; sin cambios fuera no hay aviso', async () => {
    const { put } = await start([item('x'), item('y'), item('z')])
    const grip = within(screen.getByRole('list', { name: 'Orden de los clips' })).getAllByRole('button', { name: /^Mover/ })[0]
    grip.focus()
    await userEvent.keyboard('{ArrowDown}')
    await waitFor(() => expect(put).toHaveBeenCalledTimes(1))
    expect(sent(put).map((x) => x.clip_id)).toEqual(['y', 'x', 'z'])
    await userEvent.click(screen.getByRole('button', { name: 'Sacar x de la colección' }))
    await waitFor(() => expect(put).toHaveBeenCalledTimes(2))
    expect(sent(put).map((x) => x.clip_id)).toEqual(['y', 'z'])
    expect(screen.queryByText(/había cambiado en otra pestaña/)).toBeNull()
  })
  it('comentar un clip no borra los que se añadieron en la otra, y se avisa', async () => {
    const { put, elsewhere } = await start([item('a'), item('b')])
    elsewhere([item('a'), item('b'), item('nuevo', 'de la otra')])
    await userEvent.type(screen.getByLabelText('Comentario de a'), 'bien visto{Enter}')
    await waitFor(() => expect(put).toHaveBeenCalled())
    expect(sent(put)).toEqual([{ clip_id: 'a', comment: 'bien visto' }, { clip_id: 'b', comment: '' }, { clip_id: 'nuevo', comment: 'de la otra' }])
    expect(await screen.findByText(/había cambiado en otra pestaña/)).toBeTruthy()
    expect(await screen.findByLabelText('Comentario de nuevo')).toBeTruthy()
  })
})

describe('Comparar', () => {
  const cell = (value: number, reason: string | null = null) => ({ id: 'passes', name: 'Pases', unit: 'pases', value, status: reason ? 'partial' : 'ok', reason, numerator: null, denominator: null, unknown: null, n: value, event_ids: [], breakdown: [], rate: null, proposed: null, coverage: { observed_min: 1, scope_min: 1, ratio: 1, basis: '' } }) as unknown as MetricValue
  const row = (metric_id: string, name: string, a: MetricValue, b: MetricValue, note: string | null = 'Cobertura distinta.') => ({ metric_id, name, unit: '', cells: [a, b], comparable: true, note, small_sample: false })
  it('se abre con las dos partes del último partido, sin filas a cero ni la misma nota en cada una', async () => {
    const m = { id: 'm', title: 'Final', date: null, main_player_id: 'yo', n_events: 9 } as unknown as Match
    vi.spyOn(api, 'players').mockResolvedValue([{ id: 'yo', name: 'Yo', is_me: true, team_id: null }] as unknown as Player[])
    vi.spyOn(api, 'teams').mockResolvedValue([])
    vi.spyOn(api, 'matches').mockResolvedValue([m])
    vi.spyOn(api, 'match').mockResolvedValue({ ...m, periods: [{ id: 'p1', name: '1ª parte' }, { id: 'p2', name: '2ª parte' }], segments: ['p1', 'p2'].map((period_id) => ({ kind: 'play', period_id })) } as unknown as MatchDetail)
    vi.spyOn(api, 'metricCards').mockResolvedValue({ metrics: ['passes', 'shots', 'goals'].map((id) => ({ id, area: 'a' })), areas: [{ id: 'a', label: 'Todo' }], criteria: [], zones: [] } as unknown as Awaited<ReturnType<typeof api.metricCards>>)
    const exposure = { played_min: 40, reviewed_min: 40 }
    const compare = vi.spyOn(api, 'compare').mockResolvedValue({ warnings: [], columns: ['0', '1'].map((key) => ({ key, label: `Columna ${key}`, exposure, role: null, format: 'F11', warnings: [] })),
      rows: [row('passes', 'Pases', cell(8, 'Falta una cámara.'), cell(5)), row('shots', 'Tiros', cell(1), cell(0)), row('goals', 'Goles', cell(0), cell(0))] } as unknown as CompareResult)
    open('/comparar', [{ path: '/comparar', element: <ComparePage /> }])
    const shown = await screen.findByRole('row', { name: /^Pases/ })
    expect(compare.mock.calls[0][0].columns.map((c) => c.query)).toEqual([{ match_ids: ['m'], player_id: 'yo', period_ids: ['p1'] }, { match_ids: ['m'], player_id: 'yo', period_ids: ['p2'] }])
    expect(within(shown).getByText('Falta una cámara.')).toBeTruthy()
    expect(screen.getAllByText(/Cobertura distinta\./)).toHaveLength(1)
    expect(screen.queryByRole('row', { name: /^Goles/ })).toBeNull()
    await userEvent.click(screen.getByRole('button', { name: /Ver 1 dato más/ }))
    expect(screen.getByRole('row', { name: /^Goles/ })).toBeTruthy()
  })
})

describe('Informe exportado', () => {
  it('se puede descargar desde el aviso y desde la cabecera', async () => {
    const report = { id: 'r', project_id: 'p', match_ids: [], player_id: null, kind: 'match', title: 'Informe', version: 1, versions: [], stale: false, exported: false, edits: {}, params: {}, source_revisions: {}, content: { generated_at: '2026-01-01', criteria_version: 1, sections: [] } } as unknown as Report
    const file = { id: 'x', kind: 'report_html', title: 'Informe', status: 'done', url: '/api/exports/x/file', params: { report_id: 'r' }, result: {}, stale: false }
    const done: unknown[] = []
    vi.spyOn(api, 'report').mockResolvedValue(report)
    vi.spyOn(api, 'exports').mockImplementation(async () => [...done] as Awaited<ReturnType<typeof api.exports>>)
    vi.spyOn(api, 'exportReport').mockImplementation(async () => { done.push(file); return file as unknown as Awaited<ReturnType<typeof api.exportReport>> })
    const got: string[] = []
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) { got.push(this.pathname) })
    open('/informes/r', [{ path: '/informes/:reportId', element: <ReportPage /> }])
    await userEvent.click(await screen.findByRole('button', { name: 'Exportar' }))
    await userEvent.click(await screen.findByRole('button', { name: 'Descargar' }))
    expect(got).toEqual(['/api/exports/x/file'])
    expect((await screen.findByRole('link', { name: 'Descargar el último' })).getAttribute('href')).toBe('/api/exports/x/file')
  })
})
