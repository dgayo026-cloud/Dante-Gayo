/** Cómo se escribe cada cosa del calendario. */
import type { CompetitionKind, Fixture, FixtureStatus, LocalState } from '@/api/types'
import { fmtDate } from '@/features/library/format'
import { t } from '@/i18n'
import type { Tone } from '@/ui'

export const FIXTURE_TONE: Record<FixtureStatus, Tone> = { scheduled: 'idle', played: 'good', postponed: 'warn', canceled: 'bad', suspended: 'warn', unknown: 'idle' }
export const STATE_TONE: Record<LocalState, Tone> = { none: 'idle', preparing: 'busy', imported: 'info', analysing: 'busy', to_review: 'warn', reviewed: 'good' }
export const KINDS = ['league', 'cup', 'friendly'] as const satisfies readonly CompetitionKind[]

export const matchdayText = (n: number | null) => (n === null ? '' : t('calendario.jornada_corta', { n }))
export const whenText = (x: { date: string | null; time?: string | null }) => (x.date ? [fmtDate(x.date), x.time].filter(Boolean).join(' · ') : t('calendario.sin_fecha'))
/** Sin los dos números no hay marcador: no se inventa un 0. */
export const scoreText = (x: { home: number | null; away: number | null }) => (x.home === null || x.away === null ? null : `${x.home}–${x.away}`)
/** El nombre de un equipo con su club: «Juvenil A» a solas no dice de quién es. */
export function entryName(e: { name: string; club_name: string }): string {
  const words = (s: string): string[] => s.normalize('NFD').replace(/[\p{M}.'’·]/gu, '').toLowerCase().match(/[a-z0-9]{3,}/g) ?? [], own = words(e.name)
  return words(e.club_name).every((w) => own.includes(w)) ? e.name : `${e.club_name} ${e.name}`
}
/** La fecha que tenía antes del último cambio, si ha cambiado alguna vez. */
export function lastDate(f: Fixture): string | null {
  const before = f.history.toReversed().find((h) => h.changes.date)?.changes.date[0]
  return typeof before === 'string' ? fmtDate(before) : null
}
/** Un enlace solo se abre en el navegador, así que tiene que ser una dirección web. Vacío vale: es opcional. */
export const badLink = (link: string) => link.trim() !== '' && !/^https?:\/\/[^\s/]+\.[^\s/]+/i.test(link.trim())
/** Hoy, según el reloj de este equipo, en la forma de las fechas del calendario. */
export function today(now = new Date()): string {
  return [now.getFullYear(), String(now.getMonth() + 1).padStart(2, '0'), String(now.getDate()).padStart(2, '0')].join('-')
}
