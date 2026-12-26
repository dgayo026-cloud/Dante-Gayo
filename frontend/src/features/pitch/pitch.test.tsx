import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import type { FieldPosition, FormatDef, MatchEvent, PitchPoint, Sequence } from '@/api/types'
import { heatStep, nearest, passNodes, penaltyArc, shown, turn, turnGrid } from './coords'
import { lookOf, Points } from './layers'
import { activeAt, positionAt, positionShown, sequencePoints } from './model'
import { Pitch } from './Pitch'

const F11 = { length: 105, width: 68 }
const point = (over: Partial<PitchPoint> = {}): PitchPoint => ({ event_id: 'e', type: 'pass', outcome: 'success', x: 30, y: 10, end_x: 60, end_y: 20, label: 'Pase', clock: '00:10', match_id: 'm', t: 10, asset_id: 'v', player_id: 'a', receiver_id: 'b', flags: [], ...over })

describe('coordenadas', () => {
  it('girar es media vuelta, no un espejo: cambian los dos ejes y dos giros lo dejan como estaba', () => {
    expect(turn({ x: 30, y: 10 }, F11)).toEqual({ x: 75, y: 58 })
    expect(turn(turn({ x: 30, y: 10 }, F11), F11)).toEqual({ x: 30, y: 10 })
    expect(turnGrid([[1, 2, 3], [4, 5, 6]])).toEqual([[6, 5, 4], [3, 2, 1]])
  })
  it('el destino gira con el origen, y sin destino no se inventa ninguno', () => {
    expect(shown(point(), F11, true)).toMatchObject({ x: 75, y: 58, end: { x: 45, y: 48 } })
    expect(shown(point({ end_x: null, end_y: null }), F11, true).end).toBeNull()
  })
  it('el arco del área sale de las medidas del formato', () => {
    const f = { penalty_m: 11, circle_r_m: 9.15, area_depth_m: 16.5 } as FormatDef
    // √(9,15² − 5,5²) = 7,3125: el arco corta el área a esa distancia del centro (34).
    const [y1, y2] = penaltyArc(f, F11, 'left')!.match(/16\.5 ([\d.]+)/g)!.map((s) => Number(s.split(' ')[1]))
    expect(y1).toBeCloseTo(26.6875, 3)
    expect(y2).toBeCloseTo(41.3125, 3)
    expect(penaltyArc({ ...f, penalty_m: null } as FormatDef, F11, 'left')).toBeNull()
  })
  it('la posición de quien se sigue se lleva al campo dibujado', () => {
    const p = { x: 25, y: 10 } as FieldPosition
    expect(positionShown(p, { length: 50, width: 40 }, { length: 100, width: 60 }, false)).toEqual({ x: 50, y: 15 })
    expect(positionShown(p, { length: 50, width: 40 }, { length: 100, width: 60 }, true)).toEqual({ x: 50, y: 45 })
  })
})

describe('qué se dibuja', () => {
  it('un valor pequeño del mapa de calor se ve; el cero, no', () => expect([0, 0.01, 5, 10].map((v) => heatStep(v, 10))).toEqual([0, 1, 3, 6]))
  it('cada jugador se coloca en la media de sus pases y recepciones; un pase fallado no cuenta para quien no lo recibió', () => {
    const nodes = passNodes([point({ x: 10, y: 10, end_x: 30, end_y: 30 }), point({ x: 20, y: 30, end_x: 50, end_y: 10 }), point({ player_id: 'b', receiver_id: 'c', outcome: 'intercepted', x: 10, y: 20, end_x: 90, end_y: 60 })])
    expect(nodes.get('a')).toEqual({ x: 15, y: 20, n: 2 })
    expect(nodes.get('b')).toEqual({ x: 30, y: 20, n: 3 })
    expect(nodes.has('c')).toBe(false)
  })
  it('acierto y fallo se distinguen por la forma, no solo por el color', () => {
    const [ok, ko, unknown] = ['success', 'intercepted', 'unknown'].map((outcome) => lookOf({ type: 'pass', outcome }).shape)
    expect(new Set([ok, ko, unknown]).size).toBe(3)
    expect(lookOf({ type: 'pass', outcome: null }).shape).toBe(unknown)
  })
  it('una propuesta sin confirmar lleva su propia marca', () => {
    const circles = (flags: string[]) => render(<svg><Points points={[shown(point({ flags }), F11, false)]} dims={F11} active={null} /></svg>).container.querySelectorAll('circle').length
    expect(circles(['proposed'])).toBe(circles([]) + 1)
  })
  it('una secuencia sale en orden y cuenta aparte lo que no tiene sitio', () => {
    const e = (id: string, t: number, attack_x: number | null) => ({ id, t, type: 'pass', type_label: 'Pase', outcome: 'success', attack_x, attack_y: attack_x, attack_end_x: null, attack_end_y: null, clock: { label: '' }, match_id: 'm', asset_id: 'v', player_id: null }) as unknown as MatchEvent
    const events = new Map([e('2', 20, 10), e('1', 10, 5), e('3', 30, null)].map((x) => [x.id, x]))
    const r = sequencePoints({ event_ids: ['2', '1', '3'] } as Sequence, events, { length: 50, width: 40 }, { length: 100, width: 60 }, null)
    expect(r.points.map((p) => [p.event_id, p.x, p.y])).toEqual([['1', 10, 7.5], ['2', 20, 15]])
    expect(r.missing).toBe(1)
  })
  it('en una secuencia, la jugada del rival cae donde ocurrió: cada equipo tiene guardado su propio sentido de ataque', () => {
    const e = (id: string, team_id: string, t: number, at: number[]) => ({ id, team_id, t, type_label: '', clock: { label: '' }, attack_x: at[0], attack_y: at[1], attack_end_x: at[2] ?? null, attack_end_y: at[3] ?? null }) as unknown as MatchEvent
    // El pase acaba en (60, 40) y el rival lo corta ahí mismo, que desde su lado es (45, 28).
    const events = new Map([e('pase', 'a', 1, [30, 10, 60, 40]), e('corte', 'b', 2, [45, 28])].map((x) => [x.id, x]))
    const { points } = sequencePoints({ event_ids: ['pase', 'corte'] } as Sequence, events, F11, F11, 'a')
    expect(points.map((p) => [p.x, p.y, p.end_x, p.end_y])).toEqual([[30, 10, 60, 40], [60, 40, null, null]])
  })
})

describe('con el vídeo', () => {
  const list = [{ event_id: 'a', asset_id: 'v', t: 10 }, { event_id: 'b', asset_id: 'v', t: 11 }, { event_id: 'c', asset_id: 'otro', t: 10 }]
  it('se resalta lo que está pasando en ese vídeo, y manda lo que se ha pulsado', () => {
    expect(activeAt(list, 'v', 10.2, null)).toBe('a')
    expect(activeAt(list, 'v', 10.2, 'b')).toBe('a')
    expect(activeAt(list, 'v', 10.5, 'b')).toBe('b')
    expect(activeAt(list, 'v', 9.3, null)).toBeNull()
    expect(activeAt(list, 'otro', 10.2, null)).toBe('c')
  })
  it('con más de medio segundo sin seguirle no se dice dónde está', () => {
    const track = [{ t: 1 }, { t: 1.2 }, { t: 4 }] as FieldPosition[]
    expect(positionAt(track, 1.15)?.t).toBe(1.2)
    expect(positionAt(track, 1.7)?.t).toBe(1.2)
    expect(positionAt(track, 2.5)).toBeNull()
    expect(positionAt([], 1)).toBeNull()
  })
})

describe('campo', () => {
  it('pulsar da el punto en metros y las flechas pasan de una acción a otra', () => {
    const at = vi.fn(), step = vi.fn()
    render(<Pitch dims={{ length: 94, width: 44 }} format={undefined} label="Pases" onPoint={at} onStep={step} />)
    const svg = screen.getByRole('group', { name: 'Pases' })
    // 94 + 2·3 = 100 m de ancho dibujados en 500 px: 5 px por metro.
    svg.getBoundingClientRect = () => ({ left: 100, top: 50, width: 500, height: 250 }) as DOMRect
    fireEvent.click(svg, { clientX: 100 + 5 * 33, clientY: 50 + 5 * 13 })
    expect(at).toHaveBeenCalledWith({ x: 30, y: 10 }, expect.closeTo(4.8), 'click')
    fireEvent.keyDown(svg, { key: 'ArrowRight' }); fireEvent.keyDown(svg, { key: 'ArrowLeft' })
    expect(step.mock.calls).toEqual([[1], [-1]])
  })
  it('basta con pulsar cerca, pero no lejos', () => {
    const points = [{ x: 10, y: 10 }, { x: 12, y: 10 }]
    expect(nearest(points, { x: 11.5, y: 10 }, 3)).toBe(points[1])
    expect(nearest(points, { x: 30, y: 10 }, 3)).toBeNull()
  })
})
