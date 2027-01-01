/** Lo preparado hasta ahora, línea a línea. Lo que no consta se dice; no se rellena. */
import type { Inspection, MatchDetail } from '@/api/types'
import { colorName, shirtOf } from '@/features/library/ColorField'
import { fmtBytes, fmtDate } from '@/features/library/format'
import { isAnchored, isMontage } from '@/features/player/matchClock'
import { t } from '@/i18n'
import { fmtTime } from '@/lib/time'
import { clockText, isLive } from './clock'
import type { Step } from './context'
import { countText, teamRows } from './lineup'

export interface Line { id: 'encuentro' | 'archivos' | 'partes' | 'camisetas' | 'jugadores'; step: Step; label: string; text: string[]; done: 'yes' | 'part' | 'no' }

export function sheet(m: MatchDetail): Line[] {
  const names = { home: m.home_team_name || t('biblioteca.campo_home'), away: m.away_team_name || t('biblioteca.campo_away') }
  const teams = !!m.home_team_id && !!m.away_team_id
  const about = [m.competition, m.group_name, m.matchday !== null && t('preparar.jornada', { n: m.matchday }), fmtDate(m.date)].filter(Boolean).join(' · ')
  const line = (id: Line['id'], step: Step, done: Line['done'], ...text: (string | false | null)[]): Line => ({ id, step, label: t(`preparar.hoja_${id}`), text: text.filter((x): x is string => !!x), done })

  const files = m.assets.map((a) => [a.label || a.filename, a.duration_s !== null && fmtTime(a.duration_s), isMontage(a) && t('preparar.con_cortes'), !a.play_url && t('preparar.sin_preparar')].filter(Boolean).join(' · '))
  const play = m.segments.filter((s) => s.kind === 'play' && s.period_id && isLive(s))
  const parts = [...m.periods].sort((a, b) => a.ord - b.ord).map((p) => {
    const own = play.filter((s) => s.period_id === p.id).sort((a, b) => a.t_start - b.t_start)
    const where = own.map((s) => `${fmtTime(s.t_start)}–${fmtTime(s.t_end)}${!isAnchored(s, m.assets) ? ` (${t('preparar.sin_minuto')})` : s.period_start_s ? ` (${t('preparar.desde_el', { t: clockText(p, s.period_start_s, m.clock_convention) })})` : ''}`)
    return { marked: own.length > 0, timed: own.every((s) => isAnchored(s, m.assets)), text: `${p.name}: ${where.join(', ') || t('preparar.sin_marcar')}` }
  })
  const marked = parts.filter((p) => p.marked).length

  const shirt = (side: 'home' | 'away') => { const hex = shirtOf(m, side); return `${names[side]}: ${hex ? colorName(hex).toLowerCase() : t('preparar.sin_decir')}${hex && !m.kits[side]?.shirt ? ` (${t('preparar.la_habitual')})` : ''}` }
  const known = (['home', 'away'] as const).filter((s) => shirtOf(m, s)).length

  const people = ([['home', m.home_team_id], ['away', m.away_team_id]] as const).filter(([, id]) => id).map(([side, id]) => {
    const rows = teamRows(m, id)
    return rows.length ? `${names[side]}: ${countText(rows)}` : `${names[side]}: ${t('preparar.sin_poner')}`
  })
  const listed = [m.home_team_id, m.away_team_id].filter((id) => id && teamRows(m, id).length).length
  return [
    line('encuentro', 'equipos', teams ? 'yes' : 'no', teams ? `${names.home} – ${names.away}` : t('biblioteca.falta_equipos'), about),
    line('archivos', 'video', !files.length ? 'no' : m.assets.every((a) => a.play_url) ? 'yes' : 'part', ...(files.length ? files : [t('biblioteca.falta_video')])),
    line('partes', 'partes', !marked ? 'no' : marked < parts.length || parts.some((p) => !p.timed) ? 'part' : 'yes', ...(parts.length ? parts.map((p) => p.text) : [t('biblioteca.falta_partes')])),
    line('camisetas', 'equipos', !known ? 'no' : known < 2 ? 'part' : 'yes', shirt('home'), shirt('away')),
    line('jugadores', 'jugador', !m.main_player_id && !listed ? 'no' : m.main_player_id && listed ? 'yes' : 'part', m.main_player_id ? t('preparar.hoja_sigues', { nombre: m.main_player_name ?? '' }) : t('biblioteca.falta_jugador'), ...people),
  ]
}

/** Lo que ocupará lo que falta por preparar y lo que queda. `null` en un archivo que no se ha podido mirar: entonces no se da un total. */
export function spaceText(inspections: (Inspection | null)[]): { text: string; short: boolean } {
  const known = inspections.filter((x): x is Inspection => !!x)
  const free = known.length ? Math.min(...known.map((x) => x.free_bytes)) : null
  const sizes = inspections.map((x) => x?.derived_estimate_bytes ?? null)
  if (free === null) return { text: t('preparar.espacio_no_se_sabe'), short: false }
  if (sizes.some((x) => x === null)) return { text: t('preparar.espacio_libre', { libre: fmtBytes(free) }), short: false }
  const total = sizes.reduce<number>((s, x) => s + x!, 0)
  return { text: t('preparar.espacio', { copia: fmtBytes(total), libre: fmtBytes(free) }), short: total > free }
}
