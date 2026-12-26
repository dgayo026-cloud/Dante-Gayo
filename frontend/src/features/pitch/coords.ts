/** Geometría del campo en metros. Todo se guarda sin girar; aquí se gira solo para enseñarlo. */
import type { FormatDef, HeatmapResult, MatchDetail, PitchPoint } from '@/api/types'

export interface Dims { length: number; width: number }
export interface Point { x: number; y: number }

/** Giro de 180°: ver el campo desde el otro sentido de ataque. No es un espejo: la banda izquierda sigue siendo la izquierda del equipo. */
export const turn = (p: Point, d: Dims): Point => ({ x: d.length - p.x, y: d.width - p.y })
export const turnGrid = (values: number[][]): number[][] => values.map((row) => row.toReversed()).toReversed()

export interface Shown extends PitchPoint { end: Point | null }
/** Un punto listo para dibujar. `turned` lo gira para verlo como la cámara cuando en esa parte se ataca hacia la izquierda. */
export function shown(p: PitchPoint, d: Dims, turned: boolean): Shown {
  const at = turned ? turn(p, d) : { x: p.x, y: p.y }
  const end = p.end_x === null || p.end_y === null ? null : turned ? turn({ x: p.end_x, y: p.end_y }, d) : { x: p.end_x, y: p.end_y }
  return { ...p, ...at, end_x: end?.x ?? null, end_y: end?.y ?? null, end }
}

/** El punto más cercano dentro del alcance. Pulsar «cerca» basta: un punto de 8 píxeles no se acierta con el dedo. */
export function nearest<P extends Point>(points: P[], at: Point, reach: number): P | null {
  let best: P | null = null, d = reach
  for (const p of points) {
    const k = Math.hypot(p.x - at.x, p.y - at.y)
    if (k <= d) { best = p; d = k }
  }
  return best
}

/** Escalón 1-6 de la rampa de magnitud; 0 es «nada». Un valor pequeño pero real nunca se queda sin color. */
export const heatStep = (value: number, max: number): number => (value <= 0 || max <= 0 ? 0 : Math.min(6, Math.max(1, Math.ceil((value / max) * 6 - 1e-9))))
export const heatMax = (h: Pick<HeatmapResult, 'values'>): number => Math.max(0, ...h.values.flat())

/** Arco del punto de penalti que asoma fuera del área. null si el formato no lo tiene. */
export function penaltyArc(f: FormatDef, d: Dims, side: 'left' | 'right'): string | null {
  const { penalty_m: spot, circle_r_m: r, area_depth_m: depth } = f
  if (!spot || !r || !depth || depth <= spot || depth >= spot + r) return null
  const dy = Math.sqrt(r * r - (depth - spot) ** 2), x = side === 'left' ? depth : d.length - depth, mid = d.width / 2
  return `M ${x} ${mid - dy} A ${r} ${r} 0 0 ${side === 'left' ? 1 : 0} ${x} ${mid + dy}`
}

export function dimsOf(match: Pick<MatchDetail, 'field_length_m' | 'field_width_m'>, format: FormatDef | undefined): Dims | null {
  const length = match.field_length_m ?? format?.length_m, width = match.field_width_m ?? format?.width_m
  return length && width ? { length, width } : null
}

/** Dónde juega cada uno según sus pases: media de los puntos desde los que da y en los que recibe. */
export function passNodes(points: PitchPoint[]): Map<string, Point & { n: number }> {
  const sums = new Map<string, Point & { n: number }>()
  const add = (id: string | null, x: number | null, y: number | null) => {
    if (!id || x === null || y === null) return
    const s = sums.get(id) ?? { x: 0, y: 0, n: 0 }
    sums.set(id, { x: s.x + x, y: s.y + y, n: s.n + 1 })
  }
  for (const p of points) { add(p.player_id, p.x, p.y); if (p.outcome === 'success') add(p.receiver_id, p.end_x, p.end_y) }
  return new Map([...sums].map(([id, s]) => [id, { x: s.x / s.n, y: s.y / s.n, n: s.n }]))
}
