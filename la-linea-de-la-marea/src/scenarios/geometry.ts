// Geometría del plano. La usan el dibujo, la validación y el generador para que el mapa coincida siempre con el tablero.
import type { Id, Scenario, StationDef, TrackDef } from '../engine/types.ts'

export interface Point { x: number; y: number }
/** Medidas de referencia del plano. Los escenarios caben en este rectángulo. */
export const PLAN = { width: 1000, height: 640, minGap: 95 }

type Ends = Record<'a' | 'b', Point>
export function trackEnds(stations: ReadonlyMap<Id, StationDef>, t: TrackDef): Ends | null {
  const a = stations.get(t.a), b = stations.get(t.b)
  return a && b ? { a, b } : null
}
/** Punto de la vía entre `a` (0) y `b` (1). Con `bend`, una curva que pasa por el punto medio desplazado. */
export function trackPoint(e: Ends, bend: Point | undefined, p: number): Point {
  const q = 1 - p
  if (!bend) return { x: e.a.x * q + e.b.x * p, y: e.a.y * q + e.b.y * p }
  const cx = (e.a.x + e.b.x) / 2 + bend.x * 2, cy = (e.a.y + e.b.y) / 2 + bend.y * 2
  return { x: q * q * e.a.x + 2 * q * p * cx + p * p * e.b.x, y: q * q * e.a.y + 2 * q * p * cy + p * p * e.b.y }
}
export function trackPolyline(e: Ends, bend?: Point): Point[] {
  const n = bend ? 14 : 1
  return Array.from({ length: n + 1 }, (_, i) => trackPoint(e, bend, i / n))
}

function cross(p: Point, q: Point, r: Point, s: Point): boolean {
  const d = (a: Point, b: Point, c: Point) => (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x)
  return d(p, q, r) * d(p, q, s) < 0 && d(r, s, p) * d(r, s, q) < 0
}
export function distanceToSegment(p: Point, a: Point, b: Point): number {
  const dx = b.x - a.x, dy = b.y - a.y, l = dx * dx + dy * dy
  const t = l ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / l)) : 0
  const u = p.x - a.x - dx * t, v = p.y - a.y - dy * t
  return Math.sqrt(u * u + v * v) // Math.hypot es varias veces más lento y esto se llama por cada punto del plano
}

export type PlanProblem =
  | { type: 'cruce'; tracks: [Id, Id] }
  | { type: 'estacion-sobre-via'; station: Id; track: Id }
  | { type: 'estaciones-juntas'; stations: [Id, Id] }
  | { type: 'fuera'; station: Id }

/** Defectos del dibujo que harían creer algo falso: vías que se cruzan sin estación, estaciones encima de otra vía… */
export function planProblems(s: Pick<Scenario, 'stations' | 'tracks'>): PlanProblem[] {
  const map = new Map(s.stations.map(x => [x.id, x])), out: PlanProblem[] = []
  const lines = s.tracks.flatMap(t => { const e = trackEnds(map, t); return e ? [{ t, line: trackPolyline(e, t.bend) }] : [] })
  for (let i = 0; i < lines.length; i++) for (let j = i + 1; j < lines.length; j++) {
    const p = lines[i]!, q = lines[j]!
    let hit = false
    for (let k = 1; k < p.line.length && !hit; k++) for (let m = 1; m < q.line.length && !hit; m++)
      hit = cross(p.line[k - 1]!, p.line[k]!, q.line[m - 1]!, q.line[m]!)
    if (hit) out.push({ type: 'cruce', tracks: [p.t.id, q.t.id] })
  }
  for (const st of s.stations) {
    for (const { t, line } of lines) {
      if (t.a === st.id || t.b === st.id) continue
      if (line.some((p, k) => k > 0 && distanceToSegment(st, line[k - 1]!, p) < 34)) out.push({ type: 'estacion-sobre-via', station: st.id, track: t.id })
    }
    if (st.x < 40 || st.y < 40 || st.x > PLAN.width - 40 || st.y > PLAN.height - 40) out.push({ type: 'fuera', station: st.id })
  }
  for (let i = 0; i < s.stations.length; i++) for (let j = i + 1; j < s.stations.length; j++) {
    const p = s.stations[i]!, q = s.stations[j]!
    if (Math.hypot(p.x - q.x, p.y - q.y) < PLAN.minGap) out.push({ type: 'estaciones-juntas', stations: [p.id, q.id] })
  }
  return out
}
