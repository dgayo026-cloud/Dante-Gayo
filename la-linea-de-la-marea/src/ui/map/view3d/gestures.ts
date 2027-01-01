// Ratón, dedos, rueda y teclas sobre la cámara. El suelo va siempre pegado al cursor o al dedo; lo demás se ajusta con la sensibilidad.
import type { Rig } from './rig.ts'

export interface Hooks {
  /** La cámara ha cambiado y hay que pintar. */
  wake: () => void
  /** Clic o toque en un punto vacío del plano. */
  tap: (x: number, y: number) => void
  mode: (m: 'arrastrando' | 'girando' | null) => void
  /** Elementos sobre los que un clic es un toque en el plano. */
  ground: (target: EventTarget | null) => boolean
}
interface Finger { x: number; y: number }
/** Cuánto hay que mover para que deje de ser un clic. El dedo tiembla más que el ratón. */
const SLOP = { mouse: 6, touch: 8 }
/** Giro de los dedos, en radianes, antes de empezar a girar el plano. Evita que gire al acercar. */
const TWIST = 0.14

export function attachPointer(el: HTMLElement, rig: Rig, on: Hooks): () => void {
  const active = new Map<number, Finger>()
  let start: Finger = { x: 0, y: 0 }, moved = false, orbit = false, slop = SLOP.mouse, turned = -Infinity
  let pair: { from: [Finger, Finger]; last: { mid: Finger; gap: number; angle: number }; kind: null | 'pinza' | 'inclinar'; news: Map<number, number>; twist: number; free: boolean } | null = null
  const local = (e: { clientX: number; clientY: number }): Finger => { const r = el.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top } }
  const two = () => { const [p, q] = [...active.values()] as [Finger, Finger]; return { p, q, mid: { x: (p.x + q.x) / 2, y: (p.y + q.y) / 2 }, gap: Math.hypot(p.x - q.x, p.y - q.y), angle: Math.atan2(q.y - p.y, q.x - p.x) } }

  const down = (e: PointerEvent) => {
    // Ni el botón derecho ni el dedo mandan un clic al soltar: lo que quedara del arrastre anterior se olvida aquí.
    if (!active.size) moved = false
    if ((e.target as HTMLElement).closest('.mapa-controles')) return
    if (active.size >= 2) return
    const p = local(e)
    active.set(e.pointerId, p)
    if (active.size === 2) {
      const t = two()
      pair = { from: [{ ...t.p }, { ...t.q }], last: t, kind: null, news: new Map([...active.keys()].map(id => [id, 0])), twist: 0, free: false }
      moved = true
      on.mode('arrastrando')
      return
    }
    start = p
    slop = e.pointerType === 'mouse' ? SLOP.mouse : SLOP.touch
    orbit = e.button === 1 || e.button === 2 || (!rig.flat && (e.shiftKey || e.ctrlKey))
    if (e.button === 1) e.preventDefault()
    rig.hold(p.x, p.y)
    on.wake()
  }
  const move = (e: PointerEvent) => {
    const old = active.get(e.pointerId)
    if (!old) return
    // El botón se soltó con la ventana en segundo plano: sin esto, el plano se quedaría pegado al cursor.
    if (e.pointerType === 'mouse' && e.buttons === 0) { active.clear(); rig.halt(); rig.held = false; on.mode(null); on.wake(); return }
    const p = local(e)
    active.set(e.pointerId, p)
    if (pair && active.size === 2) { pair.news.set(e.pointerId, pair.news.get(e.pointerId)! + 1); both(e.timeStamp); on.wake(); return }
    if (!moved) {
      if (Math.hypot(p.x - start.x, p.y - start.y) < slop) return
      moved = true
      on.mode(orbit ? 'girando' : 'arrastrando')
      if (orbit) { rig.orbit(p.x - start.x, p.y - start.y, e.timeStamp); on.wake(); return }
    }
    if (orbit) rig.orbit(p.x - old.x, p.y - old.y, e.timeStamp)
    else rig.drag(p.x, p.y, e.timeStamp)
    on.wake()
  }
  const both = (t: number) => {
    const g = pair!, now = two()
    if (!g.kind) {
      // Los dos dedos suben o bajan a la par: se inclina. Cualquier otra cosa es pinza.
      const a = { x: now.p.x - g.from[0].x, y: now.p.y - g.from[0].y }, b = { x: now.q.x - g.from[1].x, y: now.q.y - g.from[1].y }
      const far = Math.max(Math.hypot(a.x, a.y), Math.hypot(b.x, b.y))
      if (far < 8) return
      // Cada dedo avisa por su cuenta: con la noticia de uno solo aún no se sabe qué hace el otro.
      const news = [...g.news.values()]
      if (Math.min(...news) === 0 && Math.max(...news) < 2) return
      const level = Math.abs(Math.sin(now.angle)) < 0.75, together = a.y * b.y > 0 && Math.abs(a.y) > 1.6 * Math.abs(a.x) && Math.abs(b.y) > 1.6 * Math.abs(b.x)
      if (level && !together && Math.min(Math.hypot(a.x, a.y), Math.hypot(b.x, b.y)) < 2 && far < 16) return
      g.kind = !rig.flat && level && together ? 'inclinar' : 'pinza'
      if (g.kind === 'inclinar') on.mode('girando')
    }
    if (g.kind === 'inclinar') rig.orbit(0, now.mid.y - g.last.mid.y, t)
    else {
      let turn = now.angle - g.last.angle
      if (turn > Math.PI) turn -= Math.PI * 2
      if (turn < -Math.PI) turn += Math.PI * 2
      g.twist += turn
      if (!g.free && Math.abs(g.twist) > TWIST) { g.free = true; turn = 0 }
      rig.pinch(g.last.mid, now.mid, now.gap / Math.max(1, g.last.gap), g.free ? turn : 0, t)
    }
    g.last = now
  }
  const up = (e: PointerEvent) => {
    if (!active.delete(e.pointerId)) return
    if (pair) {
      pair = null
      const rest = [...active.values()][0]!
      orbit = false
      rig.hold(rest.x, rest.y)
    } else if (moved) { rig.release(e.timeStamp); if (orbit) turned = e.timeStamp }
    else rig.drop()
    if (!active.size) on.mode(null)
    on.wake()
  }
  // Un arrastre que termina sobre una estación no es un clic.
  const click = (e: MouseEvent) => {
    if (moved && e.detail > 0) { e.stopPropagation(); e.preventDefault(); moved = false; return }
    if (on.ground(e.target)) { const p = local(e); on.tap(p.x, p.y) }
  }
  const twice = (e: MouseEvent) => { if (on.ground(e.target)) { const p = local(e); rig.zoom(e.shiftKey ? 1 / 1.8 : 1.8, p.x, p.y); on.wake() } }
  const wheel = (e: WheelEvent) => {
    e.preventDefault()
    const p = local(e), pixels = e.deltaY * (e.deltaMode === 1 ? 32 : e.deltaMode === 2 ? rig.height : 1)
    // Con Ctrl llega el pellizco del panel táctil, que manda pasos mucho más cortos.
    const step = Math.max(-0.6, Math.min(0.6, -pixels * (e.ctrlKey ? 0.01 : 0.0016) * rig.sense))
    rig.zoom(Math.exp(step), p.x, p.y)
    on.wake()
  }
  // En Windows el menú sale al soltar el botón derecho, y girando es fácil soltarlo fuera del plano.
  const menu = (e: Event) => { if (el.contains(e.target as Node) || (orbit && active.size) || e.timeStamp - turned < 100) e.preventDefault() }
  el.addEventListener('pointerdown', down)
  window.addEventListener('pointermove', move)
  window.addEventListener('pointerup', up)
  window.addEventListener('pointercancel', up)
  el.addEventListener('click', click, true)
  el.addEventListener('dblclick', twice)
  el.addEventListener('wheel', wheel, { passive: false })
  window.addEventListener('contextmenu', menu, true)
  return () => {
    el.removeEventListener('pointerdown', down)
    window.removeEventListener('pointermove', move)
    window.removeEventListener('pointerup', up)
    window.removeEventListener('pointercancel', up)
    el.removeEventListener('click', click, true)
    el.removeEventListener('dblclick', twice)
    el.removeEventListener('wheel', wheel)
    window.removeEventListener('contextmenu', menu, true)
  }
}

type Axis = 'x' | 'z' | 'yaw' | 'pitch' | 'zoom'
const HELD: Record<string, [Axis, number]> = { q: ['yaw', -1], e: ['yaw', 1], r: ['pitch', 1], f: ['pitch', -1] }
const PAN: Record<string, [Axis, number]> = { ArrowLeft: ['x', -1], ArrowRight: ['x', 1], ArrowUp: ['z', -1], ArrowDown: ['z', 1] }

/** Teclas de la cámara. Valen en toda la pantalla, salvo al escribir o con un diálogo abierto. */
export function attachKeys(rig: Rig, on: { wake: () => void; fit: () => void }): () => void {
  const pressed = new Map<string, [Axis, number]>()
  const steer = (t: number) => {
    const sum = { x: 0, z: 0, yaw: 0, pitch: 0, zoom: 0 }
    for (const [axis, v] of pressed.values()) sum[axis] += v
    rig.steer(sum, t)
    on.wake()
  }
  const down = (e: KeyboardEvent) => {
    const field = e.target as HTMLElement
    if (e.ctrlKey || e.metaKey || e.altKey || field.closest?.('select, textarea, dialog, input:not([type=radio], [type=checkbox], [type=range])') || document.querySelector('dialog[open]')) return
    // En un grupo de opciones o una barra, las flechas son suyas.
    if (PAN[e.key] && field.closest?.('input')) return
    const hold = e.shiftKey && PAN[e.key] ? PAN[e.key] : HELD[e.key.toLowerCase()]
    if (hold) { if (!pressed.has(e.code)) { pressed.set(e.code, hold); steer(e.timeStamp) } }
    else if (e.key === '+' || e.key === '=') { rig.zoom(1.2); on.wake() }
    else if (e.key === '-') { rig.zoom(1 / 1.2); on.wake() }
    else if (e.key === '0') on.fit()
    else return
    e.preventDefault()
    e.stopImmediatePropagation()
  }
  const up = (e: KeyboardEvent) => { if (pressed.delete(e.code)) steer(e.timeStamp); if (e.key === 'Shift') for (const [k, v] of pressed) if (v[0] === 'x' || v[0] === 'z') { pressed.delete(k); steer(e.timeStamp) } }
  const drop = () => { if (pressed.size) { pressed.clear(); steer(performance.now()) } }
  window.addEventListener('keydown', down, true)
  window.addEventListener('keyup', up, true)
  window.addEventListener('blur', drop)
  return () => { drop(); window.removeEventListener('keydown', down, true); window.removeEventListener('keyup', up, true); window.removeEventListener('blur', drop) }
}
