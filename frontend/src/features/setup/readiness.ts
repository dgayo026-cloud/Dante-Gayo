/** Qué se puede hacer ya con un partido y qué quedará como «no disponible», con el motivo y el paso que lo arregla. */
import type { Calibration, MatchDetail } from '@/api/types'
import { t } from '@/i18n'
import { isAnchored } from '@/features/player/matchClock'
import type { Step } from './context'
import { isLive } from './clock'

export interface Capability { id: string; state: 'ready' | 'partial' | 'missing'; label: string; reason: string; step: Step | null }

export function readiness(m: MatchDetail, extra: { calibrations: Calibration[]; reliable_s: number; tracked: boolean }): Capability[] {
  const video = m.assets.some((a) => a.play_url)
  const play = m.segments.filter((s) => s.kind === 'play' && s.period_id && isLive(s))
  const timed = play.filter((s) => isAnchored(s, m.assets)).length      // en un vídeo con cortes, un tramo sin anclar no da minuto
  const parts = new Set(play.map((s) => s.period_id))
  const undirected = m.periods.filter((p) => parts.has(p.id) && !p.home_attacks).length
  const ownTeam = m.own_side === 'home' ? m.home_team_id : m.own_side === 'away' ? m.away_team_id : null
  const usable = extra.calibrations.filter((c) => c.status === 'valid' || c.status === 'low_quality')
  const good = usable.some((c) => c.status === 'valid')
  const measured = m.field_source !== 'default' && m.field_length_m !== null && m.field_width_m !== null
  const followed = extra.reliable_s > 0

  const item = (id: Parameters<typeof cap>[0], state: Capability['state'], reason: string, step: Step): Capability => ({ ...cap(id), state, reason: state === 'ready' ? '' : reason, step: state === 'ready' ? null : step })
  return [
    item('etiquetar', video ? 'ready' : 'missing', t('biblioteca.falta_video'), 'partes'),
    item('reloj', !timed ? 'missing' : timed < play.length ? 'partial' : 'ready', t(play.length ? 'preparar.falta_ancla' : 'biblioteca.falta_partes'), 'partes'),
    item('individual', m.main_player_id ? 'ready' : 'missing', t('biblioteca.falta_jugador'), 'jugador'),
    item('sentido', !play.length || !ownTeam || undirected === parts.size ? 'missing' : undirected ? 'partial' : 'ready',
      !play.length ? t('biblioteca.falta_partes') : !ownTeam ? t('biblioteca.falta_equipo') : undirected === parts.size ? t('biblioteca.falta_sentido') : t('biblioteca.falta_sentido_alguna', { n: undirected }), !play.length ? 'partes' : 'equipos'),
    item('equipo', m.home_team_id && m.away_team_id ? 'ready' : 'missing', t('biblioteca.falta_equipos'), 'equipos'),
    item('seguimiento', followed ? 'ready' : 'missing', t(extra.tracked ? 'biblioteca.falta_senalar' : 'biblioteca.falta_seguimiento'), 'jugador'),
    item('mapa', !usable.length || !followed ? 'missing' : good ? 'ready' : 'partial', !usable.length ? t('biblioteca.falta_campo') : !followed ? t('biblioteca.falta_seguimiento_campo') : t('biblioteca.falta_campo_bueno'), !usable.length || followed ? 'campo' : 'jugador'),
    item('fisico', good && followed && measured ? 'ready' : 'missing', !measured ? t('biblioteca.falta_medidas') : !good ? t('biblioteca.falta_campo') : t('biblioteca.falta_seguimiento_campo'), !measured || !good ? 'campo' : 'jugador'),
  ]
}
type CapId = 'etiquetar' | 'reloj' | 'individual' | 'sentido' | 'equipo' | 'seguimiento' | 'mapa' | 'fisico'
const cap = (id: CapId) => ({ id, label: t(`biblioteca.puedes_${id}`) })
