/** Ediciones de eventos: en orden, visibles al momento y con un solo refresco al final de la ráfaga. */
import { ApiError, api } from '@/api/client'
import { keys, queryClient, refreshMatch } from '@/api/queries'
import type { EventFilters, Id, MatchEvent } from '@/api/types'
import { t } from '@/i18n'
import { toast, toastError } from '@/ui'

/** El editor pide también los rechazados: la lista puede enseñarlos. La cronología los oculta. */
export const EDITOR_FILTERS: EventFilters = { include_rejected: true }

const pending = new Map<Id, ReturnType<typeof setTimeout>>()
/** Refresca lo derivado del partido cuando para la ráfaga de teclas. */
export function refreshSoon(matchId: Id, ms = 300) {
  clearTimeout(pending.get(matchId))
  pending.set(matchId, setTimeout(() => { pending.delete(matchId); refreshMatch(matchId) }, ms))
}

export function cacheEvent(matchId: Id, event: MatchEvent) {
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

/** Deshace o rehace el último paso del partido y dice cuál ha sido. */
export async function stepHistory(matchId: Id, dir: 'undo' | 'redo'): Promise<void> {
  try {
    const { group } = await enqueue(() => api[dir](matchId))
    if (!group) { toast(t(dir === 'undo' ? 'editor.nada_que_deshacer' : 'editor.nada_que_rehacer'), { tone: 'info' }); return }
    toast(t(dir === 'undo' ? 'editor.deshecho' : 'editor.rehecho', { que: group.label }), {
      action: dir === 'undo' ? { label: t('comun.rehacer'), run: () => void stepHistory(matchId, 'redo') } : { label: t('comun.deshacer'), run: () => void stepHistory(matchId, 'undo') },
    })
  } catch (e) {
    if (e instanceof ApiError && e.status === 404) toast(t(dir === 'undo' ? 'editor.nada_que_deshacer' : 'editor.nada_que_rehacer'), { tone: 'info' })
    else toastError(e)
  } finally { refreshSoon(matchId, 0) }
}
