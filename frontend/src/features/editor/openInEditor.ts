/** Abrir el editor en el sitio exacto, desde cualquier pantalla. */
import type { Id } from '@/api/types'

export interface EditorTarget { asset?: Id | null; t?: number | null; evento?: Id | null; jugador?: Id | null }

/** Si pide un sitio del vídeo. Solo con el jugador, no. */
export const hasTarget = ({ asset, t, evento }: EditorTarget) => !!asset || !!evento || (t !== undefined && t !== null)

export function editorSearch({ asset, t, evento, jugador }: EditorTarget): URLSearchParams {
  const p = new URLSearchParams()
  if (asset) p.set('video', asset)
  if (t !== undefined && t !== null) p.set('t', String(Math.round(t * 1000) / 1000))
  if (evento) p.set('evento', evento)
  if (jugador) p.set('jugador', jugador)
  return p
}

/** Ruta para un enlace normal (permite abrir en otra pestaña). */
export function editorUrl(matchId: Id, target: EditorTarget = {}): string {
  const s = editorSearch(target).toString()
  return `/partido/${matchId}/editor${s ? `?${s}` : ''}`
}

export function openInEditor(matchId: Id, target: EditorTarget = {}): void {
  // Import diferido: el router carga las pantallas, y las pantallas usan esta función.
  void import('@/router').then(({ router }) => router.navigate(editorUrl(matchId, target)))
}
