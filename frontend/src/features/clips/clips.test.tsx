import { QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { api } from '@/api/client'
import { queryClient } from '@/api/queries'
import type { ExportItem, Job, MatchEvent } from '@/api/types'
import { TimeSource } from '@/features/player/timeSource'
import { countMerged } from './CreateFromEvents'
import { clampCenter, cropAt, cropWidth, followPath, removeKey, setKey, type CropKey } from './crop'
import { CropOverlay } from './CropOverlay'
import { trim } from './Margins'
import { RenderSettings } from './RenderSettings'
import { ExportList } from './ExportList'
import { follow, move, placeAfter } from './reorder'
import { SortableList } from './SortableList'

describe('encuadre con claves', () => {
  it('el ancho del recorte sale de las medidas del vídeo', () => {
    // 1080 · 9/16 = 607,5 de 1920 píxeles.
    expect(cropWidth('9:16', 1920, 1080)).toBeCloseTo(0.3164, 4)
    expect(cropWidth('1:1', 1920, 1080)).toBeCloseTo(0.5625, 4)
    expect(cropWidth('source', 1920, 1080)).toBe(1)
    expect(cropWidth('1:1', 600, 1000)).toBe(1)
  })
  it('nunca se sale de la imagen', () => expect([-1, 0.5, 2].map((c) => clampCenter(c, 0.4))).toEqual([0.2, 0.5, 0.8]))
  it('entre dos claves va en línea recta y fuera de ellas se queda quieto', () => {
    const keys = [{ t: 20, cx: 0.8 }, { t: 10, cx: 0.2 }]
    expect([5, 10, 15, 17.5, 20, 30].map((t) => Number(cropAt(keys, t).toFixed(3)))).toEqual([0.2, 0.2, 0.5, 0.65, 0.8, 0.8])
    expect(cropAt([], 3)).toBe(0.5)
  })
  it('mover en el mismo instante corrige la clave; en otro, añade una en su orden', () => {
    const one = setKey(undefined, 10, 0.3)
    expect(setKey(one, 10.05, 0.4)).toEqual([{ t: 10.05, cx: 0.4 }])
    const two = setKey(one, 4, 0.7)
    expect(two).toEqual([{ t: 4, cx: 0.7 }, { t: 10, cx: 0.3 }])
    expect(removeKey(two, 10.1)).toEqual([{ t: 4, cx: 0.7 }])
  })

  it('siguiendo a alguien va recto donde no se le ve y sin saltos bruscos', () => {
    const at = (path: CropKey[], t: number) => cropAt(path, t)
    // Se le ve en 10 s y en 20 s: a mitad de camino, la mitad.
    const gap = followPath([{ t: 10, cx: 0.2 }, { t: 20, cx: 0.7 }], 10, 20)
    expect(at(gap, 15)).toBeCloseTo(0.45, 6)
    // Un salto de 0,2 a 0,8 en el segundo 15 se reparte: en el centro, 0,5; a más de 1,8 s ya no se nota.
    const jump = followPath([{ t: 10, cx: 0.2 }, { t: 14.95, cx: 0.2 }, { t: 15.05, cx: 0.8 }, { t: 20, cx: 0.8 }], 10, 20)
    expect(at(jump, 15)).toBeCloseTo(0.5, 6)
    expect(at(jump, 13)).toBeCloseTo(0.2, 6)
    expect(at(jump, 14.5)).toBeGreaterThan(0.25)
  })

  function Overlay({ first, at }: { first?: CropKey[]; at: number }) {
    const [crop, setCrop] = useState(first), [time] = useState(() => { const s = new TimeSource(); s.set(at); return s })
    return <><CropOverlay render={{ aspect: '9:16', crop }} asset={{ width: 1600, height: 900 }} box={{ left: 40, top: 0, width: 800, height: 450 }} time={time} onChange={setCrop} /><output>{JSON.stringify(crop ?? [])}</output></>
  }
  it('con las flechas se mueve y deja una clave en el instante que se ve', async () => {
    render(<Overlay at={7} />)
    const box = screen.getByRole('slider')
    box.focus()
    await userEvent.keyboard('{ArrowRight}{ArrowRight}{Shift>}{ArrowRight}{/Shift}')
    expect(JSON.parse(screen.getByRole('status').textContent!)).toEqual([{ t: 7, cx: 0.57 }])
  })
  it('el recuadro se dibuja respecto a la imagen, no a las franjas negras de los lados', () => {
    const { container } = render(<Overlay at={0} first={[{ t: 0, cx: 0.5 }]} />)
    // Recorte de 0,3164 · 800 = 253 px centrado en 400: empieza en 273,4 de la imagen aunque esta empiece en 40.
    expect(parseFloat(screen.getByRole('slider').style.left)).toBeCloseTo(273.4, 1)
    expect((container.querySelector('.cr') as HTMLElement).style.left).toBe('')
  })
  it('arrastrar 80 píxeles sobre una imagen de 800 mueve el centro una décima', () => {
    render(<Overlay at={3} />)
    const box = screen.getByRole('slider')
    box.setPointerCapture = vi.fn()
    fireEvent.pointerDown(box, { clientX: 300, pointerId: 1 }); fireEvent.pointerMove(box, { clientX: 220, pointerId: 1 }); fireEvent.pointerUp(box, { pointerId: 1 })
    fireEvent.pointerMove(box, { clientX: 700, pointerId: 1 })
    expect(JSON.parse(screen.getByRole('status').textContent!)).toEqual([{ t: 3, cx: 0.4 }])
  })
  it('si apenas se ve al jugador lo dice, en vez de prometer que lo seguirá', () => {
    const people = [{ id: 'a', name: 'Alba', ratio: 0.2, seen: [] }, { id: 'b', name: 'Berto', ratio: 0.9, seen: [] }]
    const show = (id: string) => render(<RenderSettings render={{ aspect: '9:16', follow_player_id: id }} onChange={vi.fn()} people={people} time={new TimeSource()} onSeek={vi.fn()} />)
    const { unmount } = show('a')
    expect(screen.getByText(/A Alba solo se le ve el 20 % del clip/)).toBeTruthy()
    unmount(); show('b')
    expect(screen.queryByText(/solo se le ve/)).toBeNull()
  })
})

describe('ordenar una colección', () => {
  it('mueve uno y deja los demás en su orden', () => {
    expect(move(['a', 'b', 'c', 'd'], 0, 2)).toEqual(['b', 'c', 'a', 'd'])
    expect(move(['a', 'b', 'c', 'd'], 3, 0)).toEqual(['d', 'a', 'b', 'c'])
    expect(move(['a', 'b'], 0, 9)).toEqual(['b', 'a'])
    expect(move(['a', 'b'], 1, 1)).toEqual(['a', 'b'])
  })
  it('mover vale aunque la lista ya no sea la misma: va detrás del mismo clip, y sin él se queda donde está', () => {
    const list = ['a', 'b', 'c', 'nuevo'].map((id) => ({ id })), ids = (x: { id: string }[]) => x.map((i) => i.id).join('')
    expect([placeAfter(list, 'a', 'b'), placeAfter(list, 'c', null), placeAfter(list, 'c', 'a'), placeAfter(list, 'a', 'borrado'), placeAfter(list, 'borrado', 'a')].map(ids)).toEqual(['bacnuevo', 'cabnuevo', 'acbnuevo', 'abcnuevo', 'abcnuevo'])
  })
  it('lo que se estaba viendo se sigue viendo', () => {
    const list = ['a', 'b', 'c', 'd']
    for (const at of [0, 1, 2, 3]) for (const from of [0, 1, 2, 3]) for (const to of [0, 1, 2, 3]) expect(move(list, from, to)[follow(at, from, to)]).toBe(list[at])
  })
  function List() {
    const [items, setItems] = useState(['Uno', 'Dos', 'Tres'].map((id) => ({ id })))
    return <SortableList items={items} label="Orden" nameOf={(x) => x.id} onMove={(a, b) => setItems((old) => move(old, a, b))}>{(x) => <b>{x.id}</b>}</SortableList>
  }
  const order = () => [...document.querySelectorAll('b')].map((x) => x.textContent)
  it('con el teclado, varias veces seguidas y sin perder el sitio', async () => {
    render(<List />)
    screen.getByRole('button', { name: 'Mover Uno, 1 de 3' }).focus()
    await userEvent.keyboard('{ArrowDown}{ArrowDown}{ArrowDown}')
    expect(order()).toEqual(['Dos', 'Tres', 'Uno'])
    expect(document.activeElement?.getAttribute('aria-label')).toBe('Mover Uno, 3 de 3')
    expect(screen.getByRole('status').textContent).toBe('Ahora es el 3 de 3')
    await userEvent.keyboard('{Home}')
    expect(order()).toEqual(['Uno', 'Dos', 'Tres'])
  })
  it('arrastrando el asa', () => {
    render(<List />)
    const rows = [...document.querySelectorAll('li')]
    rows.forEach((r, i) => { r.getBoundingClientRect = () => ({ top: i * 40, height: 40 }) as DOMRect })
    const grip = screen.getByRole('button', { name: 'Mover Tres, 3 de 3' })
    grip.setPointerCapture = vi.fn()
    fireEvent.pointerDown(grip, { button: 0, clientY: 100, pointerId: 1 }); fireEvent.pointerMove(grip, { clientY: 10, pointerId: 1 }); fireEvent.pointerUp(grip, { pointerId: 1 })
    expect(order()).toEqual(['Tres', 'Uno', 'Dos'])
  })
})

describe('clips de jugadas', () => {
  const event = (t: number, asset_id = 'v', over: Partial<MatchEvent> = {}) => ({ t, asset_id, clip: { t_start: t - 5, t_end: t + 5 }, clip_start: null, clip_end: null, ...over }) as MatchEvent
  it('dice cuántos salen al unir los que se pisan, vídeo a vídeo', () => {
    const list = [event(100), event(108), event(111), event(121), event(108, 'otro')]
    // [95-105] [103-113] [106-116] se encadenan; [116-126] empieza justo donde acaba y es otro; el del segundo vídeo va aparte.
    expect(countMerged(list, null, null)).toBe(3)
    expect(countMerged(list, 1, 1)).toBe(5)
  })
  it('el margen puesto a mano en una jugada manda sobre el general', () => {
    const list = [event(100, 'v', { clip_end: 120, clip: { t_start: 95, t_end: 120 } } as Partial<MatchEvent>), event(118)]
    expect(countMerged(list, 1, 1)).toBe(1)
  })
  it('los bordes no se cruzan ni se salen del vídeo', () => {
    const clip = { t_start: 10, t_end: 20 }
    expect(trim(clip, 'start', 30, 60)).toEqual({ t_start: 19.5, t_end: 20 })
    expect(trim(clip, 'start', -3, 60)).toEqual({ t_start: 0, t_end: 20 })
    expect(trim(clip, 'end', 90, 60)).toEqual({ t_start: 10, t_end: 60 })
    expect(trim(clip, 'end', 2, null)).toEqual({ t_start: 10, t_end: 10.5 })
  })
})

describe('una exportación en marcha', () => {
  const pending = { id: 'x', title: 'Mi clip', kind: 'clip', status: 'pending', job_id: 'j', params: {}, result: {}, size_bytes: null, stale: false, url: null, error: null } as unknown as ExportItem
  const show = async (job: Partial<Job>) => {
    vi.spyOn(api, 'job').mockResolvedValue({ id: 'j', match_id: null, kind: 'export_clip', progress: 0, message: 'En cola', cancel_requested: false, ...job } as Job)
    const cancel = vi.spyOn(api, 'cancelJob').mockResolvedValue({} as never)
    queryClient.clear()
    render(<QueryClientProvider client={queryClient}><ExportList items={[pending]} /></QueryClientProvider>)
    await userEvent.click(await screen.findByRole('button', { name: 'Cancelar: Mi clip' }))
    expect(cancel).toHaveBeenCalledWith('j')
  }
  it('si espera turno lo dice, sin una barra que no avanza, y se puede cancelar', async () => {
    await show({ status: 'queued' })
    expect(screen.getByText('Esperando a que acabe lo anterior')).toBeTruthy()
    expect(screen.queryByRole('progressbar')).toBeNull()
  })
  it('mientras se hace enseña el avance', async () => {
    await show({ status: 'running', progress: 0.4, message: 'Montando' })
    expect(screen.getByText('Montando')).toBeTruthy()
    expect(screen.getByRole('progressbar')).toBeTruthy()
  })
})
