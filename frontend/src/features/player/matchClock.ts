/**
 * Reloj de partido del instante que se está viendo. Es la misma regla que `clocks.Timeline.locate` del
 * servidor: aquí hace falta porque el reloj grande cambia con cada fotograma y no se puede pedir por red.
 * Los eventos guardados no pasan por aquí: usan `event.clock`, que ya viene calculado.
 */
import type { Id, MatchDetail, Period, Segment, VideoAsset } from '@/api/types'
import { t as text } from '@/i18n'

export type ClockMatch = Pick<MatchDetail, 'periods' | 'segments' | 'assets' | 'clock_convention'>
export interface ClockAt { label: string | null; period: Period | null; period_s: number | null; blocked: Segment | null }

const EPS = 1e-3
const NOT_OBSERVED = new Set(['break', 'replay', 'closeup', 'no_field', 'excluded'])

export function mmss(seconds: number): string {
  const s = Math.floor(Math.abs(seconds) + 1e-6)
  return `${seconds < 0 ? '-' : ''}${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`
}

const synced = (a: VideoAsset | undefined): a is VideoAsset & { sync_ref_asset_id: Id; sync_offset_s: number } =>
  !!a?.sync_ref_asset_id && a.sync_offset_s !== null

/** Lleva un instante de un vídeo a otro de la misma jugada. null si no están sincronizados. */
export function mapTime(assets: VideoAsset[], from: Id | null, to: Id, t: number): number | null {
  if (from === to) return t
  const a = assets.find((x) => x.id === from), b = assets.find((x) => x.id === to)
  if (!a || !b) return null
  const [ref, tRef] = synced(a) ? [a.sync_ref_asset_id, t * (1 + a.sync_drift) + a.sync_offset_s] : [a.id, t]
  if (ref === b.id) return tRef
  return synced(b) && b.sync_ref_asset_id === ref ? (tRef - b.sync_offset_s) / (1 + b.sync_drift) : null
}

/** Un tramo llevado a otro vídeo y recortado a lo que ese grabó. null si no están sincronizados o si en ese momento no grababa. */
export function mapRange(assets: VideoAsset[], from: Id | null, to: Id, r: { start: number; end: number }): { start: number; end: number } | null {
  const a = mapTime(assets, from, to, r.start), b = mapTime(assets, from, to, r.end)
  if (a === null || b === null) return null
  const start = Math.max(0, a), end = Math.min(assets.find((x) => x.id === to)?.duration_s ?? b, b)
  return end > start ? { start, end } : null
}

/** Un vídeo con cortes no avanza como el partido: solo hay minuto en los tramos en los que alguien ha dicho cuál es. */
export const isMontage = (a: Pick<VideoAsset, 'material'> | null | undefined) => a?.material === 'speedrun' || a?.material === 'clips'
export const isAnchored = (s: Segment, assets: Pick<VideoAsset, 'id' | 'material'>[]) => s.period_start_s !== null || !isMontage(assets.find((a) => a.id === s.asset_id))

const live = (s: Segment) => s.review_status === 'confirmed' || s.review_status === 'corrected'

function playAt(match: ClockMatch, assetId: Id, t: number): Segment | null {
  let hit: Segment | null = null
  for (const s of match.segments) {
    if (s.kind !== 'play' || !live(s) || s.asset_id !== assetId || !match.periods.some((p) => p.id === s.period_id)) continue
    if (s.t_start - EPS <= t && t <= s.t_end + EPS && (!hit || s.t_start > hit.t_start)) hit = s
  }
  return hit
}

export function clockAt(match: ClockMatch, assetId: Id, t: number): ClockAt {
  const blocked = match.segments.find((s) => live(s) && s.asset_id === assetId && NOT_OBSERVED.has(s.kind) && s.t_start <= t && t < s.t_end) ?? null
  let seg = playAt(match, assetId, t), local = t
  if (!seg) {
    const a = match.assets.find((x) => x.id === assetId)
    const ref = synced(a) ? mapTime(match.assets, assetId, a.sync_ref_asset_id, t) : null
    if (synced(a) && ref !== null) { seg = playAt(match, a.sync_ref_asset_id, ref); local = ref }
  }
  const period = seg && match.periods.find((p) => p.id === seg.period_id)
  if (!seg || !period) return { label: null, period: null, period_s: null, blocked }
  if (!isAnchored(seg, match.assets)) return { label: null, period, period_s: null, blocked }
  const period_s = (seg.period_start_s ?? 0) + local - seg.t_start
  const continuous = match.clock_convention === 'continuous'
  const base = continuous ? period.clock_start_s : 0
  const nominal = period.nominal_s
  const label = nominal && period_s >= nominal + EPS ? `${Math.floor((base + nominal) / 60)}+${mmss(period_s - nominal)}` : mmss(base + period_s)
  return { label: continuous ? label : `${period.name} ${label}`, period, period_s, blocked }
}

/** Texto para mostrar siempre: reloj de partido si lo hay; si no, tiempo de vídeo dicho como tal. */
export const labelAt = (match: ClockMatch, assetId: Id, t: number): string => clockAt(match, assetId, t).label ?? text('editor.reloj_video', { t: mmss(t) })

/** Orden de partido: por parte y reloj de la parte. Lo que cae fuera de las partes va detrás, por vídeo y tiempo. */
export function byMatchOrder<X extends { clock: { period_id: Id | null; period_s: number | null }; asset_id: Id | null }>(match: Pick<ClockMatch, 'periods' | 'assets'>, at: (x: X) => number) {
  const period = (x: X) => { const i = match.periods.findIndex((p) => p.id === x.clock.period_id); return i < 0 ? Infinity : i }
  const asset = (x: X) => match.assets.findIndex((a) => a.id === x.asset_id)
  return (a: X, b: X) => {
    const p = period(a), q = period(b)
    if (p !== q) return p - q
    return p === Infinity ? asset(a) - asset(b) || at(a) - at(b) : (a.clock.period_s ?? 0) - (b.clock.period_s ?? 0) || at(a) - at(b)
  }
}
