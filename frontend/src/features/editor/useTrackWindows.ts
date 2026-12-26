import { useQueries, type UseQueryResult } from '@tanstack/react-query'
import { api } from '@/api/client'
import { keys } from '@/api/queries'
import type { Id, TrackWindow, VideoAsset } from '@/api/types'
import { useAtTime, type TimeSource } from '@/features/player/timeSource'
import { mergeWindows, type LayerData } from './layers'

export const WINDOW_S = 20
const MAX_HZ = 30

// Fuera del componente: con la misma función, la consulta no recalcula en cada pintado.
const combine = (results: UseQueryResult<TrackWindow>[]) => ({
  data: mergeWindows(results.flatMap((r) => (r.data ? [r.data] : []))),
  error: results.find((r) => r.error)?.error ?? null,
})

/** Ventanas que hacen falta alrededor de un instante: la actual, la anterior y dos por delante. */
export function windowIndexes(index: number, duration: number): number[] {
  const last = Math.max(0, Math.ceil(duration / WINDOW_S) - 1)
  return [index, index + 1, index + 2, index - 1].filter((i) => i >= 0 && i <= last)
}

/**
 * Muestras de seguimiento cerca de lo que se está viendo. Solo se vuelve a pintar al cambiar de
 * ventana (cada 20 s), y lo pedido queda en caché para volver atrás sin esperar.
 */
export function useTrackWindows(matchId: Id, asset: VideoAsset, time: TimeSource, enabled = true): { data: LayerData; error: unknown } {
  const index = useAtTime(time, (t) => Math.max(0, Math.floor(t / WINDOW_S)))
  return useQueries({
    queries: windowIndexes(index, asset.duration_s ?? 0).map((i) => ({
      queryKey: keys.derived(matchId, 'track-window', asset.id, i), enabled, staleTime: 5 * 60_000, gcTime: 5 * 60_000,
      queryFn: ({ signal }: { signal: AbortSignal }) => api.trackWindow(asset.id, { t_from: i * WINDOW_S, t_to: (i + 1) * WINDOW_S, max_hz: MAX_HZ }, signal),
    })),
    combine,
  })
}
