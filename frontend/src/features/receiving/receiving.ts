/** «Antes de recibir», sin interfaz: ventanas de vídeo, filtros y recuentos con su denominador. */
import type { AttrDef, MatchEvent } from '@/api/types'
import { answerOf, type RefineStep } from '@/features/editor/tagging'

export interface ReceptionWindow { start: number; end: number; /** Segundos que faltan porque el vídeo empieza o acaba ahí. */ missingBefore: number; missingAfter: number }

/** Trozo de vídeo alrededor de la recepción, recortado a lo que existe. */
export function receptionWindow(t: number, before: number, after: number, duration: number): ReceptionWindow {
  const start = Math.max(0, t - before), end = Math.min(duration, t + after)
  return { start, end, missingBefore: Math.max(0, before - t), missingAfter: Math.max(0, t + after - duration) }
}

/** «No se ve» es una respuesta; no haber contestado es otra cosa. */
export const UNSEEN = 'unknown'
export const BLANK = 'blank'
export interface Tally {
  /** Recepciones en que se ve y se ha anotado: el denominador. */
  known: number
  values: { value: string; n: number }[]
  unseen: number
  blank: number
}
export function tally(events: MatchEvent[], step: RefineStep): Tally {
  const n = new Map(step.options.filter((o) => o.value !== UNSEEN).map((o) => [String(o.value), 0]))
  let unseen = 0, blank = 0
  for (const e of events) {
    const v = answerOf(e, step.id)
    if (v === null) blank++
    else if (v === UNSEEN) unseen++
    else n.set(String(v), (n.get(String(v)) ?? 0) + 1)
  }
  return { known: events.length - unseen - blank, values: [...n].map(([value, count]) => ({ value, n: count })), unseen, blank }
}

/** Filtros por atributo: a la vez los de atributos distintos; cualquiera de los elegidos dentro de uno. */
export type Filter = Record<string, string[]>
const valueOf = (e: MatchEvent, id: string) => { const v = answerOf(e, id); return v === null ? BLANK : String(v) }
export const matches = (e: MatchEvent, f: Filter) => Object.entries(f).every(([id, values]) => !values.length || values.includes(valueOf(e, id)))
export function toggleFilter(f: Filter, id: string, value: string): Filter {
  const now = f[id] ?? [], next = now.includes(value) ? now.filter((v) => v !== value) : [...now, value]
  const { [id]: _, ...rest } = f
  return next.length ? { ...rest, [id]: next } : rest
}

/** Atributos que se escriben, no se eligen (opciones que tenía, opción elegida). */
export const writtenAttributes = (ids: string[], defs: Record<string, AttrDef>) => ids.filter((id) => defs[id]?.type === 'list' || defs[id]?.type === 'text')

/** ¿Hay que parar? Solo al cruzar el instante reproduciendo hacia delante, no al saltar por el vídeo. */
export const crosses = (prev: number, now: number, at: number) => prev < at && now >= at && now - prev < 0.5
