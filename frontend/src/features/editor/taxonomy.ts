import { useMemo } from 'react'
import { useTaxonomies } from '@/api/queries'
import type { AttrDef, EventTypeDef, Id, Taxonomy, TaxonomyDef } from '@/api/types'

const uniqueBy = <X extends { id: string }>(items: X[]) => [...new Map(items.toReversed().map((x) => [x.id, x])).values()].toReversed()

/** Junta la taxonomía base con las propias del proyecto. A igual id manda la primera: la base. */
export function mergeTaxonomies(list: Taxonomy[]): TaxonomyDef | null {
  const defs = list.filter((x) => !x.archived).map((x) => x.definition)
  if (!defs.length) return null
  return {
    ...defs[0],
    families: uniqueBy(defs.flatMap((d) => d.families)), types: uniqueBy(defs.flatMap((d) => d.types)), presets: uniqueBy(defs.flatMap((d) => d.presets)),
    attributes: Object.assign({}, ...defs.map((d) => d.attributes).toReversed()) as Record<string, AttrDef>,
    outcomes: Object.assign({}, ...defs.map((d) => d.outcomes).toReversed()) as Record<string, string>,
  }
}

export function useTaxonomy(projectId: Id | undefined) {
  const q = useTaxonomies(projectId)
  const taxonomy = useMemo(() => (q.data ? mergeTaxonomies(q.data) : null), [q.data])
  return { ...q, taxonomy }
}

export const typeOf = (tax: TaxonomyDef | null, id: string): EventTypeDef | null => tax?.types.find((x) => x.id === id) ?? null
export const outcomeLabel = (tax: TaxonomyDef | null, id: string | null): string | null => (id === null ? null : tax?.outcomes[id] ?? id)
