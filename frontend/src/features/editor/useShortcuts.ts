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
    // Desplegable o casilla enfocados con el ratón. Conservan el foco después de elegir, y la tecla siguiente cambiaría su valor
    // en vez de etiquetar. A quien llega con el tabulador se le respeta: ahí las teclas sí son del campo.
    let clicked: Element | null = null
    const onPointer = (e: PointerEvent) => {
      const el = e.target instanceof Element ? e.target : null
      clicked = el?.closest('label')?.control ?? el?.closest('select, input') ?? null
      if (!clicked?.matches('select, input:is([type="checkbox"], [type="radio"])')) clicked = null
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Tab') clicked = null
      if (e.defaultPrevented || e.isComposing || document.querySelector('dialog[open]')) return
      const combo = comboOf(e)
      const free = clicked !== null && clicked === e.target
      if (!combo || (!free && belongsToFocus(e.target, combo))) return
      if (free) (e.target as HTMLElement).blur()
      const { bindings: b, run: go } = live.current
      const id = b.byKey.get(combo)
      if (!id || (e.repeat && !b.repeat.has(id))) return
      if (go(id) !== false) e.preventDefault()
    }
    window.addEventListener('pointerdown', onPointer, true)
    window.addEventListener('keydown', onKey)
    return () => { window.removeEventListener('pointerdown', onPointer, true); window.removeEventListener('keydown', onKey) }
  }, [])
}

/**
 * Tras un clic de ratón el botón se queda con el foco, y el espacio volvería a pulsarlo en vez de
 * reproducir. Se suelta el foco solo si vino del puntero: con teclado, el foco no se mueve.
 */
export function releasePointerFocus(e: React.MouseEvent) {
  if (e.detail > 0) (e.target as HTMLElement).closest('button')?.blur()
}
