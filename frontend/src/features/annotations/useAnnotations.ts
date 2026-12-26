import { useQuery } from '@tanstack/react-query'
import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from 'react'
import { api } from '@/api/client'
import { keys, queryClient, refreshMatch, useAction } from '@/api/queries'
import type { Annotation, Id } from '@/api/types'
import type { TimeSource } from '@/features/player/timeSource'
import type { PlayerHandle } from '@/features/player/VideoPlayer'
import { pauseBetween, type Drawable, type Geometry } from './geometry'

export type Tool = Drawable | 'select'
export const COLORS = ['#d4ee5e', '#ffffff', '#338ced', '#e76624', '#e24d8b'] as const
const DEFAULT_S = 3
const NONE: Annotation[] = []

export type AnnotationsState = ReturnType<typeof useAnnotations>

/** Anotaciones de un vídeo: consulta, herramienta activa y edición. */
export function useAnnotations(matchId: Id, assetId: Id, time: TimeSource, eventId: Id | null = null) {
  const key = keys.derived(matchId, 'annotations', assetId)
  const query = useQuery({ queryKey: key, queryFn: () => api.annotations(matchId, assetId) })
  const items = query.data ?? NONE
  const [tool, setTool] = useState<Tool | null>(null)
  const [selectedId, select] = useState<Id | null>(null)
  const [color, setColor] = useState<string>(COLORS[0])
  const selected = useMemo(() => items.find((a) => a.id === selectedId) ?? null, [items, selectedId])
  const replace = (f: (list: Annotation[]) => Annotation[]) => queryClient.setQueryData<Annotation[]>(key, (d) => f(d ?? []))

  const createAction = useAction((b: Omit<Annotation, 'id' | 'match_id'>) => api.createAnnotation(matchId, b), {
    onSuccess: (a) => { replace((l) => [...l, a]); select(a.id); setTool('select'); refreshMatch(matchId) },
  })
  const patchAction = useAction(({ id, patch }: { id: Id; patch: Partial<Annotation> }) => api.updateAnnotation(id, patch), {
    onMutate: ({ id, patch }) => replace((l) => l.map((a) => (a.id === id ? { ...a, ...patch } : a))), onSettled: () => refreshMatch(matchId),
  })
  const removeAction = useAction((id: Id) => api.deleteAnnotation(id), { onSuccess: (_, id) => { replace((l) => l.filter((a) => a.id !== id)); select(null); refreshMatch(matchId) } })

  const create = (kind: Annotation['kind'], geometry: Geometry, text = '') =>
    createAction.mutate({ asset_id: assetId, event_id: eventId, kind, t_start: time.t, t_end: time.t + (kind === 'pause' ? 0.04 : DEFAULT_S), geometry, style: kind === 'pause' ? {} : { color, width: 3, opacity: 1 }, text })
  return {
    items, error: query.error, retry: () => void query.refetch(), tool, setTool, color, setColor, selected, select, create, busy: createAction.isPending,
    patch: (id: Id, patch: Partial<Annotation>) => patchAction.mutate({ id, patch }),
    remove: (id: Id) => removeAction.mutate(id),
  }
}

/** Al reproducir y llegar a una pausa dibujada, para el vídeo el tiempo pedido y sigue solo. */
export function useDrawnPauses(items: Annotation[], player: RefObject<PlayerHandle | null>, enabled: boolean) {
  const [holding, setHolding] = useState<Annotation | null>(null)
  const prev = useRef(0), timer = useRef<ReturnType<typeof setTimeout>>(undefined)
  const live = useRef({ items, enabled })
  live.current = { items, enabled }
  const release = useCallback(() => { clearTimeout(timer.current); setHolding(null) }, [])
  useEffect(() => release, [release])
  /** Llamar con cada fotograma. */
  const onFrame = useCallback((t: number) => {
    const before = prev.current
    prev.current = t
    if (!live.current.enabled || !player.current?.playing()) return
    const hit = pauseBetween(live.current.items, before, t)
    if (!hit) return
    player.current.pause(); setHolding(hit)
    timer.current = setTimeout(() => { setHolding(null); player.current?.play() }, (hit.geometry.hold_s ?? 2) * 1000)
  }, [player])
  return { holding, onFrame, release }
}
