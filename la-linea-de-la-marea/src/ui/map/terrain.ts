// Relieve de la ciudad. No es un dibujo aparte: sale de las cotas del tablero.
//
// Cada estación y cada vía en superficie levanta tierra a su alrededor hasta su cota. Una zona a nivel N cubre todo lo que
// queda por debajo de N, así que la costa se retira turno a turno y alcanza una vía justo cuando la regla la da por cortada.
// Puentes y túneles no levantan tierra: cruzan el agua.
import { hashSeed, type Board } from '../../engine/index.ts'
import { distanceToSegment, PLAN, trackEnds, trackPolyline, type Point } from '../../scenarios/geometry.ts'

export const CELL = 5
export const MARGIN = 170
export const COLS = Math.ceil((PLAN.width + MARGIN * 2) / CELL) + 1
export const ROWS = Math.ceil((PLAN.height + MARGIN * 2) / CELL) + 1

export interface Terrain {
  /** Altura de cada celda en unidades de cota. */
  height: Float32Array
  /** Distancia a la costa en seco, positiva mar adentro. */
  sea: Float32Array
  zoneA: Uint8Array
  zoneB: Uint8Array
  /** Peso de la zona A, de 0.5 a 1. */
  mix: Float32Array
  blocks: Block[]
  zoneIds: string[]
}
/** Manzana de edificios. `sector` decide si tiene luz. */
export interface Block { x: number; y: number; w: number; h: number; height: number; zone: string; sector: string | null; lights: Point[]; shade: number }

function noise2(seed: number): (x: number, y: number) => number {
  const at = (i: number, j: number) => {
    let h = Math.imul(i, 374761393) ^ Math.imul(j, 668265263) ^ seed
    h = Math.imul(h ^ (h >>> 13), 1274126177)
    return ((h ^ (h >>> 16)) >>> 0) / 4294967296
  }
  const fade = (t: number) => t * t * (3 - 2 * t)
  return (x, y) => {
    const i = Math.floor(x), j = Math.floor(y), u = fade(x - i), v = fade(y - j)
    const a = at(i, j) * (1 - u) + at(i + 1, j) * u, b = at(i, j + 1) * (1 - u) + at(i + 1, j + 1) * u
    return (a * (1 - v) + b * v) * 2 - 1
  }
}

interface Feature { zone: number; cota: number; r: number; dist: (x: number, y: number) => number }

export function buildTerrain(b: Board): Terrain {
  const seed = hashSeed(`relieve:${b.scenario.id}`)
  const n1 = noise2(seed), n2 = noise2(seed ^ 0x9e3779b9)
  const zoneIds = b.zones.map(z => z.id)
  const features: Feature[] = []
  for (const st of b.stations) {
    const jitter = (hashSeed(st.id + b.scenario.id) % 100) / 100
    features.push({ zone: zoneIds.indexOf(st.zone), cota: st.cota, r: 66 + jitter * 26, dist: (x, y) => Math.sqrt((x - st.x) ** 2 + (y - st.y) ** 2) })
  }
  for (const t of b.tracks) {
    if (t.kind === 'puente' || t.kind === 'tunel') continue
    const ends = trackEnds(b.station, t)
    if (!ends) continue
    const line = trackPolyline(ends, t.bend)
    features.push({
      zone: zoneIds.indexOf(t.zone), cota: t.cota, r: 40,
      dist: (x, y) => { let d = Infinity; for (let i = 1; i < line.length; i++) d = Math.min(d, distanceToSegment({ x, y }, line[i - 1]!, line[i]!)); return d },
    })
  }

  const size = COLS * ROWS
  const height = new Float32Array(size), sea = new Float32Array(size), mix = new Float32Array(size)
  const zoneA = new Uint8Array(size), zoneB = new Uint8Array(size)
  const nearest = new Float32Array(Math.max(1, zoneIds.length))
  const K = 16 // redondeo de las uniones entre manchas de tierra
  for (let r = 0; r < ROWS; r++) for (let c = 0; c < COLS; c++) {
    const i = r * COLS + c
    const px = c * CELL - MARGIN, py = r * CELL - MARGIN
    // Se deforma el plano con ruido para que la costa no delate los círculos.
    const x = px + n1(px / 95, py / 95) * 24 + n1(px / 31, py / 31) * 8
    const y = py + n2(px / 95, py / 95) * 24 + n2(px / 31, py / 31) * 8
    nearest.fill(Infinity)
    let soft = 0, weight = 0, cota = 0
    for (const f of features) {
      const d = f.dist(x, y), u = d / f.r
      if (u < nearest[f.zone]!) nearest[f.zone] = u
      soft += Math.exp(-(d - f.r) / K)
      const w = 1 / (u * u + 0.03) ** 2
      weight += w
      cota += w * f.cota
    }
    const s = features.length ? -K * Math.log(soft) : 999
    sea[i] = s
    let a = 0, z = 0
    for (let k = 1; k < zoneIds.length; k++) if (nearest[k]! < nearest[a]!) a = k
    z = a === 0 && zoneIds.length > 1 ? 1 : 0
    for (let k = 0; k < zoneIds.length; k++) if (k !== a && nearest[k]! < nearest[z]!) z = k
    zoneA[i] = a
    zoneB[i] = z
    mix[i] = zoneIds.length > 1 ? Math.min(1, 0.5 + (nearest[z]! - nearest[a]!) * 1.6) : 1
    const q = Math.max(-1, Math.min(1, -s / 40))
    height[i] = (cota / Math.max(weight, 1e-9) - 0.3) * (q > 0 ? 1 - (1 - q) ** 2 : q)
  }
  const terrain: Terrain = { height, sea, zoneA, zoneB, mix, blocks: [], zoneIds }
  settle(b, terrain)
  terrain.blocks = buildBlocks(b, terrain)
  return terrain
}

/** En el límite entre dos barrios el agua se mezcla, pero al pie de una estación o una vía manda el nivel de la suya: así se ve mojada justo cuando la regla la corta. */
function settle(b: Board, t: Terrain): void {
  const claim = (i: number, zone: number, w: number) => {
    let a = t.zoneA[i]!, z = t.zoneB[i]!, m = t.mix[i]!
    if (zone === a) m += (1 - m) * w
    else if (zone === z) m *= 1 - w
    else { z = zone; m = 1 - w }
    if (m < 0.5) { [a, z] = [z, a]; m = 1 - m }
    t.zoneA[i] = a
    t.zoneB[i] = z
    t.mix[i] = m
  }
  const each = (x0: number, y0: number, x1: number, y1: number, visit: (i: number, x: number, y: number) => void) => {
    for (let r = Math.max(0, Math.ceil((y0 + MARGIN) / CELL)); r <= Math.min(ROWS - 1, Math.floor((y1 + MARGIN) / CELL)); r++)
      for (let c = Math.max(0, Math.ceil((x0 + MARGIN) / CELL)); c <= Math.min(COLS - 1, Math.floor((x1 + MARGIN) / CELL)); c++) visit(r * COLS + c, c * CELL - MARGIN, r * CELL - MARGIN)
  }
  const fade = (d: number, full: number, none: number) => { const k = Math.max(0, Math.min(1, (none - d) / (none - full))); return k * k * (3 - 2 * k) }
  const size = COLS * ROWS, near = new Float32Array(size).fill(1e6), own = new Uint8Array(size)
  for (const k of b.tracks) {
    const ends = k.kind === 'tunel' ? null : trackEnds(b.station, k), line = ends ? trackPolyline(ends, k.bend) : []
    for (let j = 1; j < line.length; j++) {
      const p = line[j - 1]!, q = line[j]!, zone = t.zoneIds.indexOf(k.zone)
      each(Math.min(p.x, q.x) - 28, Math.min(p.y, q.y) - 28, Math.max(p.x, q.x) + 28, Math.max(p.y, q.y) + 28, (i, x, y) => { const d = distanceToSegment({ x, y }, p, q); if (d < near[i]!) { near[i] = d; own[i] = zone } })
    }
  }
  for (let i = 0; i < size; i++) if (near[i]! < 28) claim(i, own[i]!, fade(near[i]!, 10, 28))
  for (const st of b.stations) each(st.x - 56, st.y - 56, st.x + 56, st.y + 56, (i, x, y) => { const w = fade(Math.hypot(x - st.x, y - st.y), 30, 56); if (w > 0) claim(i, t.zoneIds.indexOf(st.zone), w) })
}

/** Lectura bilineal de un campo en coordenadas del plano. */
export function sample(field: Float32Array, x: number, y: number): number {
  const u = Math.max(0, Math.min(COLS - 1.001, (x + MARGIN) / CELL)), v = Math.max(0, Math.min(ROWS - 1.001, (y + MARGIN) / CELL))
  const c = Math.floor(u), r = Math.floor(v), fx = u - c, fy = v - r, i = r * COLS + c
  return (field[i]! * (1 - fx) + field[i + 1]! * fx) * (1 - fy) + (field[i + COLS]! * (1 - fx) + field[i + COLS + 1]! * fx) * fy
}

/** Altura sobre el agua en cada celda: positiva en seco, negativa inundada. */
export function dryness(t: Terrain, levels: Record<string, number>, out: Float32Array): Float32Array {
  const lv = t.zoneIds.map(id => levels[id] ?? 0)
  for (let i = 0; i < out.length; i++) {
    const m = t.mix[i]!
    out[i] = t.height[i]! - (lv[t.zoneA[i]!]! * m + lv[t.zoneB[i]!]! * (1 - m))
  }
  return out
}

/** Curvas de nivel por cuadrados marchantes, unidas en líneas cerradas. Coordenadas del plano. */
export function contours(field: Float32Array, iso: number): Point[][] {
  const next = new Map<number, number>() // arista → arista siguiente
  const at = new Map<number, Point>()
  const H = (r: number, c: number) => (r * COLS + c) * 2       // arista horizontal que sale de (r,c) hacia la derecha
  const V = (r: number, c: number) => (r * COLS + c) * 2 + 1   // arista vertical que sale de (r,c) hacia abajo
  const put = (key: number, r: number, c: number, r2: number, c2: number) => {
    if (at.has(key)) return key
    const p = field[r * COLS + c]! - iso, q = field[r2 * COLS + c2]! - iso
    const t = Math.abs(p - q) < 1e-6 ? 0.5 : Math.max(0, Math.min(1, p / (p - q)))
    at.set(key, { x: (c + (c2 - c) * t) * CELL - MARGIN, y: (r + (r2 - r) * t) * CELL - MARGIN })
    return key
  }
  for (let r = 0; r < ROWS - 1; r++) for (let c = 0; c < COLS - 1; c++) {
    const i = r * COLS + c
    const a = field[i]! > iso, b = field[i + 1]! > iso, d = field[i + COLS]! > iso, e = field[i + COLS + 1]! > iso
    const code = (a ? 8 : 0) | (b ? 4 : 0) | (e ? 2 : 0) | (d ? 1 : 0)
    if (code === 0 || code === 15) continue
    const top = () => put(H(r, c), r, c, r, c + 1), bottom = () => put(H(r + 1, c), r + 1, c, r + 1, c + 1)
    const left = () => put(V(r, c), r, c, r + 1, c), right = () => put(V(r, c + 1), r, c + 1, r + 1, c + 1)
    // Orientadas con la tierra a la izquierda para que siempre encadenen.
    const go = (p: number, q: number) => next.set(p, q)
    switch (code) {
      case 1: go(left(), bottom()); break
      case 2: go(bottom(), right()); break
      case 3: go(left(), right()); break
      case 4: go(right(), top()); break
      case 5: go(left(), top()); go(right(), bottom()); break
      case 6: go(bottom(), top()); break
      case 7: go(left(), top()); break
      case 8: go(top(), left()); break
      case 9: go(top(), bottom()); break
      case 10: go(top(), right()); go(bottom(), left()); break
      case 11: go(top(), right()); break
      case 12: go(right(), left()); break
      case 13: go(right(), bottom()); break
      case 14: go(bottom(), left()); break
    }
  }
  const lines: Point[][] = []
  const done = new Set<number>()
  // Primero las que empiezan en el borde del plano; luego los anillos.
  const targets = new Set(next.values())
  const starts = [...next.keys()].filter(k => !targets.has(k))
  for (const first of [...starts, ...next.keys()]) {
    if (done.has(first)) continue
    const line: Point[] = []
    let k: number | undefined = first
    while (k !== undefined && !done.has(k)) { done.add(k); line.push(at.get(k)!); k = next.get(k) }
    if (k === first) line.push(at.get(first)!)
    else if (k !== undefined) line.push(at.get(k)!)
    if (line.length > 5) lines.push(line)
  }
  return lines
}

function buildBlocks(b: Board, t: Terrain): Block[] {
  const out: Block[] = []
  const lines = b.tracks.flatMap(tr => { const e = trackEnds(b.station, tr); return e ? [{ tr, line: trackPolyline(e, tr.bend) }] : [] })
  const rand = noise2(hashSeed(`casas:${b.scenario.id}`))
  const step = 13
  for (let y = -MARGIN + 20; y < PLAN.height + MARGIN - 20; y += step) for (let x = -MARGIN + 20; x < PLAN.width + MARGIN - 20; x += step) {
    const r = (k: number) => (rand(x * 1.7 + k * 31.1, y * 1.3 - k * 17.7) + 1) / 2
    const cx = x + (r(1) - 0.5) * 8, cy = y + (r(2) - 0.5) * 8
    const h = sample(t.height, cx, cy)
    if (h < 0.9 || r(3) < 0.18) continue
    let near = Infinity, sector: string | null = null
    for (const { tr, line } of lines) for (let i = 1; i < line.length; i++) {
      const d = distanceToSegment({ x: cx, y: cy }, line[i - 1]!, line[i]!)
      if (d < near) { near = d; sector = tr.sector }
    }
    let gap = Infinity, zone = b.stations[0]?.zone ?? ''
    for (const st of b.stations) { const d = Math.hypot(cx - st.x, cy - st.y); if (d < gap) { gap = d; zone = st.zone } }
    if (near < 13 || gap < 27) continue
    const w = 5 + r(4) * 6, d = 4 + r(5) * 5
    const lights: Point[] = []
    const density = Math.max(0.12, 0.62 - gap / 260)
    for (let k = 0; k < 3; k++) if (r(10 + k) < density) lights.push({ x: cx - w / 2 + 1.2 + r(20 + k) * (w - 2.4), y: cy - d / 2 + 1 + r(30 + k) * (d - 2) })
    out.push({ x: cx - w / 2, y: cy - d / 2, w, h: d, height: h, zone, sector, lights, shade: r(6) })
  }
  return out
}
