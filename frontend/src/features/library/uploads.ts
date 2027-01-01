/**
 * Subidas en curso. Viven fuera de React para que cerrar el diálogo o cambiar de pantalla no las corte.
 * Van de una en una: dos vídeos grandes a la vez solo consiguen que ambos tarden más.
 */
import { create } from 'zustand'
import { ApiError, uploadAsset } from '@/api/client'
import { refresh, refreshMatch } from '@/api/queries'
import type { Id, Material, RecordedWith, VideoAsset } from '@/api/types'
import { t } from '@/i18n'
import { errorText } from '@/ui'

export interface Picked { file: File; label: string; recorded_with?: RecordedWith; material?: Material }
/** `strange`: ha llegado, pero no es el vídeo que se quería traer de vuelta. */
export interface Upload extends Picked { id: number; matchId: Id; missing?: Missing; status: 'waiting' | 'uploading' | 'error' | 'canceled' | 'strange'; progress: number; error: string | null }
/** El vídeo cuyo original falta y los que ya tenía su partido. */
export interface Missing { id: Id; videos: Pick<VideoAsset, 'id' | 'label' | 'filename'>[] }

/** El servidor reconoce un archivo por su contenido: si no es el que falta, entra como vídeo nuevo y las etiquetas siguen donde estaban. */
export function strange(got: Pick<VideoAsset, 'id'>, missing: Missing | undefined): string | null {
  if (!missing || got.id === missing.id) return null
  const other = missing.videos.find((v) => v.id === got.id)
  return other ? t('biblioteca.subida_es_otro', { nombre: other.label || other.filename }) : t('biblioteca.subida_es_nuevo')
}

const useStore = create<{ items: Upload[] }>(() => ({ items: [] }))
export const useUploads = () => useStore((s) => s.items)
export const pendingUploads = () => useStore.getState().items.filter((u) => u.status === 'waiting' || u.status === 'uploading')

let seq = 0
let current: { id: number; abort: AbortController } | null = null

const patch = (id: number, p: Partial<Upload>) => useStore.setState((s) => ({ items: s.items.map((u) => (u.id === id ? { ...u, ...p } : u)) }))
export const dismissUpload = (id: number) => useStore.setState((s) => ({ items: s.items.filter((u) => u.id !== id) }))

export function enqueueUploads(matchId: Id, files: Picked[], missing?: Missing) {
  useStore.setState((s) => ({ items: [...s.items, ...files.map((f): Upload => ({ ...f, id: ++seq, matchId, missing, status: 'waiting', progress: 0, error: null }))] }))
  void runNext()
}
export function cancelUpload(id: number) {
  if (current?.id === id) current.abort.abort()
  else patch(id, { status: 'canceled' })
}
export function retryUpload(id: number) {
  patch(id, { status: 'waiting', progress: 0, error: null })
  void runNext()
}

async function runNext(): Promise<void> {
  const next = current ? undefined : useStore.getState().items.find((u) => u.status === 'waiting')
  if (!next) return
  const abort = new AbortController()
  current = { id: next.id, abort }
  patch(next.id, { status: 'uploading' })
  try {
    const got = await uploadAsset(next.matchId, next.file, { label: next.label || undefined, recorded_with: next.recorded_with, material: next.material, signal: abort.signal, onProgress: (progress) => patch(next.id, { progress }) })
    const why = strange(got, next.missing)
    if (why) patch(next.id, { status: 'strange', error: why }); else dismissUpload(next.id)
    refreshMatch(next.matchId)
    refresh(['jobs'])
  } catch (e) {
    patch(next.id, abort.signal.aborted || (e instanceof ApiError && e.code === 'cancelado') ? { status: 'canceled' } : { status: 'error', error: errorText(e) })
  } finally {
    current = null
  }
  return runNext()
}

// Cerrar la pestaña a media subida la perdería: el navegador pregunta antes.
window.addEventListener('beforeunload', (e) => { if (pendingUploads().length) e.preventDefault() })
