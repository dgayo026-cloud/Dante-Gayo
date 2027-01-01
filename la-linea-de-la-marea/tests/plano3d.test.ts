import { describe, expect, it } from 'vitest'
import { compile } from '../src/engine/index.ts'
import { DEFAULT_PREFERENCES, Library } from '../src/persistence/library.ts'
import { MISSIONS } from '../src/scenarios/campaign.ts'
import { buildLayout, labelSides } from '../src/ui/map/layout.ts'
import { buildTerrain, sample } from '../src/ui/map/terrain.ts'
import { buildLand, rise, waterAt, type Land } from '../src/ui/map/view3d/land.ts'

const boards = MISSIONS.map(m => { const b = compile(m), layout = buildLayout(b); return { name: m.name, b, layout, land: buildLand(b, buildTerrain(b), layout) } })
const water = (l: Land, levels: number[], x: number, z: number) => waterAt(l, levels, levels.reduce((p, q) => p + q, 0) / levels.length, x, z)

describe('altura', () => {
  it('conserva el orden de las cotas, también por encima de lo que llega el agua en la campaña', () => {
    for (let c = -5; c < 99; c++) expect(rise(c + 1)).toBeGreaterThan(rise(c))
  })
})

describe.each(boards)('terreno de $name', ({ b, layout, land }) => {
  it('no tiene huecos ni números rotos', () => {
    for (const field of [land.cota, land.y, land.normal, land.shade, land.lamp]) expect(field.every(Number.isFinite)).toBe(true)
    expect(land.paths.size).toBe(b.tracks.length)
    expect(land.top).toBeLessThan(200)
  })
  it('el agua moja cada estación justo al llegar a su cota, pase lo que pase en los barrios de al lado', () => {
    for (const st of b.stations) {
      const ground = sample(land.cota, st.x, st.y)
      for (const others of [0, st.cota + 6]) {
        const at = (level: number) => water(land, b.zones.map(z => (z.id === st.zone ? level : others)), st.x, st.y)
        expect(at(st.cota), `${st.name}, cortada`).toBeGreaterThan(ground)
        expect(at(st.cota - 1), `${st.name}, a salvo`).toBeLessThan(ground)
      }
    }
  })
  it('y cada vía al aire', () => {
    for (const t of b.tracks) if (t.kind !== 'tunel') {
      // Cerca de una estación más baja la vía baja con ella: se mira el tramo que va a su propia cota.
      const middle = land.paths.get(t.id)!.points.filter((_, i, all) => i > all.length * 0.4 && i < all.length * 0.6)
      for (const others of [0, t.cota + 6]) for (const q of middle) {
        const at = (level: number) => rise(water(land, b.zones.map(z => (z.id === t.zone ? level : others)), q.x, q.z))
        const crossing = b.stations.some(st => Math.hypot(st.x - q.x, st.y - q.z) < 60) || b.tracks.some(o => o !== t && o.kind !== 'tunel' && land.paths.get(o.id)!.points.some(p => Math.hypot(p.x - q.x, p.z - q.z) < 34))
        if (crossing) continue
        expect(at(t.cota), `${t.id}, cortada`).toBeGreaterThan(q.y - rise(0.35))
        expect(at(t.cota - 1), `${t.id}, a salvo`).toBeLessThan(q.y)
      }
    }
  })
  it('las vías llegan a la altura de sus estaciones y pasan por la suya', () => {
    for (const t of b.tracks) {
      const path = land.paths.get(t.id)!
      expect(path.at(0).y).toBeCloseTo(rise(b.station.get(t.a)!.cota), 3)
      expect(path.at(1).y).toBeCloseTo(rise(b.station.get(t.b)!.cota), 3)
      if (t.kind === 'tunel') { expect(path.mouths![0]).toBeLessThan(0.4); expect(path.mouths![1]).toBeGreaterThan(0.6) }
      else expect(Math.abs(path.at(0.5).y - rise(t.cota))).toBeLessThan(rise(1))
    }
  })
  it('ninguna vía al aire queda enterrada en la ladera', () => {
    for (const t of b.tracks) if (t.kind !== 'tunel') for (const q of land.paths.get(t.id)!.points) expect(sample(land.y, q.x, q.z) - q.y, t.id).toBeLessThan(0.6)
  })
  it('ningún edificio pisa una vía al aire', () => {
    for (const t of b.tracks) if (t.kind !== 'tunel') for (const q of land.paths.get(t.id)!.points)
      for (const k of land.buildings) expect(Math.abs(q.x - k.x) < k.w / 2 && Math.abs(q.z - k.z) < k.d / 2, `${t.id}`).toBe(false)
  })
  it('hay un lado para cada rótulo en las ocho vistas', () => {
    for (let step = 0; step < 8; step++) expect(labelSides(b, layout, step).size).toBe(b.stations.length)
    expect(labelSides(b, layout, 0)).toBe(layout.side)
  })
})

describe('mapas imposibles', () => {
  it('dos estaciones en el mismo punto no dejan posiciones sin número', () => {
    const base = MISSIONS[0]!, t = base.tracks[0]!, home = base.stations.find(x => x.id === t.a)!
    const b = compile({ ...base, stations: base.stations.map(x => (x.id === t.b ? { ...x, x: home.x, y: home.y } : x)) }), layout = buildLayout(b), land = buildLand(b, buildTerrain(b), layout)
    expect(land.y.every(Number.isFinite)).toBe(true)
    for (const p of [0, 0.5, 1, -3, 4, NaN]) for (const v of Object.values(land.paths.get(t.id)!.at(p))) expect(Number.isFinite(v)).toBe(true)
  })
})

describe('preferencias de la cámara', () => {
  const read = (raw: unknown) => {
    const data = new Map([['marea/v1/preferencias', JSON.stringify(raw)]])
    return new Library({ get: (k: string) => data.get(k) ?? null, set: (k: string, v: string) => { data.set(k, v); return { ok: true } }, remove: (k: string) => { data.delete(k); return { ok: true } }, keys: () => [...data.keys()] } as never).preferences()
  }
  it('quien ya jugaba conserva sus ajustes y recibe los nuevos', () => {
    expect(read({ sound: false })).toEqual({ ...DEFAULT_PREFERENCES, sound: false })
  })
  it('una sensibilidad imposible no rompe la cámara', () => {
    expect(read({ cameraSense: 900 }).cameraSense).toBe(2)
    expect(read({ cameraSense: -3 }).cameraSense).toBe(0.4)
    for (const bad of ['1', null, {}, [2]]) expect(read({ cameraSense: bad }).cameraSense).toBe(1)
    expect(read({ flatMap: 'si' }).flatMap).toBe(false)
  })
})
