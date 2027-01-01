import { QueryClientProvider } from '@tanstack/react-query'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { ReactNode } from 'react'
import { MemoryRouter } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { api, ApiError } from '@/api/client'
import { queryClient } from '@/api/queries'
import type { LineupSuggestion, MatchDetail, Participation, Player, Team } from '@/api/types'
import { Toasts } from '@/ui'
import { SetupProvider, useFrame, type Setup } from './context'
import { match, period, segment } from './fixtures'
import { LineupPanel } from './LineupPanel'
import { PlayerStep } from './PlayerStep'
import { TeamsStep } from './TeamsStep'

const person = (p: Partial<Player>): Player => ({ id: 'x', project_id: 'pr', team_id: null, name: 'X', default_number: null, role: null, position_label: '', dominant_foot: null, is_me: false, notes: '', team_name: null, n_matches: 0, ...p })
const part = (p: Partial<Participation>): Participation => ({ id: `pa-${p.player_id}`, match_id: 'm', player_id: 'x', team_id: 'a', number: null, role: null, position_label: '', starter: null, played: null, minutes_declared: null, stints: [], notes: '', player_name: 'X', ...p })
const team = (p: Partial<Team>): Team => ({ id: 'a', project_id: 'pr', name: 'Norte', short_name: '', color_primary: null, color_secondary: null, is_own: false, notes: '', ...p })
const goTo = vi.fn()
const show = (node: ReactNode, m: MatchDetail) => render(
  <MemoryRouter><QueryClientProvider client={queryClient}><SetupProvider value={{ match: m, asset: m.assets[0], player: { current: null }, overlay: null, goTo } as unknown as Setup}>{node}</SetupProvider><Toasts /></QueryClientProvider></MemoryRouter>)
const nothing: LineupSuggestion = { source: 'roster', title: null, entries: [] }
const teams = { home_team_id: 'a', away_team_id: 'b', home_team_name: 'Norte', away_team_name: 'Sur', own_side: 'home' as const }

// jsdom no abre los diálogos: sin esto, lo de dentro cuenta como oculto.
Object.assign(HTMLDialogElement.prototype, { showModal(this: HTMLDialogElement) { this.open = true }, close(this: HTMLDialogElement) { this.open = false } })
beforeEach(() => {
  queryClient.clear(); useFrame.setState({ t: 0, playing: false })
  for (const k of Object.keys(api) as (keyof typeof api)[]) if (!k.endsWith('Url')) vi.spyOn(api, k as 'projects').mockImplementation(() => new Promise(() => undefined))
  vi.spyOn(api, 'lineupSuggestion').mockResolvedValue(nothing); vi.spyOn(api, 'formats').mockResolvedValue([])
})
afterEach(() => vi.restoreAllMocks())

describe('escribir la alineación con el teclado', () => {
  it('dorsal, tabulador, nombre, Intro, y otra vez al dorsal', async () => {
    const user = userEvent.setup()
    const create = vi.spyOn(api, 'createPlayer').mockImplementation(async (b) => person({ id: `n-${b.name}`, name: b.name! }))
    const add = vi.spyOn(api, 'addParticipation').mockResolvedValue({} as never)
    show(<LineupPanel players={[]} onFollow={() => undefined} />, match(teams))
    await user.click(screen.getByLabelText('Dorsal'))
    await user.keyboard('7{Tab}Uno{Enter}')
    expect(document.activeElement).toBe(screen.getByLabelText('Dorsal'))
    await user.keyboard('8{Tab}Dos{Enter}')
    await waitFor(() => expect(add).toHaveBeenCalledTimes(2))
    expect(create.mock.calls.map(([b]) => [b.name, b.default_number, b.team_id])).toEqual([['Uno', 7, 'a'], ['Dos', 8, 'a']])
    expect(add).toHaveBeenNthCalledWith(1, 'm', { player_id: 'n-Uno', team_id: 'a', number: 7, starter: null, played: null })     // nadie ha dicho que fuera titular
  })
  it('un dorsal que ya lleva otro no se guarda y dice quién', async () => {
    const user = userEvent.setup(), add = vi.spyOn(api, 'addParticipation')
    show(<LineupPanel players={[]} onFollow={() => undefined} />, match({ ...teams, participations: [part({ player_id: '1', number: 7, player_name: 'Uno' })] }))
    await user.type(screen.getByLabelText('Dorsal'), '7')
    await user.type(screen.getByLabelText('Nombre del jugador'), 'Otro{Enter}')
    expect(await screen.findByText('El 7 ya lo lleva Uno.')).toBeTruthy()
    expect(add).not.toHaveBeenCalled()
  })
  it('si no se puede apuntar, no queda una ficha suelta', async () => {
    const user = userEvent.setup()
    vi.spyOn(api, 'createPlayer').mockResolvedValue(person({ id: 'n' })); vi.spyOn(api, 'addParticipation').mockRejectedValue(new Error('no'))
    const drop = vi.spyOn(api, 'deletePlayer').mockResolvedValue(undefined)
    show(<LineupPanel players={[]} onFollow={() => undefined} />, match(teams))
    await user.type(screen.getByLabelText('Nombre del jugador'), 'Uno{Enter}')
    await waitFor(() => expect(drop).toHaveBeenCalledWith('n'))
  })
})

describe('un nombre que ya existe', () => {
  const players = [person({ id: 'p1', name: 'Álex Rivas', team_name: 'Norte', default_number: 6, n_matches: 3 }), person({ id: 'p2', name: 'Alex Rivas', team_name: 'Este', default_number: 11, n_matches: 1 })]
  const write = async (m = match(teams)) => {
    const user = userEvent.setup()
    const create = vi.spyOn(api, 'createPlayer').mockResolvedValue(person({ id: 'nuevo' })), add = vi.spyOn(api, 'addParticipation').mockResolvedValue({} as never)
    show(<LineupPanel players={players} onFollow={() => undefined} />, m)
    await user.type(screen.getByLabelText('Nombre del jugador'), 'alex rivas{Enter}')
    return { user, create, add, dialog: await screen.findByRole('dialog', { name: '¿Es la misma persona?' }) }
  }
  it('se pregunta enseñando equipo y dorsal de cada uno, y no se guarda nada hasta que se contesta', async () => {
    const { create, add, dialog } = await write()
    expect(within(dialog).getByText('Norte · dorsal 6 · 3 partidos')).toBeTruthy()
    expect(within(dialog).getByText('Este · dorsal 11 · 1 partido')).toBeTruthy()
    expect(create).not.toHaveBeenCalled(); expect(add).not.toHaveBeenCalled()
  })
  it('«es otra persona» crea una ficha nueva', async () => {
    const { user, create, add, dialog } = await write()
    await user.click(within(dialog).getByRole('button', { name: 'Es otra persona' }))
    await waitFor(() => expect(add).toHaveBeenCalledWith('m', expect.objectContaining({ player_id: 'nuevo' })))
    expect(create).toHaveBeenCalledOnce()
  })
  it('«es esta» usa la ficha elegida; quien ya está en el partido no se puede elegir', async () => {
    const { user, create, add, dialog } = await write(match({ ...teams, participations: [part({ player_id: 'p1', player_name: 'Álex Rivas' })] }))
    const [first, second] = within(dialog).getAllByRole('button', { name: /^Es esta/ }) as HTMLButtonElement[]
    expect(first.disabled).toBe(true)
    expect(within(dialog).getByText('Ya está en este partido')).toBeTruthy()
    await user.click(second)
    await waitFor(() => expect(add).toHaveBeenCalledWith('m', expect.objectContaining({ player_id: 'p2' })))
    expect(create).not.toHaveBeenCalled()
  })
  it('elegirlo de la lista no pregunta: ya se ha dicho quién es', async () => {
    const user = userEvent.setup(), add = vi.spyOn(api, 'addParticipation').mockResolvedValue({} as never)
    show(<LineupPanel players={players} onFollow={() => undefined} />, match(teams))
    await user.type(screen.getByLabelText('Nombre del jugador'), 'rivas{ArrowDown}{ArrowDown}{Enter}')
    await waitFor(() => expect(add).toHaveBeenCalledOnce())
    expect(screen.queryByRole('dialog')).toBeNull()
  })
  it('también al elegir a quién seguir', async () => {
    const user = userEvent.setup(), create = vi.spyOn(api, 'createPlayer'), save = vi.spyOn(api, 'updateMatch').mockResolvedValue({} as never)
    vi.spyOn(api, 'players').mockResolvedValue(players); vi.spyOn(api, 'events').mockResolvedValue({ total: 0, events: [] })
    show(<PlayerStep />, match(teams))
    await user.click(await screen.findByRole('button', { name: 'Nuevo jugador' }))
    await user.type(screen.getByLabelText('Nombre'), 'Alex Rivas{Enter}')
    const dialog = await screen.findByRole('dialog', { name: '¿Es la misma persona?' })
    expect(create).not.toHaveBeenCalled(); expect(save).not.toHaveBeenCalled()
    await user.click(within(dialog).getAllByRole('button', { name: /^Es esta/ })[1])
    await waitFor(() => expect(save).toHaveBeenCalledWith('m', { main_player_id: 'p2' }))
  })
})

describe('un equipo con el nombre de otro', () => {
  const two = [team({ id: 't1', n_players: 14, n_matches: 6 }), team({ id: 't2', n_players: 0, n_matches: 1 })]
  const write = async () => {
    const user = userEvent.setup(), create = vi.spyOn(api, 'createTeam').mockResolvedValue(team({ id: 'nuevo' })), save = vi.spyOn(api, 'updateMatch').mockResolvedValue({} as never)
    vi.spyOn(api, 'teams').mockResolvedValue(two)
    show(<TeamsStep />, match())
    await waitFor(() => expect(queryClient.getQueryData(['teams', 'pr'])).toBeTruthy())
    await user.type(screen.getByRole('combobox', { name: 'Local' }), 'norte{Enter}')
    return { user, create, save }
  }
  it('no se funden: se pregunta cuál es, con lo que los distingue', async () => {
    const { user, create, save } = await write()
    const dialog = await screen.findByRole('dialog', { name: '¿Es el mismo equipo?' })
    expect(within(dialog).getByText('14 jugadores · 6 partidos')).toBeTruthy()
    expect(create).not.toHaveBeenCalled(); expect(save).not.toHaveBeenCalled()
    await user.click(within(dialog).getAllByRole('button', { name: /^Es este/ })[1])
    await waitFor(() => expect(save).toHaveBeenCalledExactlyOnceWith('m', { home_team_id: 't2' }))
  })
  it('puede ser otro distinto con el mismo nombre', async () => {
    const { user, create, save } = await write()
    await user.click(await screen.findByRole('button', { name: 'Es otro equipo' }))
    await waitFor(() => expect(save).toHaveBeenCalledWith('m', { home_team_id: 'nuevo' }))
    expect(create).toHaveBeenCalledWith({ project_id: 'pr', name: 'norte' })
  })
  it('elegido de la lista, va por su ficha y no por el nombre', async () => {
    const user = userEvent.setup(), save = vi.spyOn(api, 'updateMatch').mockResolvedValue({} as never)
    vi.spyOn(api, 'teams').mockResolvedValue(two)
    show(<TeamsStep />, match())
    await waitFor(() => expect(queryClient.getQueryData(['teams', 'pr'])).toBeTruthy())
    await user.click(screen.getByRole('combobox', { name: 'Visitante' }))
    await user.click((await screen.findAllByRole('option'))[1])
    await waitFor(() => expect(save).toHaveBeenCalledExactlyOnceWith('m', { away_team_id: 't2' }))
  })
})

describe('quien ya está en la alineación', () => {
  const rows = [part({ player_id: '1', number: 7, player_name: 'Uno', starter: true, played: true }), part({ player_id: '2', number: 14, player_name: 'Dos', starter: false })]
  const m = match({ ...teams, participations: rows, periods: [period(), period({ id: 'p2', kind: 'H2', name: '2.ª parte', ord: 2, clock_start_s: 2700 })], segments: [segment()] })
  const open = async (name: string) => { fireEvent.click(screen.getByRole('button', { name: `Más de ${name}` })) }
  it('con jugadas no se quita, y dice por qué', async () => {
    const set = vi.spyOn(api, 'setLineup').mockRejectedValue(new ApiError(409, 'jugador_con_datos', 'Uno tiene 3 jugadas en este partido.', null))
    const drop = vi.spyOn(api, 'deleteParticipation')
    show(<LineupPanel players={[]} onFollow={() => undefined} />, m)
    await open('Uno')
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Quitar del partido' })) })
    expect(set).toHaveBeenCalledWith('m', { team_id: 'a', entries: [expect.objectContaining({ player_id: '2', number: 14, starter: false })] })
    expect(await screen.findByText('Uno tiene 3 jugadas en este partido.')).toBeTruthy()
    expect(drop).not.toHaveBeenCalled()
  })
  it('sin equipo, también se mira antes de quitar', async () => {
    vi.spyOn(api, 'events').mockResolvedValue({ total: 2, events: [] })
    const drop = vi.spyOn(api, 'deleteParticipation')
    show(<LineupPanel players={[]} onFollow={() => undefined} />, match({ participations: [part({ player_id: '3', team_id: null, player_name: 'Tres' })] }))
    await open('Tres')
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Quitar del partido' })) })
    expect(await screen.findByText(/Tres tiene 2 jugadas/)).toBeTruthy()
    expect(drop).not.toHaveBeenCalled()
  })
  it('un cambio se guarda en el reloj de su parte', async () => {
    const user = userEvent.setup(), save = vi.spyOn(api, 'substitute').mockResolvedValue({} as never)
    show(<LineupPanel players={[]} onFollow={() => undefined} />, m)
    await user.selectOptions(screen.getByLabelText('Sale'), '1')
    await user.selectOptions(screen.getByLabelText('Entra'), '2')
    await user.click(screen.getByRole('button', { name: 'Guardar cambio' }))
    expect(save).not.toHaveBeenCalled()                                // falta el minuto: no se supone
    await user.type(screen.getByLabelText('Minuto de partido'), '60{Enter}')
    await user.click(screen.getByRole('button', { name: 'Guardar cambio' }))
    await waitFor(() => expect(save).toHaveBeenCalledWith('m', { period_id: 'p2', at_s: 900, out_player_id: '1', in_player_id: '2' }))
  })
  it('la última alineación se ofrece y entra entera de una vez, sin tocar a quien ya está', async () => {
    vi.spyOn(api, 'lineupSuggestion').mockResolvedValue({ source: 'last_match', title: 'Norte – Este', entries: [{ player_id: '1', player_name: 'Uno', number: 10, starter: false }, { player_id: '9', player_name: 'Nueve', number: 9, starter: true, played: true }] })
    const set = vi.spyOn(api, 'setLineup').mockResolvedValue({} as never)
    show(<LineupPanel players={[]} onFollow={() => undefined} />, m)
    expect(await screen.findByText('1 jugador, de «Norte – Este»')).toBeTruthy()
    expect(set).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Añadir a los que faltan' }))
    await waitFor(() => expect(set).toHaveBeenCalledOnce())
    expect(set.mock.calls[0][1].entries.map((e) => [e.player_id, e.number])).toEqual([['1', 7], ['2', 14], ['9', 9]])
  })
})
