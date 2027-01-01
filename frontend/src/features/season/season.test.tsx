import { QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { createMemoryRouter, RouterProvider } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { api } from '@/api/client'
import { queryClient } from '@/api/queries'
import type { Clip, Match, MatchDetail, MergePreview, MetricValue, Player, PlayerMerge, PlayerSeason, Project, SeasonCompare, SeasonMatchRow, SeasonOptions, Team, TeamSeason } from '@/api/types'
import { tax } from '@/features/editor/pruebas'
import { PlayerDialog } from '@/features/library/PeopleDialogs'
import { Component as ComparePage } from '@/pages/ComparePage'
import { Component as PlayerPage } from '@/pages/PlayerPage'
import { Toasts } from '@/ui'
import { readSeasonFilters, writeSeasonFilters } from './filters'
import { TeamSeasonPanel } from './TeamSeasonPanel'

// Todo es inventado: personas, equipos y partidos sintéticos.
const metric = (id: string, name: string, over: Partial<MetricValue> = {}): MetricValue => ({
  id, name, area: 'a', unit: '', value: 0, status: 'ok', reason: null, numerator: null, denominator: null, unknown: null, n: 0, coverage: { observed_min: 40, scope_min: 80, ratio: 0.5, basis: 'reviewed' }, rate: null,
  sources: { manual: 0, auto: 0, import: 0 }, proposed: null, event_ids: [], sequences: [], breakdown: [], version: '1', criteria_version: 1, ...over,
}) as MetricValue
const passes = (ids: string[], over: Partial<MetricValue> = {}) => metric('passes', 'Pases', { value: ids.length, n: ids.length, event_ids: ids, ...over })
const nothing = (id: string, name: string, reason: string) => metric(id, name, { value: null, status: 'pending', reason })
const game = (id: string, title: string, date: string) => ({ id, title, date, format: 'F11', created_at: date, status: 'ready', status_detail: '' }) as unknown as Match
const exposure: SeasonMatchRow['exposure'] = { played_min: 80, played_source: 'declared', recorded_min: 80, visible_min: null, reliable_min: null, calibrated_min: null, reviewed_min: 40, by_period: [] }
const row = (over: Partial<SeasonMatchRow>): SeasonMatchRow => ({
  match: game('m1', 'Sinté A - Sinté B', '2026-09-06'), matchday: 1, rival_name: 'Sinté B', venue: 'home', state: 'reviewed', number: 8, team_id: 'a', team_name: 'Sinté A', role: 'midfielder', position_label: '', starter: true, played: true,
  exposure, coverage: { reviewed_min: 40, recorded_min: 80, scope_min: 80, ratio: 0.5, explanation: 'Falta revisar la segunda parte.' }, metrics: [passes(['e1', 'e2'])], before_receiving: { reviewed: 3, total: 8 }, ...over,
})
const me = { id: 'yo', project_id: 'p', name: 'Persona Uno', team_id: 'a', team_name: 'Sinté A', is_me: true, role: 'midfielder', position_label: '', default_number: 10, dominant_foot: null, notes: '', n_matches: 3 } as unknown as Player
const other = { ...me, id: 'otra', name: 'Persona Uno', is_me: false, default_number: 21, n_matches: 1 } as Player
const mate = { ...me, id: 'dos', name: 'Persona Dos', is_me: false, default_number: 4 } as Player
const rows = [
  row({}),
  row({ match: game('m2', 'Sinté C - Sinté A', '2026-09-13'), matchday: 2, rival_name: 'Sinté C', venue: 'away', number: 14, role: 'winger', starter: null, metrics: [metric('passes', 'Pases', { status: 'zero', reason: 'Se ha mirado y no hubo.' })], before_receiving: { reviewed: 0, total: 0 } }),
  row({ match: game('m3', 'Sinté A - Sinté D', '2026-09-20'), matchday: 3, rival_name: 'Sinté D', state: 'none', starter: false, metrics: [nothing('passes', 'Pases', 'Este partido no tiene vídeo.')], before_receiving: null, coverage: { reviewed_min: 0, recorded_min: 0, scope_min: null, ratio: null, explanation: 'Sin grabación.' } }),
]
const season = (over: Partial<PlayerSeason> = {}): PlayerSeason => ({
  player: me, filters: {}, counts: { matches: 3, called: null, played: 3, starts: 1, reviewed: 2, partial: 1, without_video: 1, played_min: 150, played_known_in: 2, visible_min: null, reviewed_min: 80, positions: [{ label: 'mediocentro', n: 2 }] },
  totals: { metrics: [passes(['e1', 'e2'], { proposed: 5, status: 'partial', reason: 'Falta revisar minutos.' }), metric('losses', 'Pérdidas', { value: 1, n: 1, event_ids: ['e9'] })], exposure, warnings: [] } as unknown as PlayerSeason['totals'],
  matches: rows, evolution_metrics: [], objectives: [], ...over,
})
const options = (over: Partial<SeasonOptions> = {}): SeasonOptions => ({ seasons: [], competitions: [], groups: [], kinds: [], rivals: [], teams: [], roles: [], parts: [], formats: [], ...over })
const o = (...values: string[]) => values.map((value) => ({ value, label: `Opción ${value}`, n: 1 }))

const waiting = () => { for (const k of Object.keys(api) as (keyof typeof api)[]) if (!k.endsWith('Url')) vi.spyOn(api, k as 'projects').mockImplementation(() => new Promise(() => undefined)) }
const open = (path: string, routes: Parameters<typeof createMemoryRouter>[0]) => {
  const router = createMemoryRouter(routes, { initialEntries: [path] })
  render(<QueryClientProvider client={queryClient}><RouterProvider router={router} /><Toasts /></QueryClientProvider>)
  return router
}
const player = (query = '') => open(`/jugadores/yo${query}`, [{ path: '/jugadores/:playerId', element: <PlayerPage /> }, { path: '/clips/:id', element: <p>Colección abierta</p> }, { path: '*', element: null }])
beforeEach(() => {
  HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) { this.open = true }
  HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) { this.open = false }
  queryClient.clear(); waiting()
  vi.spyOn(api, 'projects').mockResolvedValue([{ id: 'p' }] as unknown as Project[])
  vi.spyOn(api, 'teams').mockResolvedValue([])
  vi.spyOn(api, 'matches').mockResolvedValue(rows.map((r) => r.match))
  vi.spyOn(api, 'clips').mockResolvedValue([] as Clip[])
  vi.spyOn(api, 'reports').mockResolvedValue([])
  vi.spyOn(api, 'playerMerges').mockResolvedValue([])
  vi.spyOn(api, 'seasonOptions').mockResolvedValue(options())
})
afterEach(() => vi.restoreAllMocks())

describe('filtros en la dirección', () => {
  it('una fecha a medio teclear no filtra ni se borra; entera, sí', async () => {
    vi.spyOn(api, 'playerSeason').mockResolvedValue(season())
    const router = player('?sede=home')
    const from = await screen.findByLabelText<HTMLInputElement>('Desde')
    for (const typed of ['0002-10-01', '0020-10-01', '0202-10-01']) {
      fireEvent.change(from, { target: { value: typed } })
      expect([from.value, router.state.location.search]).toEqual([typed, '?sede=home'])
    }
    fireEvent.change(from, { target: { value: '2026-10-01' } })
    expect(router.state.location.search).toBe('?sede=home&desde=2026-10-01')
    await userEvent.click(screen.getByRole('button', { name: 'Quitar filtros' }))
    expect([from.value, router.state.location.search]).toEqual(['', ''])
  })
  it('van y vuelven enteros, y conservan lo demás de la página', () => {
    const all = { season: '2026-27', competition: 'Liga sintética', group: 'Grupo 2', kind: 'league', venue: 'away', rival_id: 'r', team_id: 'a', from: '2026-09-01', to: '2027-06-30', role: 'winger', part: 'H1', format: 'F11', match_id: ['m1', 'm2'] } as const
    const written = writeSeasonFilters(new URLSearchParams('vista=temporada&rol=other'), { ...all, match_id: [...all.match_id] })
    expect(written.toString()).toContain('temporada=2026-27')
    expect(written.get('vista')).toBe('temporada')
    expect(readSeasonFilters(written)).toEqual(all)
    expect(writeSeasonFilters(written, {}).toString()).toBe('vista=temporada')
  })
  it('los enlaces de la versión anterior siguen valiendo, y lo que no es una opción se ignora', () => {
    expect(readSeasonFilters(new URLSearchParams('partido=a&partido=b&rol=winger&rival=x&sede=home'))).toEqual({ match_id: ['a', 'b'], role: 'winger', rival_id: 'x', venue: 'home' })
    expect(readSeasonFilters(new URLSearchParams('sede=luna&rol=rey&desde=ayer&tipo=&formato=F5&parte=primera'))).toEqual({})
  })
})

describe('Mi temporada', () => {
  it('manda los filtros del enlace al servidor y solo ofrece lo que separa algo', async () => {
    const ask = vi.spyOn(api, 'playerSeason').mockResolvedValue(season())
    vi.spyOn(api, 'seasonOptions').mockResolvedValue(options({ seasons: o('2025-26', '2026-27'), competitions: o('Liga'), groups: o('G1', 'G2') }))
    const router = player('?temporada=2026-27&grupo=G1&sede=home')
    await screen.findByRole('heading', { name: 'Persona Uno' })
    expect(ask).toHaveBeenCalledWith('yo', { season: '2026-27', group: 'G1', venue: 'home' })
    expect((await screen.findByRole<HTMLSelectElement>('combobox', { name: 'Temporada' })).value).toBe('2026-27')
    expect(screen.queryByRole('combobox', { name: 'Competición' })).toBeNull()
    // Con otra temporada, el grupo de la anterior ya no dice nada; lo demás se queda.
    await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Temporada' }), '2025-26')
    await waitFor(() => expect(ask).toHaveBeenLastCalledWith('yo', { season: '2025-26', venue: 'home' }))
    expect(router.state.location.search).toBe('?temporada=2025-26&sede=home')
    await userEvent.click(screen.getByRole('button', { name: 'Quitar filtros' }))
    await waitFor(() => expect(router.state.location.search).toBe(''))
  })
  it('un filtro del enlace que ya no está entre las opciones se ve y se puede quitar', async () => {
    vi.spyOn(api, 'playerSeason').mockResolvedValue(season({ matches: [], totals: { metrics: [], exposure, warnings: [] } as unknown as PlayerSeason['totals'] }))
    player('?temporada=1999-00')
    expect(await screen.findByText('Ningún partido con estos filtros')).toBeTruthy()
    expect((await screen.findByRole<HTMLSelectElement>('combobox', { name: 'Temporada' })).selectedOptions[0].textContent).toBe('1999-00')
    expect(screen.getAllByRole('button', { name: 'Quitar filtros' }).length).toBeGreaterThan(0)
  })
  it('lo que no consta no es cero: ni en los recuentos ni en las jornadas', async () => {
    vi.spyOn(api, 'playerSeason').mockResolvedValue(season())
    player()
    const count = (label: string) => screen.getAllByRole('term').find((x) => x.textContent === label)!.nextElementSibling!.textContent
    await screen.findByRole('heading', { name: 'Persona Uno' })
    expect(count('Convocatorias')).toBe('Sin datosNo se han apuntado')
    expect(count('Titular')).toBe('1de 2 en los que consta')
    expect(count('Minutos jugados')).toBe('150 minConsta en 2 de 3 partidos')
    expect(count('Minutos en imagen')).toMatch(/^Sin datos/)
    const cells = (title: string) => within(screen.getByRole('link', { name: title }).closest('tr')!)
    // Un cero mirado es un cero; un partido sin vídeo no lo es y dice por qué.
    expect(cells('Sinté C - Sinté A').getByText('0')).toBeTruthy()
    expect(cells('Sinté A - Sinté D').queryByText('0')).toBeNull()
    expect(cells('Sinté A - Sinté D').getAllByText(/Sin datos/)[0].closest('td')!.textContent).toBe('Sin datos. Sin grabación')
    // El dorsal y el rol son los de aquel día, no los de la ficha.
    expect(cells('Sinté C - Sinté A').getByText('Dorsal 14 · Extremo')).toBeTruthy()
    expect(cells('Sinté A - Sinté B').getByRole('link', { name: '3 de 8 repasadas' }).getAttribute('href')).toBe('/partido/m1/antes-de-recibir?jugador=yo')
    // Lo que falta por confirmar va aparte de la cifra.
    expect(screen.getByText('5 propuestas sin confirmar')).toBeTruthy()
  })
  it('de una cifra se va a sus jornadas, de una jornada a sus jugadas, y se vuelve', async () => {
    vi.spyOn(api, 'playerSeason').mockResolvedValue(season())
    const events = vi.spyOn(api, 'events').mockResolvedValue({ total: 0, events: [] })
    vi.spyOn(api, 'taxonomies').mockResolvedValue([{ id: 't', archived: false, definition: tax }] as never)
    player()
    const [total] = await screen.findAllByRole('button', { name: /^Pases: 2\. Ver las jugadas/ })
    await userEvent.click(total)
    const days = screen.getByRole('dialog', { name: 'Pases' })
    expect(within(days).getAllByRole('listitem').map((x) => x.textContent)).toEqual(['J1 · Sinté B2 jugadas2', 'J2 · Sinté CSe ha mirado y no hubo.0Cero observado', 'J3 · Sinté DSin grabaciónSin datos'])
    expect(within(days).getAllByRole('button', { name: /^J/ })).toHaveLength(1)
    await userEvent.click(within(days).getByRole('button', { name: 'J1 · Sinté B: 2. Ver las jugadas' }))
    expect(screen.getByRole('dialog', { name: 'Pases · J1 · Sinté B' })).toBeTruthy()
    await waitFor(() => expect(events.mock.lastCall?.[0].ids).toEqual(['e1', 'e2']))
    await userEvent.click(screen.getByRole('button', { name: 'Volver a las jornadas' }))
    expect(screen.getByRole('dialog', { name: 'Pases' })).toBeTruthy()
    await userEvent.keyboard('{Escape}')
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(document.activeElement).toBe(total)
  })
  it('una celda abre directamente sus jugadas', async () => {
    vi.spyOn(api, 'playerSeason').mockResolvedValue(season())
    player()
    const cell = within((await screen.findByRole('link', { name: 'Sinté A - Sinté B' })).closest('tr')!).getByRole('button', { name: /^Pases: 2/ })
    await userEvent.click(cell)
    expect(screen.getByRole('dialog', { name: 'Pases · J1 · Sinté B' })).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Volver a las jornadas' })).toBeNull()
  })
  it('junta en una colección las jugadas de la cifra abierta y la abre', async () => {
    vi.spyOn(api, 'playerSeason').mockResolvedValue(season())
    const create = vi.spyOn(api, 'clipsFromEvents').mockResolvedValue({ clips: [], collection_id: 'c1' })
    const router = player('?temporada=2026-27')
    await userEvent.click((await screen.findAllByRole('button', { name: /^Pases: 2\. Ver las jugadas/ }))[0])
    await userEvent.click(within(screen.getByRole('dialog', { name: 'Pases' })).getByRole('button', { name: 'Crear colección de clips' }))
    await userEvent.click(await screen.findByRole('checkbox', { name: /^Pérdidas/ }))
    await userEvent.click(screen.getByRole('button', { name: 'Crear con 3 jugadas' }))
    await waitFor(() => expect(router.state.location.pathname).toBe('/clips/c1'))
    expect(create).toHaveBeenCalledWith({ event_ids: ['e1', 'e2', 'e9'], merge_overlaps: true, collection_name: 'Pases, Pérdidas · Persona Uno · 2026-27' })
  })
  it('corregir un partido manda solo lo que cambia y no toca la ficha', async () => {
    vi.spyOn(api, 'playerSeason').mockResolvedValue(season())
    vi.spyOn(api, 'match').mockResolvedValue({ id: 'm1', participations: [{ id: 'pp', player_id: 'yo' }] } as unknown as MatchDetail)
    const update = vi.spyOn(api, 'updateParticipation').mockResolvedValue({} as never), card = vi.spyOn(api, 'updatePlayer')
    player()
    await userEvent.click(await screen.findByRole('button', { name: 'Cambiar cómo estuvo en J1 · Sinté B' }))
    await userEvent.clear(screen.getByLabelText('Dorsal de ese día'))
    await userEvent.type(screen.getByLabelText('Dorsal de ese día'), '6')
    await userEvent.selectOptions(screen.getByLabelText('¿Empezó jugando?'), 'No consta')
    await userEvent.click(screen.getByRole('button', { name: 'Guardar' }))
    await waitFor(() => expect(update).toHaveBeenCalledWith('pp', { number: 6, starter: null }))
    expect(card).not.toHaveBeenCalled()
  })
  it('al editar la ficha se avisa de que los partidos anteriores no cambian; al crearla, no hace falta', () => {
    const show = (who: Player | null) => render(<QueryClientProvider client={queryClient}><PlayerDialog projectId="p" player={who} teams={[]} onClose={() => undefined} /></QueryClientProvider>)
    const { unmount } = show(me)
    expect(screen.getByText(/valen para los próximos partidos/)).toBeTruthy()
    unmount(); show(null)
    expect(screen.queryByText(/valen para los próximos partidos/)).toBeNull()
  })
})

describe('unir fichas', () => {
  const preview = (over: Partial<MergePreview>): MergePreview => ({ kept: me, merged: other, can_merge: true, blocked_reason: null, matches: [{ match_id: 'm1', title: 'Sinté A - Sinté B', date: null, events: 7, in_both: false }], counts: { participations: 1, events: 7, identity_links: 0, clips: 0, reports: 0, objectives: 0, coverage: 0 }, ...over })
  const pick = async () => {
    vi.spyOn(api, 'playerSeason').mockResolvedValue(season())
    vi.spyOn(api, 'players').mockResolvedValue([me, other, mate])
    player()
    await userEvent.click(await screen.findByRole('button', { name: 'Unir con otra ficha' }))
    // Una ficha con el mismo nombre no viene elegida ni señalada: se distingue por el dorsal y los partidos.
    const list = await screen.findByLabelText<HTMLSelectElement>('La otra ficha')
    expect(list.value).toBe('')
    await userEvent.selectOptions(list, 'Persona Uno · Sinté A · Dorsal 21 · Centrocampista · 1 partido')
  }
  it('si no se puede, dice por qué y no deja confirmar', async () => {
    vi.spyOn(api, 'mergePreview').mockResolvedValue(preview({ can_merge: false, blocked_reason: 'Están los dos en el mismo partido.', matches: [{ match_id: 'm1', title: 'Sinté A - Sinté B', date: null, events: 7, in_both: true }] }))
    const merge = vi.spyOn(api, 'mergePlayer')
    await pick()
    expect(await screen.findByText(/Están los dos en el mismo partido\./)).toBeTruthy()
    const confirm = screen.getByRole<HTMLButtonElement>('button', { name: 'Unir las dos fichas' })
    expect(confirm.disabled).toBe(true)
    await userEvent.click(confirm)
    expect(merge).not.toHaveBeenCalled()
  })
  it('enseña lo que se mueve antes de unir', async () => {
    const ask = vi.spyOn(api, 'mergePreview').mockResolvedValue(preview({}))
    const merge = vi.spyOn(api, 'mergePlayer').mockResolvedValue({ id: 'x' } as PlayerMerge)
    await pick()
    expect((await screen.findByText('Jugadas', { selector: 'li' })).textContent).toBe('Jugadas 7')
    await userEvent.click(screen.getByRole('button', { name: 'Unir las dos fichas' }))
    await waitFor(() => expect(merge).toHaveBeenCalledWith('yo', 'otra'))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(ask).toHaveBeenCalledTimes(1)   // la otra ficha ya no existe: volver a preguntar daría un error
  })
  it('una unión anterior se puede separar; las ya separadas no salen', async () => {
    vi.spyOn(api, 'playerSeason').mockResolvedValue(season())
    vi.spyOn(api, 'playerMerges').mockResolvedValue([{ id: 'u1', kept_player_id: 'yo', merged_player: other, moved: {}, undone_at: null, created_at: '2026-10-01T10:00:00Z' }, { id: 'u2', kept_player_id: 'yo', merged_player: mate, moved: {}, undone_at: '2026-10-02T10:00:00Z', created_at: '2026-10-01T10:00:00Z' }])
    const undo = vi.spyOn(api, 'undoMerge').mockResolvedValue({} as never)
    player()
    await userEvent.click(await screen.findByRole('button', { name: 'Separar la ficha de Persona Uno' }))
    expect(undo).toHaveBeenCalledWith('u1')
    expect(screen.queryByRole('button', { name: 'Separar la ficha de Persona Dos' })).toBeNull()
  })
})

describe('Equipo · Temporada', () => {
  const team = { id: 'a', project_id: 'p', name: 'Sinté A' } as unknown as Team
  const data = {
    team, filters: {}, totals: { metrics: [passes(['e1', 'e2', 'e3', 'e4', 'e5'])], exposure, warnings: [] }, matches: rows,
    attribution: [{ family: 'pass', label: 'Pases', total: 5, attributed: 2, unattributed: 3, event_ids: ['e3', 'e4', 'e5'] }, { family: 'shot', label: 'Remates', total: 0, attributed: 0, unattributed: 0, event_ids: [] }],
    players: [{ player_id: 'yo', name: 'Persona Uno', number: 10, matches: 3, reviewed_min: 80, metrics: [passes(['e1', 'e2'])] }, { player_id: 'dos', name: 'Persona Dos', number: null, matches: 1, reviewed_min: 0, metrics: [nothing('passes', 'Pases', 'Sin revisar.')] }],
  } as unknown as TeamSeason
  const show = (query = '') => open(`/equipos/a${query}`, [{ path: '/equipos/a', element: <TeamSeasonPanel team={team} teams={[team]} /> }, { path: '*', element: null }])
  it('lo que no es de nadie se ve, se abre y no se reparte entre los jugadores', async () => {
    vi.spyOn(api, 'teamSeason').mockResolvedValue(data)
    show()
    const line = (await screen.findByRole('rowheader', { name: 'Pases' })).closest('tr')!
    expect([...line.querySelectorAll('td')].map((x) => x.textContent)).toEqual(['5', '2', '3'])
    const mine = screen.getByRole('rowheader', { name: 'Persona Uno' }).closest('tr')!, his = screen.getByRole('rowheader', { name: 'Persona Dos' }).closest('tr')!
    expect(within(mine).getByRole('button', { name: /^Pases: 2/ })).toBeTruthy()
    expect(his.lastElementChild!.textContent).toBe('Sin datos: Sin revisar.')
    await userEvent.click(within(line).getByRole('button', { name: 'Pases: 3 sin saber de quién. Ver las jugadas' }))
    expect(screen.getByRole('dialog', { name: 'Pases sin saber de quién' })).toBeTruthy()
  })
  it('no aplica al equipo el rol ni el equipo de una persona, y lleva los demás filtros a cada ficha', async () => {
    const ask = vi.spyOn(api, 'teamSeason').mockResolvedValue(data), csv = vi.spyOn(api, 'seasonCsvUrl')
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined)
    vi.stubGlobal('fetch', vi.fn(async () => new Response('x')))
    show('?temporada=2026-27&rol=winger&equipo=z')
    expect((await screen.findByRole('link', { name: 'Persona Uno' })).getAttribute('href')).toBe('/jugadores/yo?temporada=2026-27&equipo=a')
    expect(ask).toHaveBeenCalledWith('a', { season: '2026-27' })
    await userEvent.click(screen.getByRole('button', { name: 'Descargar temporada (CSV)' }))
    expect(csv).toHaveBeenCalledWith({ season: '2026-27', team: 'a' })
    vi.unstubAllGlobals()
  })
})

describe('Comparar compañeros', () => {
  const pct = (id: string, n: number, d: number) => metric('pass_pct', 'Pases buenos', { unit: '%', value: (100 * n) / d, numerator: n, denominator: d, n: d, event_ids: [`${id}1`] })
  const result = (mode: 'common' | 'all', over: Partial<SeasonCompare> = {}) => ({
    mode, warnings: [], columns: ['yo', 'dos'].map((key) => ({ key, label: key === 'yo' ? 'Persona Uno' : 'Persona Dos', exposure, role: null, format: 'F11', warnings: [] })),
    rows: [{ metric_id: 'pass_pct', name: 'Pases buenos', unit: '%', cells: [pct('a', 18, 24), pct('b', 5, 10)], comparable: true, note: null, small_sample: false }],
    used: [{ player_id: 'yo', match_ids: ['m1'], minutes: 40 }, { player_id: 'dos', match_ids: ['m1'], minutes: null }], excluded: [{ match_id: 'm3', title: 'Sinté A - Sinté D', reason: 'Persona Dos no jugó.' }], ...over,
  }) as unknown as SeasonCompare
  beforeEach(() => {
    vi.spyOn(api, 'players').mockResolvedValue([mate, me])
    vi.spyOn(api, 'metricCards').mockResolvedValue({ metrics: [{ id: 'pass_pct', area: 'a' }], areas: [{ id: 'a', label: 'Pase' }], criteria: [], zones: [] } as unknown as Awaited<ReturnType<typeof api.metricCards>>)
  })
  const compare = (query = '') => open(`/comparar${query}`, [{ path: '/comparar', element: <ComparePage /> }, { path: '*', element: null }])
  it('compara las mismas jornadas y, al cambiar, todos los partidos de cada uno; todo queda en la dirección', async () => {
    const ask = vi.spyOn(api, 'seasonCompare').mockImplementation(async (b) => result(b.mode))
    const router = compare('?temporada=2026-27')
    // Empieza por quien usa la aplicación y no elige a nadie por él.
    expect((await screen.findByRole<HTMLSelectElement>('combobox', { name: 'Jugador 1' })).value).toBe('yo')
    expect(screen.getByText('Elige al menos a dos')).toBeTruthy()
    expect(ask).not.toHaveBeenCalled()
    await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Jugador 2' }), 'dos')
    const line = await screen.findByRole('row', { name: /^Pases buenos/ })
    expect(ask).toHaveBeenLastCalledWith(expect.objectContaining({ player_ids: ['yo', 'dos'], mode: 'common', filters: { season: '2026-27' } }))
    expect(within(line).getByText(/18 de 24/)).toBeTruthy()
    expect(screen.getByText('40 min que se pueden comparar')).toBeTruthy()
    expect(screen.getByText('Sin minutos que comparar')).toBeTruthy()
    expect(screen.getByText('Persona Dos no jugó.')).toBeTruthy()
    await userEvent.click(screen.getByRole('button', { name: 'Todos sus partidos de la selección' }))
    await waitFor(() => expect(ask).toHaveBeenLastCalledWith(expect.objectContaining({ player_ids: ['yo', 'dos'], mode: 'all', filters: { season: '2026-27' } })))
    expect(router.state.location.search).toBe('?temporada=2026-27&jugador=yo&jugador=dos&jornadas=todas')
  })
  it('sin ningún partido en común lo dice, en vez de enseñar ceros', async () => {
    vi.spyOn(api, 'seasonCompare').mockResolvedValue(result('common', { used: [{ player_id: 'yo', match_ids: [], minutes: null }, { player_id: 'dos', match_ids: [], minutes: null }] }))
    compare('?jugador=yo&jugador=dos&jugador=yo')
    expect(await screen.findByText('No coinciden en ningún partido')).toBeTruthy()
    expect(screen.queryByRole('table')).toBeNull()
  })
  it('un enlace antiguo con columnas abre las columnas, y se puede pasar de un modo a otro', async () => {
    const router = compare('?col=j:yo~m1~&col=j:dos~m1~')
    expect(await screen.findAllByLabelText('Jugador o equipo')).toHaveLength(2)
    await userEvent.click(screen.getByRole('button', { name: 'Compañeros' }))
    expect(await screen.findByRole('combobox', { name: 'Jugador 1' })).toBeTruthy()
    await userEvent.click(screen.getByRole('button', { name: 'Por columnas' }))
    expect(await screen.findAllByLabelText('Jugador o equipo')).toHaveLength(2)
    expect(router.state.location.search).toContain('col=')
  })
})
