/**
 * Qué se dibuja en cada instante. Regla: solo hay marcador donde hay muestras.
 * Entre dos muestras contiguas se interpola; si el hueco es mayor que el paso del propio
 * seguimiento, no se dibuja nada y la interfaz explica el motivo.
 */
import type { Id, TrackWindow } from '@/api/types'

type RawTrack = TrackWindow['tracks'][number]
export type Gap = TrackWindow['gaps'][number]
export interface LayerTrack extends Omit<RawTrack, 't' | 'x' | 'y' | 'w' | 'h' | 'conf' | 'flags'> {
  key: string
  t: number[]; x: number[]; y: number[]; w: number[]; h: number[]; conf: number[]; flags: number[]
  /** Separación máxima entre muestras para considerarlas contiguas (s). */
  maxStep: number
}
export interface LayerData { tracks: LayerTrack[]; gaps: Gap[]; spans: { start: number; end: number }[] }
export interface Box { x: number; y: number; w: number; h: number }
export interface Sample extends Box { conf: number; interpolated: boolean; lowQuality: boolean; index: number }

export const FLAG = { interpolated: 1, manual: 2, lowQuality: 4 }
const COLUMNS = ['t', 'x', 'y', 'w', 'h', 'conf', 'flags'] as const

function medianStep(t: number[]): number {
  if (t.length < 2) return 0.2
  const d = t.slice(1).map((v, i) => v - t[i]).sort((a, b) => a - b)
  return d[Math.floor(d.length / 2)]
}

/** Une ventanas contiguas. La misma pista con otra identidad es otra entrada: así se ve dónde cambia. */
export function mergeWindows(windows: TrackWindow[]): LayerData {
  const sorted = [...windows].sort((a, b) => a.t_from - b.t_from)
  const byKey = new Map<string, LayerTrack>()
  for (const win of sorted) {
    for (const raw of win.tracks) {
      const key = `${raw.id}|${raw.player_id ?? ''}|${raw.identity ?? ''}`
      let track = byKey.get(key)
      if (!track) { track = { ...raw, key, t: [], x: [], y: [], w: [], h: [], conf: [], flags: [], maxStep: 0 }; byKey.set(key, track) }
      const last = track.t.at(-1) ?? -Infinity
      raw.t.forEach((time, i) => { if (time > last) for (const c of COLUMNS) track[c].push(raw[c][i]) })
    }
  }
  for (const track of byKey.values()) track.maxStep = Math.max(0.12, medianStep(track.t) * 2.5)
  const gaps = new Map(sorted.flatMap((w) => w.gaps).map((g) => [`${g.player_id}|${g.t_start}`, g]))
  return { tracks: [...byKey.values()], gaps: [...gaps.values()], spans: sorted.map((w) => ({ start: w.t_from, end: w.t_to })) }
}

/** Índice de la última muestra con t <= pedido. -1 si no hay. */
function indexAt(t: number[], at: number): number {
  let lo = 0, hi = t.length
  while (lo < hi) { const mid = (lo + hi) >> 1; if (t[mid] <= at + 1e-4) lo = mid + 1; else hi = mid }
  return lo - 1
}

export function sampleAt(track: LayerTrack, at: number): Sample | null {
  const i = indexAt(track.t, at)
  if (i < 0) return null
  const pick = (k: number, f: number): Sample => {
    const mix = (c: number[]) => (f ? c[i] + (c[k] - c[i]) * f : c[i])
    const flags = track.flags[f > 0.5 ? k : i]
    return { x: mix(track.x), y: mix(track.y), w: mix(track.w), h: mix(track.h), conf: track.conf[i], index: i, interpolated: !!(flags & FLAG.interpolated), lowQuality: !!(flags & FLAG.lowQuality) }
  }
  const age = at - track.t[i]
  if (age <= 1e-4) return pick(i, 0)
  if (i + 1 < track.t.length) {
    const step = track.t[i + 1] - track.t[i]
    return step <= track.maxStep ? pick(i + 1, age / step) : null
  }
  // Última muestra de la pista: aguanta menos de un paso de muestreo, no más.
  return age < track.maxStep / 2.5 ? pick(i, 0) : null
}

export type FollowState =
  | { kind: 'visible'; track: LayerTrack; box: Sample }
  | { kind: 'gap'; gap: Gap }
  | { kind: 'absent' }                       // hay datos cargados, pero nada de este jugador
  | { kind: 'loading' }

/** Estado del jugador seguido. Si dos pistas lo reclaman a la vez, manda la confirmada. */
export function followAt(data: LayerData, playerId: Id, at: number): FollowState {
  let proposed: FollowState | null = null
  for (const track of data.tracks) {
    if (track.player_id !== playerId || !track.identity) continue
    const box = sampleAt(track, at)
    if (!box) continue
    if (track.identity === 'confirmed') return { kind: 'visible', track, box }
    proposed ??= { kind: 'visible', track, box }
  }
  if (proposed) return proposed
  const gap = data.gaps.find((g) => g.player_id === playerId && g.t_start <= at && at < g.t_end)
  if (gap) return { kind: 'gap', gap }
  return data.spans.some((s) => s.start <= at && at < s.end) ? { kind: 'absent' } : { kind: 'loading' }
}

/** Recorrido reciente en la imagen, partido donde hay huecos. */
export function trailOf(track: LayerTrack, at: number, seconds: number): { x: number; y: number }[][] {
  const lines: { x: number; y: number }[][] = []
  const end = indexAt(track.t, at)
  let line: { x: number; y: number }[] = []
  for (let i = Math.max(0, indexAt(track.t, at - seconds)); i <= end; i++) {
    if (line.length && track.t[i] - track.t[i - 1] > track.maxStep) { lines.push(line); line = [] }
    line.push({ x: track.x[i] + track.w[i] / 2, y: track.y[i] + track.h[i] })
  }
  if (line.length) lines.push(line)
  return lines
}

/** Desplazamiento en la imagen en un segundo, medido alrededor del instante. null si no hay muestras a ambos lados. */
export function velocityAt(track: LayerTrack, at: number, half = 0.25): { dx: number; dy: number } | null {
  const a = sampleAt(track, at - half), b = sampleAt(track, at + half)
  if (!a || !b) return null
  return { dx: (b.x + b.w / 2 - a.x - a.w / 2) / (2 * half), dy: (b.y + b.h - a.y - a.h) / (2 * half) }
}

/** Jugador bajo el puntero, con algo de margen: en grada miden pocos píxeles. Gana el de caja más pequeña. */
export function trackUnder(data: LayerData, at: number, x: number, y: number, pad = 0.008): LayerTrack | null {
  let best: { track: LayerTrack; area: number } | null = null
  for (const track of data.tracks) {
    if (track.cls === 'ball') continue
    const b = sampleAt(track, at)
    if (!b || x < b.x - pad || x > b.x + b.w + pad || y < b.y - pad || y > b.y + b.h + pad) continue
    if (!best || b.w * b.h < best.area) best = { track, area: b.w * b.h }
  }
  return best?.track ?? null
}
