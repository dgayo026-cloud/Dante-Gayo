import { createContext, useContext } from 'react'
import type { Id, MatchDetail, MatchEvent, TaxonomyDef, VideoAsset } from '@/api/types'
import type { TimeSource } from '@/features/player/timeSource'
import type { Person } from './people'
import type { TimeRange } from './tagging'

/** Lo que comparten las piezas del editor. Los instantes son siempre del vídeo que se está viendo salvo que se diga otra cosa. */
export interface EditorContextValue {
  match: MatchDetail
  asset: VideoAsset
  tax: TaxonomyDef
  events: MatchEvent[]
  people: Person[]
  time: TimeSource
  playerId: Id | null
  range: TimeRange | null
  setRange: (r: TimeRange | null) => void
  /** Va a un instante; si es de otro vídeo, cambia a él (o a su equivalente en la cámara sincronizada). */
  goTo: (t: number, assetId?: Id | null) => void
  select: (id: Id | null, opts?: { seek?: boolean }) => void
  /** Instante actual llevado al reloj de otro vídeo. null si no están sincronizados. */
  timeIn: (assetId: Id | null) => number | null
  pause: () => void
}
const Ctx = createContext<EditorContextValue | null>(null)
export const EditorProvider = Ctx.Provider
export function useEditor(): EditorContextValue {
  const v = useContext(Ctx)
  if (!v) throw new Error('useEditor fuera del editor')
  return v
}
