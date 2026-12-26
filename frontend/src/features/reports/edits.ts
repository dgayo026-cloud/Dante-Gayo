/** Lo que la persona cambia de un informe: textos y frases ocultas. Lo calculado no se toca nunca. */
export type Edits = Record<string, unknown>
export const statementKey = (id: string) => `statement:${id}`
export const sectionKey = (id: string) => `section:${id}`

export const hiddenOf = (edits: Edits): Set<string> => new Set(Array.isArray(edits.hidden) ? (edits.hidden as string[]) : [])
/** El texto que se enseña: el de la persona si lo ha cambiado; si no, el calculado. */
export const textOf = (edits: Edits, key: string, computed: string): string => (typeof edits[key] === 'string' ? (edits[key] as string) : computed)
export const isEdited = (edits: Edits, key: string): boolean => typeof edits[key] === 'string'

/** Dejarlo vacío o igual que el calculado es volver al original: no se guarda como cambio. */
export function setText(edits: Edits, key: string, text: string, computed: string): Edits {
  const { [key]: _, ...rest } = edits
  const clean = text.trim()
  return clean && clean !== computed.trim() ? { ...rest, [key]: clean } : rest
}
export function toggleHidden(edits: Edits, key: string): Edits {
  const hidden = hiddenOf(edits)
  if (!hidden.delete(key)) hidden.add(key)
  return { ...edits, hidden: [...hidden] }
}
