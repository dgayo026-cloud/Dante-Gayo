/** Cálculo de la cronología: qué se ve, dónde cae cada cosa y qué hay bajo el puntero. Sin dibujo. */
import type { Id, MatchEvent, ReviewStatus, TaxonomyDef } from '@/api/types'

/** Ventana visible en segundos de vídeo. */
export interface View { start: number; span: number }
export const MIN_SPAN = 4

export function clampView(v: View, duration: number): View {
  const span = Math.min(Math.max(v.span, Math.min(MIN_SPAN, duration)), duration)
  return { span, start: Math.min(Math.max(0, v.start), duration - span) }
}
/** Zoom que deja quieto el instante `anchor`. factor > 1 acerca. */
export function zoomAt(v: View, factor: number, anchor: number, duration: number): View {
  const span = Math.min(Math.max(v.span / factor, Math.min(MIN_SPAN, duration)), duration)
  return clampView({ span, start: anchor - ((anchor - v.start) / v.span) * span }, duration)
}
export const xOf = (v: View, width: number, t: number) => ((t - v.start) / v.span) * width
export const tOf = (v: View, width: number, x: number) => v.start + (x / width) * v.span

/** Mantiene el cursor a la vista: cuando se sale, la ventana salta una página, sin arrastre continuo. */
export function follow(v: View, t: number, duration: number): View {
  if (t >= v.start && t <= v.start + v.span * 0.95) return v
  return clampView({ span: v.span, start: t - v.span * 0.1 }, duration)
}

const STEPS = [1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 900, 1800]
export const tickStep = (v: View, width: number, minPx = 76) => STEPS.find((s) => (s / v.span) * width >= minPx) ?? 3600

export interface TimelineEvent {
  id: Id; family: string; t: number; tEnd: number | null; clipStart: number; clipEnd: number
  status: ReviewStatus; mine: boolean; label: string; clock: string
}
export interface TimelineRow { family: string; label: string; events: TimelineEvent[] }

/**
 * Una fila por familia presente, en el orden de la taxonomía. `place` lleva el evento al vídeo que
 * se está viendo (segunda cámara); null si allí no existe.
 */
export function eventRows(events: MatchEvent[], tax: TaxonomyDef | null, playerId: Id | null, place: (e: MatchEvent, t: number) => number | null): TimelineRow[] {
  const rows = new Map<string, TimelineEvent[]>()
  for (const e of events) {
    const t = place(e, e.t)
    if (t === null || e.review_status === 'rejected') continue
    const shift = t - e.t
    const item: TimelineEvent = {
      id: e.id, family: e.family, t, tEnd: e.t_end === null ? null : e.t_end + shift, clipStart: e.clip.t_start + shift, clipEnd: e.clip.t_end + shift,
      status: e.review_status, mine: playerId !== null && (e.player_id === playerId || e.participants.some((p) => p.player_id === playerId)),
      label: [e.type_label, e.player_name].filter(Boolean).join(' · '), clock: e.clock.label,
    }
    const row = rows.get(e.family)
    if (row) row.push(item); else rows.set(e.family, [item])
  }
  const order = [...(tax?.families ?? []).map((f) => f.id), ...rows.keys()]
  return [...new Set(order)].filter((f) => rows.has(f)).map((family) => ({
    family, label: tax?.families.find((f) => f.id === family)?.label ?? family, events: rows.get(family)!.sort((a, b) => a.t - b.t),
  }))
}

/** Primer índice con t >= pedido, en una lista ordenada. */
export function lowerBound(events: { t: number }[], t: number): number {
  let lo = 0, hi = events.length
  while (lo < hi) { const mid = (lo + hi) >> 1; if (events[mid].t < t) lo = mid + 1; else hi = mid }
  return lo
}
/** Eventos de una fila que caen a la vista. Los episodios pueden empezar antes: se mira hasta `maxLength` atrás. */
export function visibleEvents(events: TimelineEvent[], v: View, maxLength = 120): TimelineEvent[] {
  const out: TimelineEvent[] = []
  for (let i = lowerBound(events, v.start - maxLength); i < events.length && events[i].t <= v.start + v.span; i++)
    if ((events[i].tEnd ?? events[i].t) >= v.start) out.push(events[i])
  return out
}
/** Evento más cercano al puntero dentro de un margen en píxeles. */
export function hitEvent(events: TimelineEvent[], v: View, width: number, x: number, tolerance = 8): TimelineEvent | null {
  let best: TimelineEvent | null = null, dist = tolerance
  for (const e of visibleEvents(events, v)) {
    const a = xOf(v, width, e.t), b = xOf(v, width, e.tEnd ?? e.t)
    const d = x < a ? a - x : x > b ? x - b : 0
    if (d < dist) { best = e; dist = d }
  }
  return best
}

/** Evento anterior o siguiente respecto a un instante, con margen para no quedarse en el mismo. */
export function neighbour<E extends { t: number; id: Id }>(sorted: E[], t: number, dir: 1 | -1, currentId?: Id | null): E | null {
  const at = currentId ? sorted.findIndex((e) => e.id === currentId) : -1
  if (at >= 0 && Math.abs(sorted[at].t - t) < 0.25) return sorted[at + dir] ?? null
  if (dir === 1) return sorted.find((e) => e.t > t + 0.05) ?? null
  return sorted.findLast((e) => e.t < t - 0.05) ?? null
}
