/** Ediciones de eventos: en orden, visibles al momento y con un solo refresco al final de la ráfaga. */
import { ApiError, api } from '@/api/client'
import { keys, queryClient, refreshMatch } from '@/api/queries'
import type { EventFilters, Id, MatchEvent } from '@/api/types'
import { t } from '@/i18n'
import { expireActions, toast, toastError } from '@/ui'

/** El editor pide también los rechazados: la lista puede enseñarlos. La cronología los oculta. */
export const EDITOR_FILTERS: EventFilters = { include_rejected: true }

const pending = new Map<Id, ReturnType<typeof setTimeout>>()
/** Refresca lo derivado del partido cuando para la ráfaga de teclas. */
export function refreshSoon(matchId: Id, ms = 300) {
  clearTimeout(pending.get(matchId))
  pending.set(matchId, setTimeout(() => { pending.delete(matchId); refreshMatch(matchId) }, ms))
}

const undoScope = (matchId: Id) => `deshacer:${matchId}`
/** Enseña un evento recién guardado sin esperar al refresco. Es un paso nuevo: los avisos anteriores ya no ofrecen deshacer. */
export function cacheEvent(matchId: Id, event: MatchEvent) {
  expireActions(undoScope(matchId))
  queryClient.setQueryData<{ total: number; events: MatchEvent[] }>(keys.events(matchId, EDITOR_FILTERS), (d) => {
    if (!d) return d
    const known = d.events.some((e) => e.id === event.id)
    return { total: d.total + (known ? 0 : 1), events: known ? d.events.map((e) => (e.id === event.id ? event : e)) : [...d.events, event] }
  })
}

let chain: Promise<unknown> = Promise.resolve()
/** Una edición detrás de otra. Si una falla, avisa y las siguientes continúan. */
export function enqueue<R>(job: () => Promise<R>): Promise<R> {
  const run = chain.then(job)
  chain = run.catch(() => undefined)
  return run
}

/** Guarda un cambio de un evento. Devuelve el evento ya guardado, o null si no se pudo (ya avisado). */
export async function saveEvent(matchId: Id, id: Id, patch: Parameters<typeof api.updateEvent>[1]): Promise<MatchEvent | null> {
  try {
    const event = await enqueue(() => api.updateEvent(id, patch))
    cacheEvent(matchId, event); refreshSoon(matchId)
    return event
  } catch (e) { toastError(e); refreshSoon(matchId); return null }
}

/** Aviso de un cambio ya guardado. Su «Deshacer» deshace ese paso; en cuanto hay otro posterior, el botón se retira. */
export async function toastUndo(matchId: Id, text: string): Promise<void> {
  expireActions(undoScope(matchId))
  const step = await enqueue(() => api.history(matchId, 1)).catch(() => [])
  toast(text, step[0] && { scope: undoScope(matchId), action: { label: t('comun.deshacer'), run: () => void stepHistory(matchId, 'undo', step[0].id) } })
}

const RECENT = 50
/** El paso que tocaría ahora, contando igual que el servidor. Sin saberlo seguro no se exige ninguno. */
async function nextStep(matchId: Id, dir: 'undo' | 'redo'): Promise<Id | undefined> {
  const recent = await api.history(matchId, RECENT)
  // Los deshechos están arriba, seguidos: si llenan la lista, el que toca rehacer puede estar más abajo.
  if (dir === 'redo' && recent.length === RECENT && recent.every((g) => g.undone)) return undefined
  const live = recent.filter((g) => g.undone === (dir === 'redo') && !g.stuck)
  return (dir === 'undo' ? live[0] : live.at(-1))?.id
}

/**
 * Deshace o rehace un paso del partido y dice cuál ha sido. El servidor solo lo hace si es el que se espera: en otra pestaña
 * se puede haber cambiado algo entre medias. Con `step` es ese y ningún otro; sin él, el último que hay al pulsar.
 */
export async function stepHistory(matchId: Id, dir: 'undo' | 'redo', step?: Id): Promise<void> {
  expireActions(undoScope(matchId))
  const back = dir === 'undo'
  try {
    const { group } = await enqueue(async () => api[dir](matchId, step ?? await nextStep(matchId, dir)))
    if (!group) { toast(t(back ? 'editor.nada_que_deshacer' : 'editor.nada_que_rehacer'), { tone: 'info' }); return }
    toast(t(back ? 'editor.deshecho' : 'editor.rehecho', { que: group.label }), {
      scope: undoScope(matchId), action: { label: t(back ? 'comun.rehacer' : 'comun.deshacer'), run: () => void stepHistory(matchId, back ? 'redo' : 'undo', group.id) },
    })
  } catch (e) {
    if (e instanceof ApiError && e.code === 'paso_cambiado') {
      // El servidor dice qué paso toca ahora: se nombra y se ofrece, que en el móvil no hay teclas para seguir.
      const now = e.detail as { group_id?: Id | null; label?: string | null } | null, next = now?.group_id
      toast([t(back ? 'editor.deshacer_tarde' : 'editor.rehacer_tarde'), next && t(back ? 'editor.deshacer_ahora' : 'editor.rehacer_ahora', { que: now.label ?? '' })].filter(Boolean).join(' '), {
        tone: 'info', ms: 9000, scope: undoScope(matchId), ...(next && { action: { label: t(back ? 'editor.deshacer_eso' : 'editor.rehacer_eso'), run: () => void stepHistory(matchId, dir, next) } }),
      })
    }
    else if (e instanceof ApiError && e.status === 404) toast(t(back ? 'editor.nada_que_deshacer' : 'editor.nada_que_rehacer'), { tone: 'info' })
    else toastError(e)
  } finally { refreshSoon(matchId, 0) }
}
