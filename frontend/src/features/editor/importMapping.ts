/** Cómo se lee un archivo de otro programa. Lo que propone el servidor se puede cambiar; a quién nombra cada fila lo dice siempre la persona. */
import type { Id, ImportInspection, ImportMapping } from '@/api/types'
import type { TextKey } from '@/i18n'

export const FIELDS = ['t', 't_end', 'minute', 'second', 'period', 'type', 'outcome', 'team', 'player', 'player_number', 'secondary_player', 'tags', 'notes', 'external_id'] as const
export type ImportField = (typeof FIELDS)[number]
/** De estas columnas salen los nombres y tipos que hay que casar: si cambian, el servidor los vuelve a leer. */
const NAMING: readonly (string | null)[] = ['type', 'team', 'player', 'player_number', 'secondary_player']
type MappedType = ImportMapping['types'][string]

/** Lo que ha elegido la persona. Equipos, jugadores y tipos solo están aquí si ha dicho algo de ellos. */
export interface Draft {
  provider: string; version: string; columns: Record<string, string | null>; clock: ImportMapping['clock']; offset: string
  teams: Record<string, Id | null>; players: Record<string, Id | null>; types: Record<string, MappedType>
}
export const draftOf = ({ suggestion: s }: ImportInspection): Draft =>
  ({ provider: s.provider, version: s.provider_version ?? '', columns: s.columns, clock: s.clock, offset: String(s.clock_offset_s ?? 0), teams: {}, players: {}, types: {} })

/** Cada dato sale de una sola columna, y el tiempo, o de una columna entera o de minuto y segundo. */
export function setColumn(columns: Draft['columns'], column: string, field: string | null): Draft['columns'] {
  const out: readonly string[] = field === 't' ? ['t', 'minute', 'second'] : field === 'minute' || field === 'second' ? [field, 't'] : field ? [field] : []
  return { ...Object.fromEntries(Object.entries(columns).map(([k, v]) => [k, v && out.includes(v) ? null : v])), [column]: field }
}
export const renames = (before: Draft['columns'], after: Draft['columns']) => Object.keys(after).some((c) => before[c] !== after[c] && (NAMING.includes(before[c]) || NAMING.includes(after[c])))

/** Segundos escritos con coma o con punto. null si no es un número. */
export function parseOffset(text: string): number | null {
  const s = text.trim().replace(',', '.').replace('−', '-')
  return s === '' ? 0 : /^[+-]?\d+(\.\d+)?$/.test(s) ? Number(s) : null
}

export const typeFor = (d: Draft, i: ImportInspection, value: string): MappedType => (value in d.types ? d.types[value] : i.suggestion.types[value] ?? null)

/** Lo que se manda. Un nombre del que no se ha dicho nada va sin asignar, aunque se llame igual que alguien. */
export function mappingOf(d: Draft, i: ImportInspection): ImportMapping {
  const chosen = <V>(values: string[], of: (v: string) => V) => Object.fromEntries(values.map((v) => [v, of(v)]))
  return {
    provider: d.provider.trim(), ...(d.version.trim() && { provider_version: d.version.trim() }), columns: d.columns, clock: d.clock, clock_offset_s: parseOffset(d.offset) ?? 0,
    teams: chosen(i.values.teams, (v) => d.teams[v] ?? null), players: chosen(i.values.players, (v) => d.players[v] ?? null), types: chosen(i.values.types, (v) => typeFor(d, i, v)),
  }
}

/** Qué falta por decir antes de poder comprobar el archivo. */
export function lacks(d: Draft, i: ImportInspection, periods: number): TextKey[] {
  const used = new Set(Object.values(d.columns)), out: TextKey[] = []
  if (!d.provider.trim()) out.push('editor.falta_proveedor')
  if (!used.has('t') && !used.has('minute')) out.push('editor.falta_tiempo')
  if (!used.has('type')) out.push('editor.falta_tipo')
  else if (i.values.types.length > 0 && i.values.types.every((v) => !typeFor(d, i, v))) out.push('editor.falta_tipos')
  if (d.clock === 'period' && !used.has('period') && periods !== 1) out.push('editor.falta_parte')
  if (parseOffset(d.offset) === null) out.push('editor.falta_desfase')
  return out
}
