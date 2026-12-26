/** Mueve un elemento de sitio. Los índices fuera de la lista se quedan en el borde. */
export function move<X>(items: X[], from: number, to: number): X[] {
  const end = Math.min(items.length - 1, Math.max(0, to))
  if (from === end || !(from in items)) return items
  const out = [...items]
  out.splice(end, 0, ...out.splice(from, 1))
  return out
}
/** Dónde sigue lo que se estaba viendo después de mover otra cosa. */
export function follow(index: number, from: number, to: number): number {
  if (index === from) return to
  if (from < index && to >= index) return index - 1
  return from > index && to <= index ? index + 1 : index
}
