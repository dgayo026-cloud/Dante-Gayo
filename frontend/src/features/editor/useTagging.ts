import { useCallback, useRef, useState } from 'react'
import { ApiError, api } from '@/api/client'
import type { EventTypeDef, Id, MatchEvent, PresetDef, TaxonomyDef } from '@/api/types'
import { toastError } from '@/ui'
import { cacheEvent, enqueue, refreshSoon, stepHistory } from './edits'
import { applyPatch, eventDraft, nextStep, refinePatch, refineSteps, type DraftContext, type RefineStep } from './tagging'

export interface LastEvent {
  key: number
  /** null mientras el servidor no ha contestado. No hace falta esperar para seguir matizando. */
  id: Id | null
  type: EventTypeDef; label: string; t: number; assetId: Id; playerId: Id | null
  outcome: string | null; attrs: Record<string, unknown>
  steps: RefineStep[]
  /** Pregunta en curso. -1 = no queda nada que preguntar. */
  step: number
  open: boolean                              // episodio empezado sin final
}

/** Crear con una tecla y matizar el último evento con las siguientes, sin esperar a la red. */
export function useTagging(matchId: Id, tax: TaxonomyDef | null, onCreated?: (e: MatchEvent) => void) {
  const [last, setLast] = useState<LastEvent | null>(null)
  const current = useRef<LastEvent | null>(null)
  const saved = useRef(new Map<number, Id>())
  const counter = useRef(0)
  const created = useRef(onCreated)
  created.current = onCreated

  const put = useCallback((l: LastEvent | null) => { current.current = l; setLast(l) }, [])
  const patchSaved = useCallback((key: number, patch: Parameters<typeof api.updateEvent>[1]) => {
    void enqueue(async () => {
      const id = saved.current.get(key)
      if (!id) return                        // la creación falló y ya se avisó
      cacheEvent(matchId, await api.updateEvent(id, patch))
    }).catch(toastError).finally(() => refreshSoon(matchId))
  }, [matchId])

  const create = useCallback((type: EventTypeDef, ctx: DraftContext, preset?: PresetDef) => {
    if (!tax) return
    const prev = current.current
    if (prev?.open && prev.type.id === type.id && !ctx.range && ctx.assetId === prev.assetId && ctx.t > prev.t) {
      put({ ...prev, open: false })
      patchSaved(prev.key, { t_end: ctx.t })
      return
    }
    const draft = eventDraft(type, ctx, preset), key = ++counter.current
    const steps = refineSteps(tax, type), state = { outcome: draft.outcome ?? null, attrs: draft.attrs ?? {} }
    put({ key, id: null, type, label: preset?.label ?? type.label, t: draft.t, assetId: ctx.assetId, playerId: ctx.playerId, ...state, steps, step: nextStep(steps, state), open: type.kind === 'episode' && !draft.t_end })
    void enqueue(async () => {
      const event = await api.createEvent(matchId, draft)
      saved.current.set(key, event.id)       // aquí dentro: la respuesta siguiente de la cola ya lo necesita
      return event
    }).then((event) => {
      cacheEvent(matchId, event)
      if (current.current?.key === key) put({ ...current.current, id: event.id })
      created.current?.(event)
    }).catch((e: unknown) => { toastError(e); if (current.current?.key === key) put(null) }).finally(() => refreshSoon(matchId))
  }, [matchId, patchSaved, put, tax])

  const answer = useCallback((value: string | boolean | null, stepId?: string) => {
    const l = current.current
    const step = l && (stepId ? l.steps.find((s) => s.id === stepId) : l.steps[l.step])
    if (!l || !step) return
    const patch = refinePatch(step.id, value), next = applyPatch(l, patch)
    put({ ...next, step: nextStep(l.steps, next, l.steps.indexOf(step) + 1) })
    patchSaved(l.key, patch)
  }, [patchSaved, put])

  /** Opción n (desde 1) de la pregunta en curso. */
  const answerNth = useCallback((n: number) => {
    const l = current.current, option = l?.steps[l.step]?.options[n - 1]
    if (option) answer(option.value)
  }, [answer])
  const skip = useCallback(() => {
    const l = current.current
    if (l && l.step >= 0) put({ ...l, step: nextStep(l.steps, l, l.step + 1) })
  }, [put])
  const goStep = useCallback((i: number) => { if (current.current) put({ ...current.current, step: i }) }, [put])

  /** Deshacer puede haberse llevado el último evento, o solo su última respuesta. */
  const travel = useCallback(async (dir: 'undo' | 'redo') => {
    await stepHistory(matchId, dir)
    const l = current.current
    if (!l?.id) return
    try {
      const e = await api.event(l.id)
      if (current.current?.key === l.key) put({ ...l, outcome: e.outcome, attrs: e.attrs, open: l.type.kind === 'episode' && e.t_end === null, step: nextStep(l.steps, e) })
    } catch (e) { if (e instanceof ApiError && e.status === 404 && current.current?.key === l.key) put(null) }
  }, [matchId, put])

  const dismiss = useCallback(() => put(null), [put])
  return { last, create, answer, answerNth, skip, goStep, travel, dismiss }
}
