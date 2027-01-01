/** Lo que comparten los pasos de la configuración: el partido, el vídeo a la vista y su capa de dibujo. */
import { createContext, useContext, type ReactNode, type RefObject } from 'react'
import { createPortal } from 'react-dom'
import { create } from 'zustand'
import { refreshMatch, useAction } from '@/api/queries'
import type { MatchDetail, VideoAsset } from '@/api/types'
import type { PlayerHandle } from '@/features/player/VideoPlayer'

export const STEPS = ['video', 'partes', 'equipos', 'jugador', 'campo', 'resumen'] as const
export type Step = (typeof STEPS)[number]
/** Por dónde se empieza si la dirección no lo dice: por el vídeo mientras no se pueda ver, que es como queda recién importado. */
export const initialStep = (m: Pick<MatchDetail, 'assets'>): Step => (m.assets.some((a) => a.play_url) ? 'partes' : 'video')

export interface Setup {
  match: MatchDetail
  /** null mientras el partido no tenga ningún vídeo que se pueda ver. */
  asset: VideoAsset | null
  player: RefObject<PlayerHandle | null>
  /** Caja que coincide con la imagen del vídeo, sin bandas negras. */
  overlay: HTMLElement | null
  goTo: (s: Step) => void
}
const Ctx = createContext<Setup | null>(null)
export const SetupProvider = Ctx.Provider
export function useSetup(): Setup {
  const v = useContext(Ctx)
  if (!v) throw new Error('useSetup se usa dentro de SetupPage')
  return v
}

/** Fotograma que se está viendo. Fuera del contexto para que solo se repinte quien lo lee. */
export const useFrame = create<{ t: number; playing: boolean }>(() => ({ t: 0, playing: false }))

/** Dibuja sobre la imagen del vídeo desde un paso. */
export function StageOverlay({ children }: { children: ReactNode }) {
  const { overlay } = useSetup()
  return overlay && createPortal(children, overlay)
}

/** Mutación que, al terminar, refresca todo lo que depende del partido. */
export function useMatchAction<V = void, R = unknown>(fn: (v: V) => Promise<R>, after?: (r: R, v: V) => void) {
  const { match } = useSetup()
  return useAction<V, R>(fn, { onSuccess: (r, v) => { refreshMatch(match.id); after?.(r, v) } })
}
