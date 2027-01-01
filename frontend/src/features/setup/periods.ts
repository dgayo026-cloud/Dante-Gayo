/** Reglas para marcar partes, separadas de la pantalla para poder probarlas con números. */
import type { FormatDef, Id, Match, MatchDetail, Period, Segment, VideoAsset } from '@/api/types'
import { isAnchored, isMontage } from '@/features/player/matchClock'
import { t } from '@/i18n'
import { isLive } from './clock'

/** Fila de la lista de partes: puede no existir todavía en el servidor (se crea al marcar su inicio). */
export interface PeriodSlot { key: string; period: Period | null; kind: string; name: string; nominal_s: number | null; clock_start_s: number; ord: number }

const slotOf = (p: Period): PeriodSlot => ({ key: p.id, period: p, kind: p.kind, name: p.name, nominal_s: p.nominal_s, clock_start_s: p.clock_start_s, ord: p.ord })
const virtual = ([kind, name, nominal_s, clock_start_s]: FormatDef['periods'][number], ord: number): PeriodSlot => ({ key: `nueva-${kind}`, period: null, kind, name, nominal_s, clock_start_s, ord })

/** Las partes guardadas o, si se han quitado todas, las habituales del formato listas para marcar. */
export function periodSlots(match: Pick<MatchDetail, 'periods'>, format: FormatDef | undefined): PeriodSlot[] {
  const own = [...match.periods].sort((a, b) => a.ord - b.ord).map(slotOf)
  return own.length || !format ? own : format.periods.map((p, i) => virtual(p, i + 1))
}

/** Qué se puede añadir: las partes del formato que falten, su prórroga y siempre una parte libre. */
export function addablePeriods(slots: PeriodSlot[], format: FormatDef | undefined): PeriodSlot[] {
  const ord = Math.max(0, ...slots.map((s) => s.ord)) + 1
  const missing = [...(format?.periods ?? []), ...(format?.extra ?? [])].filter(([kind]) => kind !== 'BLOCK' && !slots.some((s) => s.kind === kind)).map((p, i) => virtual(p, ord + i))
  const n = slots.length + 1
  const start = slots.reduce((m, s) => Math.max(m, s.clock_start_s + (s.nominal_s ?? 0)), 0)
  return [...missing, { key: 'nueva-BLOCK', period: null, kind: 'BLOCK', name: t(format?.id === 'custom' ? 'biblioteca.parte_bloque' : 'biblioteca.parte_n', { n }), nominal_s: null, clock_start_s: start, ord }]
}

const clockStart = (s: Pick<Segment, 'period_start_s'>) => s.period_start_s ?? 0
const clockEnd = (s: Pick<Segment, 'period_start_s' | 't_start' | 't_end'>) => clockStart(s) + s.t_end - s.t_start

/** Tramos de una parte en el orden en que se jugaron. Por reloj y no por `t_start`: cada archivo cuenta su tiempo desde cero. */
export const playOf = (segments: Segment[], periodId: Id | undefined) =>
  segments.filter((s) => s.kind === 'play' && s.period_id === periodId && isLive(s)).sort((a, b) => clockStart(a) - clockStart(b) || a.t_start - b.t_start)
/** El tramo que llega más lejos en el reloj de la parte: de él sigue el que se añada. */
export const latestOf = (own: Segment[]) => own.reduce<Segment | undefined>((last, s) => (last && clockEnd(last) >= clockEnd(s) ? last : s), undefined)

export const usableEnd = (a: VideoAsset) => a.usable_until_s ?? a.duration_s ?? Infinity

/** Final provisional al marcar un inicio: la duración reglamentaria, sin pasarse del vídeo ni pisar la parte siguiente. */
export function provisionalEnd(start: number, nominal: number | null, periodStart: number, asset: VideoAsset, segments: Segment[]): number {
  const next = segments.filter((s) => s.asset_id === asset.id && s.kind === 'play' && s.t_start > start + 1).map((s) => s.t_start)
  const end = Math.min(nominal && nominal > periodStart ? start + nominal - periodStart : Infinity, usableEnd(asset), ...next)
  return Number.isFinite(end) && end > start ? end : start + 1
}

/** Cómo quedan los bordes de un tramo al fijar uno en `time`. null si el final quedaría antes del inicio. */
export function moveEdge(seg: Pick<Segment, 't_start' | 't_end'>, edge: 'start' | 'end', time: number, limit: number): { t_start: number; t_end: number } | null {
  if (edge === 'end') return time > seg.t_start + 0.01 ? { t_start: seg.t_start, t_end: Math.min(time, limit) } : null
  if (time < seg.t_end - 0.01) return { t_start: time, t_end: seg.t_end }
  const end = Math.min(time + seg.t_end - seg.t_start, limit)          // el inicio pasa del final: se mueve el tramo entero
  return end > time ? { t_start: time, t_end: end } : null
}

/** El final sigue siendo el que puso la aplicación, no un pitido marcado. */
export function isProvisional(seg: Segment, nominal: number | null, asset: VideoAsset | undefined): 'nominal' | 'video' | null {
  if (nominal && Math.abs(seg.t_end - seg.t_start + (seg.period_start_s ?? 0) - nominal) < 0.02) return 'nominal'
  return asset && Math.abs(seg.t_end - usableEnd(asset)) < 0.05 ? 'video' : null
}

/** Fijar un borde. Si se corrige el inicio y el final lo puso la aplicación por la duración de la parte, el final va detrás: no se había marcado. */
export function setEdge(seg: Segment, edge: 'start' | 'end', time: number, nominal: number | null, asset: VideoAsset | undefined, segments: Segment[]): { t_start: number; t_end: number } | null {
  const limit = asset ? usableEnd(asset) : Infinity
  if (edge === 'end' || !asset || time >= limit || isProvisional(seg, nominal, asset) !== 'nominal') return moveEdge(seg, edge, time, limit)
  return { t_start: time, t_end: provisionalEnd(time, nominal, seg.period_start_s ?? 0, asset, segments.filter((s) => s.id !== seg.id)) }
}

/** Al añadir otro tramo de una parte, el reloj sigue donde iba si no se perdió juego entre medias. */
export function continuedClock(previous: Segment | undefined, assetId: Id, start: number): number {
  if (!previous) return 0
  const from = previous.period_start_s ?? 0
  return previous.asset_id === assetId && start > previous.t_start ? from + start - previous.t_start : from + previous.t_end - previous.t_start
}

export type ClockEdit = Pick<Segment, 'id' | 't_start' | 't_end' | 'period_start_s'>
/**
 * Ediciones para guardar un tramo cambiado y los que seguían su reloj. Van juntas: a medias, el reloj iría hacia atrás.
 * Un tramo sigue a otro si su reloj es justo el que le tocaría detrás de él: el que lleva un minuto escrito a mano no coincide y no se toca.
 */
export function withFollowers(own: Segment[], id: Id, patch: Partial<Omit<ClockEdit, 'id'>>, nominal: number | null, assets: VideoAsset[]): ClockEdit[] {
  const seen = new Set([id]), out: ClockEdit[] = []
  const move = (before: Segment, after: Segment) => {
    out.push({ id: before.id, t_start: after.t_start, t_end: after.t_end, period_start_s: after.period_start_s })
    for (const next of own) {
      if (seen.has(next.id) || !isAnchored(before, assets) || !isAnchored(next, assets) || Math.abs(clockStart(next) - continuedClock(before, next.asset_id, next.t_start)) > 0.1) continue
      seen.add(next.id)
      const period_start_s = Math.max(0, continuedClock(after, next.asset_id, next.t_start)), asset = assets.find((a) => a.id === next.asset_id)
      if (Math.abs(period_start_s - clockStart(next)) < 0.001) continue
      // El final que puso la aplicación depende del reloj con el que se empieza.
      const ends = asset && isProvisional(next, nominal, asset) === 'nominal' ? provisionalEnd(next.t_start, nominal, period_start_s, asset, own.filter((s) => s.id !== next.id)) : next.t_end
      move(next, { ...next, period_start_s, t_end: ends })
    }
  }
  const first = own.find((s) => s.id === id)
  if (!first) return []
  move(first, { ...first, ...patch })
  return out
}

/** Dos archivos sin sincronizar que dicen contener el mismo minuto de la parte. Con dos cámaras sincronizadas, o con un resumen y el partido entero, es lo normal. */
export function clockClash(all: Segment[], assets: VideoAsset[]): [Segment, Segment] | null {
  const own = all.filter((s) => !isMontage(assets.find((a) => a.id === s.asset_id)))
  const root = (id: Id) => { const a = assets.find((x) => x.id === id); return a?.sync_ref_asset_id && a.sync_offset_s !== null ? a.sync_ref_asset_id : id }
  for (const [i, a] of own.entries()) {
    const b = own.slice(i + 1).find((x) => root(x.asset_id) !== root(a.asset_id) && Math.min(clockEnd(a), clockEnd(x)) - Math.max(clockStart(a), clockStart(x)) > 1)
    if (b) return [a, b]
  }
  return null
}

// ── Sentido de ataque ──
export type Side = 'left' | 'right'
export const opposite = (s: Side): Side => (s === 'left' ? 'right' : 'left')
const PARTNER: Record<string, string> = { H1: 'H2', H2: 'H1', ET1: 'ET2', ET2: 'ET1' }

/** En el campo se guarda hacia dónde ataca el local; en pantalla se pregunta por el equipo propio. */
export const ownAttacks = (homeAttacks: Side | null, ownSide: Match['own_side']): Side | null => (homeAttacks && ownSide === 'away' ? opposite(homeAttacks) : homeAttacks)
export const homeAttacks = (own: Side, ownSide: Match['own_side']): Side => (ownSide === 'away' ? opposite(own) : own)

/** Sentido que toca por el cambio de campo, para proponerlo. Entre el tiempo reglamentario y la prórroga hay sorteo: no se propone nada. */
export function proposedSide(period: Pick<Period, 'kind' | 'home_attacks'>, periods: Pick<Period, 'kind' | 'home_attacks'>[]): Side | null {
  if (period.home_attacks) return null
  const partner = periods.find((p) => p.kind === PARTNER[period.kind])
  return partner?.home_attacks ? opposite(partner.home_attacks) : null
}
