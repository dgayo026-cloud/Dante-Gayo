import { QueryClientProvider } from '@tanstack/react-query'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { createMemoryRouter, Outlet, RouterProvider } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { api, ApiError } from '@/api/client'
import { keys, queryClient } from '@/api/queries'
import type { CollectionDetail, CompareResult, Match, MatchDetail, MatchEvent, MetricValue, PitchData, Player, Project, Report, Sequence, Team } from '@/api/types'
import { Toasts } from '@/ui'
import { Component as CollectionPage } from './CollectionPage'
import { Component as ComparePage } from './ComparePage'
import { Component as PitchPage } from './PitchPage'
import { Component as ReportPage } from './ReportPage'
import { Component as StatsPage } from './StatsPage'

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
  const old = Element.prototype.scrollIntoView
  beforeEach(() => { Element.prototype.scrollIntoView = (() => Promise.resolve()) as unknown as typeof old })
  afterEach(() => { Element.prototype.scrollIntoView = old })
  it('cambia de capa y se sale aunque scrollIntoView devuelva una promesa', async () => {
    const router = open('/campo', [{ element: <Outlet context={match} />, errorElement: <p>roto</p>, children: [{ path: 'campo', element: <PitchPage /> }, { path: 'otra', element: <p>otra pantalla</p> }] }])
    await userEvent.click(screen.getByRole('button', { name: 'Mapa de calor' }))
    expect(screen.queryByText('roto')).toBeNull()
    await act(() => router.navigate('/otra'))
    expect(screen.getByText('otra pantalla')).toBeTruthy()
  })
  /** La 2ª parte se ataca hacia la izquierda. La parte de cada jugada viene en su reloj, como casi siempre: `period_id` solo está si se fijó a mano. */
  const played = { ...match, periods: [{ id: 'p1', name: '1ª parte', home_attacks: 'right' }, { id: 'p2', name: '2ª parte', home_attacks: 'left' }], home_team_id: 'a', away_team_id: 'b', own_side: 'home', field_length_m: 100, field_width_m: 60, n_events: 1, teams: [{ id: 'a', name: 'Rojos' }, { id: 'b', name: 'Blancos' }] } as unknown as MatchDetail
  const openPitch = (query: string, events = [{ id: 'e', team_id: 'a', period_id: null, clock: { period_id: 'p2', label: '46:00' }, type_label: 'Tiro', t: 5, attack_x: 90, attack_y: 20, attack_end_x: null, attack_end_y: null }] as unknown as MatchEvent[],
    pitch = { format: 'F11', field_length_m: 100, field_width_m: 60, normalized: true, n_total: 1, n_without_location: 0, n_without_direction: 0, connections: [], points: [{ event_id: 'e', type: 'shot', outcome: 'goal', x: 90, y: 20, end_x: 99, end_y: 30, label: 'Tiro', clock: '46:00', match_id: 'm', t: 5, asset_id: 'v', player_id: null, receiver_id: null, flags: [] }] } as unknown as PitchData) => {
    vi.spyOn(api, 'formats').mockResolvedValue([])
    vi.spyOn(api, 'events').mockResolvedValue({ total: events.length, events })
    vi.spyOn(api, 'pitch').mockResolvedValue(pitch)
    vi.spyOn(api, 'sequences').mockResolvedValue([{ id: 's', team_id: 'a', phase: 'attack', title: 'Contra', event_ids: ['e'], asset_id: 'v', t_start: 0, t_end: 9, clock: { label: '46:00' } }] as unknown as Sequence[])
    open(`/campo?${query}`, [{ element: <Outlet context={played} />, children: [{ path: 'campo', element: <PitchPage /> }] }])
  }
  it('«Como en el vídeo» pone cada jugada donde ocurrió en la imagen, no solo la flecha', async () => {
    openPitch('capa=tiros&quien=e:a&vista=camara')
    await waitFor(() => expect(document.querySelector('[data-event=e] path')?.getAttribute('d')).toBe('M10 40L1 30'))
  })
  it('con la 2ª parte en otro archivo, la lista va en el orden del partido y no en el de los segundos de cada vídeo', async () => {
    const at = (id: string, period_id: string, t: number, asset_id: string) => ({ id, team_id: 'a', clock: { period_id, period_s: t, label: id }, t, asset_id, attack_x: 90, attack_y: 20 })
    const all = [at('segunda', 'p2', 3, 'v2'), at('primera', 'p1', 9, 'v1')]
    openPitch('capa=tiros', all as unknown as MatchEvent[], { format: 'F11', field_length_m: 100, field_width_m: 60, normalized: true, n_total: 2, n_without_location: 0, n_without_direction: 0, connections: [], points: all.map((e) => ({ event_id: e.id, type: 'shot', outcome: 'goal', x: 90, y: 20, end_x: null, end_y: null, label: 'Tiro', clock: e.id, t: e.t, asset_id: e.asset_id, flags: [] })) } as unknown as PitchData)
    await waitFor(() => expect([...document.querySelectorAll('.pp-list .num')].map((x) => x.textContent)).toEqual(['primera', 'segunda']))
  })
  it('las secuencias son las del equipo elegido', async () => {
    openPitch('capa=secuencias&quien=e:b')
    expect(await screen.findByText('No hay secuencias con estos filtros')).toBeTruthy()
  })
})

describe('Colección abierta en dos pestañas', () => {
  const item = (id: string, comment = '') => ({ id: `i-${id}`, ord: 1, comment, clip: { id, match_id: 'm', asset_id: 'v', title: id, t_start: 0, t_end: 5, comment: '', tags: [], render: {}, exports: [], clock: { label: '00:10' }, match_title: 'Partido' } }) as unknown as CollectionDetail['items'][number]
  /** Cada escritura, de quien sea, mueve la fecha de la colección. */
  let version = 1
  const collection = (items: CollectionDetail['items']) => ({ id: 'c', project_id: 'p', name: 'Mis clips', description: '', kind: '', n_items: items.length, duration_s: 5, updated_at: `v${version}`, items }) as unknown as CollectionDetail
  const start = async (stored: CollectionDetail['items']) => {
    let now = stored
    vi.spyOn(api, 'collection').mockImplementation(async () => collection(now))
    const put = vi.spyOn(api, 'setCollectionItems').mockImplementation(async (_, b) => {
      if (b.expected_updated_at !== `v${version}`) throw new ApiError(409, 'coleccion_cambiada', 'La colección ha cambiado.', {})
      version++
      now = b.items.map((x) => ({ ...now.find((i) => i.clip.id === x.clip_id)!, comment: x.comment ?? '' }))
      return collection(now)
    })
    open('/clips/c', [{ path: '/clips/:collectionId', element: <CollectionPage /> }])
    await screen.findByLabelText(`Comentario de ${stored[0].clip.id}`)
    return { put, elsewhere: (items: CollectionDetail['items']) => { now = items; version++ } }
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
  it('si la otra guarda justo entre leer y escribir, se repite el gesto sobre lo suyo', async () => {
    const { put, elsewhere } = await start([item('a'), item('b')])
    // La otra pestaña entra después de la lectura de esta.
    vi.mocked(api.collection).mockImplementationOnce(async () => { const seen = collection([item('a'), item('b')]); elsewhere([item('b'), item('nuevo')]); return seen })
    await userEvent.type(screen.getByLabelText('Comentario de b'), 'míralo{Enter}')
    await waitFor(() => expect(put).toHaveBeenCalledTimes(2))
    expect(sent(put)).toEqual([{ clip_id: 'b', comment: 'míralo' }, { clip_id: 'nuevo', comment: '' }])
    expect(await screen.findByLabelText('Comentario de nuevo')).toBeTruthy()
  })
})

describe('Nombre y descripción de una colección', () => {
  it('pasar por el campo sin escribir no deshace lo que se cambió en otra pestaña; escribir sí guarda', async () => {
    const stored = { id: 'c', project_id: 'p', name: 'Mis clips', description: 'Vieja', items: [], updated_at: 'v1' } as unknown as CollectionDetail
    const get = vi.spyOn(api, 'collection').mockResolvedValue(stored)
    const put = vi.spyOn(api, 'updateCollection').mockImplementation(async (_, b) => ({ ...stored, name: 'Final', ...b }) as CollectionDetail)
    open('/clips/c', [{ path: '/clips/:collectionId', element: <CollectionPage /> }])
    const name = await screen.findByLabelText<HTMLInputElement>('Nombre de la colección')
    get.mockResolvedValue({ ...stored, name: 'Final', description: 'Nueva' })
    await act(() => queryClient.invalidateQueries({ queryKey: keys.collection('c') }))
    await waitFor(() => expect(name.value).toBe('Final'))
    await userEvent.click(name); await userEvent.tab()
    await userEvent.click(screen.getByDisplayValue('Nueva')); await userEvent.tab()
    expect(put).not.toHaveBeenCalled()
    await userEvent.type(name, ' 2'); await userEvent.tab()
    expect(put).toHaveBeenCalledExactlyOnceWith('c', { name: 'Final 2' })
  })
})

describe('Descargar los datos', () => {
  const page = async () => {
    const match = { id: 'm', format: 'F11', main_player_id: null, participations: [], periods: [], teams: [], assets: [], segments: [], jobs: [], n_events: 0 } as unknown as MatchDetail
    open('/datos', [{ element: <Outlet context={match} />, children: [{ path: 'datos', element: <StatsPage /> }] }])
    return screen.findByRole<HTMLButtonElement>('button', { name: 'Descargar datos (CSV)' })
  }
  afterEach(() => { vi.unstubAllGlobals() })
  it('mientras se prepara se nota, y si falla dice por qué en vez de guardar el error', async () => {
    let answer: (r: Response) => void = () => undefined
    vi.stubGlobal('fetch', vi.fn(() => new Promise<Response>((r) => { answer = r })))
    const button = await page()
    await userEvent.click(button)
    expect(button.disabled).toBe(true)
    answer(new Response(JSON.stringify({ error: { code: 'x', message: 'No se han podido calcular.' } }), { status: 500 }))
    expect(await screen.findByText('No se han podido calcular.')).toBeTruthy()
    await waitFor(() => expect(button.disabled).toBe(false))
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
  it('al cambiar a un equipo que era el rival, ese filtro se suelta: no se compara a un equipo contra sí mismo ni se enseña su identificador', async () => {
    vi.spyOn(api, 'players').mockResolvedValue([{ id: 'yo', name: 'Yo', is_me: true, team_id: 'a' }] as unknown as Player[])
    vi.spyOn(api, 'teams').mockResolvedValue([{ id: 'a', name: 'Norte' }, { id: 'b', name: 'Sur' }] as unknown as Team[])
    vi.spyOn(api, 'matches').mockResolvedValue([{ id: 'm', title: 'Final' }] as unknown as Match[])
    vi.spyOn(api, 'match').mockResolvedValue({ id: 'm', periods: [], segments: [] } as unknown as MatchDetail)
    vi.spyOn(api, 'metricCards').mockResolvedValue({ metrics: [], areas: [], criteria: [], zones: [] } as unknown as Awaited<ReturnType<typeof api.metricCards>>)
    const compare = vi.spyOn(api, 'compare').mockResolvedValue({ warnings: [], columns: [], rows: [] } as unknown as CompareResult)
    const router = open('/comparar?col=j:yo~m~~rival=b&col=j:yo~m~', [{ path: '/comparar', element: <ComparePage /> }])
    const who = await screen.findAllByLabelText('Jugador o equipo')
    await waitFor(() => expect(compare.mock.lastCall?.[0].columns[0]).toEqual({ label: 'Yo · Final · Sur', query: { match_ids: ['m'], player_id: 'yo', rival_id: 'b' } }))
    fireEvent.change(who[0], { target: { value: 'e:b' } })
    await waitFor(() => expect(compare.mock.lastCall?.[0].columns[0]).toEqual({ label: 'Sur · Final', query: { match_ids: ['m'], team_id: 'b' } }))
    expect(router.state.location.search).not.toContain('rival')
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
