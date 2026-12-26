import { QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { beforeEach, expect, it, vi } from 'vitest'
import { api } from '@/api/client'
import { queryClient } from '@/api/queries'
import type { ReviewItem } from '@/api/types'
import { clock, event, match, tax } from '@/features/editor/pruebas'
import { TimeSource } from '@/features/player/timeSource'
import { Toasts } from '@/ui'
import { ReviewDesk } from './ReviewDesk'

// El vídeo no se reproduce en jsdom: aquí se prueba la mesa, no el reproductor.
vi.mock('@/features/editor/ClipStage', () => ({
  ClipStage: () => null,
  useStage: () => ({ time: new TimeSource(), player: { current: null }, runShortcut: () => false }),
}))

const item = (id: string, impact: number, extra: Partial<ReviewItem> = {}) => ({
  id, match_id: 'm', asset_id: 'v1', kind: 'event_proposal', title: `Asunto ${id}`, description: '', impact, uncertainty: 1, status: 'open', t_start: 10, t_end: 11,
  clock: clock('00:10', { period_s: 10 }), payload: { event_id: `e-${id}` }, event: event(`e-${id}`, 10, { source: 'auto', review_status: 'proposed' }), ...extra,
}) as unknown as ReviewItem
const key = ['prueba-revision']
let server: ReviewItem[]

function Desk() {
  // Como la página: la lista sale de la caché, que es lo que la mesa cambia al responder.
  const items = queryClient.getQueryData<ReviewItem[]>(key) ?? []
  return <ReviewDesk match={match()} tax={tax} items={items} itemsKey={key} deferred={false} onDeferred={vi.fn()} />
}
const tree = () => <QueryClientProvider client={queryClient}><MemoryRouter><Desk /><Toasts /></MemoryRouter></QueryClientProvider>

beforeEach(() => {
  vi.restoreAllMocks()
  sessionStorage.clear()     // la bandeja recuerda dónde te quedaste
  server = [item('a', 0.9), item('b', 0.8), item('c', 0.7)]
  queryClient.setQueryData(key, server)
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} })
  vi.stubGlobal('fetch', vi.fn(async (url: string) => new Response(url.includes('track-window') ? '{"t_from":0,"t_to":20,"tracks":[],"gaps":[]}' : '[]', { headers: { 'content-type': 'application/json' } })))
})
const title = () => screen.getByRole('heading', { level: 3 }).textContent

it('una tecla responde, y se pasa al siguiente sin esperar al servidor', async () => {
  const resolve = vi.spyOn(api, 'resolveReview').mockImplementation(() => new Promise(() => undefined))
  const { rerender } = render(tree())
  expect(title()).toBe('Asunto a')
  fireEvent.keyDown(document.body, { key: 'a', code: 'KeyA' })
  await waitFor(() => expect(resolve).toHaveBeenCalledExactlyOnceWith('a', { action: 'accept' }))
  rerender(tree())
  expect(title()).toBe('Asunto b')
  expect(screen.getByText('Quedan 2')).toBeTruthy()
})

it('el Deshacer de cada aviso reabre su asunto, no el último', async () => {
  const resolve = vi.spyOn(api, 'resolveReview').mockImplementation(async (id) => item(id, 0.5))
  const { rerender } = render(tree())
  fireEvent.keyDown(document.body, { key: 'a', code: 'KeyA' }); await screen.findByText('Es correcto', { selector: '.toast *' }); rerender(tree())
  fireEvent.keyDown(document.body, { key: 'r', code: 'KeyR' }); await screen.findByText('No ocurre', { selector: '.toast *' }); rerender(tree())
  fireEvent.click(screen.getAllByRole('button', { name: 'Deshacer' })[0])
  await waitFor(() => expect(resolve).toHaveBeenLastCalledWith('a', { action: 'reopen' }))
  fireEvent.keyDown(document.body, { key: 'z', code: 'KeyZ', ctrlKey: true })
  await waitFor(() => expect(resolve).toHaveBeenLastCalledWith('b', { action: 'reopen' }))
})

it('si el servidor falla, el asunto sigue ahí y se dice por qué', async () => {
  vi.spyOn(api, 'resolveReview').mockRejectedValue(new Error('se fue la conexión'))
  const { rerender } = render(tree())
  fireEvent.keyDown(document.body, { key: 'd', code: 'KeyD' })
  await waitFor(() => expect(document.querySelector('.toast')).toBeTruthy())
  queryClient.setQueryData(key, server); rerender(tree())
  expect(title()).toBe('Asunto a')
})

it('con varios candidatos, su número elige a uno', async () => {
  const cand = (id: string, score: number) => ({ track_id: id, score, reasons: ['Mismo equipo'], t_start: 9, t_end: 12 })
  queryClient.setQueryData(key, [item('quien', 0.9, { kind: 'identity_ambiguous', event: null, payload: { player_id: 'yo', candidates: [cand('t1', 0.7), cand('t2', 0.6)] } })])
  const resolve = vi.spyOn(api, 'resolveReview').mockResolvedValue(item('quien', 0.9))
  render(tree())
  fireEvent.keyDown(document.body, { key: '2', code: 'Digit2' })
  await waitFor(() => expect(resolve).toHaveBeenCalledExactlyOnceWith('quien', { action: 'accept', track_id: 't2' }))
})
