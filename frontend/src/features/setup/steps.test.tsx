import { QueryClientProvider } from '@tanstack/react-query'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import type { ReactNode } from 'react'
import { MemoryRouter } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { api } from '@/api/client'
import { queryClient } from '@/api/queries'
import type { AnalysisRun, VideoAsset } from '@/api/types'
import { Toasts } from '@/ui'
import { stepState } from '@/pages/SetupPage'
import { SetupProvider, useFrame, type Setup } from './context'
import { FindInVideo } from './FindInVideo'
import { asset, match, period, segment } from './fixtures'
import { offsetText, SyncCameras } from './SyncCameras'
import { TeamsStep } from './TeamsStep'
import { ZoneErrors } from './ZoneErrors'

/** jsdom no reproduce vídeo: cada reproductor recuerda dónde está. */
const at: Record<string, number> = {}
vi.mock('@/features/player/VideoPlayer', async () => {
  const { useImperativeHandle } = await import('react')
  return { VideoPlayer: ({ ref, asset: a }: { ref: React.Ref<unknown>; asset: VideoAsset }) => { useImperativeHandle(ref, () => ({ time: () => at[a.id] ?? 0, seek: (t: number) => { at[a.id] = t }, pause: () => undefined, step: () => undefined, toggle: () => undefined })); return <p>vídeo {a.id}</p> } }
})
const player = { current: { time: () => at.v1 ?? 0, seek: vi.fn((t: number) => { at.v1 = t; useFrame.setState({ t }) }), pause: vi.fn() } }
const overlay = document.createElement('div')
const show = (node: ReactNode, m = match(), a = m.assets[0]) => render(
  <MemoryRouter><QueryClientProvider client={queryClient}><SetupProvider value={{ match: m, asset: a, player, overlay, goTo: () => undefined } as unknown as Setup}>{node}</SetupProvider><Toasts /></QueryClientProvider></MemoryRouter>)

beforeEach(() => { queryClient.clear(); document.body.append(overlay); useFrame.setState({ t: 0, playing: false }); for (const k of Object.keys(at)) delete at[k] })
afterEach(() => { vi.restoreAllMocks(); player.current.seek.mockClear() })

describe('cómo va el paso de equipos', () => {
  const both = [period(), period({ id: 'p2', ord: 2, kind: 'H2' })]
  const state = (p: Parameters<typeof match>[0]) => stepState(match({ home_team_id: 'a', away_team_id: 'b', own_side: 'home', periods: both, segments: [segment()], ...p }), 'equipos', false)
  it('solo pide el sentido de lo que está grabado, y dice lo que falta', () => {
    const [first, second] = both
    expect(state({ periods: [{ ...first, home_attacks: 'right' }, second] })).toMatchObject({ tone: 'good' })
    expect(state({})?.text).toBe('Falta el sentido')
    expect(state({ own_side: null })?.text).toBe('Falta cuál es el tuyo')
    expect(state({ away_team_id: null })?.tone).toBe('idle')
    expect(state({ away_team_id: null, periods: [{ ...first, home_attacks: 'right' }, second] })?.text).toBe('Faltan los equipos')
  })
})

describe('equipos al revés', () => {
  beforeEach(() => { vi.spyOn(api, 'teams').mockResolvedValue([]); vi.spyOn(api, 'formats').mockResolvedValue([]) })
  it('se intercambian los dos en una sola petición', async () => {
    const save = vi.spyOn(api, 'updateMatch').mockResolvedValue({} as never)
    show(<TeamsStep />, match({ home_team_id: 'a', away_team_id: 'b', home_team_name: 'Norte', away_team_name: 'Sur' }))
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Intercambiar local y visitante' })) })
    expect(save).toHaveBeenCalledExactlyOnceWith('m', { home_team_id: 'b', away_team_id: 'a' })
  })
  it('cada uno se lleva su camiseta', async () => {
    const save = vi.spyOn(api, 'updateMatch').mockResolvedValue({} as never)
    show(<TeamsStep />, match({ home_team_id: 'a', away_team_id: 'b', home_team_name: 'Norte', away_team_name: 'Sur', kits: { home: { shirt: '#1f4fb2', keeper: '#1c8a43' } } }))
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Intercambiar local y visitante' })) })
    expect(save).toHaveBeenCalledExactlyOnceWith('m', { home_team_id: 'b', away_team_id: 'a', kits: { home: {}, away: { shirt: '#1f4fb2', keeper: '#1c8a43' } } })
  })
  it('con un solo equipo no hay nada que intercambiar', () => {
    show(<TeamsStep />, match({ home_team_id: 'a', home_team_name: 'Norte' }))
    expect(screen.queryByRole('button', { name: /Intercambiar/ })).toBeNull()
  })
})

describe('dos cámaras', () => {
  const two = (extra: Partial<VideoAsset> = {}) => match({ assets: [asset({ filename: 'grada.mp4', ...extra }), asset({ id: 'v2', filename: 'banda.mp4', ord: 2 })] })
  it('con un solo vídeo no se habla de ello', () => {
    show(<SyncCameras />)
    expect(screen.queryByText('Dos cámaras a la vez')).toBeNull()
  })
  it('marca el mismo instante en los dos y lo guarda; dos instantes demasiado juntos no se envían', async () => {
    const save = vi.spyOn(api, 'updateAsset').mockResolvedValue(asset({ sync_offset_s: 3 }))
    show(<SyncCameras />, two())
    fireEvent.click(screen.getByRole('button', { name: 'Sincronizar con otro vídeo' }))
    Object.assign(at, { v1: 5, v2: 8 })
    fireEvent.click(screen.getByRole('button', { name: 'Es el mismo instante en los dos' }))
    Object.assign(at, { v1: 9, v2: 12 })
    fireEvent.click(screen.getByRole('button', { name: 'Añadir otro instante' }))
    expect((screen.getByRole('button', { name: 'Guardar sincronización' }) as HTMLButtonElement).disabled).toBe(true)
    fireEvent.click(screen.getByRole('button', { name: 'Quitar el instante 2' }))
    fireEvent.click(screen.getByRole('button', { name: 'Guardar sincronización' }))
    await waitFor(() => expect(save).toHaveBeenCalledWith('v1', { sync_ref_asset_id: 'v2', sync_points: [{ t_this: 5, t_ref: 8 }] }))
    expect(await screen.findByText('Empieza 3 s después que «banda.mp4»')).toBeTruthy()
  })
  it('enseña el desfase guardado y se puede quitar', async () => {
    const save = vi.spyOn(api, 'updateAsset').mockResolvedValue(asset())
    show(<SyncCameras />, two({ sync_ref_asset_id: 'v2', sync_offset_s: -12.44 }))
    expect(screen.getByText('Empieza 12,4 s antes que «banda.mp4»')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Dejar de sincronizar' }))
    await waitFor(() => expect(save).toHaveBeenCalledWith('v1', { sync_ref_asset_id: null, sync_points: [] }))
  })
  it('el que hace de referencia no se puede encadenar a otro', () => {
    const m = two()
    m.assets[1].sync_ref_asset_id = 'v1'
    show(<SyncCameras />, m)
    expect(screen.getByText(/es la referencia de: banda.mp4/)).toBeTruthy()
    expect(screen.queryByRole('button')).toBeNull()
  })
  it('sin desfase apreciable, empiezan a la vez', () => { expect(offsetText(0.02, 'x')).toBe('Empieza a la vez que «x»') })
})

describe('tocar al jugador en la imagen', () => {
  const run = { id: 'r', asset_id: 'v1', kind: 'tracking', status: 'done', is_active: true, profile: 'equilibrado', t_start: 60, t_end: 120, stats: {} } as unknown as AnalysisRun
  const track = { id: 't1', cls: 'player', player_name: null, t: [61], x: [0.4], y: [0.3], w: [0.02], h: [0.1] }
  const start = async () => {
    vi.spyOn(api, 'runs').mockResolvedValue([run]); vi.spyOn(api, 'playerPath').mockResolvedValue([]); vi.spyOn(api, 'hardware').mockResolvedValue({ profiles: [] } as never)
    vi.spyOn(api, 'trackWindow').mockResolvedValue({ t_from: 0, t_to: 1, tracks: [track], gaps: [] } as never)
    vi.spyOn(api, 'pickTrack').mockResolvedValue({ track: null, box: null } as never)
    vi.spyOn(api, 'previewLink').mockResolvedValue({ t_start: 60, t_end: 70, seconds: 10, conflicts: [], affected_events: 0, affected_ids: [] })
    show(<FindInVideo playerId="yo" name="Medio" />)
    await act(async () => { fireEvent.click(await screen.findByRole('button', { name: /Tocarlo en la imagen/ })) })
  }
  it('empieza en lo analizado, y fuera de ahí no dice que no haya nadie', async () => {
    await start()
    expect(player.current.seek).toHaveBeenCalledWith(61)
    act(() => useFrame.setState({ t: 10 }))
    await act(async () => { fireEvent.click(overlay.querySelector('.cfg-pick')!) })
    expect(screen.getByText(/no está analizado/)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Ir a lo analizado' }))
    expect(player.current.seek).toHaveBeenLastCalledWith(61)
    await act(async () => { fireEvent.click(overlay.querySelector('.cfg-pick')!) })
    expect(screen.getByText(/no hay ninguna persona detectada/)).toBeTruthy()
  })
  it('la persona elegida sigue marcada mientras se pregunta', async () => {
    await start()
    await waitFor(() => expect(overlay.querySelector('button.cfg-box')).toBeTruthy())
    fireEvent.click(overlay.querySelector('button.cfg-box')!)
    expect(await screen.findByRole('button', { name: /Sí, es Medio/ })).toBeTruthy()
    expect((overlay.querySelector('.cfg-box') as HTMLElement).style.left).toBe('40%')
  })
})

it('una zona sin comprobar no se da por buena', () => {
  render(<ZoneErrors zones={[{ zone: 'far_left', label: 'banda lejana izquierda', check_mean_m: 0.4, check_max_m: 0.6, n_check: 2, n_fit: 1 }, { zone: 'mid_middle', label: 'centro', check_mean_m: null, check_max_m: null, n_check: 0, n_fit: 3 }] as never} />)
  expect(screen.getAllByRole('listitem').map((x) => x.textContent)).toEqual(['banda lejana izquierda: 60 cm', 'centro: sin comprobar'])
})
