/**
 * Geometría de las anotaciones. Todo va normalizado a la imagen: x, r, rx y length en fracción del ancho;
 * y, ry en fracción del alto. Los ángulos se miden sobre la imagen real (en píxeles), en grados y en sentido horario.
 */
import type { Annotation } from '@/api/types'

export type Kind = Annotation['kind']
export type Drawable = Exclude<Kind, 'pause'>
export type Geometry = Record<string, number>
export interface Pt { x: number; y: number }
export interface Size { width: number; height: number }

const DEG = 180 / Math.PI
export const CONE_SPREAD = 60
const clamp01 = (v: number) => Math.min(1, Math.max(0, v))

/** Forma que sale de arrastrar de `a` a `b`. Un clic sin arrastre da un tamaño razonable. */
export function fromDrag(kind: Drawable, a: Pt, b: Pt, size: Size): Geometry {
  const dx = (b.x - a.x) * size.width, dy = (b.y - a.y) * size.height, dist = Math.hypot(dx, dy), clicked = dist < 6
  switch (kind) {
    case 'arrow': case 'line': return clicked ? { x1: a.x, y1: a.y, x2: clamp01(a.x + 0.1), y2: a.y } : { x1: a.x, y1: a.y, x2: b.x, y2: b.y }
    case 'circle': return clicked ? { x: a.x, y: a.y, rx: 0.03, ry: 0.02 } : { x: a.x, y: a.y, rx: Math.max(0.006, Math.abs(b.x - a.x)), ry: Math.max(0.006, Math.abs(b.y - a.y)) }
    case 'spot': return { x: a.x, y: a.y, r: clicked ? 0.05 : Math.max(0.01, dist / size.width) }
    case 'cone': return { x: a.x, y: a.y, angle: clicked ? 0 : Math.atan2(dy, dx) * DEG, spread: CONE_SPREAD, length: clicked ? 0.18 : Math.max(0.02, dist / size.width) }
    case 'text': return { x: a.x, y: a.y }
  }
}

/** Puntos que se pueden agarrar. `move` desplaza entera la figura; el resto la deforma. */
export function handlesOf(kind: Kind, g: Geometry, size: Size): Record<string, Pt> {
  const ratio = size.width / size.height
  switch (kind) {
    case 'arrow': case 'line': return { start: { x: g.x1, y: g.y1 }, end: { x: g.x2, y: g.y2 } }
    case 'circle': return { radius: { x: g.x + g.rx, y: g.y + g.ry } }
    case 'spot': return { radius: { x: g.x + g.r, y: g.y } }
    case 'cone': {
      const at = (deg: number) => ({ x: g.x + (Math.cos(deg / DEG) * g.length), y: g.y + Math.sin(deg / DEG) * g.length * ratio })
      return { tip: at(g.angle), side: at(g.angle + g.spread / 2) }
    }
    default: return {}
  }
}

export function moveBy(kind: Kind, g: Geometry, dx: number, dy: number): Geometry {
  if (kind === 'pause') return g
  if (kind === 'arrow' || kind === 'line') return { ...g, x1: g.x1 + dx, y1: g.y1 + dy, x2: g.x2 + dx, y2: g.y2 + dy }
  return { ...g, x: clamp01(g.x + dx), y: clamp01(g.y + dy) }
}

export function dragHandle(kind: Kind, g: Geometry, handle: string, to: Pt, size: Size): Geometry {
  const dx = (to.x - g.x) * size.width, dy = (to.y - g.y) * size.height
  switch (kind) {
    case 'arrow': case 'line': return handle === 'start' ? { ...g, x1: to.x, y1: to.y } : { ...g, x2: to.x, y2: to.y }
    case 'circle': return { ...g, rx: Math.max(0.006, Math.abs(to.x - g.x)), ry: Math.max(0.006, Math.abs(to.y - g.y)) }
    case 'spot': return { ...g, r: Math.max(0.01, Math.hypot(dx, dy) / size.width) }
    case 'cone': {
      const deg = Math.atan2(dy, dx) * DEG
      if (handle === 'tip') return { ...g, angle: deg, length: Math.max(0.02, Math.hypot(dx, dy) / size.width) }
      const half = Math.abs(((deg - g.angle + 540) % 360) - 180)
      return { ...g, spread: Math.min(340, Math.max(10, half * 2)) }
    }
    default: return g
  }
}

/** Contorno del cono en píxeles. */
export function conePath(g: Geometry, size: Size): string {
  const cx = g.x * size.width, cy = g.y * size.height, r = g.length * size.width
  const p = (deg: number) => `${(cx + Math.cos(deg / DEG) * r).toFixed(1)} ${(cy + Math.sin(deg / DEG) * r).toFixed(1)}`
  return `M${cx.toFixed(1)} ${cy.toFixed(1)}L${p(g.angle - g.spread / 2)}A${r.toFixed(1)} ${r.toFixed(1)} 0 ${g.spread > 180 ? 1 : 0} 1 ${p(g.angle + g.spread / 2)}Z`
}

/** Punta de flecha en píxeles, orientada según el segmento. */
export function arrowHead(g: Geometry, size: Size, width: number): string {
  const x1 = g.x1 * size.width, y1 = g.y1 * size.height, x2 = g.x2 * size.width, y2 = g.y2 * size.height
  const a = Math.atan2(y2 - y1, x2 - x1), k = 6 + width * 2.5
  const p = (d: number) => `${(x2 - k * Math.cos(a + d)).toFixed(1)},${(y2 - k * Math.sin(a + d)).toFixed(1)}`
  return `${x2.toFixed(1)},${y2.toFixed(1)} ${p(0.45)} ${p(-0.45)}`
}

/** Anotaciones que se ven en un instante: [t_start, t_end). Las pausas no se dibujan. */
export const visibleAt = (list: Annotation[], t: number) => list.filter((a) => a.kind !== 'pause' && a.t_start <= t + 1e-3 && t < a.t_end)

/** Pausa que toca al pasar de `prev` a `t` reproduciendo. Un salto en el vídeo no la dispara. */
export function pauseBetween(list: Annotation[], prev: number, t: number): Annotation | null {
  if (t <= prev || t - prev > 0.5) return null
  return list.find((a) => a.kind === 'pause' && prev < a.t_start && a.t_start <= t) ?? null
}
