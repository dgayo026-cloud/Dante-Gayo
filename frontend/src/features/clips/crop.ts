/** Encuadre de vídeo vertical o cuadrado. La misma regla que usa el servidor al exportar: lo que se ve aquí es lo que sale. */
import type { ClipRender } from '@/api/types'

export type CropKey = { t: number; cx: number }
type Aspect = NonNullable<ClipRender['aspect']>

/** Ancho del recorte como fracción del ancho del vídeo, a toda la altura. */
export function cropWidth(aspect: Aspect | undefined, width: number, height: number): number {
  if (!aspect || aspect === 'source') return 1
  return Math.min(width, aspect === '1:1' ? height : (height * 9) / 16) / width
}
/** El recorte nunca se sale de la imagen. */
export const clampCenter = (cx: number, w: number): number => Math.min(1 - w / 2, Math.max(w / 2, cx))

/** Centro en un instante: recta entre las dos claves vecinas y quieto antes de la primera y después de la última. */
export function cropAt(keys: CropKey[] | undefined, t: number): number {
  if (!keys?.length) return 0.5
  const k = sortKeys(keys)
  if (t <= k[0].t) return k[0].cx
  for (let i = 1; i < k.length; i++) if (t <= k[i].t) { const a = k[i - 1], b = k[i]; return a.cx + ((b.cx - a.cx) * (t - a.t)) / (b.t - a.t) }
  return k[k.length - 1].cx
}
/** Suavizado del seguimiento y margen a cada lado que mira, en segundos: los mismos que al exportar. */
const FOLLOW_SMOOTH_S = 0.6, STEP_S = 0.1
export const FOLLOW_MARGIN_S = 2
/** Camino del encuadre cuando va con alguien: recto en los huecos en los que no se le ve y sin tirones. */
export function followPath(seen: CropKey[], from: number, to: number): CropKey[] {
  const keys = sortKeys(seen), n = Math.round((to - from) / STEP_S + 2 * (FOLLOW_MARGIN_S / STEP_S)) + 1
  const raw = Array.from({ length: n }, (_, i) => { const t = from - FOLLOW_MARGIN_S + i * STEP_S; return { t, cx: cropAt(keys, t) } })
  const sigma = FOLLOW_SMOOTH_S / STEP_S, reach = Math.ceil(3 * sigma)
  const weights = Array.from({ length: 2 * reach + 1 }, (_, i) => Math.exp(-0.5 * ((i - reach) / sigma) ** 2)), sum = weights.reduce((a, b) => a + b)
  return raw.map(({ t }, i) => ({ t, cx: weights.reduce((acc, w, j) => acc + w * raw[Math.min(n - 1, Math.max(0, i + j - reach))].cx, 0) / sum }))
}
export const sortKeys = (keys: CropKey[]): CropKey[] => [...keys].sort((a, b) => a.t - b.t)

/** Dos claves a menos de esto son la misma: mover el encuadre dos veces en el mismo sitio corrige, no añade. */
export const SAME_KEY_S = 0.12
const round = (n: number, d: number) => Math.round(n * d) / d
export function setKey(keys: CropKey[] | undefined, t: number, cx: number): CropKey[] {
  return sortKeys([...(keys ?? []).filter((k) => Math.abs(k.t - t) > SAME_KEY_S), { t: round(t, 1000), cx: round(cx, 10000) }])
}
export const removeKey = (keys: CropKey[] | undefined, t: number): CropKey[] => (keys ?? []).filter((k) => Math.abs(k.t - t) > SAME_KEY_S)
export const keyNear = (keys: CropKey[] | undefined, t: number): CropKey | null => keys?.find((k) => Math.abs(k.t - t) <= SAME_KEY_S) ?? null
