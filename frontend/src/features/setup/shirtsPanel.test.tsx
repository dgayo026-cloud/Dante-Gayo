import { QueryClientProvider } from '@tanstack/react-query'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { api } from '@/api/client'
import { queryClient } from '@/api/queries'
import type { Job, MatchDetail, Shirts } from '@/api/types'
import { Toasts } from '@/ui'
import { SetupProvider, useFrame, type Setup } from './context'
import { match } from './fixtures'
import { ShirtsPanel } from './ShirtsPanel'

const overlay = document.createElement('div'), pause = vi.fn()
const box = { x: 0.4, y: 0.4, w: 0.02, h: 0.1 }
const groups: Shirts['groups'] = [
  { key: 'g1', hex: '#1f4fb2', people: 9, kind: 'team', side: null, samples: [{ asset_id: 'v1', t: 12.5, box }] }, { key: 'g2', hex: '#f2f2f0', people: 10, kind: 'team', side: null, samples: [] },
  { key: 'g3', hex: '#1b1c1e', people: 1, kind: 'referee', side: null, samples: [] },
]
const seen = (p: Partial<Shirts> = {}): Shirts => ({ status: 'ready', reason: null, source: 'sample', groups, similar: false, confirmed: false, kits: {}, ...p })
const sided = groups.map((g, i) => ({ ...g, side: ([null, null, null] as const)[i] ?? (g.key === 'g1' ? 'home' as const : g.key === 'g2' ? 'away' as const : null) }))
const teams = { home_team_id: 'a', away_team_id: 'b', home_team_name: 'Norte', away_team_name: 'Sur', teams: [{ id: 'a', color_primary: '#c9202b' }, { id: 'b', color_primary: null }] as never }
const show = (data: Shirts, m: MatchDetail = match(teams)) => {
  vi.spyOn(api, 'shirts').mockResolvedValue(data)
  render(<MemoryRouter><QueryClientProvider client={queryClient}><SetupProvider value={{ match: m, asset: m.assets[0], player: { current: { pause } }, overlay, goTo: () => undefined } as unknown as Setup}><ShirtsPanel /></SetupProvider><Toasts /></QueryClientProvider></MemoryRouter>)
}
const click = async (name: string | RegExp) => { await act(async () => { fireEvent.click(await screen.findByRole('button', { name })) }) }
beforeEach(() => { queryClient.clear(); document.body.append(overlay); useFrame.setState({ t: 0, playing: false }) })
afterEach(() => vi.restoreAllMocks())

describe('camisetas de este partido', () => {
  it('sin mirar, se ofrece mirar los colores o ponerlos a mano', async () => {
    const sample = vi.spyOn(api, 'sampleShirts').mockResolvedValue({} as Job), save = vi.spyOn(api, 'confirmShirts').mockResolvedValue(seen())
    show(seen({ status: 'none', source: null, groups: [] }))
    await click('Mirar los colores')
    expect(sample).toHaveBeenCalledWith('m')
    expect(screen.getByText('Camiseta, Norte: Rojo')).toBeTruthy()                       // la habitual del club, dicho como tal
    expect(screen.getByText(/Es la habitual del club/)).toBeTruthy()
    await act(async () => { fireEvent.click(screen.getAllByRole('button', { name: 'Azul' })[0]) })
    expect(save).toHaveBeenCalledWith('m', { home: { shirt: '#1f4fb2' } })                // se guarda en el partido, no en la ficha del club
  })
  it('se elige sobre recortes del propio vídeo y se confirma de una vez', async () => {
    const save = vi.spyOn(api, 'confirmShirts').mockResolvedValue(seen({ confirmed: true }))
    show(seen())
    expect(((await screen.findByRole('img', { name: /azul/ })).firstElementChild as HTMLElement).style.backgroundImage).toContain('/api/assets/v1/frame?t=12.5')
    expect((screen.getByRole('button', { name: 'Confirmar camisetas' }) as HTMLButtonElement).disabled).toBe(true)
    await click('Es el visitante, la de color azul')
    expect(screen.getByRole('button', { name: 'Es el local, la de color blanco' }).getAttribute('aria-pressed')).toBe('true')
    expect(save).not.toHaveBeenCalled()
    await click('Confirmar camisetas')
    expect(save).toHaveBeenCalledExactlyOnceWith('m', { home: { group: 'g2' }, away: { group: 'g1' } })
  })
})

describe('están al revés', () => {
  it('ya confirmadas, se giran con una sola acción en el servidor', async () => {
    const swap = vi.spyOn(api, 'swapShirts').mockResolvedValue(seen()), save = vi.spyOn(api, 'confirmShirts')
    show(seen({ groups: sided, confirmed: true }))
    await click('Están al revés')
    expect(swap).toHaveBeenCalledExactlyOnceWith('m')
    expect(save).not.toHaveBeenCalled()
  })
  it('sin confirmar todavía, se giran en la pantalla y se guarda lo que se ve', async () => {
    const swap = vi.spyOn(api, 'swapShirts'), save = vi.spyOn(api, 'confirmShirts').mockResolvedValue(seen({ confirmed: true }))
    show(seen({ groups: sided }))
    await click('Están al revés')
    await click('Confirmar camisetas')
    expect(swap).not.toHaveBeenCalled()
    expect(save).toHaveBeenCalledWith('m', { home: { group: 'g2' }, away: { group: 'g1' } })
  })
})

describe('visten parecido', () => {
  const touch = async (x: number, t: number) => { act(() => useFrame.setState({ t })); await act(async () => { fireEvent.click(overlay.querySelector('.cfg-pick')!, { clientX: x, clientY: 50 }) }) }
  it('no se confirma sin señalar a varios de cada equipo, y van con su momento y su sitio', async () => {
    const save = vi.spyOn(api, 'confirmShirts').mockResolvedValue(seen({ similar: true }))
    show(seen({ groups: sided, similar: true }))
    const confirm = () => screen.getByRole('button', { name: 'Confirmar camisetas' }) as HTMLButtonElement
    await click('Señalar jugadores')
    expect(pause).toHaveBeenCalled()
    overlay.querySelector<HTMLElement>('.cfg-pick')!.getBoundingClientRect = () => ({ left: 0, top: 0, width: 200, height: 100 }) as DOMRect
    await touch(20, 5); await touch(40, 9)
    expect(confirm().disabled).toBe(true)
    await click('Sur')
    await touch(100, 5)
    expect(confirm().disabled).toBe(true)
    await touch(120, 9)
    expect(confirm().disabled).toBe(false)
    await click('Confirmar camisetas')
    expect(save.mock.calls[0][1].examples).toEqual([
      { asset_id: 'v1', t: 5, x: 0.1, y: 0.5, side: 'home' }, { asset_id: 'v1', t: 9, x: 0.2, y: 0.5, side: 'home' }, { asset_id: 'v1', t: 5, x: 0.5, y: 0.5, side: 'away' }, { asset_id: 'v1', t: 9, x: 0.6, y: 0.5, side: 'away' }])
    await waitFor(() => expect(screen.getByText(/No se distinguen lo suficiente/)).toBeTruthy())      // no se fuerza, y se dice
  })
  it('si el vídeo los junta en un solo grupo, basta con los señalados', async () => {
    const save = vi.spyOn(api, 'confirmShirts').mockResolvedValue(seen({ similar: true, confirmed: true }))
    show(seen({ groups: [groups[0]], similar: true, status: 'unclear', reason: 'Se parecen demasiado.' }))
    await click('Señalar jugadores')
    overlay.querySelector<HTMLElement>('.cfg-pick')!.getBoundingClientRect = () => ({ left: 0, top: 0, width: 200, height: 100 }) as DOMRect
    await touch(20, 5); await touch(40, 9); await click('Sur'); await touch(100, 5); await touch(120, 9)
    await click('Confirmar camisetas')
    expect(save.mock.calls[0][1]).toEqual({ examples: expect.arrayContaining([expect.objectContaining({ side: 'home' }), expect.objectContaining({ side: 'away' })]) })
  })
})
