import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent, type ReactNode } from 'react'
import {
  CLASSES, count, countKind, sectorPowered, stationDanger, trackDanger, trainStatus,
  type Board, type Forecast, type GameState, type Id,
} from '../../engine/index.ts'
import { people, statusText, trackName, turns } from '../../text/es.ts'
import { useApp } from '../app/context.ts'
import { Icon } from '../icons.tsx'
import type { Playback } from '../playback.ts'
import type { RouteOverlay } from './draw.ts'
import { buildLayout, labelSides } from './layout.ts'
import { LENGTH, piles } from './trains.ts'
import { attachKeys, attachPointer } from './view3d/gestures.ts'
import { canDo3d } from './view3d/support.ts'
import { Stage, type View } from './stage.ts'

export type Selection = { kind: 'tren' | 'estacion' | 'tramo' | 'compuerta' | 'zona'; id: Id }
export type { RouteOverlay } from './draw.ts'

const layouts = new WeakMap<Board, ReturnType<typeof buildLayout>>()
const layoutOf = (b: Board) => { let l = layouts.get(b); if (!l) layouts.set(b, (l = buildLayout(b))); return l }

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

const cx = (...c: (string | false | null | undefined)[]) => c.filter(Boolean).join(' ')

/** Hacia dónde se aparta el nivel de una zona, de más cerca a más lejos. */
const ASIDE = [16, 24, 32, 42, 54, 68].flatMap(r => Array.from({ length: 16 }, (_, i) => [r * Math.sin((i * Math.PI) / 8), r * Math.cos((i * Math.PI) / 8)] as const))

const CLASS_LENGTH = Object.entries(LENGTH)
/** Sitios del nombre de un tren cuando a su derecha no cabe. */
const PLACES = ['a-la-izquierda', 'a-los-pies', 'encima']

/** Aparta el nombre de los trenes que, a la derecha, taparía el de una estación u otro tren. Con el plano lejos los
 *  símbolos se juntan, y en 3D las estaciones se levantan sobre lo que tienen detrás: el nivel de cada zona, que es lo
 *  que menos ocupa, busca al lado un sitio donde se lea.
 *  `stay`: estaciones cuyo nombre no se cambia de lado, porque al otro tapaba el número de un tren. */
function dodge(marks: HTMLElement, lines: DOMRect[], stay = new Set<HTMLElement>()) {
  const trains = [...marks.querySelectorAll<HTMLElement>('[data-tren]')]
  for (const el of trains) el.classList.remove(...PLACES)
  // En 3D cada tren se dibuja con su tamaño en la escena: el número de uno no puede caer sobre los vagones de otro.
  const solid = !!marks.closest('.plano-3d'), shared = (r: DOMRect, o: DOMRect) => Math.max(0, Math.min(r.right, o.right) - Math.max(r.left, o.left)) * Math.max(0, Math.min(r.bottom, o.bottom) - Math.max(r.top, o.top))
  const bodies = trains.map(el => {
    const r = el.getBoundingClientRect(), half = solid ? Math.max(0, (parseFloat(el.style.getPropertyValue('--medio')) || 0) - 8) : CLASS_LENGTH.find(([c]) => el.classList.contains(c))![1] / 2
    return new DOMRect(r.left + 30 - half, r.top + r.height / 2 - 7, half * 2, 14)
  })
  const flipped: { el: HTMLElement; r: DOMRect }[] = []
  if (marks.classList.contains('lejos')) {
    // Con las estaciones tan juntas, un nombre puede caer sobre la gente que espera en la de al lado: se pone al otro lado de la suya.
    const all = [...marks.querySelectorAll<HTMLElement>('.estacion')].map(el => ({ el, name: el.querySelector('.rotulo')!, node: el.querySelector('.nodo')!.getBoundingClientRect() })), put: DOMRect[] = []
    for (const q of all) q.el.classList.remove('nombre-encima', 'nombre-debajo', 'aviso-breve', 'cede', 'cede-mas')
    const beneath = new Map<HTMLElement, HTMLElement[]>()
    for (const q of all) {
      const cost = (r: DOMRect) => all.reduce((n, o) => n + (o === q ? 0 : 3 * shared(r, o.node)), 0) + put.reduce((n, o) => n + shared(r, o), 0) + bodies.reduce((n, o) => n + 3 * shared(r, o), 0)
      let r = q.name.getBoundingClientRect()
      const n = r.width ? cost(r) : 0
      if (n > 30 && !stay.has(q.el)) {
        const other = r.top < q.node.top ? 'nombre-debajo' : 'nombre-encima'
        q.el.classList.add(other)
        const moved = q.name.getBoundingClientRect()
        if (cost(moved) < n * 0.6) { r = moved; flipped.push({ el: q.el, r }) } else q.el.classList.remove(other)
      }
      put.push(r)
      // Lo que aún pise la cuenta de otra estación pasa por debajo de ella, y el aviso se queda en el icono y el número.
      const onto = (r: DOMRect) => all.reduce((n, o) => n + (o === q ? 0 : shared(r, o.node)), 0), note = q.name.querySelector<HTMLElement>('.estado')
      if (note) {
        note.style.translate = ''
        const bad = (dx = 0) => { const r = note.getBoundingClientRect(); return onto(new DOMRect(r.x + dx, r.y, r.width, r.height)) / (r.width * r.height) }
        if (bad() > 0.15) {
          q.el.classList.add('aviso-breve')
          const dx = [0, 12, -12, 20, -20, 28, -28, 36, -36].reduce((a, b) => (bad(b) < bad(a) - 0.05 ? b : a), 0)
          if (dx) note.style.translate = `${dx}px 0`
        }
      }
      beneath.set(q.el, all.filter(o => o !== q && shared(r, o.node) > 12).map(o => o.el))
    }
    for (const [el, over] of beneath) if (over.length) el.classList.add(over.some(o => beneath.get(o)!.length && !beneath.get(o)!.includes(el)) ? 'cede-mas' : 'cede')
  }
  const taken = [...marks.querySelectorAll('.estacion .rotulo, .estacion .nodo, .nota')].map(x => x.getBoundingClientRect())
  // El tejado de un refugio sobresale de su cartel.
  for (const x of marks.querySelectorAll('.refugio .nodo')) { const r = x.getBoundingClientRect(); taken.push(new DOMRect(r.x, r.y - 11, r.width, 11)) }
  const text = (el: HTMLElement) => { const p = el.children[0]!.getBoundingClientRect(), q = el.children[1]!.getBoundingClientRect(), a = p.width ? p : q; return new DOMRect(Math.min(a.left, q.left), a.top, Math.max(a.right, q.right) - Math.min(a.left, q.left), a.height) }
  const edge = marks.getBoundingClientRect(), outside = (r: DOMRect) => (r.width * r.height - shared(r, edge)) * 2
  const covered = (r: DOMRect) => taken.reduce((n, o) => n + shared(r, o), outside(r))
  for (const el of marks.querySelectorAll<HTMLElement>('.puerta')) {
    const name = el.querySelector('.rotulo-puerta')!, body = el.getBoundingClientRect()
    el.classList.remove('nombre-arriba')
    const under = name.getBoundingClientRect(), n = covered(under)
    if (n > 10) { el.classList.add('nombre-arriba'); if (covered(name.getBoundingClientRect()) >= n) el.classList.remove('nombre-arriba') }
    taken.push(name.getBoundingClientRect(), new DOMRect(body.x + 8, body.y + 8, Math.max(0, body.width - 16), Math.max(0, body.height - 16)))
  }
  // Las estaciones van por encima: detrás de una, el número no se ve.
  const nodes = [...marks.querySelectorAll('.estacion .nodo')].map(x => x.getBoundingClientRect())
  for (const [i, el] of trains.entries()) {
    const over = (r: DOMRect) => bodies.reduce((n, o, k) => n + (k === i || !solid ? 0 : 3 * shared(r, o)), nodes.reduce((n, o) => n + 2 * shared(r, o), 0))
    let box = text(el), least = covered(box) + over(box), chosen = ''
    for (const place of PLACES) {
      if (least <= 20) break
      el.classList.remove(...PLACES)
      el.classList.add(place)
      const other = text(el), cost = covered(other) + over(other)
      if (cost < least) { box = other; least = cost; chosen = place }
    }
    el.classList.remove(...PLACES)
    if (chosen) el.classList.add(chosen)
    taken.push(box)
    const hit = flipped.filter(q => shared(q.r, box) > box.width * box.height * 0.25)
    if (hit.length) { for (const q of hit) stay.add(q.el); return dodge(marks, lines, stay) }
  }
  // Las estaciones llevan reborde y los trenes se dibujan en el lienzo, dentro de la parte vacía de su botón.
  const pad = (el: Element, x: number, y: number) => { const r = el.getBoundingClientRect(); taken.push(new DOMRect(r.x - x, r.y - y, r.width + x * 2, r.height + y * 2)) }
  for (const el of marks.querySelectorAll('.nota')) pad(el, 1, 1)
  for (const el of marks.querySelectorAll('.estacion .nodo')) pad(el, 5, 5)
  for (const el of trains) pad(el, 0, -12)
  taken.push(...lines)
  const all = marks.classList.contains('lejos') || lines.length > 0
  for (const el of marks.querySelectorAll<HTMLElement>('.zona')) {
    el.style.translate = ''
    if (!all) continue
    const p = el.querySelector('.zona-nivel')!.getBoundingClientRect(), q = el.querySelector('.zona-nombre')!.getBoundingClientRect(), named = q.width > 0
    const r = named ? new DOMRect(Math.min(p.x, q.x), q.y, Math.max(p.right, q.right) - Math.min(p.x, q.x), p.bottom - q.y) : p
    // Si la zona ha quedado fuera de la vista, su nivel se queda con ella.
    if (!shared(r, edge)) continue
    let best = covered(r), spot: readonly [number, number] = [0, 0]
    for (const [dx, dy] of ASIDE) { if (best < 4) break; const c = covered(new DOMRect(r.x + dx, r.y + dy, r.width, r.height)); if (c < best - 4) { best = c; spot = [dx, dy] } }
    if (spot[0] || spot[1]) el.style.translate = `${spot[0]}px ${spot[1]}px`
    taken.push(new DOMRect(r.x + spot[0], r.y + spot[1], r.width, r.height))
  }
}

export function CityMap(props: CityMapProps) {
  const { board: b, state: s, forecast: f = null, playback = null, selection = null, dispatching = null, etas = {}, highlight = null, pending, onSelect, backdrop } = props
  const layout = layoutOf(b), groups = piles(b, s), { prefs } = useApp()
  const box = useRef<HTMLDivElement>(null), screen = useRef<HTMLDivElement>(null), marks = useRef<HTMLDivElement>(null)
  const [failed, setFailed] = useState(false), [attempt, setAttempt] = useState(0), [step, setStep] = useState(0)
  const flat = prefs.flatMap || failed || !canDo3d()
  const [mode, setMode] = useState<string | null>(null)
  const latest = useRef(props)
  latest.current = props
  const camera = useRef({ sense: 1, still: false })
  camera.current = { sense: prefs.cameraSense, still: props.still }
  const stage = useRef<Stage>(null)

  // Quien vuelve a marcar el plano en 3D pide que se intente otra vez.
  const losses = useRef({ n: 0, at: 0 }), asked = useRef(prefs.flatMap), view = useRef<{ b: Board; flat: boolean; at: View } | null>(null)
  useEffect(() => { if (asked.current === prefs.flatMap) return; asked.current = prefs.flatMap; losses.current.n = 0; setFailed(false) }, [prefs.flatMap])

  // La cámara y el lienzo. Si se pierde el contexto de vídeo se rehace; si falla tres veces seguidas, queda el plano en 2D.
  useLayoutEffect(() => {
    let undo = () => {}
    const build = () => {
      let made: Stage
      try {
        made = new Stage({
          board: b, layout, flat, box: box.current!, screen: screen.current!, marks: marks.current!, props: () => latest.current, dodge,
          view: view.current?.b === b && view.current.flat === flat ? view.current.at : null, turned: setStep,
          lost: () => {
            const l = losses.current, now = performance.now()
            l.n = now - l.at > 30_000 ? 1 : l.n + 1
            l.at = now
            if (l.n < 3) setAttempt(attempt + 1); else setFailed(true)
          },
        })
      } catch (e) { console.warn('Plano 3D no disponible:', e); setFailed(true); return }
      stage.current = made
      made.tune(camera.current)
      const off = backdrop ? [] : [
        attachPointer(box.current!, made.rig, {
          wake: made.wake, mode: setMode, ground: t => t instanceof HTMLCanvasElement || t === marks.current,
          tap: (x, y) => latest.current.onSelect?.(made.pick(x, y), false),
        }),
        attachKeys(made.rig, { wake: made.wake, fit: made.fit }),
      ]
      undo = () => { for (const f of off) f(); view.current = { b, flat, at: made.view }; made.dispose(); stage.current = null }
    }
    if (!backdrop) { build(); return () => undo() }
    // De fondo no hay prisa: primero sale la pantalla y después se levanta la ciudad. Si en esta pantalla no se ve, ni eso.
    let wait: ReturnType<typeof setTimeout>, soon = 0
    const seen = new ResizeObserver(() => { if (!box.current?.clientWidth) return; seen.disconnect(); soon = requestAnimationFrame(() => { wait = setTimeout(build) }) })
    seen.observe(box.current!)
    return () => { seen.disconnect(); cancelAnimationFrame(soon); clearTimeout(wait); undo() }
  }, [b, layout, flat, attempt, backdrop])
  useLayoutEffect(() => { stage.current?.tune(camera.current) }, [prefs.cameraSense, props.still])
  // Tras cada cambio los botones tienen que estar en su sitio antes de que el navegador pinte.
  useLayoutEffect(() => { stage.current?.changed() })
  const sides = useMemo(() => labelSides(b, layout, flat ? 0 : step), [b, layout, flat, step])

  // Teclado: un solo alto de tabulador; las flechas saltan al elemento más próximo en esa dirección.
  const onKey = (e: KeyboardEvent) => {
    if (e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return
    const dir = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key]
    if (!dir) return
    e.preventDefault()
    const all = [...marks.current!.querySelectorAll<HTMLElement>('button')]
    const middle = (el: HTMLElement) => { const r = el.getBoundingClientRect(); return stage.current?.spot(el) ?? { x: r.left + r.width / 2, y: r.top + r.height / 2 } }
    const here = document.activeElement as HTMLElement, a = middle(here)
    let best: HTMLElement | null = null, cost = Infinity
    for (const el of all) {
      if (el === here) continue
      const r = middle(el), dx = r.x - a.x, dy = r.y - a.y
      const along = dx * dir[0]! + dy * dir[1]!, side = Math.abs(dx * dir[1]!) + Math.abs(dy * dir[0]!)
      if (along <= 2) continue
      // Lo que queda casi de lado solo vale si no hay nada mejor en esa dirección.
      const c = along + side * 2.2 + (side > along * 1.5 ? 1000 : 0)
      if (c < cost) { cost = c; best = el }
    }
    best?.focus({ preventScroll: true })
  }
  /** Con el plano acercado, lo que recibe el foco del teclado se trae a la vista. */
  const reveal = (el: HTMLElement) => { if (el.matches(':focus-visible')) stage.current?.reveal(el) }

  const pick = (sel: Selection) => (e: { shiftKey: boolean }) => onSelect?.(sel, e.shiftKey)
  const isSel = (kind: Selection['kind'], id: Id) => selection?.kind === kind && selection.id === id
  // Una vía no tiene botón propio: se entra por uno de sus extremos.
  const firstTab = selection && selection.kind !== 'tramo' ? `${selection.kind}:${selection.id}` : `estacion:${selection ? b.track.get(selection.id)?.a : b.stations[0]?.id}`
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
    <div className={cx('mapa', flat ? 'plano-2d' : 'plano-3d', mode, backdrop && 'de-fondo', goes && 'eligiendo')} ref={box} onKeyDown={backdrop ? undefined : onKey}>
      <div className="lienzo" ref={screen} aria-hidden="true" />
      <div className="marcas" ref={marks} inert={backdrop} role="group" onFocus={backdrop ? undefined : e => reveal(e.target)} aria-label="Plano de la red. Usa las flechas para moverte entre estaciones, trenes y compuertas.">
        {!backdrop && b.zones.map(z => {
          const lv = s.levels[z.id] ?? 0, next = f?.steps[0]?.state.levels[z.id] ?? lv, up = next - lv
          const cotas = [...b.stations.filter(x => x.zone === z.id).map(x => x.cota), ...b.tracks.filter(x => x.zone === z.id).map(x => x.cota)]
          const low = cotas.length ? Math.min(...cotas) : 1
          return (
            <button key={z.id} className={cx('marca zona', isSel('zona', z.id) && 'elegida', highlight === z.id && 'senalada', lv >= low ? 'alta' : up > 0 && lv + up * 2 >= low && 'sube')} data-marca={`zona:${z.id}`}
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
          return <span key={t.id} className="marca notas" title={trackName(b, t.id)} data-marca={`notas:${t.id}`}>{notes}</span>
        })}
        {stations.map(({ st, danger, waiting, first, inside, cap, isolated, soon, label }) => (
          <button key={st.id} data-estacion={st.id} data-marca={`estacion:${st.id}`} tabIndex={tab(`estacion:${st.id}`)} aria-pressed={isSel('estacion', st.id)}
            className={cx('marca estacion', `rotulo-${sides.get(st.id)}`, layout.park.get(st.id)! * Math.cos(((flat ? 0 : step) * Math.PI) / 4) > 0 && 'tren-abajo', st.refuge && 'refugio', st.transfer && 'transbordo', danger !== 'segura' && danger, isolated && 'aislada',
              !st.refuge && !waiting && 'vacia', isSel('estacion', st.id) && 'elegida', highlight === st.id && 'senalada', etas[st.id] && 'destino')}
            onClick={pick({ kind: 'estacion', id: st.id })} aria-label={goes ? `Enviar ${goes.name} a ${label}` : label}>
            {st.refuge
              ? <span className="nodo"><i className="llenado" style={{ height: `${cap ? (inside / cap) * 100 : 0}%` }} /><b>{inside}</b><small>/{cap}</small></span>
              : <span className="nodo" style={{ '--n': Math.min(1, waiting / 90) } as CSSProperties}>{waiting > 0 && <b>{waiting}</b>}{first > 0 && <i className="cruz"><Icon name="prioritario" size={9} />{first}</i>}</span>}
            <span className="rotulo">
              <span className="nombre">{st.name}</span>
              {danger === 'cortada' ? <span className="estado grave"><Icon name="ola" size={11} /><i>inundada</i></span>
                : isolated ? <span className="estado grave"><Icon name="candado" size={11} /><i>aislada</i></span>
                  : soon ? <span className="estado riesgo"><Icon name="ola" size={11} /><i>en </i>{soon}</span> : null}
              {etas[st.id] && <span className="estado llegada"><Icon name="bandera" size={11} />{etas[st.id]}</span>}
            </span>
          </button>
        ))}
        {b.gates.map(g => {
          const gs = s.gates[g.id]!, next = gs === 'abierta' ? 'se cierra' : 'se abre'
          return (
            <button key={g.id} className={cx('marca puerta', gs, pending?.has(g.id) && 'pendiente', isSel('compuerta', g.id) && 'elegida', highlight === g.id && 'senalada')} data-marca={`compuerta:${g.id}`} style={{ '--giro': `${layout.gateAngle.get(g.id)! + Math.PI / 2}rad` } as CSSProperties}
              tabIndex={tab(`compuerta:${g.id}`)} onClick={pick({ kind: 'compuerta', id: g.id })} aria-label={`${g.name}: ${gs}${pending?.has(g.id) ? `, ${next}` : ''}`}>
              <span className="hoja" /><span className="rotulo-puerta">{pending?.has(g.id) ? next : gs === 'abierta' ? 'compuerta' : gs}</span>
            </button>
          )
        })}
        {b.trains.map(d => {
          const n = count(s.trains[d.id]!.onboard), x = trainStatus(b, s, d.id), place = s.trains[d.id]!.place
          const pile = place.kind === 'station' ? groups.get(place.station)! : [], piled = pile.length > 2 && (pile.at(-1) === d.id ? 'monton' : 'apilada')
          return (
            <button key={d.id} data-tren={d.id} data-marca={`tren:${d.id}`} className={cx('marca ficha', d.cls, piled, isSel('tren', d.id) && 'elegida', highlight === d.id && 'senalada', x.kind === 'varado' && 'varado')}
              tabIndex={tab(`tren:${d.id}`)} onClick={pick({ kind: 'tren', id: d.id })}
              aria-label={`${d.name}, ${CLASSES[d.cls].label.toLowerCase()}: ${n} de ${CLASSES[d.cls].capacity} plazas. ${statusText(b, x)}`}>
              <span>{d.name}</span><b data-monton={piled === 'monton' ? `×${pile.length}` : undefined}>{n}</b>
            </button>
          )
        })}
        {playback?.stage === 'gente' && playback.turn?.result.events.map((e, i) => {
          if (e.type !== 'sube' && e.type !== 'baja' && e.type !== 'transbordo') return null
          return <span key={i} className={cx('marca flota', e.type)} data-marca={`estacion:${e.station}`} aria-hidden="true">{e.type === 'sube' ? `−${e.n}` : `+${e.n}`}</span>
        })}
      </div>
      {!backdrop && (
        <div className="mapa-controles">
          <button className="icono" onClick={() => stage.current?.zoomIn()} aria-label="Acercar el plano" title="Acercar (+)"><Icon name="mas" /></button>
          <button className="icono" onClick={() => stage.current?.zoom(0.8)} aria-label="Alejar el plano" title="Alejar (−)"><Icon name="menos" /></button>
          <button className="icono" onClick={() => stage.current?.fit()} aria-label="Encuadrar toda la red" title="Encuadrar (0)"><Icon name="encuadrar" /></button>
          {!flat && <>
            <button className="icono giro" onClick={() => stage.current?.spin(-1)} aria-label="Girar el plano a la izquierda" title="Girar a la izquierda (Q)"><Icon name="girar-izquierda" /></button>
            <button className="icono giro" onClick={() => stage.current?.spin(1)} aria-label="Girar el plano a la derecha" title="Girar a la derecha (E)"><Icon name="girar-derecha" /></button>
            <button className="icono giro" onClick={() => stage.current?.tilt()} aria-label="Cambiar entre vista inclinada y vista desde arriba" title="Vista inclinada o desde arriba (R y F)"><Icon name="inclinar" /></button>
          </>}
        </div>
      )}
      {props.children}
    </div>
  )
}
