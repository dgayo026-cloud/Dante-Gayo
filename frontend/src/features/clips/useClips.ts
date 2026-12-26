import { useQuery } from '@tanstack/react-query'
import { api, ApiError } from '@/api/client'
import { keys, refresh } from '@/api/queries'
import type { Clip, CollectionDetail, ExportItem, Id } from '@/api/types'
import { FOLLOW_MARGIN_S, type CropKey } from './crop'
import type { Followable } from './RenderSettings'

export const isVideo = (e: ExportItem) => e.kind === 'clip' || e.kind === 'montage'
const waiting = (list?: ExportItem[]) => !!list?.some((e) => e.status === 'pending')
export const useClipList = (filters: Parameters<typeof api.clips>[0], enabled = true) => useQuery({ queryKey: keys.clips(filters), queryFn: () => api.clips(filters), enabled })
export function useExports(filters: Parameters<typeof api.exports>[0], enabled = true) {
  return useQuery({ queryKey: keys.exports(filters), queryFn: () => api.exports(filters), enabled, refetchInterval: (q) => (waiting(q.state.data) ? 1500 : false) })
}
/** Lo que cambia al tocar un clip: sus listas, las colecciones que lo usan, las exportaciones y los ejemplos de cada ficha. */
export const refreshClips = () => refresh(['clips'], ['collections'], ['collection'], ['exports'], ['evidence'], ['objectives'], ['match'])

/**
 * Cambia los clips de una colección. La API guarda la lista entera: por eso `edit` parte de lo que haya guardado en ese momento, y
 * si otra pestaña escribe entre la lectura y la escritura se aplica otra vez sobre lo suyo. Devuelve null si `edit` no cambia nada.
 */
export async function editCollection(id: Id, edit: (items: CollectionDetail['items']) => { clip_id: Id; comment?: string }[] | null): Promise<CollectionDetail | null> {
  for (let left = 4; ; left--) {
    const now = await api.collection(id), items = edit(now.items)
    if (!items) return null
    try { return await api.setCollectionItems(id, { items, expected_updated_at: now.updated_at }) } catch (e) {
      if (!left || !(e instanceof ApiError && e.code === 'coleccion_cambiada')) throw e
    }
  }
}

/** A quién se puede seguir en un clip y durante qué parte se sabe dónde está. Cuenta lo visto de verdad, no lo interpolado. */
export function useFollowable(clip: Pick<Clip, 'asset_id' | 't_start' | 't_end'> | null, known: { id: Id; name: string }[]): Followable[] {
  const q = useQuery({
    queryKey: ['followable', clip?.asset_id, clip?.t_start, clip?.t_end], enabled: !!clip, staleTime: 60_000,
    queryFn: () => api.trackWindow(clip!.asset_id, { t_from: Math.max(0, clip!.t_start - FOLLOW_MARGIN_S), t_to: clip!.t_end + FOLLOW_MARGIN_S, max_hz: 5 }),
  })
  const span = clip ? clip.t_end - clip.t_start : 0
  const seen = new Map<Id, { name: string; bins: Set<number>; seen: CropKey[] }>()
  for (const track of q.data?.tracks ?? []) {
    if (!track.player_id || track.identity !== 'confirmed') continue
    const s = seen.get(track.player_id) ?? { name: track.player_name ?? '', bins: new Set<number>(), seen: [] }
    track.t.forEach((t, i) => {
      if (track.flags[i] & 5) return
      s.seen.push({ t, cx: track.x[i] + track.w[i] / 2 })
      if (t >= clip!.t_start && t <= clip!.t_end) s.bins.add(Math.floor((t - clip!.t_start) / 0.2 + 1e-6))
    })
    seen.set(track.player_id, s)
  }
  const bins = Math.max(1, Math.ceil(span / 0.2))
  const all = [...known, ...[...seen].filter(([id]) => !known.some((k) => k.id === id)).map(([id, s]) => ({ id, name: s.name }))]
  return all.map((p) => ({ ...p, seen: seen.get(p.id)?.seen ?? [], ratio: q.data ? Math.min(1, (seen.get(p.id)?.bins.size ?? 0) / bins) : null }))
}
