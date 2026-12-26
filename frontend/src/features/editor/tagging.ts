/**
 * Etiquetado rápido, sin interfaz: qué se crea al pulsar una tecla y qué se pregunta después.
 */
import type { AttrDef, EventInput, EventTypeDef, Id, PresetDef, TaxonomyDef } from '@/api/types'
import { t } from '@/i18n'

export interface TimeRange { start: number; end: number }
export interface DraftContext { t: number; assetId: Id; playerId: Id | null; /** Equipo de una jugada sin jugador. */ teamId?: Id | null; range?: TimeRange | null }

export function eventDraft(type: EventTypeDef, ctx: DraftContext, preset?: PresetDef): EventInput {
  const episode = type.kind === 'episode'
  // Con entrada y salida marcadas, un episodio ocupa ese rango. Un evento puntual sigue siendo el fotograma actual.
  const range = episode ? ctx.range : null
  // Con jugador, el equipo no se manda: el servidor lo saca de su participación en este partido.
  return {
    type: type.id, asset_id: ctx.assetId, t: range?.start ?? ctx.t, t_end: range?.end ?? null,
    player_id: ctx.playerId, ...(!ctx.playerId && ctx.teamId && { team_id: ctx.teamId }), outcome: preset?.outcome ?? null, attrs: { ...preset?.attrs },
  }
}

/** Lo que se mira y el vídeo no enseña. No es lo mismo que dejarlo sin contestar. */
export const UNSEEN = 'unknown'
/** Respuestas de una pregunta de sí o no. «No se ve» solo si el servidor la admite en ese dato. */
export const yesNo = (def: Pick<AttrDef, 'unknown'>): { value: string | boolean; label: string }[] =>
  [{ value: true, label: t('comun.si') }, { value: false, label: t('comun.no') }, ...(def.unknown ? [{ value: UNSEEN, label: t('comun.no_se_ve') }] : [])]

export interface RefineStep { id: string; label: string; options: { value: string | boolean; label: string }[] }

/** Preguntas que se contestan con una tecla: resultado y atributos cerrados. Texto y listas van en la ficha. */
export function refineSteps(tax: TaxonomyDef, type: EventTypeDef): RefineStep[] {
  const steps: RefineStep[] = []
  if (type.outcomes.length) steps.push({ id: 'outcome', label: t('editor.resultado'), options: type.outcomes.map((o) => ({ value: o, label: tax.outcomes[o] ?? o })) })
  for (const id of type.attributes) {
    const a = tax.attributes[id]
    if (!a || a.derivable) continue
    if (a.type === 'enum' && a.options?.length) steps.push({ id, label: a.label, options: a.options.map((o) => ({ value: o.id, label: o.label })) })
    else if (a.type === 'bool') steps.push({ id, label: a.label, options: yesNo(a) })
  }
  return steps
}

export interface Refinable { outcome: string | null; attrs: Record<string, unknown> }
export const answerOf = (event: Refinable, stepId: string): unknown => (stepId === 'outcome' ? event.outcome : event.attrs[stepId]) ?? null

/** Cambio que produce una respuesta. `null` la borra. El servidor fusiona los atributos con los que ya hay. */
export function refinePatch(stepId: string, value: unknown): Partial<Refinable> {
  return stepId === 'outcome' ? { outcome: value as string | null } : { attrs: { [stepId]: value } }
}
/** El mismo cambio aplicado aquí, para no esperar al servidor entre una tecla y la siguiente. */
export function applyPatch<E extends Refinable>(event: E, patch: Partial<Refinable>): E {
  const attrs = { ...event.attrs, ...patch.attrs }
  for (const k of Object.keys(attrs)) if (attrs[k] === null) delete attrs[k]
  return { ...event, ...(patch.outcome !== undefined && { outcome: patch.outcome }), attrs }
}

/** Siguiente pregunta sin contestar a partir de `from`. -1 si no queda ninguna. */
export function nextStep(steps: RefineStep[], event: Refinable, from = 0): number {
  for (let i = Math.max(0, from); i < steps.length; i++) if (answerOf(event, steps[i].id) === null) return i
  return -1
}
