import { useEffect, useMemo, useRef } from 'react'
import { useProject } from '@/api/queries'
import type { TaxonomyDef } from '@/api/types'
import { belongsToFocus, comboOf, resolveBindings, SHORTCUTS, taxonomyShortcuts, type Bindings, type Scope, type ShortcutDef } from './shortcuts'

export function useBindings(scope: Scope, taxonomy?: TaxonomyDef | null): Bindings & { defs: ShortcutDef[] } {
  const overrides = useProject().project?.settings.shortcuts
  return useMemo(() => {
    const defs = [...SHORTCUTS, ...(taxonomy && scope === 'editor' ? taxonomyShortcuts(taxonomy) : [])].filter((d) => d.scopes.includes(scope))
    return { defs, ...resolveBindings(defs, overrides, scope) }
  }, [overrides, scope, taxonomy])
}

/**
 * Escucha en toda la ventana. `run` recibe el id del atajo y devuelve false si no lo atiende
 * (entonces la tecla sigue su curso). No actúa al escribir en un campo ni con un diálogo abierto.
 */
export function useShortcuts(bindings: Bindings, run: (id: string) => boolean | void) {
  const live = useRef({ bindings, run })
  live.current = { bindings, run }
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.isComposing || document.querySelector('dialog[open]')) return
      const combo = comboOf(e)
      if (!combo || belongsToFocus(e.target, combo)) return
      const { bindings: b, run: go } = live.current
      const id = b.byKey.get(combo)
      if (!id || (e.repeat && !b.repeat.has(id))) return
      if (go(id) !== false) e.preventDefault()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])
}

/**
 * Tras un clic de ratón el botón se queda con el foco, y el espacio volvería a pulsarlo en vez de
 * reproducir. Se suelta el foco solo si vino del puntero: con teclado, el foco no se mueve.
 */
export function releasePointerFocus(e: React.MouseEvent) {
  if (e.detail > 0) (e.target as HTMLElement).closest('button')?.blur()
}
