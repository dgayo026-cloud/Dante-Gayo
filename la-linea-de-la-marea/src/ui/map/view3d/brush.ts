// Construye mallas a base de cuadriláteros. Cada vértice guarda un punto de la ciudad y, aparte, cuánto se separa de él:
// lo segundo se agranda en la tarjeta gráfica al alejar la cámara, para que vías y trenes se sigan viendo en un móvil.
import type { Spot } from './land.ts'

export const STRIDE = 18
/** Separación respecto al punto: a la derecha de la marcha, hacia arriba y hacia delante. */
export type Offset = readonly [side: number, up: number, along: number]
export interface Ink {
  rgb: readonly [number, number, number]
  alpha?: number
  /** Opacidad de lo que queda tapado por un monte, un edificio o el agua. 0 si no se ve. */
  xray?: number
  /** 1 si le da la luz de la calle; 0 si brilla por sí mismo. */
  lit?: number
  /** Trazo discontinuo: cada cuánto y cuánto pinta. En negativo, las rayas avanzan. */
  dash?: readonly [every: number, on: number]
}
export const hex = (s: string): [number, number, number] => [1, 3, 5].map(i => parseInt(s.slice(i, i + 2), 16) / 255) as [number, number, number]

export class Brush {
  private data = new Float32Array(STRIDE * 1024)
  private n = 0
  clear(): this { this.n = 0; return this }
  get quads(): number { return this.n / STRIDE / 4 }
  get view(): Float32Array { return this.data.subarray(0, this.n) }

  private point(c: Spot, y: number, o: Offset, k: Ink, alpha: number, dist: number): void {
    if (this.n + STRIDE > this.data.length) { const more = new Float32Array(this.data.length * 2); more.set(this.data); this.data = more }
    const d = this.data, i = this.n
    d[i] = c.x; d[i + 1] = y; d[i + 2] = c.z
    d[i + 3] = -c.dz; d[i + 4] = c.dx; d[i + 5] = c.slope
    d[i + 6] = o[0]; d[i + 7] = o[1]; d[i + 8] = o[2]
    d[i + 9] = k.rgb[0]; d[i + 10] = k.rgb[1]; d[i + 11] = k.rgb[2]; d[i + 12] = alpha
    d[i + 13] = k.dash?.[0] ?? 0; d[i + 14] = k.dash?.[1] ?? 0; d[i + 15] = dist
    d[i + 16] = k.xray ?? 0; d[i + 17] = k.lit ?? 0
    this.n += STRIDE
  }

  /** Cuadrilátero alrededor de un punto. `fade` cambia la opacidad de cada esquina. */
  quad(c: Spot, corners: readonly [Offset, Offset, Offset, Offset], k: Ink, fade?: readonly [number, number, number, number]): void {
    corners.forEach((o, i) => this.point(c, c.y, o, k, (k.alpha ?? 1) * (fade?.[i] ?? 1), 0))
  }
  /** Caja sin fondo. */
  box(c: Spot, [l0, l1]: readonly [number, number], [u0, u1]: readonly [number, number], [a0, a1]: readonly [number, number], k: Ink): void {
    this.quad(c, [[l0, u1, a0], [l1, u1, a0], [l1, u1, a1], [l0, u1, a1]], k)
    this.quad(c, [[l0, u0, a0], [l1, u0, a0], [l1, u1, a0], [l0, u1, a0]], k)
    this.quad(c, [[l0, u0, a1], [l1, u0, a1], [l1, u1, a1], [l0, u1, a1]], k)
    this.quad(c, [[l0, u0, a0], [l0, u0, a1], [l0, u1, a1], [l0, u1, a0]], k)
    this.quad(c, [[l1, u0, a0], [l1, u0, a1], [l1, u1, a1], [l1, u1, a0]], k)
  }
  /** Rectángulo tumbado. */
  flat(c: Spot, [l0, l1]: readonly [number, number], up: number, [a0, a1]: readonly [number, number], k: Ink): void {
    this.quad(c, [[l0, up, a0], [l1, up, a0], [l1, up, a1], [l0, up, a1]], k)
  }
  /** Poste vertical entre la altura del punto y otra, sin que el alto cambie al alejarse. */
  post(c: Spot, bottom: number, half: readonly [side: number, along: number], k: Ink): void {
    const [l, a] = half, around: [number, number][] = [[-l, -a], [l, -a], [l, a], [-l, a]]
    for (let i = 0; i < 4; i++) {
      const p = around[i]!, q = around[(i + 1) % 4]!
      this.point(c, bottom, [p[0], 0, p[1]], k, 1, 0); this.point(c, bottom, [q[0], 0, q[1]], k, 1, 0)
      this.point(c, c.y, [q[0], 0, q[1]], k, 1, 0); this.point(c, c.y, [p[0], 0, p[1]], k, 1, 0)
    }
  }
  /** Cinta a lo largo de un recorrido, con sus dos bordes a `l0` y `l1` de lado y `u0` y `u1` de alto. */
  ribbon(line: readonly Spot[], [l0, l1]: readonly [number, number], [u0, u1]: readonly [number, number], k: Ink, start = 0): void {
    let dist = start
    for (let i = 1; i < line.length; i++) {
      const p = line[i - 1]!, q = line[i]!, next = dist + Math.hypot(q.x - p.x, q.z - p.z), a = k.alpha ?? 1
      this.point(p, p.y, [l0, u0, 0], k, a, dist); this.point(p, p.y, [l1, u1, 0], k, a, dist)
      this.point(q, q.y, [l1, u1, 0], k, a, next); this.point(q, q.y, [l0, u0, 0], k, a, next)
      dist = next
    }
  }
}
