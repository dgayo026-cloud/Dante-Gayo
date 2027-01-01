/** Dónde queda el foco y a qué altura queda la página cuando cambia lo que hay en ella. */
import { useEffect, useLayoutEffect, useRef, type RefObject } from 'react'
import { useLocation, useNavigationType } from 'react-router'

const lost = () => !document.activeElement || document.activeElement === document.body
function focusOn(el: HTMLElement) {
  if (!el.matches('a[href], button, input, select, textarea, summary, [tabindex]')) el.tabIndex = -1
  el.focus({ preventScroll: true })
}

/** El foco vuelve a quien lo tenía. Si ya no está, al bloque más cercano de los que lo contenían: quien va con el teclado sigue donde estaba. */
export function focusKeeper(from: Element | null = document.activeElement): () => void {
  const trail: HTMLElement[] = []
  for (let el = from; el instanceof HTMLElement && el !== document.body; el = el.parentElement) trail.push(el)
  return () => { const at = trail.find((el) => el.isConnected); if (at && lost()) focusOn(at) }
}

/** Para un bloque en el que un botón se cambia por su resultado: si desaparece lo que tenía el foco, pasa al bloque o, dentro de él, a su `near`: la fila de una lista. */
export function useKeepFocus<T extends HTMLElement>(near?: string): RefObject<T | null> {
  const box = useRef<T>(null), last = useRef<Element | null>(null), row = useRef<HTMLElement | null>(null)
  useEffect(() => {
    const seen = (e: FocusEvent) => { last.current = box.current?.contains(e.target as Node) ? (e.target as Element) : null; row.current = (near && last.current?.closest<HTMLElement>(near)) || null }
    document.addEventListener('focusin', seen)
    return () => document.removeEventListener('focusin', seen)
  }, [near])
  useEffect(() => {
    const el = box.current
    if (!el) return
    const check = () => { if (last.current && !last.current.isConnected && lost()) focusOn(row.current?.isConnected ? row.current : el) }
    check()                                             // lo que acaba de cambiar quien usa esto; lo demás, según cambie
    const watch = new MutationObserver(check)
    watch.observe(el, { childList: true, subtree: true })
    return () => watch.disconnect()
  })
  return box
}

/** Centra un elemento en su tira sin mover nada más: `scrollIntoView` arrastra también a la página. */
export function centre(strip: HTMLElement | null, el: Element | null | undefined) {
  if (!strip || !el) return
  const a = strip.getBoundingClientRect(), b = el.getBoundingClientRect()
  strip.scrollLeft += b.left + b.width / 2 - (a.left + a.width / 2)
}

const heights = new Map<string, number>()
/** Al volver atrás, la pantalla aparece a la altura a la que se dejó; una nueva empieza arriba. Cambiar un filtro no mueve nada. */
export function useScrollMemory<T extends HTMLElement>(): RefObject<T | null> {
  const box = useRef<T>(null), { key, pathname } = useLocation(), kind = useNavigationType(), before = useRef(pathname)
  useLayoutEffect(() => {
    const el = box.current
    if (!el) return
    const moved = before.current !== pathname
    before.current = pathname
    const want = kind === 'POP' ? heights.get(key) ?? 0 : moved ? 0 : el.scrollTop
    el.scrollTop = want
    const save = () => heights.set(key, el.scrollTop)
    // Lo que se enseña puede llegar después: se insiste un momento, mientras la persona no se mueva por su cuenta.
    let frame = 0
    const until = performance.now() + 2000, stop = () => cancelAnimationFrame(frame)
    const insist = () => {
      if (el.scrollTop < want) el.scrollTop = want
      if (el.scrollTop < want - 1 && performance.now() < until) frame = requestAnimationFrame(insist)
      else el.addEventListener('scroll', save)
    }
    insist()
    for (const e of ['wheel', 'touchstart', 'keydown', 'pointerdown'] as const) el.addEventListener(e, stop, { once: true, passive: true })
    return () => { stop(); el.removeEventListener('scroll', save); for (const e of ['wheel', 'touchstart', 'keydown', 'pointerdown'] as const) el.removeEventListener(e, stop) }
  }, [key, pathname, kind])
  return box
}
