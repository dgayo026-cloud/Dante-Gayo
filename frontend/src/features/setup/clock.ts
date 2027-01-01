/**
 * Reloj de partido calculado en la pantalla, para verlo moverse mientras se marca una parte.
 * Es el mismo cálculo que backend/entrelineas/clocks.py; lo que se guarda y se exporta sale siempre de allí.
 */
import type { Id, MatchDetail, Period, Segment, SegmentKind } from '@/api/types'
import { isAnchored } from '@/features/player/matchClock'
import { t } from '@/i18n'
import { fmtTime } from '@/lib/time'

const EPS = 1e-3
const COUNTED = ['confirmed', 'corrected']
export const isLive = (s: Segment) => COUNTED.includes(s.review_status)
type ClockMatch = Pick<MatchDetail, 'clock_convention' | 'periods' | 'segments' | 'assets'>

export interface LiveClock {
  /** "63:12", "45+02:10" o null si ahí no hay ninguna parte o, en un vídeo con cortes, no se sabe el minuto. */
  text: string | null
  period: Period | null
  /** Tramo que no cuenta en ese instante (descanso, repetición…). */
  blocked: Exclude<SegmentKind, 'play'> | null
}

/** Un reloj de partido no pasa a horas: el minuto 60 es «60:00». */
export const mmss = (s: number) => { const a = Math.floor(s + 1e-6); return `${String(Math.floor(a / 60)).padStart(2, '0')}:${String(a % 60).padStart(2, '0')}` }

export function clockText(period: Period, periodS: number, convention: MatchDetail['clock_convention']): string {
  const base = convention === 'continuous' ? period.clock_start_s : 0
  if (period.nominal_s && periodS >= period.nominal_s + EPS) return `${Math.floor((base + period.nominal_s) / 60)}+${mmss(periodS - period.nominal_s)}`
  return mmss(base + periodS)
}

export function clockAt(match: ClockMatch, assetId: Id, time: number): LiveClock {
  const segments = match.segments.filter(isLive).sort((a, b) => a.t_start - b.t_start)
  const at = (asset: Id, x: number) => segments.filter((s) => s.asset_id === asset && s.kind === 'play' && s.t_start - EPS <= x && x <= s.t_end + EPS).at(-1)
  let local = time
  let seg = at(assetId, time)
  const asset = match.assets.find((a) => a.id === assetId)
  if (!seg && asset?.sync_ref_asset_id && asset.sync_offset_s !== null) {      // segunda cámara: el reloj es el de la primera
    local = time * (1 + asset.sync_drift) + asset.sync_offset_s
    seg = at(asset.sync_ref_asset_id, local)
  }
  const other = segments.find((s) => s.asset_id === assetId && s.kind !== 'play' && s.t_start <= time && time < s.t_end)
  const blocked = (other?.kind ?? null) as LiveClock['blocked']
  const period = match.periods.find((p) => p.id === seg?.period_id) ?? null
  if (!seg || !period) return { text: null, period: null, blocked }
  if (!isAnchored(seg, match.assets)) return { text: null, period, blocked }
  return { text: clockText(period, (seg.period_start_s ?? 0) + local - seg.t_start, match.clock_convention), period, blocked }
}

/** Etiqueta para mostrar un instante: reloj de partido si lo hay; si no, tiempo de vídeo. */
export function clockLabel(match: ClockMatch, assetId: Id, time: number): string {
  const c = clockAt(match, assetId, time)
  if (!c.text || !c.period) return t('biblioteca.reloj_video', { t: fmtTime(time) })
  return match.clock_convention === 'continuous' ? c.text : `${c.period.name} ${c.text}`
}

/** "12" son minutos, "12:30" minutos y segundos. null si no se entiende. */
export function parseClock(text: string): number | null {
  const m = /^\s*(\d{1,3})(?::([0-5]?\d))?\s*$/.exec(text)
  return m ? Number(m[1]) * 60 + Number(m[2] ?? 0) : null
}
/** Minuto de partido que marca el reloj -> segundos desde el inicio de esa parte. null si cae antes de que empiece. */
export function clockToPeriod(period: Period, clockS: number, convention: MatchDetail['clock_convention']): number | null {
  const s = clockS - (convention === 'continuous' ? period.clock_start_s : 0)
  return s < 0 ? null : s
}
