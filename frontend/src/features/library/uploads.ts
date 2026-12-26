/**
 * Subidas en curso. Viven fuera de React para que cerrar el diálogo o cambiar de pantalla no las corte.
 * Van de una en una: dos vídeos grandes a la vez solo consiguen que ambos tarden más.
 */
import { create } from 'zustand'
import { ApiError, uploadAsset } from '@/api/client'
import { refresh, refreshMatch } from '@/api/queries'
import type { Id } from '@/api/types'
import { errorText } from '@/ui'

export interface Upload { id: number; matchId: Id; file: File; label: string; status: 'waiting' | 'uploading' | 'error' | 'canceled'; progress: number; error: string | null }

const useStore = create<{ items: Upload[] }>(() => ({ items: [] }))
export const useUploads = () => useStore((s) => s.items)
export const pendingUploads = () => useStore.getState().items.filter((u) => u.status === 'waiting' || u.status === 'uploading')

let seq = 0
let current: { id: number; abort: AbortController } | null = null

const patch = (id: number, p: Partial<Upload>) => useStore.setState((s) => ({ items: s.items.map((u) => (u.id === id ? { ...u, ...p } : u)) }))
export const dismissUpload = (id: number) => useStore.setState((s) => ({ items: s.items.filter((u) => u.id !== id) }))

export function enqueueUploads(matchId: Id, files: { file: File; label: string }[]) {
  useStore.setState((s) => ({ items: [...s.items, ...files.map((f): Upload => ({ ...f, id: ++seq, matchId, status: 'waiting', progress: 0, error: null }))] }))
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
    await uploadAsset(next.matchId, next.file, { label: next.label || undefined, signal: abort.signal, onProgress: (progress) => patch(next.id, { progress }) })
    dismissUpload(next.id)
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
