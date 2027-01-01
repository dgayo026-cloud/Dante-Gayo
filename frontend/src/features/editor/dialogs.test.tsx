import { QueryClientProvider } from '@tanstack/react-query'
import { act, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react'
import type { ReactNode } from 'react'
import { MemoryRouter } from 'react-router'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { api } from '@/api/client'
import { queryClient } from '@/api/queries'
import type { ControlInterval, ImportInspection, ImportResult, MatchDetail } from '@/api/types'
import type { AnnotationsState } from '@/features/annotations/useAnnotations'
import { TimeSource } from '@/features/player/timeSource'
import { EditorProvider, type EditorContextValue } from './context'
import { ControlDialog } from './ControlDialog'
import { bandsOf, type TimelineModel } from './drawTimeline'
import { EventsPanel, nearestTo } from './EventsPanel'
import { decode, ImportEvents } from './ImportEvents'
import { LooseNotice, looseEvents } from './LooseEvents'
import { NotesPanel } from './NotesPanel'
import { asset, clock, event, match, period, tax } from './pruebas'
import { SequenceDialog, spanOf } from './SequenceDialog'
import { Timeline } from './Timeline'
import { useTimelineModel } from './useTimelineModel'
import { VirtualList } from './VirtualList'

const m = match({ teams: [{ id: 'a', name: 'Norte' }, { id: 'b', name: 'Sur' }] as never })
const editor = (extra: Partial<EditorContextValue> = {}) => ({ match: m, asset: asset('v1'), tax, events: [], people: [], time: new TimeSource(), playerId: 'yo', range: null, setRange: vi.fn(), goTo: vi.fn(), select: vi.fn(), timeIn: () => null, pause: vi.fn(), ...extra }) as unknown as EditorContextValue
const show = (node: ReactNode, extra?: Partial<EditorContextValue>) => render(<MemoryRouter><QueryClientProvider client={queryClient}><EditorProvider value={editor(extra)}>{node}</EditorProvider></QueryClientProvider></MemoryRouter>)
const click = (name: string | RegExp) => act(async () => { fireEvent.click(screen.getByRole('button', { name })) })

beforeEach(() => {
  vi.restoreAllMocks(); queryClient.clear(); sessionStorage.clear()
  HTMLDialogElement.prototype.showModal = function () { this.open = true }
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} })
  vi.spyOn(api, 'history').mockResolvedValue([])
})

describe('jugadas sin dueño', () => {
  const loose = event('suelta', 5, { player_id: null, team_id: null })
  it('no cuenta las que se marcaron para un equipo, las notas, lo propuesto ni lo rechazado', () => {
    const no = { player_id: null, team_id: null }
    expect(looseEvents([loose, event('mía', 1), event('del rival', 2, { player_id: null, team_id: 'b' }), event('nota', 3, { ...no, type: 'label' }), event('propuesta', 4, { ...no, source: 'auto' }), event('mala', 6, { ...no, review_status: 'rejected' })]).map((e) => e.id)).toEqual(['suelta'])
  })
  it('en Configurar se asignan de una vez al jugador elegido', async () => {
    vi.spyOn(api, 'events').mockResolvedValue({ total: 2, events: [loose, event('mía', 1)] })
    const bulk = vi.spyOn(api, 'bulkEvents').mockResolvedValue({ n: 1 } as never)
    show(<LooseNotice matchId="m" player={{ id: 'yo', name: 'Medio' }} />)
    fireEvent.click(await screen.findByRole('button', { name: /Medio/ }))
    await waitFor(() => expect(bulk).toHaveBeenCalledWith('m', { ids: ['suelta'], action: 'update', patch: { player_id: 'yo' } }))
  })
})

describe('importar eventos', () => {
  it('lee las tildes de un CSV guardado en Windows-1252', () => {
    expect(decode(Uint8Array.from([0x50, 0xe9, 0x72, 0x64]).buffer)).toBe('Pérd')
    expect(decode(new TextEncoder().encode('Pérdida').buffer as ArrayBuffer)).toBe('Pérdida')
  })
  it('primero comprueba sin guardar, repite la prueba al marcar la casilla y solo guarda al confirmar', async () => {
    const result = (dry_run: boolean): ImportResult => ({ dry_run, total: 3, created: 2, updated: 0, skipped: 1, errors: [{ row: 4, field: 't', message: 'Falta el tiempo.' }], warnings: [] })
    const send = vi.spyOn(api, 'importEvents').mockImplementation(async (_, b) => result(!!b.dry_run))
    vi.spyOn(api, 'inspectEvents').mockResolvedValue({ ours: true } as ImportInspection)
    const close = vi.fn()
    show(<ImportEvents matchId="m" assetId="v1" onClose={close} />)
    fireEvent.change(document.querySelector('input[type=file]')!, { target: { files: [new File(['tipo;tiempo\n'], 'jugadas.csv')] } })
    expect(await screen.findByText('Falta el tiempo.')).toBeTruthy()
    expect(screen.getByText('2 eventos nuevos · 1 ya está y no cambia')).toBeTruthy()
    fireEvent.click(screen.getByLabelText(/Crear los jugadores/))
    await waitFor(() => expect(send.mock.calls.map(([, b]) => [b.dry_run, b.create_players])).toEqual([[true, false], [true, true]]))
    await waitFor(() => expect((screen.getByRole('button', { name: /Importar 2/ }) as HTMLButtonElement).disabled).toBe(false))
    await click(/Importar 2/)
    expect(send).toHaveBeenLastCalledWith('m', { format: 'csv', content: 'tipo;tiempo\n', asset_id: 'v1', create_players: true, dry_run: false })
    await waitFor(() => expect(close).toHaveBeenCalled())
  })
})

describe('quién tiene el balón', () => {
  const interval = (id: string, extra: Partial<ControlInterval>) => ({ id, match_id: 'm', asset_id: 'v1', t_start: 10, t_end: 14, state: 'team', team_id: 'a', source: 'auto', review_status: 'proposed', ...extra }) as ControlInterval
  it('confirmar lo propuesto no lo cambia; corregirlo queda como corregido', async () => {
    vi.spyOn(api, 'control').mockResolvedValue([interval('c1', {})])
    const patch = vi.spyOn(api, 'updateControl').mockResolvedValue({} as never)
    show(<ControlDialog id="c1" onClose={() => undefined} />)
    await screen.findByLabelText('Norte')
    await click('Confirmar')
    expect(patch).toHaveBeenLastCalledWith('c1', { review_status: 'confirmed' })
    fireEvent.click(screen.getByLabelText('Sur'))
    await click('Guardar')
    expect(patch).toHaveBeenLastCalledWith('c1', { state: 'team', team_id: 'b', review_status: 'corrected' })
  })
  it('en un rango confirma de una vez lo propuesto de dentro y no toca lo de fuera ni lo ya confirmado', async () => {
    vi.spyOn(api, 'control').mockResolvedValue([interval('c1', {}), interval('c2', { t_start: 14, t_end: 18 }), interval('fuera', { t_start: 40, t_end: 50 }), interval('ya', { t_start: 18, t_end: 19, review_status: 'confirmed' })])
    const all = vi.spyOn(api, 'updateControls').mockResolvedValue([])
    show(<ControlDialog id={null} onClose={() => undefined} />, { range: { start: 9, end: 20 } })
    fireEvent.click(await screen.findByRole('button', { name: 'Confirmar los 2' }))
    await waitFor(() => expect(all).toHaveBeenCalledExactlyOnceWith('m', ['c1', 'c2'], 'confirmed'))
  })
})

describe('dos cámaras de la misma jugada', () => {
  // La 2 empezó a grabar seis segundos después que la 1.
  const assets = [asset('v1', { duration_s: 100, label: 'Grada' }), asset('v2', { duration_s: 100, label: 'Banda', sync_ref_asset_id: 'v1', sync_offset_s: 6 })]
  const two = { match: match({ teams: m.teams, assets }), asset: assets[1] }
  const interval = (extra: Partial<ControlInterval>) => ({ id: 'c1', match_id: 'm', asset_id: 'v1', t_start: 10, t_end: 14, state: 'team', team_id: 'a', source: 'manual', review_status: 'confirmed', ...extra }) as ControlInterval
  const mark = async (control: ControlInterval[], range: { start: number; end: number }) => {
    vi.spyOn(api, 'control').mockResolvedValue(control)
    const add = vi.spyOn(api, 'addControl').mockResolvedValue({} as never)
    show(<ControlDialog id={null} onClose={() => undefined} />, { ...two, range })
    fireEvent.click(await screen.findByLabelText('Sur'))
    return { add, save: () => click('Guardar') }
  }
  it('volver a marcar un momento ya marcado en la otra lo sustituye allí, en vez de contarlo dos veces', async () => {
    const { add, save } = await mark([interval({})], { start: 3, end: 9 })
    expect(screen.getByText(/sustituye a lo que ya había/)).toBeTruthy()
    await save()
    expect(add).toHaveBeenCalledWith('m', { asset_id: 'v1', t_start: 9, t_end: 15, state: 'team', team_id: 'b' })
  })
  it('si no puede sustituirlo porque la otra no llegó a grabarlo entero, lo dice', async () => {
    const { add, save } = await mark([interval({ t_start: 90, t_end: 99 })], { start: 86, end: 98 })
    expect(screen.getByText(/en otra cámara y ahí no se cambia/)).toBeTruthy()
    await save()
    expect(add).toHaveBeenCalledWith('m', expect.objectContaining({ asset_id: 'v2', t_start: 86, t_end: 98 }))
  })
  it('una secuencia del rango lleva también lo etiquetado desde la otra', async () => {
    const create = vi.spyOn(api, 'createSequence').mockResolvedValue({} as never)
    show(<SequenceDialog onClose={() => undefined} />, { ...two, events: [event('otra', 12), event('esta', 5, { asset_id: 'v2' }), event('fuera', 30)], range: { start: 3, end: 9 } })
    fireEvent.change(screen.getByLabelText('Qué es'), { target: { value: 'attack' } })
    await click('Guardar')
    expect(create).toHaveBeenCalledWith('m', expect.objectContaining({ asset_id: 'v2', event_ids: ['otra', 'esta'] }))
  })
  it('la cronología enseña el balón y las secuencias marcados en la otra, en su momento', async () => {
    vi.spyOn(api, 'control').mockResolvedValue([interval({}), interval({ id: 'antes', t_start: 1, t_end: 4 }), interval({ id: 'mala', review_status: 'rejected' })])
    vi.spyOn(api, 'sequences').mockResolvedValue([{ id: 's', asset_id: 'v1', t_start: 4, t_end: 16, title: 'Contra', team_id: 'a', review_status: 'confirmed' }] as never)
    const { result } = renderHook(() => useTimelineModel(two.match, two.asset, tax, [], null, 'a', () => ''), { wrapper: ({ children }) => <QueryClientProvider client={queryClient}>{children}</QueryClientProvider> })
    await waitFor(() => expect(result.current.control.map((c) => [c.id, c.start, c.end])).toEqual([['c1', 4, 8]]))
    await waitFor(() => expect(result.current.sequences.map((s) => [s.id, s.start, s.end])).toEqual([['s', 0, 10]]))
  })
  it('las partes marcadas en una cámara se ven en la otra; una repetición es solo de su imagen', () => {
    const play = { id: 'p', match_id: 'm', asset_id: 'v1', period_id: null, kind: 'play', t_start: 10, t_end: 50, period_start_s: 0, label: '1.ª parte', source: 'manual', confidence: null, review_status: 'confirmed' } as const
    const m = { ...two.match, segments: [play, { ...play, id: 'r', kind: 'replay', t_start: 20, t_end: 25, label: 'Repetición' }] } as MatchDetail
    vi.spyOn(api, 'control').mockResolvedValue([]); vi.spyOn(api, 'sequences').mockResolvedValue([])
    const { result } = renderHook(() => useTimelineModel(m, two.asset, tax, [], null, 'a', () => ''), { wrapper: ({ children }) => <QueryClientProvider client={queryClient}>{children}</QueryClientProvider> })
    expect(result.current.segments).toEqual([{ kind: 'play', label: '1.ª parte', start: 4, end: 44 }])
  })
})

describe('tocar un tramo en la cronología', () => {
  it('se abre con el «click» y no al levantar el dedo: ese mismo toque pulsaría el diálogo recién abierto', () => {
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(100)
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null)
    vi.spyOn(Element.prototype, 'setPointerCapture').mockReturnValue()
    const model = { duration: 100, segments: [], coverage: [], control: [{ id: 'c1', start: 10, end: 20, who: 'own', proposed: false }], sequences: [], presence: [], gaps: [], hasPresence: false, rows: [], sprite: null, clockLabel: () => ({ label: '', inPlay: true }), tickOffset: () => 0 } as TimelineModel
    const open = vi.fn(), no = () => undefined
    render(<Timeline model={model} time={new TimeSource()} selectedId={null} range={null} onSeek={no} onSelect={no} onItem={open} onRange={no} onClipEdges={no} />)
    const track = screen.getByRole('slider'), at = { button: 0, clientX: 15, clientY: bandsOf(model, {} as never).find((b) => b.id === 'control')!.top + 2, pointerType: 'touch' }
    fireEvent.pointerDown(track, at); fireEvent.pointerUp(track, at)
    expect(open).not.toHaveBeenCalled()
    fireEvent.click(track)
    expect(open).toHaveBeenCalledExactlyOnceWith({ kind: 'control', id: 'c1' })
  })
})

describe('secuencias', () => {
  it('abarca desde la primera jugada hasta el final de la última, sin salirse del vídeo', () => {
    expect(spanOf([event('b', 20, { t_end: 24 }), event('a', 0.4)], 24.5)).toEqual({ start: 0, end: 24.5 })
  })
  it('del rango marcado salen el tramo y lo que hay dentro; las notas y lo rechazado no', async () => {
    const create = vi.spyOn(api, 'createSequence').mockResolvedValue({} as never)
    const events = [event('dentro', 12), event('fuera', 40), event('nota', 13, { type: 'label' }), event('mala', 13, { review_status: 'rejected' })]
    show(<SequenceDialog onClose={() => undefined} />, { events, range: { start: 10, end: 20 } })
    expect((screen.getByRole('button', { name: 'Guardar' }) as HTMLButtonElement).disabled).toBe(true)
    fireEvent.change(screen.getByLabelText('Qué es'), { target: { value: 'attack' } })
    await click('Guardar')
    expect(create).toHaveBeenCalledWith('m', expect.objectContaining({ asset_id: 'v1', phase: 'attack', team_id: 'a', t_start: 10, t_end: 20, event_ids: ['dentro'], outcome: null }))
  })
})

describe('volver donde estabas', () => {
  it('la lista empieza por la jugada más cercana del vídeo que se está viendo', () => {
    expect(nearestTo([event('lejos', 5), event('cerca', 31), event('otro', 30, { asset_id: 'v2' })], 'v1', 30)).toBe('cerca')
    expect(nearestTo([], 'v1', 30)).toBeNull()
  })
  it('recupera el desplazamiento al volver a montarse', () => {
    const top = { current: 840 }
    render(<VirtualList items={Array.from({ length: 100 }, (_, i) => String(i))} rowHeight={42} keyOf={(x) => x} render={(x) => x} top={top} label="lista" />)
    expect(screen.getByRole('list').scrollTop).toBe(840)
  })
  it('una nota a medias sigue ahí al cambiar de pestaña, y se olvida al guardarla', async () => {
    const none = { items: [], error: null } as unknown as AnnotationsState
    const add = vi.spyOn(api, 'createEvent').mockResolvedValue(event('n', 0, { type: 'label', notes: 'Mal perfilado' }))
    const first = show(<NotesPanel annotations={none} onDraw={() => undefined} />)
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'Mal perfilado' } })
    first.unmount()
    const second = show(<NotesPanel annotations={none} onDraw={() => undefined} />)
    expect((screen.getByRole('textbox') as HTMLTextAreaElement).value).toBe('Mal perfilado')
    fireEvent.keyDown(screen.getByRole('textbox'), { key: 'Enter', ctrlKey: true })
    await waitFor(() => expect(add).toHaveBeenCalled())
    await waitFor(() => expect((screen.getByRole('textbox') as HTMLTextAreaElement).value).toBe(''))
    second.unmount()
    show(<NotesPanel annotations={none} onDraw={() => undefined} />)
    expect((screen.getByRole('textbox') as HTMLTextAreaElement).value).toBe('')
  })
  it('una nota es del momento y del vídeo en que se empezó a escribir, aunque se siga viendo o se cambie de cámara', async () => {
    const none = { items: [], error: null } as unknown as AnnotationsState, node = <NotesPanel annotations={none} onDraw={() => undefined} />
    const add = vi.spyOn(api, 'createEvent').mockResolvedValue(event('n', 0, { type: 'label', notes: 'Perfil' }))
    const assets = [asset('v1', { label: 'Grada' }), asset('v2', { label: 'Banda' })], time = new TimeSource()
    time.set(10)
    const first = show(node, { match: match({ assets }), asset: assets[0], time })
    fireEvent.focus(screen.getByRole('textbox')); time.set(75)
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'Per' } }); time.set(90)
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'Perfil' } })
    first.unmount()
    show(node, { match: match({ assets }), asset: assets[1], time })
    expect(screen.getByText('En vídeo 01:15, en «Grada»')).toBeTruthy()
    await click('Guardar nota')
    expect(add).toHaveBeenCalledWith('m', expect.objectContaining({ t: 75, asset_id: 'v1', notes: 'Perfil' }))
  })
})

describe('partido en varios archivos', () => {
  it('la lista de eventos va en el orden del partido, no en el de los identificadores de los vídeos', () => {
    const assets = [asset('z'), asset('a')], periods = [period('p1', 1), period('p2', 2)]
    const events = [event('segunda', 3, { asset_id: 'a', type_label: 'Segunda', clock: clock('45:03', { period_id: 'p2', period_s: 3 }) }), event('primera', 8, { asset_id: 'z', type_label: 'Primera', clock: clock('00:08', { period_s: 8 }) })]
    show(<EventsPanel selected={null} createdId={null} onDelete={() => undefined} />, { match: match({ assets, periods }), events })
    expect([...document.querySelectorAll('.ed-tick input')].map((x) => x.getAttribute('aria-label'))).toEqual(['Seleccionar Primera 00:08', 'Seleccionar Segunda 45:03'])
  })
})
