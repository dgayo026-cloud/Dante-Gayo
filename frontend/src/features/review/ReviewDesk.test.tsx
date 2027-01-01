import { QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter, useLocation } from 'react-router'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { api } from '@/api/client'
import { queryClient } from '@/api/queries'
import type { ChangeGroup, IdentityLink, MatchEvent, ReviewItem, Segment } from '@/api/types'
import { asset, clock, event, match, segment, tax } from '@/features/editor/pruebas'
import { TimeSource } from '@/features/player/timeSource'
import { Toasts } from '@/ui'
import { ReviewDesk } from './ReviewDesk'

// El vídeo no se reproduce en jsdom: aquí se prueba la mesa, no el reproductor.
const time = new TimeSource()
vi.mock('@/features/editor/ClipStage', () => ({
  ClipStage: ({ asset, range }: { asset: { id: string }; range: { start: number } }) => <output data-testid="video">{asset.id} {range.start}</output>,
  useStage: () => ({ time, player: { current: null }, runShortcut: () => false }),
}))

const item = (id: string, impact: number, extra: Partial<ReviewItem> = {}) => ({
  id, match_id: 'm', asset_id: 'v1', kind: 'event_proposal', title: `Asunto ${id}`, description: '', impact, uncertainty: 1, status: 'open', t_start: 10, t_end: 11,
  clock: clock('00:10', { period_s: 10 }), payload: { event_id: `e-${id}` }, event: event(`e-${id}`, 10, { source: 'auto', review_status: 'proposed' }), ...extra,
}) as unknown as ReviewItem
const key = ['prueba-revision']
let server: ReviewItem[]

let game = match()
function Desk() {
  // Como la página: la lista sale de la caché, que es lo que la mesa cambia al responder.
  const items = queryClient.getQueryData<ReviewItem[]>(key) ?? []
  return <ReviewDesk match={game} tax={tax} items={items} itemsKey={key} deferred={false} onDeferred={vi.fn()} />
}
const Where = () => <output data-testid="ruta">{useLocation().pathname}{useLocation().search}</output>
const tree = () => <QueryClientProvider client={queryClient}><MemoryRouter><Desk /><Toasts /><Where /></MemoryRouter></QueryClientProvider>
const press = (key: string, init: KeyboardEventInit = {}) => fireEvent.keyDown(document.body, { key, code: /^[a-z]$/.test(key) ? `Key${key.toUpperCase()}` : key, ...init })

beforeEach(() => {
  vi.restoreAllMocks()
  sessionStorage.clear()     // la bandeja recuerda dónde te quedaste
  game = match()
  server = [item('a', 0.9), item('b', 0.8), item('c', 0.7)]
  queryClient.setQueryData(key, server)
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} })
  HTMLDialogElement.prototype.showModal = function () { this.setAttribute('open', '') }
  HTMLDialogElement.prototype.close = function () { this.removeAttribute('open') }
  // Como en los navegadores nuevos: si un efecto la devolviera, React la tomaría por su limpieza y se caería la mesa con lo hecho.
  Element.prototype.scrollIntoView = (() => Promise.resolve()) as unknown as typeof Element.prototype.scrollIntoView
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

describe('una pulsación, un asunto', () => {
  /** El instante de cada pulsación lo pone la prueba: con la máquina cargada, el reloj de verdad no sirve para medir un rebote. */
  const at = (ms: number, act: () => void) => { const now = vi.spyOn(performance, 'now').mockReturnValue(ms); act(); now.mockRestore() }
  it('la tecla mantenida y el rebote no responden al siguiente, que nadie ha mirado', async () => {
    const resolve = vi.spyOn(api, 'resolveReview').mockImplementation(async (id) => item(id, 0.5))
    const { rerender } = render(tree())
    at(1000, () => press('a')); await waitFor(() => expect(resolve).toHaveBeenCalledOnce()); rerender(tree())
    expect(title()).toBe('Asunto b')
    at(1100, () => press('a', { repeat: true })); at(1200, () => press('a'))
    await screen.findByText('Es correcto', { selector: '.toast *' })
    expect(resolve).toHaveBeenCalledOnce()
    expect(title()).toBe('Asunto b')
    at(9000, () => press('a', { repeat: true })); expect(resolve).toHaveBeenCalledOnce()
    at(9100, () => press('a')); await waitFor(() => expect(resolve).toHaveBeenCalledTimes(2))
    expect(resolve.mock.lastCall?.[0]).toBe('b')
  })
  it('un doble clic tampoco', async () => {
    const resolve = vi.spyOn(api, 'resolveReview').mockImplementation(() => new Promise(() => undefined))
    const { rerender } = render(tree())
    const click = () => fireEvent.click(screen.getByRole('button', { name: /^No ocurre/ }))
    at(1000, click); rerender(tree())
    at(1200, click); await waitFor(() => expect(resolve).toHaveBeenCalledOnce())
    expect(title()).toBe('Asunto b')
  })
  it('con la flecha mantenida se pasa solo uno', () => {
    render(tree())
    press('ArrowDown'); press('ArrowDown', { repeat: true })
    expect(title()).toBe('Asunto b')
  })
})

it('E abre el momento en el editor, con su jugada', async () => {
  render(tree())
  press('e')
  await waitFor(() => expect(screen.getByTestId('ruta').textContent).toMatch(/^\/partido\/m\/editor\?.*evento=e-a/))
})

const reach = (affected_events: number, extra = {}) => ({ t_start: 9, t_end: 12, seconds: 3, conflicts: [], affected_events, affected_ids: Array.from({ length: affected_events }, (_, i) => `j${i}`), ...extra })
const played = (n: number) => Array.from({ length: n }, (_, i) => event(`j${i}`, 9 + i / 10, { source: 'auto', review_status: 'proposed', type_label: `Jugada ${i + 1}`, evidence: { track_id: 't1' } } as Partial<MatchEvent>))
const who = (id = 'quien') => item(id, 0.9, { kind: 'identity_proposal', event: null, payload: { player_id: 'yo', candidates: [{ track_id: 't1', score: 0.8, reasons: ['Mismo dorsal'], t_start: 9, t_end: 12 }] } })

describe('una corrección que toca muchas jugadas', () => {
  beforeEach(() => { queryClient.setQueryData(key, [who(), item('b', 0.5)]) })

  it('con nueve se guarda sin preguntar', async () => {
    const resolve = vi.spyOn(api, 'resolveReview').mockResolvedValue(who())
    const preview = vi.spyOn(api, 'previewLink').mockResolvedValue(reach(9))
    render(tree()); press('a')
    await waitFor(() => expect(resolve).toHaveBeenCalledExactlyOnceWith('quien', { action: 'accept', track_id: 't1' }))
    expect(preview).toHaveBeenCalledExactlyOnceWith('v1', { track_id: 't1', player_id: 'yo', t: undefined, t_start: 9, t_end: 12 })
    expect(screen.queryByRole('dialog')).toBeNull()
  })
  it('con diez se enseña cuántas y cuáles, y hasta confirmar no se guarda nada', async () => {
    const resolve = vi.spyOn(api, 'resolveReview').mockResolvedValue(who())
    vi.spyOn(api, 'previewLink').mockResolvedValue(reach(10))
    // Una de otra pista, que cae cerca: no cambia y no se enseña.
    vi.spyOn(api, 'events').mockResolvedValue({ total: 11, events: [...played(10), event('ajena', 10, { source: 'auto', type_label: 'De otro', evidence: { track_id: 't9' } } as Partial<MatchEvent>)] })
    const { rerender } = render(tree()); press('a')
    const dialog = await screen.findByRole('dialog', { name: 'Cambian 10 jugadas' })
    expect(within(dialog).getAllByRole('listitem')).toHaveLength(10)
    expect(within(dialog).queryByText(/De otro/)).toBeNull()
    expect(resolve).not.toHaveBeenCalled()
    fireEvent.click(within(dialog).getByRole('button', { name: 'Guardar y seguir' }))
    await waitFor(() => expect(resolve).toHaveBeenCalledOnce())
    rerender(tree())
    expect(title()).toBe('Asunto b')
  })
  it('salen también las de otra pista que se quedan sin él, y se dice', async () => {
    vi.spyOn(api, 'previewLink').mockResolvedValue(reach(11, { affected_ids: [...played(10).map((e) => e.id), 'otra'] }))
    vi.spyOn(api, 'events').mockResolvedValue({ total: 11, events: [...played(10), event('otra', 10, { source: 'auto', type_label: 'De la otra', evidence: { track_id: 't9' } } as Partial<MatchEvent>)] })
    render(tree()); press('a')
    const rows = within(await screen.findByRole('dialog', { name: 'Cambian 11 jugadas' })).getAllByRole('listitem').map((x) => x.textContent)
    expect(rows.filter((x) => /se queda sin/.test(x!))).toEqual([expect.stringContaining('De la otra')])
  })
  it('si se cancela, el asunto sigue ahí', async () => {
    const resolve = vi.spyOn(api, 'resolveReview').mockResolvedValue(who())
    vi.spyOn(api, 'previewLink').mockResolvedValue(reach(12))
    vi.spyOn(api, 'events').mockResolvedValue({ total: 12, events: played(12) })
    render(tree()); press('a')
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Cancelar' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(title()).toBe('Asunto quien')
    expect(resolve).not.toHaveBeenCalled()
  })
  it('si no se puede saber a cuántas toca, no se guarda a ciegas', async () => {
    const resolve = vi.spyOn(api, 'resolveReview').mockResolvedValue(who())
    vi.spyOn(api, 'previewLink').mockRejectedValue(new Error('se fue la conexión'))
    render(tree()); press('a')
    await waitFor(() => expect(document.querySelector('.toast')).toBeTruthy())
    expect(resolve).not.toHaveBeenCalled()
    expect(title()).toBe('Asunto quien')
  })
})

describe('corregir de aquí a aquí', () => {
  beforeEach(() => {
    queryClient.setQueryData(key, [who(), item('b', 0.5)])
    vi.spyOn(api, 'previewLink').mockResolvedValue(reach(2)); vi.spyOn(api, 'history').mockResolvedValue([{ id: 'paso' }] as ChangeGroup[])
  })

  it('se marcan los extremos sobre el vídeo, se guarda y se pasa al siguiente', async () => {
    const link = vi.spyOn(api, 'linkTrack').mockResolvedValue({} as IdentityLink), resolve = vi.spyOn(api, 'resolveReview')
    render(tree())
    time.set(9.5); press('t')
    press('['); time.set(11); press(']')
    expect(await screen.findByText('Desde 00:09.5 hasta 00:11.0')).toBeTruthy()
    press('a')
    await waitFor(() => expect(link).toHaveBeenCalledExactlyOnceWith('v1', { track_id: 't1', player_id: 'yo', t_start: 9.5, t_end: 11, status: 'confirmed' }))
    expect(resolve).not.toHaveBeenCalled()
    await waitFor(() => expect(title()).toBe('Asunto b'))
    // Se deshace ese paso del partido, no una respuesta al asunto, que sigue como estaba.
    expect(await screen.findByText('1 respondido')).toBeTruthy()
    const back = vi.spyOn(api, 'undo').mockResolvedValue({ group: null })
    press('z', { ctrlKey: true })
    await waitFor(() => expect(back).toHaveBeenCalledExactlyOnceWith('m', 'paso'))
    await waitFor(() => expect(title()).toBe('Asunto quien'))
  })
  it('R dice que en ese tramo no es él', async () => {
    const link = vi.spyOn(api, 'linkTrack').mockResolvedValue({} as IdentityLink)
    render(tree())
    time.set(10); press('['); await screen.findByRole('region', { name: 'Corregir un tramo' })
    press('r')
    // Lo que cambia se cuenta para lo que se va a guardar: descartarlo no toca las mismas jugadas que confirmarlo.
    await waitFor(() => expect(api.previewLink).toHaveBeenCalledWith('v1', expect.objectContaining({ track_id: 't1', player_id: 'yo', t_start: 10, status: 'rejected' })))
    await waitFor(() => expect(link).toHaveBeenCalledExactlyOnceWith('v1', { track_id: 't1', player_id: 'yo', t_start: 10, status: 'rejected' }))
  })
  it('avisa si a esa hora ya estaba señalado en otro sitio', async () => {
    vi.spyOn(api, 'previewLink').mockResolvedValue(reach(2, { conflicts: [{ id: 'l', track_id: 't9', player_id: 'yo', player_name: 'Yo' } as IdentityLink] }))
    render(tree())
    time.set(10); press('[')
    expect(await screen.findByText(/estaba señalado en otro sitio/)).toBeTruthy()
  })
  it('sin marcar nada no se guarda, y Escape lo cierra sin responder', async () => {
    const link = vi.spyOn(api, 'linkTrack'), resolve = vi.spyOn(api, 'resolveReview')
    render(tree())
    press('t'); press('a')
    expect(link).not.toHaveBeenCalled()
    press('Escape')
    expect(screen.queryByRole('region', { name: 'Corregir un tramo' })).toBeNull()
    expect(resolve).not.toHaveBeenCalled()
    expect(title()).toBe('Asunto quien')
  })
})

it('una jugada repetida en otro vídeo dice en cuál está y se enseña allí', async () => {
  game = match({ assets: [asset('v1', { label: 'Completo' }), asset('v2', { label: '' })] })
  const twins = [event('mia', 10), event('otra', 400, { asset_id: 'v2', source: 'import' })]
  queryClient.setQueryData(key, [item('repe', 0.9, { kind: 'duplicate', event: null, payload: { event_ids: ['mia', 'otra'] } }), item('b', 0.5)])
  vi.spyOn(api, 'events').mockResolvedValue({ total: 2, events: twins })
  const resolve = vi.spyOn(api, 'resolveReview').mockResolvedValue(item('repe', 0.9))
  render(tree())
  expect(await screen.findByRole('radio', { name: /^Completo · / })).toBeTruthy()
  expect(screen.getByTestId('video').textContent).toBe('v1 9')
  fireEvent.click(screen.getByRole('radio', { name: /^Vídeo 2 · / }))
  expect(screen.getByTestId('video').textContent).toBe('v2 399')
  fireEvent.click(screen.getByRole('button', { name: /Es la misma acción/ }))
  await waitFor(() => expect(resolve).toHaveBeenCalledExactlyOnceWith('repe', { action: 'merge', keep_id: 'otra' }))
  expect(screen.getByTestId('video').textContent).toBe('v1 9')
})

describe('un corte propuesto', () => {
  const cut = item('corte', 0.9, { kind: 'cut', event: null, t_start: 20, t_end: 26, payload: { segment_id: 's9' } })
  beforeEach(() => {
    queryClient.setQueryData(key, [cut, item('b', 0.5)]); vi.spyOn(api, 'history').mockResolvedValue([])
    game = match({ segments: [segment('s9', { kind: 'replay', t_start: 20, t_end: 26, source: 'auto', review_status: 'proposed' })] })
  })
  it('se corrigen sus límites sin salir de la bandeja', async () => {
    const save = vi.spyOn(api, 'updateSegment').mockResolvedValue({} as Segment)
    vi.spyOn(api, 'events').mockResolvedValue({ total: 0, events: [] })
    render(tree())
    press('t'); time.set(22); press('['); press('a')
    await waitFor(() => expect(save).toHaveBeenCalledExactlyOnceWith('s9', { t_start: 22, t_end: 26, review_status: 'confirmed' }))
    await waitFor(() => expect(title()).toBe('Asunto b'))
  })
  it('si es una repetición con diez jugadas que cuentan dentro, se enseñan antes', async () => {
    const resolve = vi.spyOn(api, 'resolveReview').mockResolvedValue(cut)
    const inside = Array.from({ length: 11 }, (_, i) => event(`r${i}`, 20 + i / 2, { counts: i !== 0 }))
    vi.spyOn(api, 'events').mockResolvedValue({ total: 11, events: inside })
    render(tree()); press('a')
    expect(await screen.findByRole('dialog', { name: 'Cambian 10 jugadas' })).toBeTruthy()
    expect(resolve).not.toHaveBeenCalled()
  })
})
