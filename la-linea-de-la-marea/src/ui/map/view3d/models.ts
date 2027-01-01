// Vías, puentes, túneles, estaciones, compuertas y trenes en 3D. Los estados se leen por la forma y el trazo, además del color.
import type { Board, Id, TrackDef, TrainClass } from '../../../engine/index.ts'
import { INK, type RouteOverlay, type TrackLook } from '../draw.ts'
import type { MapLayout } from '../layout.ts'
import { sample } from '../terrain.ts'
import { Brush, hex, type Ink } from './brush.ts'
import { rise, type Land, type Path, type Spot } from './land.ts'

const C = {
  ...Object.fromEntries(Object.entries(INK).map(([k, v]) => [k, hex(v)])) as Record<keyof typeof INK, [number, number, number]>,
  bed: hex('#0d242d'), sleeper: hex('#2c4d56'), steel: hex('#6f9a9a'), pier: hex('#36575f'), slab: hex('#2b525c'), roof: hex('#3a7a78'), hall: hex('#b9cdc2'), gable: hex('#3fae94'),
  body: hex('#e6decb'), skirt: hex('#16323b'), lid: hex('#17313a'), glass: hex('#0a1a21'), wreck: hex('#8d3a34'), wreckLid: hex('#4b1d1c'),
}
const solid = (rgb: Ink['rgb']): Ink => ({ rgb, lit: 1 })

/** Lo más que crecen estaciones, andenes y refugios con el plano lejos. */
export const PLACE = 1.35
/** Altura a la que flota el rótulo de cada cosa sobre su punto. */
export const RAISED = { estacion: 19, refugio: 27, compuerta: 12, tren: 5 }
const half = (t: TrackDef) => (t.double ? 8 : 5.6)

function cut(path: Path, p0: number, p1: number): Spot[] {
  const n = Math.max(2, Math.round((p1 - p0) * path.points.length))
  return Array.from({ length: n + 1 }, (_, i) => path.at(p0 + ((p1 - p0) * i) / n))
}
const backwards = (line: readonly Spot[]): Spot[] => [...line].reverse().map(s => ({ ...s, dx: -s.dx, dz: -s.dz, slope: -s.slope }))
/** Punto fijo mirando al este. */
const here = (x: number, y: number, z: number): Spot => ({ x, y, z, dx: 1, dz: 0, slope: 0 })

/** Lo que no cambia en toda la partida: plataformas, pilares, bocas de túnel y marcos de compuerta. */
export function buildWorks(out: Brush, b: Board, land: Land, layout: MapLayout): void {
  for (const t of b.tracks) {
    const path = land.paths.get(t.id)
    if (!path) continue
    const w = half(t), pieces = path.mouths ? [cut(path, 0, path.mouths[0] + 0.02), cut(path, path.mouths[1] - 0.02, 1)] : [path.points]
    for (const line of pieces) {
      out.ribbon(line, [-w, w], [0, 0], solid(C.bed))
      for (const s of [-1, 1]) out.ribbon(line, [s * w, s * (w + (t.kind === 'puente' ? 0 : 2))], [0, t.kind === 'puente' ? -3 : -2.4], solid(t.kind === 'puente' ? C.steel : C.bed))
    }
    const ties = Math.round(path.length / 5), lanes = t.double ? [-3.6, 3.6] : [0]
    for (let i = 1; i < ties; i++) {
      const p = i / ties
      if (path.mouths && p > path.mouths[0] && p < path.mouths[1]) continue
      for (const l of lanes) out.flat(path.at(p), [l - 2.9, l + 2.9], 0.15, [-0.8, 0.8], solid(C.sleeper))
    }
    if (t.kind === 'puente') {
      // Viaducto: vigas que asoman a los lados y pilares hasta el fondo.
      const beams = Math.round(path.length / 9), piers = Math.max(2, Math.round(path.length / 34))
      for (let i = 1; i < beams; i++) for (const s of [-1, 1]) out.box(path.at(i / beams), s > 0 ? [w, w + 2.2] : [-w - 2.2, -w], [-1, 2.6], [-0.7, 0.7], solid(C.steel))
      for (const s of [-1, 1]) out.ribbon(path.points, [s * (w + 0.4), s * (w + 1.6)], [2.8, 2.8], solid(C.steel))
      for (let i = 0; i < piers; i++) {
        const q = path.at((i + 0.5) / piers), floor = sample(land.y, q.x, q.z) - 2
        if (q.y - floor > 5) out.post({ ...q, y: q.y - 1 }, floor, [w * 0.72, 1.7], solid(C.pier))
      }
    }
    if (path.mouths) path.mouths.forEach(p => {
      const q = path.at(p), ground = Math.max(q.y, sample(land.y, q.x, q.z) - 3), f = { ...q, y: ground, slope: 0 }
      for (const s of [-1, 1]) out.box(f, s > 0 ? [w, w + 3] : [-w - 3, -w], [-3, 9], [-2, 2], solid(C.hall))
      out.box(f, [-w - 3, w + 3], [9, 12], [-2.4, 2.4], solid(C.hall))
    })
  }
  for (const g of b.gates) {
    const f = gateSpot(b, land, layout, g.id), w = gateWidth(b, g.track)
    for (const s of [-1, 1]) { out.box(f, s > 0 ? [w, w + 4] : [-w - 4, -w], [-6, 21], [-2.6, 2.6], solid(C.hall)); out.box(f, s > 0 ? [w - 0.5, w + 4.5] : [-w - 4.5, -w + 0.5], [21, 23], [-3.1, 3.1], solid(C.roof)) }
    out.box(f, [-w, w], [18.6, 21], [-1.4, 1.4], solid(C.steel))
  }
}

/** Estaciones, andenes y refugios. */
export function buildPlaces(out: Brush, b: Board, land: Land, layout: MapLayout): void {
  for (const st of b.stations) {
    const f = here(st.x, rise(st.cota), st.y), dir = layout.park.get(st.id)!, r = 15, e = r * 0.42
    out.quad(f, [[-r, 0.3, -e], [r, 0.3, -e], [r, 0.3, e], [-r, 0.3, e]], solid(C.slab))
    out.quad(f, [[-e, 0.3, -r], [e, 0.3, -r], [r, 0.3, -e], [-r, 0.3, -e]], solid(C.slab))
    out.quad(f, [[-r, 0.3, e], [r, 0.3, e], [e, 0.3, r], [-e, 0.3, r]], solid(C.slab))
    // Andén donde esperan los trenes: baja lo bastante para no quedar en el aire en una ladera.
    const near = dir * 17, far = dir * 32, lat = [Math.min(near, far), Math.max(near, far)] as const, back = dir * 34, mid = land.berth.get(st.id)!
    out.box(f, lat, [-7, 0.5], [mid - 34, mid + 34], solid(C.slab))
    for (const a of [mid - 30, mid, mid + 30]) { out.box(f, [back - 0.4, back + 0.4], [-7, 8], [a - 0.4, a + 0.4], solid(C.steel)); out.box(f, [back - 1, back + 1], [8, 9.2], [a - 1, a + 1], { rgb: C.light }) }
    if (!st.refuge) { out.box(f, [-0.8, 0.8], [0, RAISED.estacion], [-0.8, 0.8], solid(C.hall)); continue }
    // Refugio: nave con tejado a dos aguas, la misma forma que su símbolo.
    const w = 11, l = 17, wall = 11, top = 19
    out.box(f, [-w, w], [0, wall], [-l, l], solid(C.hall))
    out.quad(f, [[-w - 2, wall - 1, -l - 2], [-w - 2, wall - 1, l + 2], [0, top, l + 2], [0, top, -l - 2]], solid(C.gable))
    out.quad(f, [[w + 2, wall - 1, -l - 2], [w + 2, wall - 1, l + 2], [0, top, l + 2], [0, top, -l - 2]], solid(C.gable))
    for (const s of [-1, 1]) out.quad(f, [[-w, wall, s * l], [w, wall, s * l], [0, top - 0.8, s * l], [0, top - 0.8, s * l]], solid(C.hall))
    for (const a of [-11, -4, 3, 10]) for (const s of [-1, 1]) out.quad(f, [[s * (w + 0.1), 3, a - 2], [s * (w + 0.1), 3, a + 2], [s * (w + 0.1), 8, a + 2], [s * (w + 0.1), 8, a - 2]], { rgb: C.light })
  }
}

const gateWidth = (b: Board, track: Id | undefined) => { const t = track ? b.track.get(track) : undefined; return t ? half(t) + 1.5 : 11 }
/** Dónde está una compuerta y hacia dónde corre su vía. */
export function gateSpot(b: Board, land: Land, layout: MapLayout, id: Id): Spot {
  const p = layout.gate.get(id)!, angle = layout.gateAngle.get(id)!, track = b.gates.find(g => g.id === id)?.track, path = track ? land.paths.get(track) : undefined
  let y = Math.max(rise(1), sample(land.y, p.x, p.y))
  // La de un túnel se maneja desde la calle: su caseta queda encima, no bajo tierra.
  if (path) y = path.mouths ? Math.max(y, rise(2)) : path.points.reduce((best, q) => ((q.x - p.x) ** 2 + (q.z - p.y) ** 2 < (best.x - p.x) ** 2 + (best.z - p.y) ** 2 ? q : best)).y
  return { x: p.x, y, z: p.y, dx: Math.cos(angle), dz: Math.sin(angle), slope: 0 }
}

export interface TrackFace extends TrackLook { /** Turnos que tarda la clase de tren elegida. */ time: number }

/** Lo que cambia de una vía: su línea de estado, las marcas de turno y los avisos de corte. */
export function buildTracks(out: Brush, b: Board, land: Land, faces: ReadonlyMap<Id, TrackFace>): void {
  for (const t of b.tracks) {
    const path = land.paths.get(t.id), k = faces.get(t.id)
    if (!path || !k) continue
    const line = path.points, cut = k.danger === 'cortada', off = !k.powered || k.closed || k.worn || k.blocked, usable = !cut && !off
    const rgb = cut ? C.coral : off ? C.off : k.danger === 'riesgo' ? C.amber : C.rail
    const alpha = k.faded ? 0.3 : 1, xray = (t.kind === 'tunel' ? 0.85 : cut ? 0.8 : 0.4) * alpha
    const dash = cut ? [8, 2.6] as const : !k.powered ? [6, 2.2] as const : k.danger === 'riesgo' ? [14, 10] as const : t.kind === 'tunel' ? [13, 9] as const : undefined
    const ink = (more: Partial<Ink> = {}): Ink => ({ rgb, alpha, xray, dash, ...more })
    if (k.selected) out.ribbon(line, [-half(t) - 4, half(t) + 4], [0.4, 0.4], { rgb: C.cream, alpha: 0.4, xray: 0.3 })
    for (const s of t.double ? [-3.6, 3.6] : [0]) {
      const g = t.double ? 1.5 : 2
      if (usable && !k.faded) out.ribbon(line, [s - 4.6, s + 4.6], [0.5, 0.5], ink({ alpha: 0.16, xray: 0.1, dash: undefined }))
      out.ribbon(line, [s - g, s + g], [0.9, 0.9], ink({ alpha: alpha * 0.65, xray: xray * 0.6 }))
      for (const r of [-g, g]) out.ribbon(line, [s + r - 0.55, s + r + 0.55], [1.1, 1.1], ink())
    }
    const plain = ink({ dash: undefined })
    for (let i = 1; i < k.time; i++) {
      // Una señal por cada turno de viaje: franja entre raíles y dos postes.
      const q = path.at(i / k.time), w = half(t) + 1.4
      out.flat(q, [-w, w], 1.3, [-2.6, 2.6], { rgb: C.dark, alpha, xray })
      out.flat(q, [-w, w], 1.6, [-1.1, 1.1], plain)
      for (const s of [-1, 1]) out.box(q, s > 0 ? [w, w + 1.6] : [-w - 1.6, -w], [0, 7], [-0.9, 0.9], plain)
    }
    if (t.kind === 'rampa') for (const p of [0.26, 0.74]) for (const d of [-3.4, 3.4]) for (const s of [-1, 1]) out.quad(path.at(p), [[s * 6.8, 1.7, d - 4], [s * 6.8, 1.7, d - 1.8], [0, 1.7, d + 3.4], [0, 1.7, d + 1.2]], plain)
    if (cut) for (const p of [0.34, 0.66]) {
      const q = path.at(p), r = 5.4, e = 1.2
      out.quad(q, [[-9, 1.8, 0], [0, 1.8, -9], [9, 1.8, 0], [0, 1.8, 9]], { rgb: C.dark, alpha, xray: 0.9 })
      for (const s of [-1, 1]) out.quad(q, [[-r * s - e, 2.2, -r + e * s], [-r * s + e, 2.2, -r - e * s], [r * s + e, 2.2, r - e * s], [r * s - e, 2.2, r + e * s]], { rgb: C.coral, alpha, xray: 1 })
    }
  }
}

/** Recorrido pendiente de cada tren, a la derecha de la vía en el sentido de la marcha. */
export function buildRoutes(out: Brush, b: Board, land: Land, routes: readonly RouteOverlay[]): void {
  for (const r of [...routes].sort((x, y) => Number(x.strong) - Number(y.strong))) {
    const rgb = r.risk ? C.coral : C.cream
    let dist = 0
    for (const leg of r.legs) {
      const t = b.track.get(leg.track), path = land.paths.get(leg.track)
      if (!t || !path) continue
      const line = t.a === leg.from ? path.points : backwards(path.points), at = half(t) + 4.2, w = r.strong ? 2 : 1.1
      out.ribbon(line, [at - w - 1.7, at + w + 1.7], [2, 2], { rgb: C.dark, alpha: r.strong ? 0.95 : 0.55, xray: 0.3 })
      out.ribbon(line, [at - w, at + w], [2.4, 2.4], { rgb, alpha: r.strong ? 1 : 0.6, xray: r.strong ? 0.6 : 0.3, dash: r.strong ? [-16, 9] : undefined }, dist)
      dist += path.length
      if (!r.strong) continue
      const q = path.at(0.5), mid = t.a === leg.from ? q : backwards([q])[0]!
      for (const s of [-1, 1]) out.quad(mid, [[at, 2.9, 11], [at + s * 7.5, 2.9, -6], [at, 2.9, -2.4], [at, 2.9, -2.4]], { rgb, xray: 0.8 })
    }
  }
}

export const CARS: Record<TrainClass, number> = { ligero: 1, metropolitano: 2, evacuacion: 3 }
export const CAR = 17, GAP = 1.8
export interface TrainModel { cls: TrainClass; fill: number; moving: boolean; stalled: boolean; selected: boolean; /** Un punto por vagón, del último al primero. */ cars: Spot[]; /** Separación lateral, si está en un andén. */ side: number; /** Separación de cada vagón a lo largo, si comparten punto. */ spread: boolean }

/** Trenes y hojas de compuerta. Se rehace en cada fotograma mientras algo se mueve. */
export function buildMovers(out: Brush, b: Board, land: Land, layout: MapLayout, trains: readonly TrainModel[], gates: ReadonlyMap<Id, { lift: number; chosen: boolean }>): void {
  for (const g of b.gates) {
    const f = gateSpot(b, land, layout, g.id), w = gateWidth(b, g.track), s = gates.get(g.id)!, up = s.lift * 9.5, n = 5
    for (let i = 0; i < n; i++) {
      const a = -w + (2 * w * i) / n, z = -w + (2 * w * (i + 1)) / n, closed = s.lift < 0.95
      out.box(f, [a, z], [up, up + 8.6], [-1, 1], { rgb: closed ? (i % 2 ? C.cream : C.coral) : i % 2 ? C.steel : C.slab, lit: closed ? 0.45 : 1, xray: closed ? 0.6 : 0.2 })
    }
    if (s.chosen) for (const l of [-1, 1]) out.flat(f, l > 0 ? [w + 6, w + 7.6] : [-w - 7.6, -w - 6], 1.6, [-9, 9], { rgb: C.cream, xray: 0.7 })
  }
  for (const t of trains) {
    const n = t.cars.length, w = 5.2
    t.cars.forEach((spot, i) => {
      const shift = t.spread ? (i - (n - 1) / 2) * (CAR + GAP) : 0, a0 = shift - CAR / 2, a1 = shift + CAR / 2, l = (u: number, v: number) => [t.side + u, t.side + v] as const
      const nose = i === n - 1, body: Ink = { rgb: t.stalled ? C.wreck : C.body, lit: 0.85, xray: 0.45 }, part = Math.max(0, Math.min(1, t.fill * n - i))
      out.box(spot, l(-w, w), [0.8, 2.8], [a0 + 0.8, a1 - 0.8], { rgb: C.skirt, lit: 1, xray: 0.3 })
      out.box(spot, l(-w, w), [2.8, 9], [a0, a1], body)
      for (const s of [-1, 1]) {
        const x = t.side + s * (w + 0.12), glass = (from: number, to: number, rgb: Ink['rgb']) => { if (to - from > 0.1) out.quad(spot, [[x, 5, from], [x, 5, to], [x, 7.8, to], [x, 7.8, from]], { rgb }) }
        glass(a0 + 1.5, a0 + 1.5 + (CAR - 3) * part, t.stalled ? C.coral : C.light)
        glass(a0 + 1.5 + (CAR - 3) * part, a1 - 1.5, C.glass)
      }
      // El techo lleva la misma barra de ocupación que el plano: se lee desde arriba.
      out.flat(spot, l(-w + 1.2, w - 1.2), 9.15, [a0 + 1.3, a1 - (nose ? 2.6 : 1.3)], { rgb: t.stalled ? C.wreckLid : C.lid, xray: 0.45 })
      if (part > 0) out.flat(spot, l(-w + 2.3, w - 2.3), 9.35, [a0 + 2.4, a0 + 2.4 + (CAR - (nose ? 6.1 : 4.8)) * part], { rgb: t.stalled ? C.coral : C.light, xray: 0.7 })
      if (nose) out.quad(spot, [[t.side - 3.6, 4.6, a1 + 0.1], [t.side + 3.6, 4.6, a1 + 0.1], [t.side + 3.6, 7.8, a1 + 0.1], [t.side - 3.6, 7.8, a1 + 0.1]], { rgb: C.glass })
      if (nose && !t.stalled) for (const s of [-3, 3]) out.quad(spot, [[t.side + s - 1, 3.2, a1 + 0.15], [t.side + s + 1, 3.2, a1 + 0.15], [t.side + s + 1, 4.4, a1 + 0.15], [t.side + s - 1, 4.4, a1 + 0.15]], { rgb: C.cream })
      if (t.selected) {
        const ring: Ink = { rgb: C.cream, xray: 0.8 }, e = 9.6
        for (const s of [-1, 1]) out.flat(spot, s > 0 ? l(e - 1.5, e) : l(-e, 1.5 - e), 1.9, [a0 - (i ? GAP : 4.5), a1 + (nose ? 4.5 : 0)], ring)
        if (nose) out.flat(spot, l(-e, e), 1.9, [a1 + 4, a1 + 5.5], ring)
        if (!i) out.flat(spot, l(-e, e), 1.9, [a0 - 5.5, a0 - 4], ring)
      }
    })
  }
  for (const t of trains) if (t.moving && !t.stalled) {
    const f = t.cars.at(-1)!, a = CAR / 2 + 0.5
    out.quad(f, [[-3, 2.4, a], [3, 2.4, a], [19, 2.4, a + 64], [-19, 2.4, a + 64]], { rgb: hex('#ffecbe'), alpha: 0.5 }, [1, 1, 0, 0])
  }
}
