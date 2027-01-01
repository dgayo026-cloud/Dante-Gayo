import { QueryClientProvider } from '@tanstack/react-query'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { createMemoryRouter, MemoryRouter, Outlet, RouterProvider } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { api } from '@/api/client'
import { queryClient } from '@/api/queries'
import type { Inspection, MatchDetail } from '@/api/types'
import { Component as SetupPage } from '@/pages/SetupPage'
import { Toasts } from '@/ui'
import { SetupProvider, type Setup } from './context'
import { asset, F11, match, period, segment } from './fixtures'
import { PeriodsStep, type ActivePart } from './PeriodsStep'
import { VideoStep } from './VideoStep'

vi.mock('@/features/player/VideoPlayer', () => ({ VideoPlayer: () => <p>vídeo</p> }))
// jsdom no mide ni desplaza.
vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} })
Element.prototype.scrollIntoView = () => undefined
let now = 0
const seek = vi.fn(), goTo = vi.fn()
const setup = (m: MatchDetail) => ({ match: m, asset: m.assets[0] ?? null, player: { current: { time: () => now, seek, pause: vi.fn() } }, overlay: null, goTo }) as unknown as Setup
function Parts() {
  const [active, setActive] = useState<ActivePart>({ slot: null, segment: null })
  return <PeriodsStep active={active} setActive={setActive} keyNames={{ start: '[', end: ']' }} />
}
const show = (node: React.ReactNode, m: MatchDetail) => render(<MemoryRouter><QueryClientProvider client={queryClient}><SetupProvider value={setup(m)}>{node}</SetupProvider><Toasts /></QueryClientProvider></MemoryRouter>)
const press = async (name: string | RegExp) => { await act(async () => { fireEvent.click(screen.getByRole('button', { name })) }) }

const H1 = period(), H2 = period({ id: 'p2', kind: 'H2', name: '2.ª parte', ord: 2, clock_start_s: 2700 })
beforeEach(() => {
  queryClient.clear(); now = 0
  for (const k of Object.keys(api) as (keyof typeof api)[]) if (!k.endsWith('Url')) vi.spyOn(api, k as 'projects').mockImplementation(() => new Promise(() => undefined))
  queryClient.setQueryData(['formats'], [F11])
})
afterEach(() => { vi.restoreAllMocks(); seek.mockClear(); goTo.mockClear() })

describe('anclar un vídeo con cortes', () => {
  const cut = match({ assets: [asset({ material: 'speedrun' })], periods: [H1, H2] })
  it('se dice parte, minuto y hasta dónde; el final no se supone', async () => {
    const user = userEvent.setup(), create = vi.spyOn(api, 'createSegment').mockResolvedValue({} as never)
    show(<Parts />, cut)
    await user.selectOptions(screen.getByLabelText('Parte'), 'p2')
    await user.type(screen.getByLabelText('Minuto en el que empieza'), '55:10{Enter}')
    now = 12; await press('Empieza aquí')
    expect(create).not.toHaveBeenCalled()
    now = 40; await press('Termina aquí')
    await waitFor(() => expect(create).toHaveBeenCalledExactlyOnceWith('m', { asset_id: 'v1', period_id: 'p2', kind: 'play', t_start: 12, t_end: 40, period_start_s: 610 }))
  })
  it('sin saber el minuto, se guarda sin minuto y no en el cero', async () => {
    const create = vi.spyOn(api, 'createSegment').mockResolvedValue({} as never)
    show(<Parts />, cut)
    now = 5; await press('Empieza aquí')
    now = 9; await press('Termina aquí')
    await waitFor(() => expect(create).toHaveBeenCalledWith('m', expect.objectContaining({ period_id: 'p1', period_start_s: null })))
  })
  it('un minuto que no es de esa parte no se guarda', async () => {
    const user = userEvent.setup(), create = vi.spyOn(api, 'createSegment')
    show(<Parts />, cut)
    await user.selectOptions(screen.getByLabelText('Parte'), 'p2')
    await user.type(screen.getByLabelText('Minuto en el que empieza'), '10{Enter}')
    now = 5; await press('Empieza aquí')
    now = 9; await press('Termina aquí')
    expect(await screen.findByText(/empieza en el 45:00/)).toBeTruthy()
    expect(create).not.toHaveBeenCalled()
  })
  it('se puede quitar el minuto de un tramo ya anclado', async () => {
    const user = userEvent.setup(), save = vi.spyOn(api, 'updateSegments').mockResolvedValue([])
    show(<Parts />, { ...cut, segments: [segment({ t_start: 10, t_end: 40, period_start_s: 600 })] })
    const minute = screen.getByLabelText('Minuto de partido del tramo que empieza en 00:10') as HTMLInputElement
    expect(minute.value).toBe('10:00')
    await user.clear(minute); await user.keyboard('{Enter}')
    await waitFor(() => expect(save).toHaveBeenCalledWith('m', [{ id: 's1', period_start_s: null }]))
  })
})

describe('partes', () => {
  it('una prórroga recién añadida se marca como prórroga, no encima de otra parte', async () => {
    const add = vi.spyOn(api, 'createPeriod').mockResolvedValue({ ...H2, id: 'p3' }), move = vi.spyOn(api, 'updateSegments')
    vi.spyOn(api, 'createSegment').mockResolvedValue(segment({ id: 's3', period_id: 'p3' }))
    show(<Parts />, match({ periods: [H1, H2], segments: [segment({ t_end: 2000 }), segment({ id: 's2', period_id: 'p2', t_start: 2500, t_end: 5000 })] }))
    await press('Prórroga 1')
    now = 5200
    const starts = screen.getAllByRole('button', { name: 'Empieza aquí' })
    await act(async () => { fireEvent.click(starts.at(-1)!) })
    await waitFor(() => expect(add).toHaveBeenCalledWith('m', expect.objectContaining({ kind: 'ET1', name: 'Prórroga 1' })))
    expect(move).not.toHaveBeenCalled()
  })
  it('un inicio propuesto se enseña, se puede ver y no cuenta hasta confirmarlo', async () => {
    const save = vi.spyOn(api, 'updateSegment').mockResolvedValue({} as never)
    show(<Parts />, match({ periods: [H1], segments: [segment({ t_start: 95, review_status: 'proposed' })] }))
    expect(screen.getByText('«1.ª parte» puede empezar en 01:35.')).toBeTruthy()
    expect(screen.getByText('Sin marcar')).toBeTruthy()
    await press('Ver ese momento')
    expect(seek).toHaveBeenCalledWith(95)
    await press('Sí, empieza ahí')
    expect(save).toHaveBeenCalledWith('s1', { review_status: 'confirmed' })
  })
})

describe('paso del vídeo', () => {
  const found: Inspection = { filename: 'partido.mp4', size_bytes: 2e9, duration_s: 6000, width: 1080, height: 1920, aspect: '9:16', rotation: 0, codec: 'h264', fps_avg: 25, is_vfr: false, has_audio: false, start_s: 0, derived_estimate_bytes: 1e9, free_bytes: 5e9, warnings: [{ code: 'sin_audio', message: 'Parece sin sonido.' }] }
  it('dice lo que se sabe del archivo, sus avisos, y deja decir qué contiene', async () => {
    vi.spyOn(api, 'inspectAsset').mockResolvedValue(found)
    const save = vi.spyOn(api, 'updateAsset').mockResolvedValue(asset())
    show(<VideoStep />, match())
    expect(await screen.findByText('Parece sin sonido.')).toBeTruthy()
    expect(screen.getByText(/está en vertical/)).toBeTruthy()
    const material = screen.getAllByRole('combobox').find((x) => x.querySelector('option[value="speedrun"]'))!
    await act(async () => { fireEvent.change(material, { target: { value: 'speedrun' } }) })
    expect(save).toHaveBeenCalledWith('v1', { material: 'speedrun' })
  })
  it('mientras se prepara, la vista previa se vuelve a pedir si aún no se podía sacar', () => {
    vi.useFakeTimers()
    try {
      show(<VideoStep />, match({ assets: [asset({ play_url: null, status: 'processing', duration_s: 6000 })] }))
      fireEvent.error(screen.getByRole('img'))
      expect(screen.queryByRole('img')).toBeNull()      // ni imagen rota ni aviso
      act(() => { vi.advanceTimersByTime(5000) })
      expect(screen.getByRole('img').getAttribute('src')).toContain('t=3000')
    } finally { vi.useRealTimers() }
  })
  it('con un resumen, avisa del minuto, lleva a anclarlo y ofrece adjuntar el partido entero', async () => {
    show(<VideoStep />, match({ assets: [asset({ material: 'clips' })] }))
    await press('Anclar tramos')
    expect(goTo).toHaveBeenCalledWith('partes')
    expect(screen.getByRole('button', { name: 'Adjuntar el partido completo' })).toBeTruthy()
  })
  it('el enlace se abre fuera, y solo si es una dirección web', () => {
    show(<VideoStep />, match({ reference_url: 'https://ejemplo.invalid/partido' }))
    expect(screen.getByRole('link', { name: 'Abrir el enlace del partido' }).getAttribute('target')).toBe('_blank')
  })
  it('un enlace que no es web no se ofrece', () => {
    show(<VideoStep />, match({ reference_url: 'javascript:alert(1)' }))
    expect(screen.queryByRole('link')).toBeNull()
  })
})

describe('en qué paso se abre', () => {
  const pending = match({ assets: [asset({ play_url: null, status: 'processing' })] })
  const open = (m: MatchDetail, at = '/') => {
    let set: (m: MatchDetail) => void = () => undefined
    const Root = () => { const [v, setV] = useState(m); set = setV; return <Outlet context={v} /> }
    const router = createMemoryRouter([{ element: <Root />, children: [{ path: '/', element: <SetupPage /> }] }], { initialEntries: [at] })
    render(<QueryClientProvider client={queryClient}><RouterProvider router={router} /></QueryClientProvider>)
    return { router, update: (v: MatchDetail) => act(() => set(v)) }
  }
  const title = () => screen.getByRole('heading', { level: 2 }).textContent
  it('recién importado, en el vídeo, y no salta solo cuando termina de prepararse', () => {
    const { update } = open(pending)
    expect(title()).toBe('¿Qué vídeo es este?')
    update(match())
    expect(title()).toBe('¿Qué vídeo es este?')
  })
  it('con el vídeo listo, en las partes; y si la dirección dice uno, en ese', async () => {
    const { router } = open(match())
    expect(title()).toBe('¿Cuándo empieza y acaba cada parte?')
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /^Vídeo/ })) })
    expect(router.state.location.search).toBe('?paso=video')
    expect(title()).toBe('¿Qué vídeo es este?')
  })
})
