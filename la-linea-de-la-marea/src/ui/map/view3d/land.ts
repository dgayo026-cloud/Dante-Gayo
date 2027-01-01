// Geometría de la ciudad en 3D. Sale de las mismas cotas que usa el motor: el agua tapa una vía justo cuando la regla la corta.
import type { Board, Id, TrackDef } from '../../../engine/index.ts'
import { distanceToSegment, trackEnds, trackPoint, type Point } from '../../../scenarios/geometry.ts'
import type { MapLayout } from '../layout.ts'
import { CELL, COLS, MARGIN, ROWS, sample, type Terrain } from '../terrain.ts'

/** Distancia a la costa desde la que el mar empieza a allanarse, y lo que tarda en hacerlo. */
const SHORE = 26, SHELF = 74
/** Unidades de alto por cada punto de cota. */
export const LIFT = 5
const KNEE = 14
/** Altura de una cota. Por encima de 14 crece cada vez menos: hay misiones con refugios a cota 40. Nunca cambia el orden. */
export const rise = (cota: number): number => LIFT * (cota <= KNEE ? Math.max(cota, -9) : KNEE + KNEE * (1 - Math.exp((KNEE - cota) / KNEE)))

const smooth = (t: number) => { const k = Math.max(0, Math.min(1, t)); return k * k * (3 - 2 * k) }
const mix = (a: number, b: number, t: number) => a + (b - a) * t

export interface Spot { x: number; y: number; z: number; /** Dirección de la marcha en el suelo. */ dx: number; dz: number; slope: number }

/** Recorrido de una vía con su altura, de `a` (0) a `b` (1). */
export class Path {
  readonly points: Spot[]
  readonly length: number
  /** Tramo bajo tierra de un túnel. */
  mouths: [number, number] | null = null
  constructor(xy: Point[], cotas: number[]) {
    const y = cotas.map(rise), n = xy.length
    this.points = xy.map((p, i) => {
      const a = xy[Math.max(0, i - 1)]!, b = xy[Math.min(n - 1, i + 1)]!, l = Math.hypot(b.x - a.x, b.y - a.y) || 1
      return { x: p.x, y: y[i]!, z: p.y, dx: (b.x - a.x) / l, dz: (b.y - a.y) / l, slope: (y[Math.min(n - 1, i + 1)]! - y[Math.max(0, i - 1)]!) / l }
    })
    this.length = xy.reduce((s, p, i) => (i ? s + Math.hypot(p.x - xy[i - 1]!.x, p.y - xy[i - 1]!.y) : 0), 0)
  }
  at(p: number): Spot {
    const u = Math.max(0, Math.min(1, p || 0)) * (this.points.length - 1), i = Math.min(this.points.length - 2, Math.floor(u)), k = u - i
    const a = this.points[i]!, b = this.points[i + 1]!, dx = mix(a.dx, b.dx, k), dz = mix(a.dz, b.dz, k), l = Math.hypot(dx, dz) || 1
    return { x: mix(a.x, b.x, k), y: mix(a.y, b.y, k), z: mix(a.z, b.z, k), dx: dx / l, dz: dz / l, slope: mix(a.slope, b.slope, k) }
  }
}

/** Cota de la vía en cada punto: sale a la altura de una estación, pasa a la suya y llega a la de la otra. */
function profile(t: TrackDef, a: number, b: number, p: number): number {
  const tunnel = t.kind === 'tunel', near = tunnel ? 0.1 : 0.04, reach = t.kind === 'puente' ? 0.24 : tunnel ? 0.36 : 0.36
  const mid = tunnel ? Math.min(t.cota, a, b) - 5 : t.cota
  return p < 0.5 ? mix(a, mid, smooth((p - near) / (reach - near))) : mix(b, mid, smooth((1 - p - near) / (reach - near)))
}

export interface Building { x: number; z: number; w: number; d: number; base: number; height: number; seed: number; cota: number; zone: string; sector: string | null }

export interface Land {
  /** Cota de cada celda, con los taludes de las vías y las explanadas de las estaciones. */
  cota: Float32Array
  /** La misma, ya en unidades de alto. */
  y: Float32Array
  normal: Float32Array
  /** Oscurecido al pie de los edificios. */
  shade: Float32Array
  /** Estación que alumbra cada celda y cuánto. */
  lamp: Float32Array
  /** Cuánto manda la media de los niveles en vez del barrio: 0 en tierra y junto a los puentes, 1 mar adentro. */
  calm: Float32Array
  /** Cuánto se corren hacia un lado los trenes apartados de cada estación. Los que esperan detrás quedarían tapados por su cartel. */
  berth: Map<Id, number>
  paths: Map<Id, Path>
  buildings: Building[]
  terrain: Terrain
  top: number
}

const PAD = { flat: 32, edge: 62 }, BED = { flat: 9, edge: 25 }

export function buildLand(b: Board, terrain: Terrain, layout: MapLayout): Land {
  const size = COLS * ROWS, cota = new Float32Array(terrain.height)
  const paths = new Map<Id, Path>(), cotas = new Map<Id, number[]>()
  for (const t of b.tracks) {
    const e = trackEnds(b.station, t)
    if (!e) continue
    const span = Math.hypot(e.a.x - e.b.x, e.a.y - e.b.y), n = Math.max(12, Math.min(48, Math.round(span / 6)))
    const at = Array.from({ length: n + 1 }, (_, i) => i / n), c = at.map(p => profile(t, b.station.get(t.a)!.cota, b.station.get(t.b)!.cota, p))
    cotas.set(t.id, c)
    paths.set(t.id, new Path(at.map(p => trackPoint(e, t.bend, p)), c))
  }

  // Taludes y explanadas: el terreno llega justo por debajo de lo que pasa por encima.
  const want = new Float32Array(size), weight = new Float32Array(size), cover = new Float32Array(size), track = new Float32Array(size).fill(1e6)
  const around = (x: number, y: number, r: number, visit: (i: number, x: number, y: number) => void) => {
    const c0 = Math.max(0, Math.ceil((x - r + MARGIN) / CELL)), c1 = Math.min(COLS - 1, Math.floor((x + r + MARGIN) / CELL))
    const r0 = Math.max(0, Math.ceil((y - r + MARGIN) / CELL)), r1 = Math.min(ROWS - 1, Math.floor((y + r + MARGIN) / CELL))
    for (let q = r0; q <= r1; q++) for (let c = c0; c <= c1; c++) visit(q * COLS + c, c * CELL - MARGIN, q * CELL - MARGIN)
  }
  /** En cada celda, la vía más cercana que no va bajo tierra: a qué distancia pasa, a qué cota y si es un puente. */
  const own = new Float32Array(size).fill(1e6), bedOf = new Float32Array(size), over = new Uint8Array(size)
  const add = (i: number, w: number, value: number) => { if (w > 0) { want[i] = want[i]! + w * value; weight[i] = weight[i]! + w; cover[i] = Math.max(cover[i]!, w) } }
  const near = new Float32Array(size).fill(1e6), level = new Float32Array(size), calm = terrain.sea.map(d => smooth((d - SHORE) / SHELF))
  for (const t of b.tracks) {
    const path = paths.get(t.id), c = cotas.get(t.id)
    if (!path || !c) continue
    const touched: number[] = []
    for (let k = 1; k < path.points.length; k++) {
      const p = path.points[k - 1]!, q = path.points[k]!, a = { x: p.x, y: p.z }, z = { x: q.x, y: q.z }, l2 = (z.x - a.x) ** 2 + (z.y - a.y) ** 2 || 1
      around((a.x + z.x) / 2, (a.y + z.y) / 2, BED.edge + Math.sqrt(l2) / 2, (i, x, y) => {
        const d = distanceToSegment({ x, y }, a, z)
        if (d >= near[i]!) return
        if (near[i] === 1e6) touched.push(i)
        near[i] = d
        level[i] = mix(c[k - 1]!, c[k]!, Math.max(0, Math.min(1, ((x - a.x) * (z.x - a.x) + (y - a.y) * (z.y - a.y)) / l2)))
      })
    }
    // Bajo un puente el mar sigue al nivel del barrio que lo corta, no al de mar abierto.
    if (t.kind === 'puente') for (const q of path.points) around(q.x, q.z, 90, (i, x, y) => { calm[i] = Math.min(calm[i]!, smooth((Math.sqrt((x - q.x) ** 2 + (y - q.z) ** 2) - 30) / 60)) })
    for (const i of touched) {
      const d = near[i]!, w = 1 - smooth((d - BED.flat) / (BED.edge - BED.flat)), h = cota[i]!, bed = level[i]! - 0.3
      if (t.kind !== 'tunel') track[i] = Math.min(track[i]!, d)
      if (t.kind !== 'tunel' && d < own[i]!) { own[i] = d; bedOf[i] = bed; over[i] = t.kind === 'puente' ? 1 : 0 }
      // Un puente solo rebaja lo que estorba; un túnel no toca nada.
      if (t.kind === 'puente') { if (h > bed - 1.4) add(i, w, bed - 1.4) } else if (t.kind !== 'tunel') add(i, w, bed)
      near[i] = 1e6
    }
  }
  const berth = new Map<Id, number>()
  for (const st of b.stations) {
    if (layout.park.get(st.id)! > 0) { berth.set(st.id, 0); continue }
    const far = st.refuge ? 46 : 28, { x0, x1 } = layout.bounds
    // Lo que sobresalga del plano resta: al encuadrarlo entero quedaría fuera de la pantalla.
    const room = (dx: number) => Math.min(60, ...[-14, 0, 14].map(k => sample(track, st.x + dx + k, st.y - 24))) - Math.max(0, x0 + 110 - st.x - dx, st.x + dx - x1 + 110)
    berth.set(st.id, room(-far) > room(far) + 4 ? -far : far)
  }
  // El andén corrido hacia un lado también pisa tierra firme.
  for (const st of b.stations) if (berth.get(st.id)) around(st.x + berth.get(st.id)!, st.y - 24, 62, (i, x, y) => {
    const dx = Math.max(0, Math.abs(x - st.x - berth.get(st.id)!) - 28), dy = Math.max(0, Math.abs(y - st.y + 24) - 6)
    add(i, 1 - smooth((Math.sqrt(dx * dx + dy * dy) - 6) / 24), st.cota - 0.3)
  })
  for (const st of b.stations) around(st.x, st.y, PAD.edge, (i, x, y) => {
    const d = Math.sqrt((x - st.x) ** 2 + (y - st.y) ** 2)
    add(i, 1.5 * (1 - smooth((d - PAD.flat) / (PAD.edge - PAD.flat))), st.cota - 0.25)
  })
  for (let i = 0; i < size; i++) if (weight[i]! > 0) cota[i] = mix(cota[i]!, want[i]! / weight[i]!, Math.min(1, cover[i]!))

  // Justo bajo cada estación manda su cota, sin mezclarla con la de las vías que llegan.
  for (const st of b.stations) around(st.x, st.y, 32, (i, x, y) => { cota[i] = mix(st.cota - 0.25, cota[i]!, smooth((Math.sqrt((x - st.x) ** 2 + (y - st.y) ** 2) - 10) / 22)) })
  // Y bajo cada vía manda la suya: la explanada de una estación no la entierra ni la deja en el aire.
  for (let i = 0; i < size; i++) if (own[i]! < BED.edge && !(over[i] && cota[i]! < bedOf[i]!)) cota[i] = mix(cota[i]!, bedOf[i]!, 1 - smooth((own[i]! - BED.flat) / (BED.edge - BED.flat)))
  fillPuddles(cota)

  const y = Float32Array.from(cota, rise), normal = new Float32Array(size * 3)
  const steep = new Float32Array(size)
  let top = 0
  for (let r = 0; r < ROWS; r++) for (let c = 0; c < COLS; c++) {
    const i = r * COLS + c
    top = Math.max(top, y[i]!)
    const gx = y[r * COLS + Math.min(COLS - 1, c + 1)]! - y[r * COLS + Math.max(0, c - 1)]!, gz = y[Math.min(ROWS - 1, r + 1) * COLS + c]! - y[Math.max(0, r - 1) * COLS + c]!
    const l = Math.sqrt(gx * gx + gz * gz + 4 * CELL * CELL)
    steep[i] = Math.sqrt(gx * gx + gz * gz) / (2 * CELL)
    normal[i * 3] = -gx / l; normal[i * 3 + 1] = (2 * CELL) / l; normal[i * 3 + 2] = -gz / l
  }

  for (const t of b.tracks) if (t.kind === 'tunel') {
    // La boca está donde la vía deja de verse. Si nunca se hunde del todo, se marca donde siempre.
    const path = paths.get(t.id), hidden = (p: number) => { const q = path!.at(p); return q.y < sample(y, q.x, q.z) - 3 }
    if (!path) continue
    let p0 = 0.17, p1 = 0.83
    for (let p = 0.08; p < 0.4; p += 0.01) if (hidden(p)) { p0 = p; break }
    for (let p = 0.92; p > 0.6; p -= 0.01) if (hidden(p)) { p1 = p; break }
    path.mouths = [p0, p1]
  }

  const shade = new Float32Array(size), buildings: Building[] = []
  for (const k of terrain.blocks) {
    const x = k.x + k.w / 2, z = k.y + k.h / 2
    // Sitio libre para los trenes apartados junto a cada estación.
    if (b.stations.some(st => Math.abs(st.x + berth.get(st.id)! - x) < 46 && (z - st.y) * layout.park.get(st.id)! > -14 && (z - st.y) * layout.park.get(st.id)! < 44)) continue
    const corners = [[k.x, k.y], [k.x + k.w, k.y], [k.x, k.y + k.h], [k.x + k.w, k.y + k.h]] as const
    const low = Math.min(...corners.map(([u, v]) => sample(y, u, v))), here = sample(cota, x, z)
    if (here < 0.6) continue
    let gap = Infinity
    for (const st of b.stations) gap = Math.min(gap, Math.hypot(x - st.x, z - st.y))
    const free = Math.min(...corners.map(([u, v]) => sample(track, u, v)))
    if (free < 8 || sample(steep, x, z) > 0.75) continue
    // Más altas hacia el centro del barrio, pero nunca tanto como para tapar la vía que tienen delante.
    const height = Math.min(4.5 + k.shade * 6 + k.shade ** 3 * 40 * Math.max(0.2, 1 - gap / 170), 2 + free * 0.95)
    buildings.push({ x, z, w: k.w, d: k.h, base: low - 1, height: height + 1, seed: k.shade, cota: here, zone: k.zone, sector: k.sector })
    around(x, z, 9, i => { shade[i] = Math.min(1, shade[i]! + 0.35) })
  }

  const lamp = new Float32Array(size * 2)
  b.stations.forEach((st, k) => around(st.x, st.y, 84, (i, x, yy) => {
    const v = (1 - Math.min(1, Math.sqrt((x - st.x) ** 2 + (yy - st.y) ** 2) / 84)) ** 2
    if (v > lamp[i * 2 + 1]!) { lamp[i * 2] = k; lamp[i * 2 + 1] = v }
  }))
  return { cota, y, normal, shade, lamp, calm, berth, paths, buildings, terrain, top }
}

/** Un hoyo de pocas celdas tierra adentro parecería un charco con su costa: se rellena. */
function fillPuddles(cota: Float32Array): void {
  const seen = new Uint8Array(cota.length)
  for (let s = 0; s < cota.length; s++) {
    if (seen[s] || cota[s]! >= 0.3) continue
    const pool = [s]
    let edge = false
    seen[s] = 1
    for (let k = 0; k < pool.length; k++) {
      const i = pool[k]!, c = i % COLS, r = (i - c) / COLS
      if (!c || !r || c === COLS - 1 || r === ROWS - 1) { edge = true; continue }
      for (const j of [i - 1, i + 1, i - COLS, i + COLS]) if (!seen[j] && cota[j]! < 0.3) { seen[j] = 1; pool.push(j) }
    }
    if (!edge && pool.length < 120) for (const i of pool) cota[i] = 0.5
  }
}

/** Mezcla de zonas en un punto: qué nivel de agua le toca. Mar adentro manda la media, para que el horizonte sea llano. */
export function waterAt({ terrain: t, calm }: Land, levels: readonly number[], mean: number, x: number, y: number): number {
  const c = Math.round(Math.max(0, Math.min(COLS - 1, (x + MARGIN) / CELL))), r = Math.round(Math.max(0, Math.min(ROWS - 1, (y + MARGIN) / CELL))), i = r * COLS + c
  const m = t.mix[i]!, own = (levels[t.zoneA[i]!] ?? 0) * m + (levels[t.zoneB[i]!] ?? 0) * (1 - m)
  return mix(own, mean, calm[i]!)
}
