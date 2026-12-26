import { useCallback, useEffect, useRef } from 'react'
import { useSearchParams } from 'react-router'
import type { Id } from '@/api/types'
import { editorSearch, type EditorTarget } from './openInEditor'

export function readTarget(p: URLSearchParams): EditorTarget {
  const raw = p.get('t'), t = raw === null || raw === '' ? null : Number(raw)
  return { asset: p.get('video') as Id | null, t: t !== null && Number.isFinite(t) && t >= 0 ? t : null, evento: p.get('evento'), jugador: p.get('jugador') }
}

/**
 * La dirección refleja dónde estás (vídeo, instante, evento y jugador) sin llenar el historial.
 * `apply` se llama cuando otra pantalla o el botón Atrás piden un sitio distinto.
 */
export function useUrlState(read: () => EditorTarget, apply: (target: EditorTarget) => void) {
  const [params, setParams] = useSearchParams()
  const written = useRef(params.toString())
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)
  const live = useRef({ read, apply, setParams })
  live.current = { read, apply, setParams }
  useEffect(() => () => clearTimeout(timer.current), [])

  const now = params.toString()
  useEffect(() => {
    if (now === written.current) return
    written.current = now
    clearTimeout(timer.current)
    live.current.apply(readTarget(new URLSearchParams(now)))
  }, [now])

  /** Pide actualizar la dirección cuando se asiente el movimiento. */
  return useCallback(() => {
    clearTimeout(timer.current)
    timer.current = setTimeout(() => {
      const next = editorSearch(live.current.read()), text = next.toString()
      if (text === written.current) return
      written.current = text
      live.current.setParams(next, { replace: true, preventScrollReset: true })
    }, 450)
  }, [])
}
