import { QueryClientProvider } from '@tanstack/react-query'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { createMemoryRouter, MemoryRouter, RouterProvider } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { api, ApiError, uploadAsset } from '@/api/client'
import { queryClient } from '@/api/queries'
import type { CatalogEntry, CatalogGroup, CatalogPreview, CatalogSource, Fixture, Inspection, MatchDetail, MatchFixture, Team, TeamCalendar as Calendar, TeamCalendarRow } from '@/api/types'
import { ImportDialog } from '@/features/library/ImportDialog'
import { EditMatchDialog, mergeDraft } from '@/features/library/MatchDialogs'
import { draftOf } from '@/features/library/MatchFields'
import { asset, match } from '@/features/setup/fixtures'
import { Component as CompetitionsPage } from '@/pages/CompetitionsPage'
import { Component as TeamPage } from '@/pages/TeamPage'
import { Toasts } from '@/ui'
import { groupAddress, readCatalog, withLevel, withSearch } from './address'
import { currentMatchday } from './GroupView'
import { badLink, entryName, scoreText, today } from './labels'
import { filterRows, isPending } from './TeamCalendar'

vi.mock('@/api/client', async (original) => ({ ...(await original<typeof import('@/api/client')>()), uploadAsset: vi.fn(() => Promise.resolve({})) }))

const source = { name: 'Fuente de prueba', version: '3', consulted_at: '2026-10-01' }
const fixture = (p: Partial<Fixture> = {}): Fixture => ({
  id: 'f1', group_id: 'g1', season: '2026/27', competition: 'Segona Infantil', competition_kind: 'league', group_name: 'Grup 7', discipline: 'F11', matchday: 5, date: '2026-10-17', time: '10:30', status: 'scheduled', venue: 'Camp Prova',
  home: { entry_id: 'e1', name: 'Prova A', team_id: 't1' }, away: { entry_id: 'e2', name: 'Exemple B', team_id: null }, score_home: null, score_away: null, reference_url: '', is_synthetic: true, missing: false, history: [], source, match_id: null, ...p,
})
const entry = (p: Partial<CatalogEntry> = {}): CatalogEntry => ({
  id: 'e1', name: 'Prova', letter: 'A', club_id: 'c1', club_name: 'C.E. Prova', aliases: [], reference_url: '', group_id: 'g1', season: '2026/27', branch: 'mixt', discipline: 'F11', competition: 'Segona Infantil', category: 'Infantil', division: 'Segona',
  group_name: 'Grup 7', is_synthetic: true, n_fixtures: 22, team_id: null, team_name: null, ...p,
})
const team = (p: Partial<Team> = {}): Team => ({ id: 't1', project_id: 'pr', name: 'Prova A', short_name: '', is_own: true, color_primary: '', color_secondary: '', notes: '', ...p }) as Team
const row = (p: Partial<TeamCalendarRow> = {}): TeamCalendarRow => ({ key: 'k', fixture: fixture(), match: null, matchday: 5, date: '2026-10-17', time: '10:30', venue: 'home', rival_name: 'Exemple B', state: 'none', coverage: null, differs: false, ...p })
const catalogSource = (p: Partial<CatalogSource> = {}): CatalogSource => ({
  id: 's1', provider: 'prova', name: 'Fuente de prueba', reference_url: '', permission_note: '', is_synthetic: true, can_refresh: true, last_attempt_at: '2026-10-02T10:00:00Z', last_error: null,
  snapshot: { version: '3', consulted_at: '2026-10-01', filename: 'c.csv' }, n_groups: 1, n_fixtures: 132, ...p,
}) as CatalogSource
const preview = (p: Partial<CatalogPreview> = {}): CatalogPreview => ({
  format: 'csv', is_synthetic: false, source: { provider: 'prova', name: 'Fuente', known: false }, version: '1', consulted_at: '2026-10-01', needs: [], stats: { rows: 2, new: 2, updated: 0, unchanged: 0, missing: 0, skipped: 0 }, groups: [], rows: [], errors: [], warnings: [],
  dropped_columns: [], already_imported: false, ...p,
})
const refused = new ApiError(400, 'archivo_mal', 'Ese archivo no es un calendario.', {})

/** Lo que una prueba no espera se queda sin respuesta, en vez de salir a la red. */
const quiet = () => { for (const k of Object.keys(api) as (keyof typeof api)[]) if (!k.endsWith('Url')) vi.spyOn(api, k as 'projects').mockImplementation(() => new Promise(() => undefined)) }
const show = (at: string) => {
  const router = createMemoryRouter([{ path: '/equipos/competiciones', element: <CompetitionsPage /> }, { path: '/equipos/:teamId', element: <TeamPage /> }, { path: '*', element: <p>otra</p> }], { initialEntries: [at] })
  render(<QueryClientProvider client={queryClient}><RouterProvider router={router} /></QueryClientProvider>)
  return router
}
beforeEach(() => {
  HTMLDialogElement.prototype.showModal = function () { this.open = true }
  quiet()
  vi.spyOn(api, 'projects').mockResolvedValue([{ id: 'pr' }] as never)
  vi.spyOn(api, 'teams').mockResolvedValue([team()])
  vi.spyOn(api, 'formats').mockResolvedValue([])
})
afterEach(() => { vi.restoreAllMocks(); vi.mocked(uploadAsset).mockClear(); queryClient.clear() })

describe('lo elegido en la dirección', () => {
  const all = 'temporada=2026&rama=mixt&disciplina=F11&competicion=Lliga&categoria=Infantil&division=Segona&grupo=g1&jornada=4'
  const text = (p: URLSearchParams) => decodeURIComponent(p.toString())
  it('cambiar un nivel quita solo los que dependen de él', () => {
    expect(text(withLevel(new URLSearchParams(all), 'competition', 'Copa'))).toBe('temporada=2026&rama=mixt&disciplina=F11&competicion=Copa')
    expect(text(withLevel(new URLSearchParams(all), 'season', ''))).toBe('')
  })
  it('elegir un grupo cierra la búsqueda; buscar cierra el grupo y respeta lo demás', () => {
    expect(text(withLevel(new URLSearchParams('buscar=prova&competicion=Lliga'), 'group_id', 'g2'))).toBe('competicion=Lliga&grupo=g2')
    expect(text(withSearch(new URLSearchParams('competicion=Lliga&grupo=g1&jornada=4'), ' prova '))).toBe('competicion=Lliga&buscar=prova')
  })
  it('el enlace a un grupo se vuelve a leer igual', () => {
    const q = new URLSearchParams(groupAddress(entry()).split('?')[1])
    expect(readCatalog(q)).toEqual({ season: '2026/27', branch: 'mixt', discipline: 'F11', competition: 'Segona Infantil', category: 'Infantil', division: 'Segona', group_id: 'g1' })
  })
})

it('un marcador a medias no es un marcador, y hoy es el día de aquí', () => {
  expect([scoreText({ home: 0, away: 0 }), scoreText({ home: 2, away: null })]).toEqual(['0–0', null])
  expect(today(new Date(2026, 0, 3, 0, 30))).toBe('2026-01-03')
  expect(['', 'https://app.veo.co/m/1', 'javascript:alert(1)', 'veo'].map(badLink)).toEqual([false, false, true, true])
})
it('un equipo se nombra con su club, sin repetirlo', () => {
  expect([['Juvenil A', 'C.E. Prova'], ['PROVA, C.E. "A"', 'C.E. Prova'], ['Juvenil', '']].map(([name, club_name]) => entryName({ name, club_name }))).toEqual(['C.E. Prova Juvenil A', 'PROVA, C.E. "A"', 'Juvenil'])
})
it('abre por la jornada que toca, no por un aplazado suelto', () => {
  const list = [fixture({ matchday: 2, date: '2026-10-20' }), ...[1, 2, 3].map(() => fixture({ matchday: 6, date: '2026-10-20' })), fixture({ matchday: 7, date: '2026-10-27' })]
  expect(currentMatchday(list, '2026-10-18')).toBe('6')
  expect(currentMatchday(list, '2026-12-01')).toBe('7')
  expect(currentMatchday([fixture({ matchday: null, date: null })], '2026-10-18')).toBe('')
})

describe('pendientes', () => {
  const now = '2026-10-20'
  it.each([
    ['jugado y sin grabar', row(), true], ['todavía no se ha jugado', row({ date: '2026-10-24' }), false],
    ['aplazado, aunque la fecha haya pasado', row({ fixture: fixture({ status: 'postponed' }) }), false], ['cancelado', row({ fixture: fixture({ status: 'canceled' }) }), false],
    ['por revisar', row({ state: 'to_review', match: match() }), true], ['revisado', row({ state: 'reviewed', match: match() }), false],
    ['un partido propio sin fecha ni vídeo', row({ fixture: null, match: match(), date: null }), true], ['un encuentro sin fecha', row({ date: null }), false],
  ])('%s', (_, r, expected) => { expect(isPending(r, now)).toBe(expected) })
  it('el filtro de la dirección deja solo ese estado, y uno desconocido no esconde nada', () => {
    const rows = [row({ key: 'a' }), row({ key: 'b', state: 'analysing' }), row({ key: 'c', state: 'reviewed' })]
    expect(filterRows(rows, 'en-analisis', now).map((r) => r.key)).toEqual(['b'])
    expect(filterRows(rows, 'pendiente', now).map((r) => r.key)).toEqual(['a', 'b'])
    expect(filterRows(rows, 'otra', now)).toHaveLength(3)
  })
})

describe('competiciones', () => {
  beforeEach(() => {
    vi.spyOn(api, 'catalogSources').mockResolvedValue([catalogSource()])
    vi.spyOn(api, 'catalogFilters').mockResolvedValue({ levels: [
      { key: 'season', label: 'Temporada', options: [{ value: '2026/27', label: '2026/27', n: 2 }] }, { key: 'competition', label: 'Competición', options: [{ value: 'Lliga', label: 'Lliga', n: 1 }, { value: 'Copa', label: 'Copa', n: 1 }] },
      { key: 'group_id', label: 'Grupo', options: [{ value: 'g1', label: 'Grup 7', n: 12 }] },
    ] })
  })
  it('vacío: dice que no busca en la web de la federación y la enlaza fuera', async () => {
    vi.spyOn(api, 'catalogSources').mockResolvedValue([])
    show('/equipos/competiciones')
    expect(await screen.findByText(/La aplicación no busca en la web de la federación/)).toBeTruthy()
    const link = screen.getByRole('link', { name: /Abrir fcf\.cat/ })
    expect([link.getAttribute('href'), link.getAttribute('target')]).toEqual(['https://www.fcf.cat/ca/competicio', '_blank'])
  })
  it('un nombre que son varios equipos los enseña todos con lo que los distingue, y vincular pide elegir', async () => {
    vi.spyOn(api, 'catalogEntries').mockResolvedValue({ total: 2, entries: [entry(), entry({ id: 'e9', letter: 'B', category: 'Cadet', group_name: 'Grup 2' })] })
    const link = vi.spyOn(api, 'linkEntry').mockResolvedValue(entry({ team_id: 't1', team_name: 'Prova A' }))
    show('/equipos/competiciones?buscar=prova')
    expect(await screen.findByText('Equipo A')).toBeTruthy()
    for (const x of ['Equipo B', 'Grup 7', 'Grup 2', 'Cadet · Segona']) expect(screen.getByText(x)).toBeTruthy()
    await userEvent.click(screen.getByRole('button', { name: /^Vincular a mi equipo: Prova, .*Equipo B/ }))
    const dialog = within(await screen.findByRole('dialog'))
    await dialog.findByRole('radio', { name: /Prova A/ })
    expect(dialog.getAllByRole<HTMLInputElement>('radio').some((r) => r.checked)).toBe(false)
    expect(dialog.getByRole<HTMLButtonElement>('button', { name: 'Vincular' }).disabled).toBe(true)
    await userEvent.click(dialog.getByRole('radio', { name: /Prova A/ }))
    await userEvent.click(dialog.getByRole('button', { name: 'Vincular' }))
    await waitFor(() => expect(link).toHaveBeenCalledWith('e9', { project_id: 'pr', team_id: 't1' }))
  })
  it('crear el equipo al vincular dice si es tuyo', async () => {
    vi.spyOn(api, 'catalogEntries').mockResolvedValue({ total: 1, entries: [entry()] })
    const link = vi.spyOn(api, 'linkEntry').mockResolvedValue(entry({ team_id: 't2' }))
    show('/equipos/competiciones?buscar=prova')
    await userEvent.click(await screen.findByRole('button', { name: /^Vincular a mi equipo/ }))
    await userEvent.click(await screen.findByRole('radio', { name: /Crear un equipo nuevo/ }))
    await userEvent.click(screen.getByLabelText('Es mi equipo'))
    await userEvent.click(screen.getByRole('button', { name: 'Vincular' }))
    await waitFor(() => expect(link).toHaveBeenCalledWith('e1', { project_id: 'pr', team_id: null, is_own: false }))
  })
  it('elegir una competición cambia la dirección y suelta el grupo', async () => {
    vi.spyOn(api, 'catalogGroup').mockImplementation(() => new Promise(() => undefined))
    vi.spyOn(api, 'catalogEntries').mockResolvedValue({ total: 0, entries: [] })
    const router = show('/equipos/competiciones?temporada=2026/27&competicion=Lliga&grupo=g1')
    await userEvent.selectOptions(await screen.findByLabelText('Competición'), 'Copa')
    expect(Object.fromEntries(new URLSearchParams(router.state.location.search))).toEqual({ temporada: '2026/27', competicion: 'Copa' })
  })
  const group = (p: Partial<CatalogGroup> = {}): CatalogGroup => ({
    id: 'g1', season: '2026/27', branch: 'mixt', discipline: 'F11', competition: 'Segona Infantil', competition_kind: 'league', category: 'Infantil', division: 'Segona', name: 'Grup 7', reference_url: 'https://exemple.test/grup7', is_synthetic: true, source,
    entries: [entry({ team_id: 't1', team_name: 'Prova A' }), entry({ id: 'e2', name: 'Exemple', letter: 'B' })],
    fixtures: [fixture({ id: 'x1', matchday: 1, date: '2020-01-01', status: 'played', score_home: 2, score_away: 0 }), fixture({ id: 'x2', matchday: 2, date: '2020-01-08', status: 'postponed', history: [{ on: '2020-01-02', changes: { date: ['2020-01-07', '2020-01-08'] } }] })],
    standings: [], standings_on: null, ...p,
  })
  it('un grupo enseña su procedencia, sus jornadas y, sin clasificación, dónde mirarla', async () => {
    vi.spyOn(api, 'catalogGroup').mockResolvedValue(group())
    show('/equipos/competiciones?grupo=g1')
    expect(await screen.findByText(/Fuente: Fuente de prueba · versión 3/)).toBeTruthy()
    expect(screen.getByText('Aplazado')).toBeTruthy()
    expect(screen.getByText(/^Antes, el/)).toBeTruthy()
    expect(screen.getByRole('link', { name: /Ver el grupo en la web de origen/ }).getAttribute('href')).toBe('https://exemple.test/grup7')
    await userEvent.click(screen.getByRole('button', { name: 'Jornada anterior' }))
    expect(await screen.findByText('2–0')).toBeTruthy()
  })
  it('en la clasificación, lo que falta no es un cero', async () => {
    vi.spyOn(api, 'catalogGroup').mockResolvedValue(group({ standings_on: '2026-10-18', standings: [{ entry_id: 'e1', name: 'Prova A', position: 1, played: 5, won: null, drawn: null, lost: null, goals_for: null, goals_against: null, points: 0 }] }))
    show('/equipos/competiciones?grupo=g1')
    const line = (await screen.findByRole('cell', { name: 'Prova A' })).closest('tr')!
    expect([...line.cells].map((c) => c.textContent)).toEqual(['1', 'Prova A', '0', '5', '–', '–', '–', '–', '–'])
  })
  it('si actualizar falla, se ve el motivo y que lo anterior sigue', async () => {
    const list = vi.spyOn(api, 'catalogSources')
    const refresh = vi.spyOn(api, 'refreshSource').mockImplementation(async () => { list.mockResolvedValue([catalogSource({ last_error: { code: 'x', message: 'La fuente no responde.' } as never })]); throw new ApiError(502, 'x', 'La fuente no responde.', {}) })
    show('/equipos/competiciones')
    await userEvent.click(await screen.findByRole('button', { name: 'Actualizar' }))
    expect(refresh).toHaveBeenCalledWith('s1')
    expect(await screen.findByText(/La fuente no responde\. Sigue lo que había antes\./)).toBeTruthy()
  })
  it('quitar una fuente en uso pide insistir', async () => {
    const remove = vi.spyOn(api, 'deleteSource').mockRejectedValueOnce(new ApiError(409, 'en_uso', 'Hay 2 partidos vinculados.', {})).mockResolvedValue(undefined as never)
    show('/equipos/competiciones')
    await userEvent.click(await screen.findByRole('button', { name: 'Quitar Fuente de prueba' }))
    await userEvent.click(screen.getByRole('button', { name: 'Quitar fuente' }))
    expect(await screen.findByText('Hay 2 partidos vinculados.')).toBeTruthy()
    expect(remove).toHaveBeenLastCalledWith('s1', false)
    await userEvent.click(screen.getByRole('button', { name: 'Quitar igualmente' }))
    await waitFor(() => expect(remove).toHaveBeenLastCalledWith('s1', true))
  })
})

describe('importar un calendario', () => {
  const start = async (name = 'c.csv', bytes: BlobPart = 'a;b') => {
    vi.spyOn(api, 'catalogSources').mockResolvedValue([])
    show('/equipos/competiciones')
    await userEvent.click((await screen.findAllByRole('button', { name: 'Importar calendario' }))[0])
    await userEvent.upload(screen.getByTestId('calendario'), new File([bytes], name))
  }
  const importButton = () => screen.queryByRole<HTMLButtonElement>('button', { name: /^Importar \d+ encuentros?$/ })
  it('pide lo que falta, no importa hasta comprobarlo, y lo contestado se sigue viendo', async () => {
    const look = vi.spyOn(api, 'previewCatalog').mockImplementation(async (b) => preview({ needs: b.defaults?.season ? [] : ['season'] }))
    const save = vi.spyOn(api, 'importCatalog').mockResolvedValue({ source: catalogSource(), stats: preview().stats, already_imported: false })
    await start()
    const season = await screen.findByLabelText(/^Temporada/)
    expect(importButton()).toBeNull()
    await userEvent.type(season, '2026/27')
    expect(look).toHaveBeenCalledTimes(1)
    expect(screen.queryByText('Falta este dato')).toBeNull()
    await userEvent.click(screen.getByRole('button', { name: 'Comprobar' }))
    await waitFor(() => expect(importButton()?.disabled).toBe(false))
    expect(screen.getByLabelText<HTMLInputElement>(/^Temporada/).value).toBe('2026/27')
    await userEvent.click(importButton()!)
    expect(save).toHaveBeenCalledWith({ filename: 'c.csv', content: 'a;b', defaults: { season: '2026/27' }, skip_invalid: false })
    expect(await screen.findByText('Calendario importado')).toBeTruthy()
  })
  it('la plantilla para rellenar y el ejemplo inventado son dos descargas distintas', async () => {
    vi.spyOn(api, 'catalogSources').mockResolvedValue([])
    show('/equipos/competiciones')
    await userEvent.click((await screen.findAllByRole('button', { name: 'Importar calendario' }))[0])
    expect((await screen.findByRole('link', { name: 'Descargar plantilla' })).getAttribute('href')).toBe('/api/catalog/sample?format=blank')
    expect(screen.getByRole('link', { name: 'CSV' }).getAttribute('href')).toBe('/api/catalog/sample?format=csv')
  })

  it('con errores se ven por fila, lo entero no se puede importar y las filas válidas sí', async () => {
    vi.spyOn(api, 'previewCatalog').mockResolvedValue(preview({ stats: { rows: 3, new: 2, updated: 0, unchanged: 0, missing: 0, skipped: 1 }, errors: [{ row: 4, field: 'fecha', message: 'La fecha «31/02» no existe.' }], dropped_columns: ['arbitro'] }))
    const save = vi.spyOn(api, 'importCatalog').mockResolvedValue({ source: catalogSource(), stats: { ...preview().stats, skipped: 1 }, already_imported: false })
    await start()
    expect(await screen.findByText(/La fecha «31\/02» no existe/)).toBeTruthy()
    expect(screen.getByText(/llevan datos de personas: arbitro\./)).toBeTruthy()
    expect(importButton()).toBeNull()
    await userEvent.click(screen.getByRole('button', { name: 'Importar solo las 2 filas válidas' }))
    expect(save.mock.calls[0][0].skip_invalid).toBe(true)
    expect(await screen.findByText('1 fila con errores se ha quedado fuera.')).toBeTruthy()
  })
  it('si falla al leer o al guardar, dice que no se ha guardado nada', async () => {
    const look = vi.spyOn(api, 'previewCatalog').mockRejectedValueOnce(refused)
    await start('foto.csv')
    expect(await screen.findByText('Ese archivo no es un calendario.')).toBeTruthy()
    expect(screen.getByText(/Lo que ya tenías sigue igual/)).toBeTruthy()
    look.mockResolvedValue(preview())
    vi.spyOn(api, 'importCatalog').mockRejectedValue(new ApiError(500, 'x', 'El disco está lleno.', {}))
    await userEvent.upload(screen.getByTestId('calendario'), new File(['a'], 'bueno.csv'))
    await waitFor(() => expect(importButton()?.disabled).toBe(false))
    await userEvent.click(importButton()!)
    expect(await screen.findByText('El disco está lleno.')).toBeTruthy()
    expect(screen.getByText(/Lo que ya tenías sigue igual/)).toBeTruthy()
  })
  it('lee un archivo guardado por Excel en Windows-1252', async () => {
    const look = vi.spyOn(api, 'previewCatalog').mockResolvedValue(preview())
    await start('c.csv', new Uint8Array([0x46, 0x65, 0x6d, 0x65, 0x6e, 0xed]))
    await waitFor(() => expect(look.mock.calls[0]?.[0].content).toBe('Femení'))
  })
  it('lo que ya estaba importado no se puede importar otra vez', async () => {
    vi.spyOn(api, 'previewCatalog').mockResolvedValue(preview({ already_imported: true, stats: { rows: 2, new: 0, updated: 0, unchanged: 2, missing: 0, skipped: 0 } }))
    await start()
    expect(await screen.findByText(/ya estaba importado: no cambia nada/)).toBeTruthy()
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Nada que importar' }).disabled).toBe(true)
  })
})

describe('importar vídeo a un encuentro', () => {
  const imported = vi.fn()
  const video = () => new File(['x'], 'jornada 5 prova.mp4', { type: 'video/mp4' })
  const open = (p: Partial<Parameters<typeof ImportDialog>[0]> = {}) => render(
    <MemoryRouter><QueryClientProvider client={queryClient}><ImportDialog projectId="pr" initial={p.initial ?? NO_FILES} onClose={() => undefined} onImported={imported} {...p} /></QueryClientProvider></MemoryRouter>)
  const NO_FILES: File[] = [], ONE = [video()]
  const existing = () => match({ id: 'ya', title: 'Prova – Exemple', assets: [asset()] })
  beforeEach(() => {
    imported.mockClear()
    vi.spyOn(api, 'suggestFixtures').mockResolvedValue([])
    vi.spyOn(api, 'fixtures').mockResolvedValue({ total: 1, fixtures: [fixture()] })
    vi.spyOn(api, 'matchFromFixture').mockResolvedValue(match({ id: 'nuevo', n_assets: 0, assets: [], fixture: null }))
    vi.spyOn(api, 'createMatch').mockResolvedValue(match({ id: 'a-mano' }))
    vi.spyOn(api, 'updateMatch').mockResolvedValue(match())
    vi.spyOn(api, 'deleteMatch').mockResolvedValue(undefined as never)
  })
  it('la sugerencia dice por qué, no se elige sola y al elegirla crea el partido del encuentro', async () => {
    vi.spyOn(api, 'suggestFixtures').mockResolvedValue([{ fixture: fixture(), reasons: ['El nombre lleva la jornada 5.', 'El nombre se parece a «Prova A».'] }])
    open({ initial: ONE })
    expect(await screen.findByText('El nombre lleva la jornada 5 · El nombre se parece a «Prova A»')).toBeTruthy()
    expect(screen.getByLabelText('Título')).toBeTruthy()
    await userEvent.click(screen.getByRole('button', { name: 'Elegir J5 Prova A – Exemple B' }))
    for (const x of ['Segona Infantil', 'Grup 7', '2026/27', 'Camp Prova']) expect(screen.getByText(x)).toBeTruthy()
    expect(screen.queryByLabelText('Título')).toBeNull()
    await userEvent.selectOptions(screen.getByLabelText('Grabado con'), 'veo')
    await userEvent.selectOptions(screen.getByLabelText('Qué contiene'), 'full')
    await userEvent.type(screen.getByLabelText(/Enlace al partido en Veo/), 'https://app.veo.co/m/1')
    await userEvent.click(screen.getByRole('button', { name: 'Importar' }))
    await waitFor(() => expect(imported).toHaveBeenCalledWith('nuevo'))
    expect(api.matchFromFixture).toHaveBeenCalledWith('f1', { project_id: 'pr', own_side: null, reference_url: 'https://app.veo.co/m/1' })
    expect(api.createMatch).not.toHaveBeenCalled()
    expect(vi.mocked(uploadAsset).mock.calls[0][2]).toMatchObject({ recorded_with: 'veo', material: 'full' })
  })
  it('un encuentro con partido recibe el vídeo en ese partido: ni crea otro ni lo borra si falla', async () => {
    vi.spyOn(api, 'match').mockResolvedValue(existing())
    vi.spyOn(api, 'importFromPath').mockRejectedValueOnce(new ApiError(400, 'no_existe', 'No hay ningún archivo ahí.', {})).mockResolvedValue(asset())
    vi.spyOn(api, 'inspectPath').mockRejectedValue(new ApiError(400, 'otra', 'x', {}))
    open({ fixture: fixture({ match_id: 'ya' }) })
    expect(await screen.findByText(/ya es el partido «Prova – Exemple», con 1 vídeo\./)).toBeTruthy()
    await userEvent.click(screen.getByRole('button', { name: 'Usar una ruta de este equipo' }))
    await userEvent.type(screen.getByLabelText('Ruta del archivo'), '/v/2.mp4')
    await userEvent.click(screen.getByRole('button', { name: 'Añadir al partido' }))
    expect(await screen.findByText('No hay ningún archivo ahí.')).toBeTruthy()
    expect(api.deleteMatch).not.toHaveBeenCalled()
    await userEvent.click(screen.getByRole('button', { name: 'Añadir al partido' }))
    await waitFor(() => expect(imported).toHaveBeenCalledWith('ya'))
    expect(vi.mocked(api.importFromPath).mock.calls.every(([id]) => id === 'ya')).toBe(true)
    expect([api.matchFromFixture, api.createMatch, api.updateMatch].some((f) => vi.mocked(f as typeof api.match).mock.calls.length > 0)).toBe(false)
  })
  it.each([['vacío, recién creado', { n_assets: 0 }, true], ['con vídeo de otra ventana', { n_assets: 1 }, false]] as [string, Partial<MatchDetail>, boolean][])('si falla la ruta, el partido %s se quita o se queda', async (_, p, removed) => {
    vi.spyOn(api, 'matchFromFixture').mockResolvedValue(match({ id: 'nuevo', ...p }))
    vi.spyOn(api, 'importFromPath').mockRejectedValue(new ApiError(400, 'no_existe', 'No hay ningún archivo ahí.', {}))
    vi.spyOn(api, 'inspectPath').mockRejectedValue(new ApiError(400, 'otra', 'x', {}))
    open({ fixture: fixture() })
    await userEvent.click(screen.getByRole('button', { name: 'Usar una ruta de este equipo' }))
    await userEvent.type(screen.getByLabelText('Ruta del archivo'), '/v/2.mp4')
    await userEvent.click(screen.getByRole('button', { name: 'Importar' }))
    expect(await screen.findByText('No hay ningún archivo ahí.')).toBeTruthy()
    expect(vi.mocked(api.deleteMatch).mock.calls).toEqual(removed ? [['nuevo']] : [])
  })
  it('se busca en el mismo diálogo, lo ya escrito no se pierde y se puede volver a poner a mano', async () => {
    open({ initial: ONE })
    await userEvent.selectOptions(await screen.findByLabelText('Grabado con'), 'phone')
    await userEvent.click(screen.getByRole('button', { name: 'Elegir partido del calendario' }))
    await userEvent.click(await screen.findByRole('button', { name: 'Elegir J5 Prova A – Exemple B' }))
    expect(vi.mocked(api.fixtures).mock.calls[0][0]).toMatchObject({ project_id: 'pr', team_id: 't1' })
    expect(screen.getByLabelText<HTMLSelectElement>('Grabado con').value).toBe('phone')
    expect(screen.getByText('jornada 5 prova.mp4')).toBeTruthy()
    await userEvent.click(screen.getByRole('button', { name: 'Poner los datos a mano' }))
    expect(screen.getByLabelText('Título')).toBeTruthy()
  })
  it('avisa de que un Speedrun no lleva el tiempo del partido y no acepta un enlace que no es web', async () => {
    open({ initial: ONE })
    await userEvent.selectOptions(await screen.findByLabelText('Qué contiene'), 'speedrun')
    expect(screen.getByText(/su tiempo no es el del partido/)).toBeTruthy()
    await userEvent.selectOptions(screen.getByLabelText('Grabado con'), 'veo')
    await userEvent.type(screen.getByLabelText(/Enlace al partido en Veo/), 'veo.co/x')
    await userEvent.click(screen.getByRole('button', { name: 'Importar' }))
    expect(screen.getByText(/que empiece por https/)).toBeTruthy()
    expect(api.createMatch).not.toHaveBeenCalled()
  })
  it('antes de importar por ruta enseña qué hay en el archivo, y no impide seguir', async () => {
    vi.spyOn(api, 'inspectPath').mockResolvedValue({ filename: '2.mp4', size_bytes: 3e9, duration_s: 5400, width: 3840, height: 2160, aspect: '16:9', fps_avg: 29.97, is_vfr: true, codec: 'hevc', rotation: 0, has_audio: null, derived_estimate_bytes: 2e9, free_bytes: 1e9, warnings: [{ code: 'x', message: 'Fotogramas irregulares.' }] } as unknown as Inspection)
    open()
    await userEvent.click(screen.getByRole('button', { name: 'Usar una ruta de este equipo' }))
    await userEvent.type(screen.getByLabelText('Ruta del archivo'), '/v/2.mp4')
    const box = within(await screen.findByRole('region', { name: 'Qué hay en el archivo' }))
    for (const x of ['1:30:00', '3840 × 2160 (16:9)', '29,97 de media, variable', 'hevc', 'Fotogramas irregulares.']) expect(box.getByText(x)).toBeTruthy()
    expect(box.getByText('Sonido').nextSibling?.textContent).toBe('Sin datos')
    expect(box.getByText(/no cabe en el espacio libre/)).toBeTruthy()
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Importar' }).disabled).toBe(false)
  })
})

describe('datos del partido', () => {
  const linked = (differences: MatchFixture['differences'] = []): MatchFixture => ({
    fixture: fixture({ match_id: 'm' }), differences,
    results: { official: { home: 2, away: 1, note: null }, annotated: { home: null, away: null, note: null }, observed: { home: 1, away: 1, note: 'Solo la 1.ª parte' }, differ: true, explanation: 'Falta la segunda parte por ver.' },
  })
  const VENUE = { field: 'venue', label: 'Sede', calendar: 'Camp Nou de Prova', match: 'Camp Prova' } as const, DATE = { field: 'date', label: 'Fecha', calendar: '2026-10-18', match: '2026-10-17' } as const
  it('lo que trae el calendario no pisa lo que se estaba escribiendo, salvo lo pedido', () => {
    const before = match({ venue: 'A', competition: '', title: 'Uno' }), draft = { ...draftOf(before), title: 'Dos', venue: 'A mano' }
    const after = match({ venue: 'B', competition: 'Lliga', title: 'Uno', matchday: 5 })
    expect(mergeDraft(draft, before, after)).toMatchObject({ title: 'Dos', venue: 'A mano', competition: 'Lliga', matchday: '5' })
    expect(mergeDraft(draft, before, after, ['venue']).venue).toBe('B')
  })
  it('enseña los tres marcadores y trae solo el campo marcado, que ya no se pierde al guardar', async () => {
    const m = match({ venue: 'Camp Prova', date: '2026-10-17', fixture: linked([DATE, VENUE]) })
    vi.spyOn(api, 'match').mockResolvedValue(m)
    const apply = vi.spyOn(api, 'applyFixture').mockResolvedValue({ ...m, venue: 'Camp Nou de Prova', fixture: linked([DATE]) })
    const save = vi.spyOn(api, 'updateMatch').mockResolvedValue(m)
    render(<MemoryRouter><QueryClientProvider client={queryClient}><EditMatchDialog match={m} onClose={() => undefined} /></QueryClientProvider></MemoryRouter>)
    const value = (label: string) => screen.getByText(label).nextSibling?.textContent
    await screen.findByText('Oficial')
    expect(['Oficial', 'Anotado por ti', 'Visto en el vídeo'].map(value)).toEqual(['2–1', 'Sin datos', '1–1Solo la 1.ª parte'])
    const use = screen.getByRole<HTMLButtonElement>('button', { name: 'Usar lo del calendario' })
    expect(use.disabled).toBe(true)
    await userEvent.click(screen.getByLabelText(/^Sede: en el calendario, Camp Nou de Prova; en el partido, Camp Prova/))
    await userEvent.click(use)
    await waitFor(() => expect(screen.getByLabelText<HTMLInputElement>('Campo o sede').value).toBe('Camp Nou de Prova'))
    expect(apply).toHaveBeenCalledWith('m', ['venue'])
    await userEvent.click(screen.getByRole('button', { name: 'Guardar' }))
    await waitFor(() => expect(save.mock.calls[0]?.[1]).toMatchObject({ venue: 'Camp Nou de Prova', date: '2026-10-17' }))
  })
  it('un partido hecho a mano se vincula a un encuentro libre y se puede desvincular', async () => {
    const m = match({ title: 'A mano' })
    const read = vi.spyOn(api, 'match').mockResolvedValue(m)
    vi.spyOn(api, 'fixtures').mockResolvedValue({ total: 1, fixtures: [fixture()] })
    const link = vi.spyOn(api, 'matchFromFixture').mockImplementation(async () => { const now = { ...m, matchday: 5, fixture: linked() }; read.mockResolvedValue(now); return now })
    const unlink = vi.spyOn(api, 'unlinkFixture').mockImplementation(async () => { read.mockResolvedValue(m); return m })
    render(<MemoryRouter><QueryClientProvider client={queryClient}><EditMatchDialog match={m} onClose={() => undefined} /></QueryClientProvider></MemoryRouter>)
    await userEvent.click(await screen.findByRole('button', { name: 'Vincular con el calendario' }))
    await userEvent.click(await screen.findByRole('button', { name: 'Elegir J5 Prova A – Exemple B' }))
    await waitFor(() => expect(link).toHaveBeenCalledWith('f1', { project_id: 'pr', match_id: 'm' }))
    expect(vi.mocked(api.fixtures).mock.calls[0][0]).toMatchObject({ unlinked: true })
    expect((await screen.findByLabelText<HTMLInputElement>('Jornada')).value).toBe('5')
    await userEvent.click(await screen.findByRole('button', { name: 'Desvincular' }))
    expect(unlink).toHaveBeenCalledWith('m')
    expect(await screen.findByRole('button', { name: 'Vincular con el calendario' })).toBeTruthy()
  })
})

describe('calendario de un equipo', () => {
  const calendar = (rows: TeamCalendarRow[], p: Partial<Calendar> = {}): Calendar => ({ entries: [entry({ team_id: 't1' })], rows, standings: [], standings_on: null, group: null, ...p })
  it('sin vincular dice cómo hacerlo y lleva a buscarlo, con sus partidos a la vista', async () => {
    vi.spyOn(api, 'teamCalendar').mockResolvedValue(calendar([row({ fixture: null, matchday: null, match: match(), state: 'imported', rival_name: 'Rival a mano' })], { entries: [] }))
    show('/equipos/t1')
    expect((await screen.findByRole('link', { name: 'Buscar en Competiciones' })).getAttribute('href')).toBe('/equipos/competiciones?buscar=Prova+A')
    expect(screen.getByRole('link', { name: 'Rival a mano' })).toBeTruthy()
    expect(screen.getByText('Fuera del calendario')).toBeTruthy()
  })
  it('cada estado con su acción: añadir vídeo al encuentro o abrir el análisis; sin vídeo no hay cobertura', async () => {
    vi.spyOn(api, 'teamCalendar').mockResolvedValue(calendar([
      row({ key: 'a', rival_name: 'Nord' }),
      row({ key: 'b', rival_name: 'Sud', matchday: 6, state: 'to_review', match: match({ id: 'm6', n_events: 3, n_open_reviews: 2 }), differs: true, coverage: { reviewed_min: 12, recorded_min: 80, scope_min: 60, ratio: 0.2, explanation: 'Revisados 12 de los 60 minutos marcados.' } }),
    ]))
    show('/equipos/t1?vista=calendario')
    const [, first, second] = await screen.findAllByRole('row')
    expect(within(first).getByText('Sin grabación')).toBeTruthy()
    expect(first.querySelector('[data-label="Revisado"]')!.textContent).toBe('–')
    expect(within(second).getByText('12 de 60 min')).toBeTruthy()
    expect(within(second).getByText('Revisados 12 de los 60 minutos marcados.')).toBeTruthy()
    expect(within(second).getByText('No coincide')).toBeTruthy()
    expect(within(second).getByRole('link', { name: 'Abrir el análisis de J6 Sud' }).getAttribute('href')).toBe('/partido/m6/revision')
    await userEvent.click(within(first).getByRole('button', { name: 'Añadir vídeo a J5 Nord' }))
    expect(within(await screen.findByRole('dialog')).getByText('Prova A – Exemple B')).toBeTruthy()
  })
  it('el resultado dice cómo le fue a este equipo, juegue donde juegue', async () => {
    const played = (key: string, venue: TeamCalendarRow['venue'], h: number, a: number) => row({ key, venue, fixture: fixture({ id: key, status: 'played', score_home: h, score_away: a }) })
    vi.spyOn(api, 'teamCalendar').mockResolvedValue(calendar([played('a', 'away', 4, 0), played('b', 'home', 4, 0), played('c', 'away', 1, 1), played('d', null, 2, 1)]))
    show('/equipos/t1?vista=calendario')
    const [, ...rows] = await screen.findAllByRole('row')
    expect(rows.map((r) => /Ganado|Empatado|Perdido/.exec(r.textContent!)?.[0])).toEqual(['Perdido', 'Ganado', 'Empatado', undefined])
  })
  it('quitar el vínculo se puede deshacer', async () => {
    vi.spyOn(api, 'teamCalendar').mockResolvedValue(calendar([row()]))
    const off = vi.spyOn(api, 'unlinkEntry').mockResolvedValue(), on = vi.spyOn(api, 'linkEntry').mockResolvedValue(entry({ team_id: 't1' }))
    render(<QueryClientProvider client={queryClient}><Toasts /></QueryClientProvider>)
    show('/equipos/t1?vista=calendario')
    await userEvent.click(await screen.findByRole('button', { name: /^Quitar el vínculo/ }))
    expect(off).toHaveBeenCalledWith('e1', 'pr')
    await userEvent.click(await screen.findByRole('button', { name: 'Deshacer' }))
    expect(on).toHaveBeenCalledWith('e1', { project_id: 'pr', team_id: 't1' })
  })
  it('«Pendientes» va en la dirección y se conserva al cambiar de pestaña', async () => {
    vi.spyOn(api, 'teamCalendar').mockResolvedValue(calendar([row({ key: 'a', rival_name: 'Nord', date: '2020-01-01' }), row({ key: 'b', rival_name: 'Sud', date: '2999-01-01' })]))
    const router = show('/equipos/t1?temporada=2026/27')
    await userEvent.selectOptions(await screen.findByLabelText('Filtrar por estado del vídeo'), 'pendiente')
    expect(screen.getByText('Nord')).toBeTruthy()
    expect(screen.queryByText('Sud')).toBeNull()
    await userEvent.click(screen.getByRole('button', { name: 'Plantilla' }))
    expect(Object.fromEntries(new URLSearchParams(router.state.location.search))).toEqual({ temporada: '2026/27', estado: 'pendiente', vista: 'plantilla' })
    expect(api.teamCalendar).toHaveBeenLastCalledWith('t1', { season: '2026/27' })
  })
})
