/** Reglas de la alineación, separadas de la pantalla para probarlas con números. */
import type { Id, LineupEntry, MatchDetail, Participation, Period, VideoAsset } from '@/api/types'
import { isAnchored } from '@/features/player/matchClock'
import { t, tn } from '@/i18n'
import { clockText, isLive } from './clock'

export type Presence = '' | 'starter' | 'bench' | 'unused'
/** '' = no consta. No es lo mismo que «no jugó». */
export const presenceOf = (p: Pick<Participation, 'starter' | 'played'>): Presence => (p.played === false ? 'unused' : p.starter === null ? '' : p.starter ? 'starter' : 'bench')
export const presencePatch = (x: Presence, hasStints = false): Pick<Participation, 'starter' | 'played'> =>
  x === 'starter' ? { starter: true, played: true } : x === 'unused' ? { starter: false, played: false } : { starter: x === 'bench' ? false : null, played: hasStints ? true : null }

const ORDER: Record<Presence, number> = { starter: 0, bench: 1, '': 2, unused: 3 }
/** Los de un equipo: titulares, banquillo, sin decir y los que no jugaron; dentro, por dorsal. */
export const teamRows = (m: Pick<MatchDetail, 'participations'>, teamId: Id | null) => m.participations.filter((p) => p.team_id === teamId)
  .sort((a, b) => ORDER[presenceOf(a)] - ORDER[presenceOf(b)] || (a.number ?? 1000) - (b.number ?? 1000) || a.player_name.localeCompare(b.player_name))

/** Cuántos hay y cómo participaron. De quien no se ha dicho, se dice: no cuenta como cero titulares. */
export function countText(rows: Participation[]): string {
  const of = (x: Presence) => rows.filter((p) => presenceOf(p) === x).length
  const by = (['starter', 'bench', 'unused', ''] as const).map((x) => of(x) && t(`preparar.cuenta_${x || 'sin'}`, { n: of(x) }))
  return [tn('preparar.cuenta', rows.length), ...by].filter(Boolean).join(', ')
}

export const entryOf = (p: Participation): LineupEntry => ({ player_id: p.player_id, number: p.number, role: p.role, position_label: p.position_label, starter: p.starter, played: p.played })
export const wearing = (rows: Participation[], number: number | null, except?: Id) => (number === null ? undefined : rows.find((p) => p.number === number && p.id !== except))

/** Lo que ya hay más los que propone la otra alineación y no están en el partido. Quien propone un dorsal ya cogido entra sin él. */
export function mergeLineup(rows: Participation[], proposed: LineupEntry[], here: Set<Id>): LineupEntry[] {
  const out = rows.map(entryOf)
  for (const e of proposed) {
    if (!e.player_id || here.has(e.player_id)) continue
    const taken = e.number != null && out.some((x) => x.number === e.number)
    out.push({ player_id: e.player_id, number: taken ? null : e.number ?? null, role: e.role ?? null, position_label: e.position_label ?? '', starter: e.starter ?? null, played: e.played ?? null })
  }
  return out
}

/** «entra 60:00 · sale 75:30 · lleva el 14»: lo que se sale de jugar la parte entera con su dorsal. */
export function stintText(p: Participation, periods: Period[], convention: MatchDetail['clock_convention']): string {
  const say = (s: Participation['stints'][number]) => {
    const period = periods.find((x) => x.id === s.period_id)
    if (!period) return []
    const at = (x: number) => (convention === 'continuous' ? clockText(period, x, convention) : `${clockText(period, x, convention)} (${period.name})`)
    return [s.start_s > 0 && t('preparar.rato_entra', { t: at(s.start_s) }), s.end_s !== null && t('preparar.rato_sale', { t: at(s.end_s) }), s.number != null && s.number !== p.number && t('preparar.rato_dorsal', { n: s.number })]
  }
  return p.stints.flatMap(say).filter(Boolean).join(' · ')
}

/**
 * De cuándo a cuándo está alguien en este vídeo: del primer al último instante de sus ratos, o de lo marcado si salió de inicio y no consta que saliera.
 * null si no se sabe cuándo jugó, o si lo que jugó no está en este vídeo.
 */
export function playedRange(m: Pick<MatchDetail, 'segments' | 'assets'>, asset: Pick<VideoAsset, 'id'>, p: Pick<Participation, 'stints' | 'starter' | 'played'>): { t_start: number; t_end: number } | null {
  if (p.played === false || (!p.stints.length && !p.starter)) return null
  const spans = m.segments.filter((s) => s.asset_id === asset.id && s.kind === 'play' && isLive(s) && isAnchored(s, m.assets)).flatMap((s): [number, number][] => {
    if (!p.stints.length) return [[s.t_start, s.t_end]]
    const video = (clock: number) => s.t_start + clock - (s.period_start_s ?? 0)
    return p.stints.filter((x) => x.period_id === s.period_id).map((x): [number, number] => [Math.max(s.t_start, video(x.start_s)), x.end_s === null ? s.t_end : Math.min(s.t_end, video(x.end_s))]).filter(([a, b]) => b > a)
  })
  return spans.length ? { t_start: Math.min(...spans.map(([a]) => a)), t_end: Math.max(...spans.map(([, b]) => b)) } : null
}
