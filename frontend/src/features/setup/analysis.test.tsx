import { QueryClientProvider } from '@tanstack/react-query'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { api } from '@/api/client'
import { queryClient } from '@/api/queries'
import type { Hardware, MatchDetail, Participation } from '@/api/types'
import { SetupProvider, useFrame, type Setup, type Step } from './context'
import { match, period, segment } from './fixtures'
import { LineupPanel } from './LineupPanel'
import { AnalysisLauncher } from './AnalysisLauncher'
import { SummaryStep } from './SummaryStep'

const profile = { id: 'rapido', label: 'Rápido', description: '', available: true, unavailable_reason: null, recommended: true, config: {}, cost: { minutes_per_minute: 3 as number | null, measured_on: null } }
const hardware = { profiles: [profile], models: [] } as unknown as Hardware
const part = (p: Partial<Participation>): Participation => ({ id: 'pa1', match_id: 'm', player_id: '1', team_id: 'a', number: 8, role: null, position_label: '', starter: null, played: null, minutes_declared: null, stints: [], notes: '', player_name: 'Medio', ...p })
const goTo = vi.fn<(s: Step) => void>()
const show = (node: React.ReactNode, m: MatchDetail) => render(<MemoryRouter><QueryClientProvider client={queryClient}><SetupProvider value={{ match: m, asset: m.assets[0] ?? null, player: { current: null }, overlay: null, goTo } as unknown as Setup}>{node}</SetupProvider></QueryClientProvider></MemoryRouter>)
const teams = { home_team_id: 'a', away_team_id: 'b', home_team_name: 'Norte', away_team_name: 'Sur' }

beforeEach(() => {
  queryClient.clear(); goTo.mockClear(); useFrame.setState({ t: 0, playing: false })
  for (const k of Object.keys(api) as (keyof typeof api)[]) if (!k.endsWith('Url')) vi.spyOn(api, k as 'projects').mockImplementation(() => new Promise(() => undefined))
  vi.spyOn(api, 'hardware').mockResolvedValue(hardware); vi.spyOn(api, 'runs').mockResolvedValue([]); vi.spyOn(api, 'calibrations').mockResolvedValue([])
})
afterEach(() => vi.restoreAllMocks())

describe('analizar el tramo de alguien', () => {
  const panel = (p: Participation) => show(<><LineupPanel players={[]} onFollow={() => undefined} /><AnalysisLauncher /></>, match({ ...teams, participations: [p], periods: [period()], segments: [segment({ t_start: 100, t_end: 2800 })] }))
  const ask = async () => {
    fireEvent.click(await screen.findByRole('button', { name: 'Más de Medio' }))
    await screen.findByLabelText('Qué parte del vídeo')
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Analizar su tramo' })) })
  }
  it('con sus ratos puestos, analiza solo esos minutos', async () => {
    const start = vi.spyOn(api, 'startAnalysis').mockResolvedValue({} as never)
    panel(part({ stints: [{ period_id: 'p1', start_s: 1500, end_s: 2100 }] }))
    await ask()
    fireEvent.click(screen.getByRole('button', { name: 'Empezar a seguir jugadores' }))
    await waitFor(() => expect(start).toHaveBeenCalledWith('v1', { kind: 'tracking', profile: 'rapido', t_start: 1600, t_end: 2200 }))
  })
  it('si no consta cuándo jugó, se marca entre dos momentos; hasta entonces no se puede empezar', async () => {
    const start = vi.spyOn(api, 'startAnalysis').mockResolvedValue({} as never)
    panel(part({ starter: false }))
    await ask()
    const go = screen.getByRole('button', { name: 'Empezar a seguir jugadores' }) as HTMLButtonElement
    expect(screen.getByText(/No consta cuándo jugó Medio/)).toBeTruthy()
    expect(go.disabled).toBe(true)
    act(() => useFrame.setState({ t: 300 })); fireEvent.click(screen.getByRole('button', { name: 'Desde aquí' }))
    act(() => useFrame.setState({ t: 900 })); fireEvent.click(screen.getByRole('button', { name: 'Hasta aquí' }))
    fireEvent.click(go)
    await waitFor(() => expect(start).toHaveBeenCalledWith('v1', { kind: 'tracking', profile: 'rapido', t_start: 300, t_end: 900 }))
  })
})

describe('resumen antes de analizar', () => {
  it('con cosas sin hacer se puede empezar igual, y dice qué no saldrá', async () => {
    const user = userEvent.setup(), start = vi.spyOn(api, 'startAnalysis').mockResolvedValue({} as never)
    show(<SummaryStep />, match())
    expect(await screen.findByText('Con lo que hay, no saldrá')).toBeTruthy()
    expect(screen.getByText('Ver el minuto de partido')).toBeTruthy()
    await user.click(screen.getByRole('button', { name: 'Completar: Camisetas' }))
    expect(goTo).toHaveBeenLastCalledWith('equipos')
    await user.click(screen.getByRole('button', { name: 'Completar: Jugadores' }))
    expect(goTo).toHaveBeenLastCalledWith('jugador')
    await user.selectOptions(await screen.findByLabelText('Qué parte del vídeo'), 'here')
    await user.click(screen.getByRole('button', { name: 'Empezar a seguir jugadores' }))
    await waitFor(() => expect(start).toHaveBeenCalledWith('v1', expect.objectContaining({ t_start: 0, t_end: 600 })))
  })
  it('sin nada con qué comparar, dice que no sabe lo que tardará', async () => {
    vi.spyOn(api, 'hardware').mockResolvedValue({ ...hardware, profiles: [{ ...profile, cost: { minutes_per_minute: null, measured_on: null } }] } as unknown as Hardware)
    show(<SummaryStep />, match())
    await screen.findByLabelText('Qué parte del vídeo')
    expect(screen.getByText(/Todavía no hay medidas de cuánto tarda/)).toBeTruthy()
  })
})
