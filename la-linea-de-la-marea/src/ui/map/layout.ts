// Colocación de rótulos: se calcula una vez por escenario para que no salten al moverse la partida.
import type { Board, Id, TrackDef } from '../../engine/index.ts'
import { distanceToSegment, PLAN, trackEnds, trackPoint, trackPolyline, type Point } from '../../scenarios/geometry.ts'

export type Side = 's' | 'n' | 'e' | 'o'
export interface MapLayout {
  side: Map<Id, Side>
  /** Dónde aparcan los trenes respecto a la estación: 1 debajo, -1 encima. */
  park: Map<Id, 1 | -1>
  zone: Map<Id, Point>
  gate: Map<Id, Point>
  /** Ángulo de la vía en la compuerta, en radianes. */
  gateAngle: Map<Id, number>
  bounds: { x0: number; y0: number; x1: number; y1: number }
}

export const lineOf = (b: Board, t: TrackDef): Point[] => { const e = trackEnds(b.station, t); return e ? trackPolyline(e, t.bend) : [] }
export const pointOn = (b: Board, t: TrackDef, p: number): Point => trackPoint(trackEnds(b.station, t)!, t.bend, p)

/** Math.hypot es varias veces más lento y aquí se llama cientos de miles de veces. */
const gap = (dx: number, dy: number): number => Math.sqrt(dx * dx + dy * dy)

const turned = new WeakMap<MapLayout, Map<number, Map<Id, Side>>>()
/** Lado del rótulo de cada estación con la cámara girada `step` octavos de vuelta. Evita las vías y los trenes apartados tal como se ven. */
export function labelSides(b: Board, layout: MapLayout, step: number): Map<Id, Side> {
  if (!step) return layout.side
  let known = turned.get(layout)
  if (!known) turned.set(layout, (known = new Map()))
  const old = known.get(step)
  if (old) return old
  const s = Math.sin((step * Math.PI) / 4), c = Math.cos((step * Math.PI) / 4), seen = (p: Point): Point => ({ x: p.x * c - p.y * s, y: (p.x * s + p.y * c) * 0.82 })
  const lines = b.tracks.map(t => lineOf(b, t).map(seen)), places = b.stations.map(st => ({ st, ...seen(st), train: seen({ x: st.x, y: st.y + layout.park.get(st.id)! * 24 }) }))
  const out = new Map<Id, Side>()
  for (const q of places) {
    const half = q.st.name.length * 4.6 + 6, boxes: [Side, number, number][] = [['s', 0, 40], ['n', 0, -40], ['e', 32 + half, 0], ['o', -32 - half, 0]]
    let best: Side = 's', cost = Infinity
    boxes.forEach(([k, dx, dy], order) => {
      let n = order * 0.6
      for (let i = -4; i <= 4; i++) {
        const p = { x: q.x + dx + (half * i) / 4, y: q.y + dy }
        for (const line of lines) for (let j = 1; j < line.length; j++) { const d = distanceToSegment(p, line[j - 1]!, line[j]!); if (d < 15) n += (15 - d) * 0.5 }
        for (const o of places) { if (o !== q) n += Math.max(0, 46 - gap(o.x - p.x, o.y - p.y)) * 0.8; n += Math.max(0, 24 - gap(o.train.x - p.x, o.train.y - p.y)) * 0.8 }
      }
      if (n < cost) { cost = n; best = k }
    })
    out.set(q.st.id, best)
  }
  known.set(step, out)
  return out
}

export function buildLayout(b: Board): MapLayout {
  const lines = b.tracks.map(t => ({ t, line: lineOf(b, t) }))
  const nearLine = (p: Point) => { let d = Infinity; for (const { line } of lines) for (let i = 1; i < line.length; i++) d = Math.min(d, distanceToSegment(p, line[i - 1]!, line[i]!)); return d }

  const side = new Map<Id, Side>(), park = new Map<Id, 1 | -1>()
  for (const st of b.stations) {
    const half = st.name.length * 4.6 + 6
    const boxes: [Side, number, number][] = [['s', 0, 40], ['n', 0, -40], ['e', 32 + half, 0], ['o', -32 - half, 0]]
    let best: Side = 's', cost = Infinity
    boxes.forEach(([k, dx, dy], order) => {
      let c = order * 0.6
      for (let i = -4; i <= 4; i++) {
        const p = { x: st.x + dx + (half * i) / 4, y: st.y + dy }
        const d = nearLine(p)
        if (d < 15) c += (15 - d) * 0.9
        for (const o of b.stations) if (o.id !== st.id) { const g = Math.hypot(o.x - p.x, o.y - p.y); if (g < 46) c += (46 - g) * 0.8 }
      }
      if (st.x + dx - half < -40 || st.x + dx + half > PLAN.width + 40) c += 40
      // Dos estaciones una encima de otra no ponen los nombres enfrentados: en el móvil se tocarían.
      for (const o of b.stations) {
        const gap = o.y - st.y, facing = k === 's' && gap > 0 ? 'n' : k === 'n' && gap < 0 ? 's' : null
        if (facing && side.get(o.id) === facing && Math.abs(gap) < 170 && Math.abs(o.x - st.x) < 90) c += 14
      }
      if (c < cost) { cost = c; best = k }
    })
    side.set(st.id, best)
    const room = (d: number) => Math.min(...[-24, 0, 24].map(dx => nearLine({ x: st.x + dx, y: st.y + d })))
    park.set(st.id, best === 's' ? -1 : best === 'n' ? 1 : room(-30) >= room(30) ? -1 : 1)
  }

  const taken: Point[] = [...b.stations]
  /** Lo que ya está escrito o dibujado, como rectángulos: centro y mitad de ancho y de alto. */
  const boxes: [x: number, y: number, w: number, h: number][] = b.stations.map(st => (st.refuge ? [st.x, st.y - 6, 38, 32] : [st.x, st.y, 24, 24]))
  for (const st of b.stations) {
    const half = st.name.length * 4.6 + 6, s = side.get(st.id)!
    const dx = s === 'e' ? 32 + half : s === 'o' ? -32 - half : 0, dy = s === 's' ? 40 : s === 'n' ? -40 : 0
    taken.push({ x: st.x + dx - half * 0.6, y: st.y + dy }, { x: st.x + dx + half * 0.6, y: st.y + dy })
    boxes.push([st.x + dx, st.y + dy, half, 11])
  }
  // Sitio de los trenes parados, con su nombre a la derecha: el rótulo de una zona no debe quedar debajo.
  const parked = b.stations.flatMap(st => [0, 45, 90].map(dx => ({ x: st.x + dx, y: st.y + park.get(st.id)! * (st.refuge ? 46 : 34) })))
  const gate = new Map<Id, Point>(), gateAngle = new Map<Id, number>()
  for (const g of b.gates) {
    const t = g.track ? b.track.get(g.track) : undefined
    if (t) {
      // En el centro del tramo, salvo que su rótulo caiga encima de los trenes parados al lado.
      const room = (at: number) => { const p = pointOn(b, t, at); return Math.min(30, ...parked.map(o => Math.hypot((o.x - p.x) * 0.6, o.y - p.y - 14))) }
      const spot = [0.5, 0.43, 0.57, 0.36, 0.64].reduce((best, at) => (room(at) > room(best) + 2 ? at : best))
      gate.set(g.id, pointOn(b, t, spot))
      const p = pointOn(b, t, spot - 0.04), q = pointOn(b, t, spot + 0.04)
      gateAngle.set(g.id, Math.atan2(q.y - p.y, q.x - p.x))
      continue
    }
    // Compuerta sin vía: entre las dos estaciones más próximas de las zonas que separa.
    const link = b.links.find(l => l.id === g.link)
    let best: Point = { x: 100, y: 100 }, d = Infinity, angle = 0
    for (const p of b.stations) for (const q of b.stations) {
      if (!link || p.zone !== link.a || q.zone !== link.b) continue
      const dist = Math.hypot(p.x - q.x, p.y - q.y)
      if (dist < d) { d = dist; best = { x: (p.x + q.x) / 2, y: (p.y + q.y) / 2 }; angle = Math.atan2(q.y - p.y, q.x - p.x) }
    }
    if (nearLine(best) < 26) best = { x: best.x - Math.sin(angle) * 44, y: best.y + Math.cos(angle) * 44 }
    gate.set(g.id, best)
    gateAngle.set(g.id, angle)
  }
  for (const p of gate.values()) { taken.push({ x: p.x, y: p.y + 22 }, p); boxes.push([p.x, p.y + 10, 34, 28]) }

  // Hueco hasta la vía más próxima. No depende de la zona, así que se calcula una sola vez por punto: era lo más lento de abrir un mapa.
  const cleared = new Map<number, number>()
  const clearance = (x: number, y: number): number => {
    const key = y * 4096 + x
    let d = cleared.get(key)
    if (d === undefined) cleared.set(key, (d = Math.min(...[-60, -30, 0, 30, 60].map(dx => nearLine({ x: x + dx, y }))) * 1.25))
    return d
  }
  const zone = new Map<Id, Point>()
  for (const z of b.zones) {
    const own = b.stations.filter(s => s.zone === z.id), ownLines = lines.filter(l => l.t.zone === z.id)
    if (!own.length && !ownLines.length) { zone.set(z.id, { x: 60, y: 60 }); continue }
    const width = z.name.length * 4.4 + 6
    let best: Point = { x: own[0]?.x ?? 100, y: own[0]?.y ?? 100 }, top = -Infinity
    for (let y = 26; y <= PLAN.height - 10; y += 16) for (let x = 70; x <= PLAN.width - 70; x += 16) {
      const p = { x, y }
      let home = Infinity
      for (const s of own) home = Math.min(home, gap(s.x - x, s.y - y))
      for (const l of ownLines) for (let i = 1; i < l.line.length; i++) home = Math.min(home, distanceToSegment(p, l.line[i - 1]!, l.line[i]!))
      // Lo mejor que podría valer este sitio. Si ya no alcanza, se ahorra lo caro.
      const far = Math.max(0, home - 60) * 0.55
      if (52 - far <= top) continue
      let free = Infinity
      for (const o of taken) free = Math.min(free, gap((o.x - x) * 0.55, o.y - y))
      for (const o of parked) free = Math.min(free, gap((o.x - x) * 0.55, o.y - y))
      if (free - far <= top) continue
      free = Math.min(free, clearance(x, y))
      let alien = Infinity
      for (const s of b.stations) if (s.zone !== z.id) alien = Math.min(alien, gap(s.x - x, s.y - y))
      // Pisar otro rótulo es peor que alejarse un poco de la zona.
      let clash = 0
      for (const [bx, by, w, h] of boxes) { const over = Math.min(width + w - Math.abs(bx - x), 17 + h - Math.abs(by - y)); if (over > 0) clash += 12 + over }
      const value = Math.min(free, 52) - far - (alien < home ? 30 : 0) - clash
      if (value > top) { top = value; best = p }
    }
    zone.set(z.id, best)
    taken.push(best, { x: best.x - 60, y: best.y }, { x: best.x + 60, y: best.y })
    boxes.push([best.x, best.y, width, 17])
  }

  const xs = [...taken, ...lines.flatMap(l => l.line)]
  const bounds = {
    x0: Math.min(...xs.map(p => p.x)) - 30, x1: Math.max(...xs.map(p => p.x)) + 30,
    y0: Math.min(...xs.map(p => p.y)) - 34, y1: Math.max(...xs.map(p => p.y)) + 30,
  }
  return { side, park, zone, gate, gateAngle, bounds }
}
