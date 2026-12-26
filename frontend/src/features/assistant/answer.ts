/** De la respuesta del servidor a chips que se pueden quitar. */
import type { AssistantAnswer, EventFilters, Statement, TaxonomyDef } from '@/api/types'

export interface Chip { label: string; value: string; keys: (keyof EventFilters)[]; attr?: string }

/** Cada fila de la interpretación y el filtro que la sostiene. Las que no son un filtro (la ventana, lo que no entendió) solo se leen. */
const KEYS: Record<string, (keyof EventFilters)[]> = {
  Qué: ['type'], Resultado: ['outcome'], Etiqueta: ['tag'], Jugador: ['player_id'], Equipo: ['team_id'], Parte: ['period_id'], Minutos: ['t_from', 't_to', 'asset_id'],
}

export function chipsOf(answer: Pick<AssistantAnswer, 'interpretation' | 'filters'>, tax: TaxonomyDef | null): Chip[] {
  const attrs = new Set((answer.filters.attr ?? []).map((a) => a.split(':')[0]))
  return answer.interpretation.map(({ label, value }) => {
    const attr = [...attrs].find((k) => tax?.attributes[k]?.label === label)
    return { label, value, attr, keys: attr ? ['attr'] : (KEYS[label] ?? []).filter((k) => answer.filters[k] !== undefined) }
  })
}

export function without(filters: EventFilters, chip: Chip): EventFilters {
  if (chip.attr) {
    const attr = filters.attr?.filter((a) => !a.startsWith(`${chip.attr}:`))
    return { ...filters, attr: attr?.length ? attr : undefined }
  }
  return Object.fromEntries(Object.entries(filters).filter(([k]) => !chip.keys.includes(k as keyof EventFilters)))
}
/** Dos frases que salen exactamente de lo mismo. */
export const sameRefs = (a: Statement, b: Statement | undefined): boolean => !!b && a.refs.length === b.refs.length && a.refs.every((r, i) => r.kind === b.refs[i].kind && r.id === b.refs[i].id)
/** ¿Sigue puesto este filtro? */
export const isOn = (filters: EventFilters, chip: Chip): boolean =>
  !chip.keys.length || (chip.attr ? !!filters.attr?.some((a) => a.startsWith(`${chip.attr}:`)) : chip.keys.some((k) => filters[k] !== undefined))
