/** Columnas de la comparación. Viven en la dirección, para poder compartirla o volver a ella. */
import type { CompareResult, Id, MatchDetail, MetricQuery } from '@/api/types'
import { ROLES } from '@/features/library/roles'
import { t, type TextKey } from '@/i18n'
import { parseSubject, PHASES, PRESSURES, SCORES, subjectValue, type Subject } from './filters'

/** Filtros de una columna: su nombre en la dirección y el campo de la consulta al que van. */
const FIELD = { rol: 'role', sede: 'venue', rival: 'rival_id', zona: 'zone', presion: 'pressure', fase: 'phase', marcador: 'score_state' } as const
export type ColumnFilter = keyof typeof FIELD
export const COLUMN_FILTERS = Object.keys(FIELD) as ColumnFilter[]
/** Sin partidos elegidos son todos los suyos. La parte solo tiene sentido con un único partido. */
export interface Column { subject: Subject; matches: Id[]; period: Id | null; filters: Partial<Record<ColumnFilter, string>> }
export const MAX_COLUMNS = 8

export const columnParam = (c: Column) => [subjectValue(c.subject), c.matches.join(','), c.period ?? '', ...COLUMN_FILTERS.flatMap((k) => (c.filters[k] ? `${k}=${c.filters[k]}` : []))].join('~')
export function parseColumn(text: string): Column | null {
  const [who, list = '', period, ...rest] = text.split('~'), subject = parseSubject(who), matches = list.split(',').filter(Boolean)
  if (!subject || subject.kind === 'all') return null
  const given = new Map(rest.map((x) => x.split('=') as [string, string]))
  return { subject, matches, period: (matches.length === 1 && period) || null, filters: Object.fromEntries(COLUMN_FILTERS.flatMap((k) => (given.get(k) ? [[k, given.get(k)!]] : []))) }
}
export function columnQuery(c: Column, all: Id[]): MetricQuery {
  return {
    match_ids: c.matches.length ? c.matches : all, ...(c.subject.kind === 'player' ? { player_id: c.subject.id } : c.subject.kind === 'team' ? { team_id: c.subject.id } : {}), ...(c.period ? { period_ids: [c.period] } : {}),
    ...Object.fromEntries(COLUMN_FILTERS.flatMap((k) => (c.filters[k] ? [[FIELD[k], c.filters[k]]] : []))),
  }
}

/** Qué comparar de entrada: las dos primeras partes grabadas del último partido; si no tiene dos, los dos últimos partidos. null si no hay con qué. */
export function proposal(subject: Subject, last: Pick<MatchDetail, 'id' | 'periods' | 'segments'>, played: Id[]): Column[] | null {
  const column = (match: Id, period: Id | null = null): Column => ({ subject, matches: [match], period, filters: {} })
  // Las partes existen desde que se crea el partido: hasta marcarlas en el vídeo no tienen nada que comparar.
  const recorded = last.periods.filter((p) => last.segments.some((s) => s.kind === 'play' && s.period_id === p.id))
  if (recorded.length > 1) return recorded.slice(0, 2).map((p) => column(last.id, p.id))
  const other = played.find((m) => m !== last.id)
  return other ? [column(last.id), column(other)] : null
}

type Named = { id: Id; name: string }
export const COLUMN_LABEL: Record<ColumnFilter, TextKey> = { rol: 'analisis.rol', sede: 'analisis.f_sede', rival: 'analisis.rival', zona: 'analisis.f_zona', presion: 'analisis.f_presion', fase: 'analisis.f_fase', marcador: 'analisis.f_marcador' }
export const COLUMN_ALL: Record<ColumnFilter, TextKey> = { rol: 'analisis.f_rol_todos', sede: 'analisis.f_sede_todas', rival: 'analisis.f_rival_todos', zona: 'analisis.f_zona_todas', presion: 'analisis.f_presion_toda', fase: 'analisis.f_fase_todas', marcador: 'analisis.f_marcador_todo' }
/** Lo que se puede elegir en cada filtro, con su nombre. */
export const filterOptions = (rivals: Named[], zones: { id: string; label: string }[]): Record<ColumnFilter, { id: string; label: string }[]> => ({
  rol: ROLES.map((r) => ({ id: r, label: t(`biblioteca.rol_${r}` as TextKey) })),
  sede: [{ id: 'home', label: t('analisis.en_casa') }, { id: 'away', label: t('analisis.fuera_de_casa') }],
  rival: rivals.map((x) => ({ id: x.id, label: x.name })), zona: zones.map(({ id, label }) => ({ id, label })),
  presion: PRESSURES.map((id) => ({ id, label: t(`analisis.presion_${id}`) })), fase: PHASES.map((id) => ({ id, label: t(`analisis.fase_${id}`) })), marcador: SCORES.map((id) => ({ id, label: t(`analisis.marcador_${id}`) })),
})

/**
 * Lo que ya no se puede elegir se suelta (al cambiar a un equipo que era el rival, o un rival borrado): seguiría filtrando sin que
 * se viera. Las zonas llegan del servidor: mientras no estén, se respetan.
 */
export const validFilters = (filters: Column['filters'], options: ReturnType<typeof filterOptions>): Column['filters'] =>
  Object.fromEntries(COLUMN_FILTERS.flatMap((k) => (filters[k] && ((k === 'zona' && !options[k].length) || options[k].some((o) => o.id === filters[k])) ? [[k, filters[k]]] : [])))

/** Una fila a cero o sin dato en todas las columnas no ayuda a comparar. No se borra: se enseña si se pide. */
export const isFlat = (row: Pick<CompareResult['rows'][number], 'cells'>): boolean => row.cells.every((m) => !m.value)
