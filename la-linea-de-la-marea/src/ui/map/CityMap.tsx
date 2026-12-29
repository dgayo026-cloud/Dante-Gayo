import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent, type ReactNode } from 'react'
import {
  CLASSES, count, countKind, sectorPowered, stationDanger, trackDanger, trainStatus,
  type Board, type Forecast, type GameState, type Id, type TrainClass,
} from '../../engine/index.ts'
import { distanceToSegment } from '../../scenarios/geometry.ts'
import { people, statusText, trackName, turns } from '../../text/es.ts'
import { Icon } from '../icons.tsx'
import type { Playback } from '../playback.ts'
import { drawRain, drawRoute, drawTerrain, drawTrack, drawTrain, INK, trackLook, type RouteOverlay, type TrainSprite, type View } from './draw.ts'
import { buildLayout, lineOf, pointOn } from './layout.ts'
import { buildTerrain, type Terrain } from './terrain.ts'

export type Selection = { kind: 'tren' | 'estacion' | 'tramo' | 'compuerta' | 'zona'; id: Id }
export type { RouteOverlay } from './draw.ts'

const layouts = new WeakMap<Board, ReturnType<typeof buildLayout>>()
const terrains = new WeakMap<Board, Terrain>()
const layoutOf = (b: Board) => { let l = layouts.get(b); if (!l) layouts.set(b, (l = buildLayout(b))); return l }
const terrainOf = (b: Board) => { let t = terrains.get(b); if (!t) terrains.set(b, (t = buildTerrain(b))); return t }

export interface CityMapProps {
  board: Board
  state: GameState
  forecast?: Forecast | null
  playback?: Playback | null
  selection?: Selection | null
  /** Tren cuyo destino se está eligiendo: cambia lo que dicen los botones de estación. */
  dispatching?: Id | null
  routes?: RouteOverlay[]
  /** Llegadas previstas que se rotulan junto a la estación. */
  etas?: Record<Id, string>
  /** Elemento señalado por el tutorial o por un aviso. */
  highlight?: Id | null
  /** Compuertas con una orden en cola: se rotula lo que van a hacer. */
  pending?: ReadonlySet<Id>
  onSelect?: (s: Selection | null, extend: boolean) => void
  /** Sin movimiento: ni lluvia ni flechas en marcha. */
  still: boolean
  rain: boolean
  /** Solo de fondo: no se puede tocar ni tiene controles. */
  backdrop?: boolean
  children?: ReactNode
}

const at = (x: number, y: number, extra?: Record<string, string | number>) => ({ '--x': x, '--y': y, ...extra }) as CSSProperties
const cx = (...c: (string | false | null | undefined)[]) => c.filter(Boolean).join(' ')

/** Hacia dónde se aparta el nivel de una zona, de más cerca a más lejos. */
const ASIDE = [16, 28, 40, 54, 68].flatMap(r => [[0, r], [0, -r], [r, 0], [-r, 0], [r * 0.8, r * 0.8], [-r * 0.8, r * 0.8], [r * 0.8, -r * 0.8], [-r * 0.8, -r * 0.8]] as const)

/** Pasa a la izquierda el nombre de los trenes que, a la derecha, taparía el de una estación u otro tren. Con el plano lejos los
 *  símbolos se juntan: el nivel de cada zona, que es lo que menos ocupa, busca al lado un sitio donde se lea. */
function dodge(marks: HTMLElement) {
  const trains = [...marks.querySelectorAll<HTMLElement>('[data-tren]')]
  for (const el of trains) el.classList.remove('a-la-izquierda')
  const taken = [...marks.querySelectorAll('.estacion .rotulo, .estacion .nodo, .rotulo-puerta')].map(x => x.getBoundingClientRect())
  const text = (el: HTMLElement) => { const p = el.children[0]!.getBoundingClientRect(), q = el.children[1]!.getBoundingClientRect(), a = p.width ? p : q; return new DOMRect(Math.min(a.left, q.left), a.top, Math.max(a.right, q.right) - Math.min(a.left, q.left), a.height) }
  const edge = marks.getBoundingClientRect(), outside = (r: DOMRect) => (Math.max(0, r.right - edge.right) + Math.max(0, edge.left - r.left)) * r.height
  const covered = (r: DOMRect) => taken.reduce((n, o) => n + Math.max(0, Math.min(r.right, o.right) - Math.max(r.left, o.left)) * Math.max(0, Math.min(r.bottom, o.bottom) - Math.max(r.top, o.top)), outside(r))
  for (const el of trains) {
    let box = text(el)
    const right = covered(box)
    if (right > 20) {
      el.classList.add('a-la-izquierda')
      const other = text(el)
      if (covered(other) < right) box = other; else el.classList.remove('a-la-izquierda')
    }
    taken.push(box)
  }
  // Las estaciones llevan reborde y los trenes se dibujan en el lienzo, dentro de la parte vacía de su botón.
  const pad = (el: Element, x: number, y: number) => { const r = el.getBoundingClientRect(); taken.push(new DOMRect(r.x - x, r.y - y, r.width + x * 2, r.height + y * 2)) }
  for (const el of marks.querySelectorAll('.nota')) pad(el, 1, 1)
  for (const el of marks.querySelectorAll('.estacion .nodo')) pad(el, 5, 5)
  for (const el of trains) pad(el, 0, -12)
  const far = marks.classList.contains('lejos')
  for (const el of marks.querySelectorAll<HTMLElement>('.zona')) {
    el.style.translate = ''
    if (!far) continue
    const r = el.querySelector('.zona-nivel')!.getBoundingClientRect()
    let best = covered(r), spot: readonly [number, number] = [0, 0]
    for (const [dx, dy] of ASIDE) { if (best < 4) break; const c = covered(new DOMRect(r.x + dx, r.y + dy, r.width, r.height)); if (c < best - 4) { best = c; spot = [dx, dy] } }
    if (spot[0] || spot[1]) el.style.translate = `${spot[0]}px ${spot[1]}px`
    taken.push(new DOMRect(r.x + spot[0], r.y + spot[1], r.width, r.height))
  }
}

export function CityMap(props: CityMapProps) {
  const { board: b, state: s, forecast: f = null, playback = null, selection = null, dispatching = null, etas = {}, highlight = null, pending, onSelect, backdrop } = props
  const layout = layoutOf(b), groups = piles(b, s)
  const box = useRef<HTMLDivElement>(null), canvas = useRef<HTMLCanvasElement>(null), marks = useRef<HTMLDivElement>(null)
  const view = useRef<View>({ scale: 1, x: 0, y: 0, width: 0, height: 0, dpr: 1 })
  const touched = useRef(false)
  const dirty = useRef(true)
  const cache = useRef<{ key: string; canvas: HTMLCanvasElement } | null>(null)
  const latest = useRef(props)
  latest.current = props
  dirty.current = true
  const [dragging, setDragging] = useState(false)

  const apply = useCallback(() => {
    const v = view.current, m = marks.current
    if (m) { m.style.setProperty('--s', String(v.scale)); m.style.setProperty('--tx', String(v.x)); m.style.setProperty('--ty', String(v.y)); m.classList.toggle('lejos', v.scale < FAR) }
    box.current?.toggleAttribute('data-movido', touched.current)
    dirty.current = true
  }, [])

  const fit = useCallback(() => {
    const v = view.current, { x0, y0, x1, y1 } = layout.bounds
    if (!v.width) return
    // Las pantallas que ponen algo encima del plano reservan su sitio desde la hoja de estilos.
    const css = getComputedStyle(box.current!), free = (side: string) => parseFloat(css.getPropertyValue(`--libre-${side}`)) || 0
    const left = free('izquierda'), right = free('derecha'), top = free('arriba') * v.height / 100, bottom = free('abajo') * v.height / 100
    const w = v.width - left - right, h = v.height - top - bottom
    const narrow = v.width < 560, padX = narrow ? 26 : 22, padY = narrow ? 14 : 22
    const s1 = Math.min((w - padX * 2) / (x1 - x0), (h - padY * 2) / (y1 - y0))
    v.scale = Math.max(0.3, Math.min(1.5, s1))
    v.x = left + w / 2 - ((x0 + x1) / 2) * v.scale
    v.y = top + h / 2 - ((y0 + y1) / 2) * v.scale
    touched.current = false
    apply()
  }, [layout, apply, backdrop])

  const zoom = useCallback((factor: number, px?: number, py?: number) => {
    const v = view.current, x = px ?? v.width / 2, y = py ?? v.height / 2
    const scale = Math.max(0.26, Math.min(3.2, v.scale * factor)), k = scale / v.scale
    v.x = x - (x - v.x) * k
    v.y = y - (y - v.y) * k
    v.scale = scale
    touched.current = true
    apply()
  }, [apply])

  useLayoutEffect(() => {
    const el = box.current!, cv = canvas.current!
    const resize = () => {
      const v = view.current, w = el.clientWidth, h = el.clientHeight
      if (!w || !h) return
      const dpr = Math.min(2, window.devicePixelRatio || 1)
      const dx = (w - v.width) / 2, dy = (h - v.height) / 2
      v.width = w; v.height = h; v.dpr = dpr
      cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr)
      if (touched.current) { v.x += dx; v.y += dy; apply() } else fit()
    }
    const ro = new ResizeObserver(resize)
    ro.observe(el)
    resize()
    return () => ro.disconnect()
  }, [fit, apply])

  // Bucle de dibujo. Solo repinta si algo ha cambiado o si hay algo en movimiento.
  useEffect(() => {
    const ctx = canvas.current!.getContext('2d')!
    let raf = 0, last = 0
    const frame = (now: number) => {
      raf = requestAnimationFrame(frame)
      const p = latest.current, pb = p.playback, playing = !!pb && pb.stage !== 'fin'
      const ambient = !p.still && (p.rain || (p.routes ?? []).some(r => r.strong))
      if (!dirty.current && !playing && !(ambient && now - last > 45)) return
      if (document.hidden) return
      const settled = dirty.current && !playing
      dirty.current = false
      last = now
      paint(ctx, b, terrainOf(b), p, view.current, cache, now)
      const sprites = trainSprites(b, p, view.current.scale)
      for (const el of marks.current?.querySelectorAll<HTMLElement>('[data-tren]') ?? []) {
        const sp = sprites.get(el.dataset.tren!)
        if (sp) { el.style.setProperty('--x', String(sp.x)); el.style.setProperty('--y', String(sp.y)) }
      }
      if (settled && marks.current) dodge(marks.current)
    }
    raf = requestAnimationFrame(frame)
    return () => cancelAnimationFrame(raf)
  }, [b])

  // Arrastre con ratón o dedo, pellizco y rueda alrededor del cursor.
  useEffect(() => {
    if (backdrop) return
    const el = box.current!
    const active = new Map<number, { x: number; y: number }>()
    let moved = 0, gap = 0
    const local = (e: PointerEvent | WheelEvent) => { const r = el.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top } }
    const down = (e: PointerEvent) => {
      if (e.button > 0 || (e.target as HTMLElement).closest('.mapa-controles')) return
      active.set(e.pointerId, local(e))
      if (active.size === 1) moved = 0
      if (active.size === 2) { const [p, q] = [...active.values()]; gap = Math.hypot(p!.x - q!.x, p!.y - q!.y); moved = 99 }
    }
    const move = (e: PointerEvent) => {
      const old = active.get(e.pointerId)
      if (!old) return
      const p = local(e), v = view.current
      if (active.size === 1) {
        moved += Math.abs(p.x - old.x) + Math.abs(p.y - old.y)
        if (moved > 6) { v.x += p.x - old.x; v.y += p.y - old.y; touched.current = true; setDragging(true); apply() }
      }
      active.set(e.pointerId, p)
      if (active.size === 2) {
        const [a, c] = [...active.values()], g = Math.hypot(a!.x - c!.x, a!.y - c!.y)
        if (gap) zoom(g / gap, (a!.x + c!.x) / 2, (a!.y + c!.y) / 2)
        gap = g
      }
    }
    const up = (e: PointerEvent) => { active.delete(e.pointerId); gap = 0; if (!active.size) setDragging(false) }
    // Un arrastre que termina sobre una estación no es un clic.
    const click = (e: MouseEvent) => {
      if (moved > 6 && e.detail > 0) { e.stopPropagation(); e.preventDefault(); moved = 0; return }
      if (e.target !== canvas.current && e.target !== marks.current) return
      const r = el.getBoundingClientRect(), v = view.current
      const p = { x: (e.clientX - r.left - v.x) / v.scale, y: (e.clientY - r.top - v.y) / v.scale }
      let best: Id | null = null, d = 14 / v.scale
      for (const t of b.tracks) { const l = lineOf(b, t); for (let i = 1; i < l.length; i++) { const g = distanceToSegment(p, l[i - 1]!, l[i]!); if (g < d) { d = g; best = t.id } } }
      latest.current.onSelect?.(best ? { kind: 'tramo', id: best } : null, false)
    }
    const wheel = (e: WheelEvent) => { e.preventDefault(); const p = local(e); zoom(Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.0016)), p.x, p.y) }
    el.addEventListener('pointerdown', down)
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
    window.addEventListener('pointercancel', up)
    el.addEventListener('click', click, true)
    el.addEventListener('wheel', wheel, { passive: false })
    return () => {
      el.removeEventListener('pointerdown', down)
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
      window.removeEventListener('pointercancel', up)
      el.removeEventListener('click', click, true)
      el.removeEventListener('wheel', wheel)
    }
  }, [b, apply, zoom, backdrop])

  // Teclado: un solo alto de tabulador; las flechas saltan al elemento más próximo en esa dirección.
  const onKey = (e: KeyboardEvent) => {
    if (e.ctrlKey || e.metaKey || e.altKey) return
    if (e.key === '+' || e.key === '=') { e.preventDefault(); zoom(1.2) }
    else if (e.key === '-') { e.preventDefault(); zoom(1 / 1.2) }
    else if (e.key === '0') { e.preventDefault(); fit() }
    const dir = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key]
    if (!dir) return
    e.preventDefault()
    const all = [...marks.current!.querySelectorAll<HTMLElement>('button')]
    const here = document.activeElement as HTMLElement, a = here.getBoundingClientRect()
    const ox = a.left + a.width / 2, oy = a.top + a.height / 2
    let best: HTMLElement | null = null, cost = Infinity
    for (const el of all) {
      if (el === here) continue
      const r = el.getBoundingClientRect(), dx = r.left + r.width / 2 - ox, dy = r.top + r.height / 2 - oy
      const along = dx * dir[0]! + dy * dir[1]!, side = Math.abs(dx * dir[1]!) + Math.abs(dy * dir[0]!)
      if (along <= 2) continue
      const c = along + side * 2.2
      if (c < cost) { cost = c; best = el }
    }
    best?.focus({ preventScroll: true })
  }
  /** Con el plano acercado, lo que recibe el foco del teclado se trae a la vista. */
  const reveal = (el: HTMLElement) => {
    if (!el.matches(':focus-visible')) return
    const r = el.getBoundingClientRect(), o = box.current!.getBoundingClientRect(), v = view.current, edge = Math.min(70, o.width / 4, o.height / 4)
    const x = r.left + r.width / 2 - o.left, y = r.top + r.height / 2 - o.top
    const dx = x < edge ? edge - x : x > o.width - edge ? o.width - edge - x : 0, dy = y < edge ? edge - y : y > o.height - edge ? o.height - edge - y : 0
    if (dx || dy) { v.x += dx; v.y += dy; touched.current = true; apply() }
  }

  const pick = (sel: Selection) => (e: { shiftKey: boolean }) => onSelect?.(sel, e.shiftKey)
  const isSel = (kind: Selection['kind'], id: Id) => selection?.kind === kind && selection.id === id
  const firstTab = selection ? `${selection.kind}:${selection.id}` : `estacion:${b.stations[0]?.id}`
  const tab = (key: string) => (key === firstTab ? 0 : -1)
  const goes = dispatching ? b.train.get(dispatching) : undefined

  const stations = useMemo(() => b.stations.map(st => {
    const danger = stationDanger(b, s, f, st.id)
    const waiting = count(s.waiting[st.id] ?? []), first = countKind(s.waiting[st.id] ?? [], 'prioritario')
    const inside = count(s.sheltered[st.id] ?? []), cap = st.refuge?.capacity ?? 0
    const isolated = s.isolated.includes(st.id), flood = f?.floodAt[st.id]
    const soon = danger === 'riesgo' && flood !== undefined ? flood - s.turn : null
    const label = [
      st.name + (st.refuge ? `, refugio: ${inside} de ${cap} plazas ocupadas` : waiting ? `: esperan ${people(waiting)}${first ? `, ${first} con prioridad` : ''}` : ': sin gente esperando'),
      danger === 'cortada' ? 'Inundada' : soon ? `Se inunda en ${turns(soon)}` : danger === 'riesgo' ? 'En riesgo' : '',
      isolated ? 'Aislada' : '', st.transfer ? 'Permite transbordo' : '',
    ].filter(Boolean).join('. ')
    return { st, danger, waiting, first, inside, cap, isolated, soon, label }
  }), [b, s, f])

  return (
    <div className={cx('mapa', dragging && 'arrastrando', backdrop && 'de-fondo', goes && 'eligiendo')} ref={box} onKeyDown={backdrop ? undefined : onKey}>
      <canvas ref={canvas} aria-hidden="true" />
      <div className="marcas" ref={marks} inert={backdrop} role="group" onFocus={backdrop ? undefined : e => reveal(e.target)} aria-label="Plano de la red. Usa las flechas para moverte entre estaciones, trenes y compuertas.">
        {!backdrop && b.zones.map(z => {
          const p = layout.zone.get(z.id)!, lv = s.levels[z.id] ?? 0, next = f?.steps[0]?.state.levels[z.id] ?? lv, up = next - lv
          const cotas = [...b.stations.filter(x => x.zone === z.id).map(x => x.cota), ...b.tracks.filter(x => x.zone === z.id).map(x => x.cota)]
          const low = cotas.length ? Math.min(...cotas) : 1
          return (
            <button key={z.id} className={cx('marca zona', isSel('zona', z.id) && 'elegida', highlight === z.id && 'senalada', lv >= low ? 'alta' : up > 0 && lv + up * 2 >= low && 'sube')} style={at(p.x, p.y)}
              tabIndex={tab(`zona:${z.id}`)} onClick={pick({ kind: 'zona', id: z.id })}
              aria-label={`Zona ${z.name}: agua a nivel ${lv}${up ? `, próximo turno ${next}` : ''}. Primera cota: ${low}`}>
              <span className="zona-nombre">{z.name}</span>
              <span className="zona-nivel"><Icon name="ola" size={13} />{lv}{up !== 0 && <em>{up > 0 ? `+${up}` : up}</em>}</span>
            </button>
          )
        })}
        {b.tracks.map(t => {
          const cut = f?.cutAt[t.id], st = s.tracks[t.id]!, sees = trackDanger(b, s, f, t.id)
          const powered = sectorPowered(b, f?.during[0] ?? s, t.sector)
          const notes: ReactNode[] = []
          if (sees === 'riesgo' && cut !== undefined) notes.push(<span key="c" className="nota riesgo"><Icon name="ola" size={12} />{cut - s.turn}</span>)
          if (st.crossings !== null) notes.push(<span key="x" className={cx('nota', st.crossings <= 1 && 'grave')}>×{st.crossings}</span>)
          if (st.blocked > 0) notes.push(<span key="o" className="nota grave"><Icon name="aviso" size={12} />{st.blocked}</span>)
          if (!powered && sees !== 'cortada') notes.push(<span key="p" className="nota apagada"><Icon name="rayo" size={11} />sin corriente</span>)
          if (!notes.length) return null
          const gate = (b.gatesOfTrack.get(t.id)?.length ?? 0) > 0
          const p = pointOn(b, t, gate ? 0.26 : 0.5), a = pointOn(b, t, 0.45), c = pointOn(b, t, 0.55), l = Math.hypot(c.x - a.x, c.y - a.y) || 1
          return <span key={t.id} className="marca notas" title={trackName(b, t.id)} style={at(p.x, p.y, { '--dx': ((c.y - a.y) / l) * 21, '--dy': (-(c.x - a.x) / l) * 21 })}>{notes}</span>
        })}
        {stations.map(({ st, danger, waiting, first, inside, cap, isolated, soon, label }) => (
          <button key={st.id} data-estacion={st.id} tabIndex={tab(`estacion:${st.id}`)} style={at(st.x, st.y)} aria-pressed={isSel('estacion', st.id)}
            className={cx('marca estacion', `rotulo-${layout.side.get(st.id)}`, st.refuge && 'refugio', st.transfer && 'transbordo', danger !== 'segura' && danger, isolated && 'aislada',
              !st.refuge && !waiting && 'vacia', isSel('estacion', st.id) && 'elegida', highlight === st.id && 'senalada', etas[st.id] && 'destino')}
            onClick={pick({ kind: 'estacion', id: st.id })} aria-label={goes ? `Enviar ${goes.name} a ${label}` : label}>
            {st.refuge
              ? <span className="nodo"><i className="llenado" style={{ height: `${cap ? (inside / cap) * 100 : 0}%` }} /><b>{inside}</b><small>/{cap}</small></span>
              : <span className="nodo" style={{ '--n': Math.min(1, waiting / 90) } as CSSProperties}>{waiting > 0 && <b>{waiting}</b>}{first > 0 && <i className="cruz"><Icon name="prioritario" size={9} />{first}</i>}</span>}
            <span className="rotulo">
              <span className="nombre">{st.name}</span>
              {danger === 'cortada' ? <span className="estado grave"><Icon name="ola" size={11} />inundada</span>
                : isolated ? <span className="estado grave"><Icon name="candado" size={11} />aislada</span>
                  : soon ? <span className="estado riesgo"><Icon name="ola" size={11} />en {soon}</span> : null}
              {etas[st.id] && <span className="estado llegada"><Icon name="bandera" size={11} />{etas[st.id]}</span>}
            </span>
          </button>
        ))}
        {b.gates.map(g => {
          const p = layout.gate.get(g.id)!, gs = s.gates[g.id]!, next = gs === 'abierta' ? 'se cierra' : 'se abre'
          return (
            <button key={g.id} className={cx('marca puerta', gs, pending?.has(g.id) && 'pendiente', isSel('compuerta', g.id) && 'elegida', highlight === g.id && 'senalada')} style={at(p.x, p.y, { '--giro': `${layout.gateAngle.get(g.id)! + Math.PI / 2}rad` })}
              tabIndex={tab(`compuerta:${g.id}`)} onClick={pick({ kind: 'compuerta', id: g.id })} aria-label={`${g.name}: ${gs}${pending?.has(g.id) ? `, ${next}` : ''}`}>
              <span className="hoja" /><span className="rotulo-puerta">{pending?.has(g.id) ? next : gs === 'abierta' ? 'compuerta' : gs}</span>
            </button>
          )
        })}
        {b.trains.map(d => {
          const n = count(s.trains[d.id]!.onboard), x = trainStatus(b, s, d.id), place = s.trains[d.id]!.place
          const pile = place.kind === 'station' ? groups.get(place.station)! : [], piled = pile.length > 2 && (pile.at(-1) === d.id ? 'monton' : 'apilada')
          return (
            <button key={d.id} data-tren={d.id} style={at(0, 0)} className={cx('marca ficha', d.cls, piled, isSel('tren', d.id) && 'elegida', highlight === d.id && 'senalada', x.kind === 'varado' && 'varado')}
              tabIndex={tab(`tren:${d.id}`)} onClick={pick({ kind: 'tren', id: d.id })}
              aria-label={`${d.name}, ${CLASSES[d.cls].label.toLowerCase()}: ${n} de ${CLASSES[d.cls].capacity} plazas. ${statusText(b, x)}`}>
              <span>{d.name}</span><b data-monton={piled === 'monton' ? `×${pile.length}` : undefined}>{n}</b>
            </button>
          )
        })}
        {playback?.stage === 'gente' && playback.turn?.result.events.map((e, i) => {
          if (e.type !== 'sube' && e.type !== 'baja' && e.type !== 'transbordo') return null
          const st = b.station.get(e.station!)!
          return <span key={i} className={cx('marca flota', e.type)} style={at(st.x, st.y)} aria-hidden="true">{e.type === 'sube' ? `−${e.n}` : `+${e.n}`}</span>
        })}
      </div>
      {!backdrop && (
        <div className="mapa-controles">
          <button className="icono" onClick={() => zoom(view.current.width < 560 && !touched.current ? 1.7 : 1.25)} aria-label="Acercar el plano" title="Acercar (+)"><Icon name="mas" /></button>
          <button className="icono" onClick={() => zoom(0.8)} aria-label="Alejar el plano" title="Alejar (−)"><Icon name="menos" /></button>
          <button className="icono" onClick={fit} aria-label="Encuadrar toda la red" title="Encuadrar (0)"><Icon name="encuadrar" /></button>
        </div>
      )}
      {props.children}
    </div>
  )
}

const LENGTH: Record<TrainClass, number> = { ligero: 17, metropolitano: 36, evacuacion: 55 }

/** Por debajo de esta escala el plano esconde rótulos y recoge en un montón los trenes de una misma estación. */
const FAR = 0.62
const piles = (b: Board, s: GameState): Map<Id, Id[]> => {
  const out = new Map<Id, Id[]>()
  for (const d of b.trains) { const at = s.trains[d.id]!.place; if (at.kind === 'station') out.set(at.station, [...(out.get(at.station) ?? []), d.id]) }
  return out
}

/** Posición de cada tren en el plano, también a mitad de una animación. */
function trainSprites(b: Board, p: CityMapProps, scale: number): Map<Id, TrainSprite> {
  const out = new Map<Id, TrainSprite>(), u = 1 / scale, layout = layoutOf(b)
  const pb = p.playback, running = !!pb && pb.stage !== 'fin'
  const parked: Record<Id, number> = {}, far = scale < FAR, pile = piles(b, running ? pb.turn!.result.state : p.state)
  for (const d of b.trains) {
    const t = p.state.trains[d.id]!
    const base = { cls: d.cls, fill: count(t.onboard) / CLASSES[d.cls].capacity, stalled: trainStatus(b, p.state, d.id).kind === 'varado', selected: p.selection?.kind === 'tren' && p.selection.id === d.id }
    const move = running && pb.stage !== 'gente' && pb.stage !== 'agua' ? pb.turn?.result.moves.find(m => m.train === d.id) : undefined
    const place = running ? pb.turn!.result.state.trains[d.id]!.place : t.place
    const along = (track: Id, from: Id, q: number, moving: boolean) => {
      const def = b.track.get(track)!, forward = def.a === from
      // Se deja sitio a la estación en los extremos.
      const inset = Math.min(0.3, ((LENGTH[d.cls] / 2 + 20) * u) / Math.max(1, length(b, track)))
      const k = inset + q * (1 - inset * 2), a = pointOn(b, def, forward ? k : 1 - k), c = pointOn(b, def, forward ? Math.min(1, k + 0.04) : Math.max(0, 1 - k - 0.04))
      out.set(d.id, { ...base, x: a.x, y: a.y, angle: Math.atan2(c.y - a.y, c.x - a.x), moving })
    }
    if (move) { along(move.track, move.from, move.p0 + (move.p1 - move.p0) * pb!.clock.move, move.p1 > move.p0); continue }
    if (place.kind === 'track') { along(place.track, place.from, place.progress / place.total, true); continue }
    const st = b.station.get(place.station)!, k = parked[st.id] ?? 0, dir = layout.park.get(st.id)!
    parked[st.id] = k + 1
    out.set(d.id, { ...base, x: st.x, y: st.y + dir * (st.refuge ? 33 : 30) * u + dir * k * (far && pile.get(st.id)!.length > 2 ? 6 : 19) * u, angle: 0, moving: false })
  }
  return out
}
const lengths = new WeakMap<Board, Map<Id, number>>()
function length(b: Board, track: Id): number {
  let m = lengths.get(b)
  if (!m) { m = new Map(b.tracks.map(t => { const l = lineOf(b, t); return [t.id, l.reduce((n, p, i) => (i ? n + Math.hypot(p.x - l[i - 1]!.x, p.y - l[i - 1]!.y) : 0), 0)] })); lengths.set(b, m) }
  return m.get(track) ?? 1
}

function paint(ctx: CanvasRenderingContext2D, b: Board, terrain: Terrain, p: CityMapProps, v: View, cache: { current: { key: string; canvas: HTMLCanvasElement } | null }, now: number): void {
  if (!v.width) return
  const u = 1 / v.scale, s = p.state, f = p.forecast ?? null, pb = p.playback
  const playing = !!pb && pb.stage !== 'fin' && !!pb.turn
  // Durante la subida del agua se interpola entre el turno anterior y el nuevo.
  let levels = s.levels
  if (playing) {
    const a = pb.turn!.previous.levels, c = pb.turn!.result.state.levels, k = pb.clock.water
    levels = Object.fromEntries(Object.keys(c).map(z => [z, (a[z] ?? 0) + ((c[z] ?? 0) - (a[z] ?? 0)) * k]))
  }
  const next = !playing && f?.steps[0] ? f.steps[0].state.levels : null
  // Con las órdenes en cola ya aplicadas: una cesión enseña lo que apaga antes de avanzar.
  const live = f?.during[0] ?? s, dark = b.sectors.filter(x => !sectorPowered(b, live, x.id)).map(x => x.id)
  const key = [v.scale, v.x, v.y, v.width, v.height, v.dpr, dark.join(), Object.values(levels).map(n => n.toFixed(3)).join(), next ? Object.values(next).join() : ''].join('|')

  if (cache.current?.key !== key) {
    const c = cache.current?.canvas ?? document.createElement('canvas')
    c.width = ctx.canvas.width; c.height = ctx.canvas.height
    const g = c.getContext('2d')!
    g.setTransform(1, 0, 0, 1, 0, 0)
    g.fillStyle = INK.sea
    g.fillRect(0, 0, c.width, c.height)
    g.setTransform(v.scale * v.dpr, 0, 0, v.scale * v.dpr, v.x * v.dpr, v.y * v.dpr)
    drawTerrain(g, terrain, { levels, next, lit: x => !x || !dark.includes(x), u })
    cache.current = { key, canvas: c }
  }
  ctx.setTransform(1, 0, 0, 1, 0, 0)
  ctx.drawImage(cache.current.canvas, 0, 0)
  if (p.rain && !p.still) { ctx.setTransform(v.dpr, 0, 0, v.dpr, 0, 0); drawRain(ctx, v.width, v.height, now) }
  ctx.setTransform(v.scale * v.dpr, 0, 0, v.scale * v.dpr, v.x * v.dpr, v.y * v.dpr)

  const picked = p.selection?.kind === 'tren' ? p.selection.id : null
  const cls = picked ? b.train.get(picked)!.cls : null
  for (const t of b.tracks) {
    const look = trackLook(b, s, t.id, trackDanger(b, s, f, t.id), sectorPowered(b, live, t.sector))
    drawTrack(ctx, b, t, { ...look, faded: !!cls && !!t.classes && !t.classes.includes(cls), selected: (p.selection?.kind === 'tramo' && p.selection.id === t.id) || p.highlight === t.id }, cls, u)
  }
  const list = [...(p.routes ?? [])].sort((x, y) => Number(x.strong) - Number(y.strong))
  if (!playing) for (const r of list) drawRoute(ctx, b, r, u, p.still ? 0 : (now / 900) % 1)
  for (const sp of trainSprites(b, p, v.scale).values()) drawTrain(ctx, sp, u)
}
