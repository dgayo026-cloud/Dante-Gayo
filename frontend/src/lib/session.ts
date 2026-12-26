/** Lo que se recuerda mientras esta pestaña siga abierta: dónde estabas y lo que tienes a medio escribir. Nunca datos del partido. */
import { useCallback, useEffect, useRef, useState } from 'react'
import { useSearchParams } from 'react-router'

const PREFIX = 'entrelineas.'
export function readSession<V>(key: string): V | null {
  try { return JSON.parse(sessionStorage.getItem(PREFIX + key) ?? 'null') as V | null } catch { return null }
}
/** `null` lo olvida. Sin espacio o con el almacén bloqueado, se sigue trabajando igual. */
export function writeSession(key: string, value: unknown) {
  try { if (value === null) sessionStorage.removeItem(PREFIX + key); else sessionStorage.setItem(PREFIX + key, JSON.stringify(value)) } catch { /* sin almacén */ }
}

type Place<K extends string> = Record<K, string | null>
/**
 * Qué se está viendo en una pantalla del partido. Va en la dirección, para recargar, compartir o volver con «Atrás», y en la
 * sesión, para encontrarlo igual al volver por la pestaña. Manda la dirección si dice algo.
 */
export function usePlace<K extends string>(screen: string, names: readonly K[]): [Place<K>, (patch: Partial<Place<K>>) => void] {
  const [params, setParams] = useSearchParams()
  const [place, setPlace] = useState<Place<K>>(() => {
    const url = Object.fromEntries(names.map((n) => [n, params.get(n)])) as Place<K>
    return names.some((n) => url[n]) ? url : { ...url, ...readSession<Place<K>>(screen) }
  })
  const live = useRef({ place, setParams, here: true })
  live.current.setParams = setParams
  useEffect(() => { const x = live.current; x.here = true; return () => { x.here = false } }, [])
  return [place, useCallback((patch) => {
    const next = { ...live.current.place, ...patch }
    live.current.place = next
    setPlace(next); writeSession(screen, next)
    // Algo que termina cuando ya se está en otra pantalla (guardar una revisión) no puede cambiarle a esa la dirección.
    if (live.current.here) live.current.setParams((p) => {
      for (const [k, v] of Object.entries(next) as [string, string | null][]) if (v) p.set(k, v); else p.delete(k)
      return p
    }, { replace: true, preventScrollReset: true })
  }, [screen])]
}
