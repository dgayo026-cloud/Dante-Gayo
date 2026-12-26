/** Columnas de la comparación. Viven en la dirección, para poder compartirla o volver a ella. */
import type { Id, MetricQuery } from '@/api/types'
import { parseSubject, subjectValue, type Subject } from './filters'

export interface Column { subject: Subject; match: Id | null; period: Id | null }
export const MAX_COLUMNS = 8

export const columnParam = (c: Column) => [subjectValue(c.subject), c.match ?? '', c.period ?? ''].join('~')
export function parseColumn(text: string): Column | null {
  const [who, match, period] = text.split('~'), subject = parseSubject(who)
  return subject && subject.kind !== 'all' ? { subject, match: match || null, period: (match && period) || null } : null
}
/** Sin partido elegido son todos los de ese jugador o equipo. */
export function columnQuery(c: Column, all: Id[]): MetricQuery {
  return { match_ids: c.match ? [c.match] : all, ...(c.subject.kind === 'player' ? { player_id: c.subject.id } : c.subject.kind === 'team' ? { team_id: c.subject.id } : {}), ...(c.period ? { period_ids: [c.period] } : {}) }
}
