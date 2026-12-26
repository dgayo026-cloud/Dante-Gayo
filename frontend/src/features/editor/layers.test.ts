import { describe, expect, it } from 'vitest'
import type { TrackWindow } from '@/api/types'
import { drawLayers, type LayerPalette, type LayerScene } from './drawLayers'
import { followAt, mergeWindows, sampleAt, trackUnder, trailOf, velocityAt, type LayerData } from './layers'
import { windowIndexes } from './useTrackWindows'

type RawTrack = TrackWindow['tracks'][number]
/** Pista a 5 Hz que avanza un 1 % del ancho por muestra. */
const track = (id: string, t: number[], extra: Partial<RawTrack> = {}): RawTrack => ({
  id, cls: 'player', team_id: 'a', rgb: null, player_id: 'yo', player_name: 'Medio', number: 8, identity: 'confirmed',
  t, x: t.map((v) => 0.3 + (v - t[0]) * 0.05), y: t.map(() => 0.5), w: t.map(() => 0.02), h: t.map(() => 0.06), conf: t.map(() => 0.9), flags: t.map(() => 0), ...extra,
}) as RawTrack
const win = (from: number, tracks: RawTrack[], gaps: TrackWindow['gaps'] = []): TrackWindow => ({ t_from: from, t_to: from + 20, tracks, gaps }) as TrackWindow
const at5 = (a: number, b: number) => Array.from({ length: Math.round((b - a) * 5) + 1 }, (_, i) => Number((a + i / 5).toFixed(3)))

describe('qué marcador toca en cada fotograma', () => {
  // Se le ve de 0 a 4 y de 7 a 10. Entre medias le tapan.
  const data = mergeWindows([win(0, [track('k1', at5(0, 4)), track('k2', at5(7, 10))], [{ player_id: 'yo', t_start: 4, t_end: 7, reason: 'occlusion' }])])

  it('entre dos muestras seguidas, a medio camino', () => {
    const s = sampleAt(data.tracks[0], 1.1)!
    expect(s.x).toBeCloseTo(0.355, 6)                      // 0,350 en t=1,0 y 0,360 en t=1,2
  })
  it('en el hueco no hay marcador, aunque haya muestras antes y después, y se sabe el motivo', () => {
    for (const t of [4.3, 5, 6.9]) expect(followAt(data, 'yo', t)).toEqual({ kind: 'gap', gap: { player_id: 'yo', t_start: 4, t_end: 7, reason: 'occlusion' } })
    expect(followAt(data, 'yo', 7).kind).toBe('visible')
  })
  it('un salto dentro de la misma pista tampoco se rellena', () => {
    const one = mergeWindows([win(0, [track('k', [...at5(0, 2), ...at5(5, 6)])])])
    expect(sampleAt(one.tracks[0], 3.5)).toBeNull()
    expect(trailOf(one.tracks[0], 5.4, 5).length).toBe(2)   // el recorrido se parte, no cruza el hueco
  })
  it('sin datos cargados no se dice que falte: se está cargando', () => {
    expect(followAt(data, 'yo', 25).kind).toBe('loading')
    expect(followAt(data, 'otro', 1).kind).toBe('absent')
  })
  it('si dos pistas dicen ser el jugador, manda la confirmada', () => {
    const d = mergeWindows([win(0, [track('dudosa', at5(0, 4), { identity: 'proposed' }), track('segura', at5(0, 4))])])
    const f = followAt(d, 'yo', 2)
    expect(f.kind === 'visible' && f.track.id).toBe('segura')
  })
  it('dos ventanas contiguas de la misma pista son una sola, sin muestras repetidas', () => {
    const d = mergeWindows([win(20, [track('k', at5(20, 22))]), win(0, [track('k', at5(18, 20))])])
    expect(d.tracks).toHaveLength(1)
    expect(d.tracks[0].t).toEqual(at5(18, 22))
  })
  it('la velocidad necesita muestras a los dos lados', () => {
    expect(velocityAt(data.tracks[0], 2)!.dx).toBeCloseTo(0.05, 6)
    expect(velocityAt(data.tracks[0], 0)).toBeNull()
  })
  it('el clic elige al jugador que tiene debajo', () => {
    expect(trackUnder(data, 1, 0.36, 0.53)?.id).toBe('k1')
    expect(trackUnder(data, 1, 0.8, 0.53)).toBeNull()
  })
})

describe('lo que se pinta', () => {
  const pal = { ink: '#ink', paper: '#paper', accent: '#accent', font: 'x' } as unknown as LayerPalette
  const layers = Object.fromEntries(['marker', 'number', 'ball', 'trail', 'vectors', 'boxes', 'annotations'].map((k) => [k, { on: k === 'marker' || k === 'number', opacity: 1 }])) as LayerScene['layers']
  /** Lienzo de mentira que apunta los trazos y los textos. */
  function paint(data: LayerData, t: number) {
    const log: string[] = []; let dash: number[] = []
    const ctx = new Proxy({} as Record<string, unknown>, {
      get: (o, k: string) => k === 'measureText' ? () => ({ width: 20 }) : k === 'setLineDash' ? (d: number[]) => { dash = d } : k === 'fillText' ? (s: string) => log.push(`texto ${s}`) : k === 'stroke' ? () => log.push(dash.length ? 'trazo discontinuo' : 'trazo') : k in o ? o[k] : () => undefined,
      set: (o, k: string, v) => { o[k] = v; return true },
    }) as unknown as CanvasRenderingContext2D
    drawLayers(ctx, 1000, 500, t, { data, layers, playerId: 'yo', ownTeamId: 'a', labels: { proposed: 'propuesto' } }, pal)
    return log
  }
  it('nada en un hueco', () => {
    const data = mergeWindows([win(0, [track('k1', at5(0, 4))], [{ player_id: 'yo', t_start: 4, t_end: 7, reason: 'cut' }])])
    expect(paint(data, 2).length).toBeGreaterThan(0)
    expect(paint(data, 5)).toEqual([])
  })
  it('una identidad propuesta se distingue por el trazo y por el texto, no solo por el color', () => {
    const log = paint(mergeWindows([win(0, [track('k', at5(0, 4), { identity: 'proposed' })])]), 2)
    expect(log).toContain('trazo discontinuo')
    expect(log.some((l) => l.startsWith('texto') && l.includes('propuesto'))).toBe(true)
  })
})

it('se piden la ventana actual, dos por delante y la anterior, sin salirse del vídeo', () => {
  expect(windowIndexes(3, 6000)).toEqual([3, 4, 5, 2])
  expect(windowIndexes(0, 30)).toEqual([0, 1])
})
