/**
 * Edición de una plantilla de etiquetas. Lo nuevo lleva un id provisional ("~3") hasta guardar; entonces recibe
 * uno legible a partir del nombre, porque los ids salen en los CSV y JSON exportados. Lo que ya existía conserva
 * el suyo aunque cambie de nombre: así las jugadas etiquetadas siguen reconociéndose.
 */
import type { AttrDef, EventTypeDef, TaxonomyDef } from '@/api/types'
import { t } from '@/i18n'

let seq = 0
export const tempId = () => `~${++seq}`
const isTemp = (id: string) => id.startsWith('~')
export const slug = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '')

const splitLabels = (text: string) => [...new Set(text.split(',').map((x) => x.trim()).filter(Boolean))]
const unique = (wanted: string, taken: Set<string>) => {
  let id = wanted || 'x', n = 2
  while (taken.has(id)) id = `${wanted}_${n++}`
  taken.add(id)
  return id
}
/** Opciones escritas separadas por comas. Las que ya estaban conservan su id. */
export function optionsFrom(text: string, old: { id: string; label: string }[] = []): { id: string; label: string }[] {
  const taken = new Set(old.map((o) => o.id))
  return splitLabels(text).map((label) => old.find((o) => o.label === label) ?? { id: unique(slug(label), taken), label })
}
/** Resultados de un tipo, compartidos en toda la plantilla: "Bien" es el mismo en todos. */
export function withOutcomes(def: TaxonomyDef, typeId: string, text: string, known: Record<string, string> = {}): TaxonomyDef {
  const all = { ...known, ...def.outcomes }
  const list = optionsFrom(text, Object.entries(all).map(([id, label]) => ({ id, label })))
  return {
    ...def, outcomes: { ...def.outcomes, ...Object.fromEntries(list.map((o) => [o.id, o.label])) },
    types: def.types.map((x) => (x.id === typeId ? { ...x, outcomes: list.map((o) => o.id) } : x)),
  }
}

export function newTaxonomy(): TaxonomyDef {
  const family = tempId()
  const outcomes = { good: t('biblioteca.plantilla_bien'), partial: t('biblioteca.plantilla_a_medias'), bad: t('biblioteca.plantilla_mal') }
  return {
    id: '', name: '', version: 1, families: [{ id: family, label: t('biblioteca.plantilla_familia') }], attributes: {}, presets: [], outcomes,
    types: [
      { id: tempId(), family, label: t('biblioteca.plantilla_ejercicio'), kind: 'episode', outcomes: [], attributes: [] },
      { id: tempId(), family, label: t('biblioteca.plantilla_repeticion'), kind: 'point', outcomes: ['good', 'partial', 'bad'], attributes: [] },
    ],
  }
}
export const newType = (family: string): EventTypeDef => ({ id: tempId(), family, label: '', kind: 'point', outcomes: [], attributes: [] })
export const newAttribute = (): AttrDef => ({ label: '', type: 'enum', options: [] })

/** Qué impide guardar, o null. */
export function problemOf(def: TaxonomyDef): string | null {
  if (!def.types.length) return t('biblioteca.plantilla_sin_tipos')
  if (def.types.some((x) => !x.label.trim())) return t('biblioteca.plantilla_tipo_sin_nombre')
  if (def.families.some((f) => !f.label.trim())) return t('biblioteca.plantilla_familia_sin_nombre')
  const attrs = Object.values(def.attributes)
  if (attrs.some((a) => !a.label.trim())) return t('biblioteca.plantilla_matiz_sin_nombre')
  const empty = attrs.find((a) => a.type === 'enum' && !a.options?.length)
  return empty ? t('biblioteca.plantilla_matiz_sin_opciones', { nombre: empty.label }) : null
}

/** Cambia los ids provisionales por definitivos en todas partes. */
export function finalize(def: TaxonomyDef): TaxonomyDef {
  const ids = new Map<string, string>()
  const settle = (list: { id: string; label: string }[], prefix = '') => {
    const taken = new Set(list.filter((x) => !isTemp(x.id)).map((x) => x.id))
    for (const x of list) if (isTemp(x.id)) ids.set(x.id, unique(prefix + slug(x.label), taken))
  }
  settle(def.families)
  settle(def.types, 'custom:')
  settle(Object.entries(def.attributes).map(([id, a]) => ({ id, label: a.label })))
  const fix = (id: string) => ids.get(id) ?? id
  return {
    ...def,
    families: def.families.map((f) => ({ id: fix(f.id), label: f.label.trim() })),
    types: def.types.map((x) => ({ ...x, id: fix(x.id), label: x.label.trim(), family: fix(x.family), attributes: x.attributes.map(fix) })),
    attributes: Object.fromEntries(Object.entries(def.attributes).map(([id, a]) => [fix(id), { ...a, label: a.label.trim() }])),
  }
}
