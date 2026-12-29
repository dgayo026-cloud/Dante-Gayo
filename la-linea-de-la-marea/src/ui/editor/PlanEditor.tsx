import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent, type MouseEvent, type PointerEvent as ReactPointer } from 'react'
import { CLASSES, compile, count, initialState, sectorPowered, stationDanger, toGroups, trackDanger, type Board, type Id, type Scenario } from '../../engine/index.ts'
import { drawable, find, floodTurn, GRID, patch, snap, titleOf, type Kind } from '../../scenarios/draft.ts'
import { distanceToSegment, PLAN, type Point } from '../../scenarios/geometry.ts'
import { people } from '../../text/es.ts'
import { cx } from '../common.tsx'
import { Icon } from '../icons.tsx'
import { drawTerrain, drawTrack, drawTrain, INK, trackLook, type View } from '../map/draw.ts'
import { buildLayout, lineOf, pointOn } from '../map/layout.ts'
import { buildTerrain, COLS, MARGIN, ROWS, CELL, type Terrain } from '../map/terrain.ts'
import { useBench } from './bench.ts'
import { floodColor, floodPicture, type Water } from './water.ts'

/** Qué hace un clic en el plano. `via` espera las dos estaciones; `from` es la primera, cuando ya se ha elegido. */
export type Tool = { kind: 'mover' } | { kind: 'estacion' } | { kind: 'via'; from: Id | null }

interface Props {
  tool: Tool
  grid: boolean
  water: Water | null
  /** Encuadre que se conserva al ir a probar y volver. */
  view: { current: View | null }
  onPlace: (p: Point) => void
  onPick: (station: Id) => void
  onMove: (station: Id, p: Point) => void
  onNudge: (station: Id, dx: number, dy: number) => void
  onBend: (track: Id, p: Point) => void
  onCancel: () => void
}
type Grab = { kind: 'plano' } | { kind: 'estacion' | 'curva'; id: Id; dx: number; dy: number }

const at = (x: number, y: number, extra?: Record<string, string | number>) => ({ '--x': x, '--y': y, ...extra }) as CSSProperties
const ARROWS: Record<string, [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }
const shapeOf = (s: Scenario): string => JSON.stringify([s.zones.map(z => z.id), s.stations.map(x => [x.id, x.x, x.y, x.zone, x.cota]), s.tracks.map(t => [t.a, t.b, t.kind, t.zone, t.cota, t.sector, t.bend])])

/** El relieve tarda en calcularse: se rehace un poco después de soltar la estación, no mientras se arrastra. */
function useTerrain(board: Board): Terrain {
  const shape = useMemo(() => shapeOf(board.scenario), [board])
  const [built, setBuilt] = useState(() => ({ shape, terrain: buildTerrain(board) }))
  useEffect(() => {
    if (built.shape === shape) return
    const t = setTimeout(() => setBuilt({ shape, terrain: buildTerrain(board) }), 90)
    return () => clearTimeout(t)
  }, [shape, built.shape])
  return built.terrain
}

/** Plano del borrador. Se ve como en el juego, pero las estaciones se arrastran y las vías se curvan. */
export function PlanEditor({ tool, grid, water, view: kept, onPlace, onPick, onMove, onNudge, onBend, onCancel }: Props) {
  const { s, selection, select, worst } = useBench()
  const clean = useMemo(() => drawable(s), [s]), base = useMemo(() => compile(clean), [clean])
  const layout = useMemo(() => buildLayout(base), [base]), terrain = useTerrain(base)
  /** Lo que se está arrastrando. Solo pasa al borrador al soltarlo, y así se deshace de una vez. */
  const [drag, setDrag] = useState<{ kind: 'estacion' | 'curva'; id: Id; p: Point } | null>(null)
  const board = useMemo(() => {
    if (!drag) return base
    if (drag.kind === 'estacion') return compile(patch(clean, 'estacion', drag.id, drag.p))
    const t = base.track.get(drag.id), a = t && base.station.get(t.a), b = t && base.station.get(t.b)
    return a && b ? compile(patch(clean, 'tramo', drag.id, { bend: { x: drag.p.x - (a.x + b.x) / 2, y: drag.p.y - (a.y + b.y) / 2 } })) : base
  }, [base, clean, drag])
  const state = useMemo(() => initialState(board), [board])
  const [hover, setHover] = useState<Point | null>(null)
  const [panning, setPanning] = useState(false)

  const box = useRef<HTMLDivElement>(null), canvas = useRef<HTMLCanvasElement>(null), marks = useRef<HTMLDivElement>(null)
  const view = useRef<View>({ scale: 1, x: 0, y: 0, width: 0, height: 0, dpr: 1 }), touched = useRef(false)
  const land = useRef<{ key: string; terrain: Terrain | null; canvas: HTMLCanvasElement | null }>({ key: '', terrain: null, canvas: null })
  const picked = selection?.kind === 'tramo' ? board.track.get(selection.id) : undefined

  const paint = useRef(() => {})
  paint.current = () => {
    const ctx = canvas.current?.getContext('2d'), v = view.current
    if (!ctx || !v.width) return
    const u = 1 / v.scale, off = board.sectors.filter(x => !sectorPowered(board, state, x.id)).map(x => x.id)
    const place = (g: CanvasRenderingContext2D) => g.setTransform(v.scale * v.dpr, 0, 0, v.scale * v.dpr, v.x * v.dpr, v.y * v.dpr)
    const key = [v.scale, v.x, v.y, v.width, v.height, v.dpr, off.join(), JSON.stringify(state.levels)].join('|')
    const l = land.current
    if (l.key !== key || l.terrain !== terrain) {
      const c = l.canvas ?? document.createElement('canvas'), g = c.getContext('2d')!
      c.width = ctx.canvas.width; c.height = ctx.canvas.height
      g.fillStyle = INK.sea
      g.fillRect(0, 0, c.width, c.height)
      place(g)
      drawTerrain(g, terrain, { levels: state.levels, next: null, lit: x => !x || !off.includes(x), u })
      land.current = { key, terrain, canvas: c }
    }
    ctx.setTransform(1, 0, 0, 1, 0, 0)
    ctx.drawImage(land.current.canvas!, 0, 0)
    place(ctx)
    if (water) ctx.drawImage(floodPicture(terrain, water), -MARGIN - CELL / 2, -MARGIN - CELL / 2, COLS * CELL, ROWS * CELL)
    if (tool.kind === 'estacion' || drag?.kind === 'estacion') {
      ctx.strokeStyle = INK.off; ctx.globalAlpha = 0.6; ctx.lineWidth = u
      ctx.strokeRect(0, 0, PLAN.width, PLAN.height)
      if (grid) { ctx.fillStyle = INK.off; for (let y = GRID; y < PLAN.height; y += GRID) for (let x = GRID; x < PLAN.width; x += GRID) ctx.fillRect(x - u * 0.7, y - u * 0.7, u * 1.4, u * 1.4) }
      ctx.globalAlpha = 1
    }
    for (const t of board.tracks) {
      const danger = trackDanger(board, state, null, t.id)
      drawTrack(ctx, board, t, { ...trackLook(board, state, t.id, danger, sectorPowered(board, state, t.sector)), faded: false, selected: t.id === picked?.id }, null, u)
    }
    const from = tool.kind === 'via' && tool.from ? board.station.get(tool.from) : undefined
    if (from && hover) {
      ctx.beginPath(); ctx.moveTo(from.x, from.y); ctx.lineTo(hover.x, hover.y)
      ctx.strokeStyle = INK.green; ctx.lineWidth = u * 3; ctx.setLineDash([u * 9, u * 6]); ctx.stroke(); ctx.setLineDash([])
    }
    const parked: Record<Id, number> = {}
    for (const d of board.trains) {
      const st = board.station.get(d.at)!, k = parked[st.id] ?? 0
      parked[st.id] = k + 1
      drawTrain(ctx, { cls: d.cls, x: st.x, y: st.y + trainShift(st.id, k, !!st.refuge) * u, angle: 0, moving: false, stalled: false, fill: count(state.trains[d.id]!.onboard) / CLASSES[d.cls].capacity, selected: selection?.kind === 'tren' && selection.id === d.id }, u)
    }
  }
  const trainShift = (station: Id, k: number, refuge: boolean) => (layout.park.get(station) ?? 1) * ((refuge ? 33 : 30) + k * 19)

  const raf = useRef(0)
  const redraw = useCallback(() => {
    const v = view.current, m = marks.current
    if (m) { m.style.setProperty('--s', String(v.scale)); m.style.setProperty('--tx', String(v.x)); m.style.setProperty('--ty', String(v.y)); m.classList.toggle('lejos', v.scale < 0.62) }
    raf.current ||= requestAnimationFrame(() => { raf.current = 0; paint.current() })
  }, [])
  useEffect(redraw)
  useEffect(() => () => { cancelAnimationFrame(raf.current); raf.current = 0 }, [])

  const fit = useCallback(() => {
    const v = view.current, { x0, y0, x1, y1 } = base.stations.length ? layout.bounds : { x0: 0, y0: 0, x1: PLAN.width, y1: PLAN.height }
    if (!v.width) return
    // Con el agua a la vista, cada estación lleva debajo una línea más.
    const pad = v.width < 560 ? 14 : 34, foot = water ? 18 : 0
    v.scale = Math.max(0.26, Math.min(1.5, (v.width - pad * 2) / (x1 - x0), (v.height - pad * 2 - foot) / (y1 - y0)))
    v.x = v.width / 2 - ((x0 + x1) / 2) * v.scale
    v.y = (v.height - foot) / 2 - ((y0 + y1) / 2) * v.scale
    touched.current = false
    redraw()
  }, [base, layout, water, redraw])
  const zoom = useCallback((factor: number, px = view.current.width / 2, py = view.current.height / 2) => {
    const v = view.current, scale = Math.max(0.26, Math.min(3.2, v.scale * factor)), k = scale / v.scale
    v.x = px - (px - v.x) * k; v.y = py - (py - v.y) * k; v.scale = scale
    touched.current = true
    redraw()
  }, [redraw])

  const latest = useRef({ fit, zoom })
  latest.current = { fit, zoom }
  useLayoutEffect(() => {
    const el = box.current!, cv = canvas.current!
    if (kept.current) { view.current = { ...kept.current }; touched.current = true }
    const resize = () => {
      const v = view.current, w = el.clientWidth, h = el.clientHeight
      if (!w || !h) return
      v.dpr = Math.min(2, devicePixelRatio || 1)
      cv.width = Math.round(w * v.dpr); cv.height = Math.round(h * v.dpr)
      v.x += (w - v.width) / 2; v.y += (h - v.height) / 2
      v.width = w; v.height = h
      if (touched.current) { redraw(); paint.current() } else latest.current.fit()
    }
    const ro = new ResizeObserver(resize)
    ro.observe(el)
    resize()
    const wheel = (e: WheelEvent) => { e.preventDefault(); const r = el.getBoundingClientRect(); latest.current.zoom(Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.0016)), e.clientX - r.left, e.clientY - r.top) }
    el.addEventListener('wheel', wheel, { passive: false })
    return () => { ro.disconnect(); el.removeEventListener('wheel', wheel); kept.current = touched.current ? view.current : null }
  }, [redraw, kept])

  // Lo que se elige desde una lista o un aviso puede estar fuera de la vista.
  useEffect(() => {
    const v = view.current, p = selection && placeOf(base, layout, selection.kind, selection.id)
    if (!p || !v.width) return
    const x = p.x * v.scale + v.x, y = p.y * v.scale + v.y, m = 30
    if (x > m && y > m && x < v.width - m && y < v.height - m) return
    v.x = v.width / 2 - p.x * v.scale; v.y = v.height / 2 - p.y * v.scale
    touched.current = true
    redraw()
  }, [selection?.kind, selection?.id])

  const toPlan = (e: { clientX: number; clientY: number }): Point => { const r = box.current!.getBoundingClientRect(), v = view.current; return { x: (e.clientX - r.left - v.x) / v.scale, y: (e.clientY - r.top - v.y) / v.scale } }

  // Arrastre, pellizco y clic. El gesto se sigue desde la ventana para no perderlo al salir del plano.
  const pointers = useRef(new Map<number, Point>()), grab = useRef<Grab | null>(null), travel = useRef(0)
  const down = (e: ReactPointer) => {
    const el = e.target as HTMLElement
    if (e.button > 0 || el.closest('.mapa-controles')) return
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY })
    if (pointers.current.size > 1) { travel.current = 99; grab.current = { kind: 'plano' }; setDrag(null); return }
    travel.current = 0
    const held = tool.kind === 'mover' ? el.closest<HTMLElement>('[data-agarre]') : null, p = toPlan(e)
    if (!held) { grab.current = { kind: 'plano' }; return }
    const id = held.dataset.id!, kind = held.dataset.agarre as 'estacion' | 'curva'
    const from = kind === 'estacion' ? board.station.get(id)! : pointOn(board, board.track.get(id)!, 0.5)
    grab.current = { kind, id, dx: from.x - p.x, dy: from.y - p.y }
  }
  const follow = useRef<{ move: (e: PointerEvent) => void; up: (e: PointerEvent) => void }>(null!)
  follow.current = {
    move: e => {
      const old = pointers.current.get(e.pointerId), g = grab.current, v = view.current
      if (!old) return
      const now = { x: e.clientX, y: e.clientY }, step = Math.hypot(now.x - old.x, now.y - old.y)
      if (pointers.current.size === 2) {
        const gap = () => { const [p, q] = [...pointers.current.values()]; return { d: Math.hypot(p!.x - q!.x, p!.y - q!.y), x: (p!.x + q!.x) / 2, y: (p!.y + q!.y) / 2 } }
        const before = gap(); pointers.current.set(e.pointerId, now); const after = gap(), r = box.current!.getBoundingClientRect()
        if (before.d) zoom(after.d / before.d, after.x - r.left, after.y - r.top)
        return
      }
      travel.current += step
      pointers.current.set(e.pointerId, now)
      if (travel.current < 6 || !g) return
      if (g.kind === 'plano') { v.x += now.x - old.x; v.y += now.y - old.y; touched.current = true; setPanning(true); redraw(); return }
      const p = toPlan(e), to = { x: p.x + g.dx, y: p.y + g.dy }
      setDrag({ kind: g.kind, id: g.id, p: g.kind === 'estacion' ? snap(to, grid) : to })
    },
    up: e => {
      if (!pointers.current.delete(e.pointerId)) return
      if (pointers.current.size) return
      grab.current = null
      setPanning(false)
      if (!drag) return
      setDrag(null)
      if (e.type === 'pointercancel') return
      if (drag.kind === 'estacion') onMove(drag.id, drag.p); else onBend(drag.id, drag.p)
    },
  }
  useEffect(() => {
    const move = (e: PointerEvent) => follow.current.move(e), up = (e: PointerEvent) => follow.current.up(e)
    addEventListener('pointermove', move); addEventListener('pointerup', up); addEventListener('pointercancel', up)
    return () => { removeEventListener('pointermove', move); removeEventListener('pointerup', up); removeEventListener('pointercancel', up) }
  }, [])

  const click = (e: MouseEvent) => {
    if (travel.current >= 6 && e.detail > 0) { e.stopPropagation(); travel.current = 0; return }
    if (e.target !== canvas.current && e.target !== marks.current) return
    const p = toPlan(e)
    if (tool.kind === 'estacion') { onPlace(p); return }
    if (tool.kind === 'via') return
    let best: Id | null = null, d = 14 / view.current.scale
    for (const t of board.tracks) lineOf(board, t).forEach((q, i, l) => { const g = i ? distanceToSegment(p, l[i - 1]!, q) : Infinity; if (g < d) { d = g; best = t.id } })
    select(best ? { kind: 'tramo', id: best } : null)
  }
  const keys = (e: KeyboardEvent) => {
    if (e.ctrlKey || e.metaKey || e.altKey) return
    if (e.key === '+' || e.key === '=') zoom(1.2)
    else if (e.key === '-') zoom(1 / 1.2)
    else if (e.key === '0') fit()
    else if (e.key === 'Escape') onCancel()
    else return
    e.preventDefault()
  }

  const isOn = (kind: Kind, id: Id) => selection?.kind === kind && selection.id === id
  // El tirador de la curva va en el centro de la vía. Si ahí hay una compuerta, a un lado y hacia arriba, donde no tapa su rótulo.
  const bendAt = picked && tool.kind === 'mover' ? pointOn(board, picked, 0.5) : null
  let aside = { x: 0, y: 0 }
  if (bendAt && board.gatesOfTrack.get(picked!.id)?.length) {
    const p = pointOn(board, picked!, 0.45), q = pointOn(board, picked!, 0.55), l = Math.hypot(q.x - p.x, q.y - p.y) || 1, up = q.x > p.x ? 1 : -1
    aside = { x: ((q.y - p.y) / l) * 40 * up, y: (-(q.x - p.x) / l) * 40 * up }
  }
  const seats: Record<Id, number> = {}

  // En móvil la mesa esconde los mandos del plano hasta que se mueve; `data-movido` los deja siempre a la vista.
  return (
    <div className={cx('mapa', panning && 'arrastrando', tool.kind !== 'mover' && 'colocando')} data-movido="" ref={box} onPointerDown={down} onClickCapture={click} onKeyDown={keys}
      onPointerMove={tool.kind === 'mover' ? undefined : e => setHover(tool.kind === 'estacion' ? snap(toPlan(e), grid) : toPlan(e))} onPointerLeave={() => setHover(null)}>
      <canvas ref={canvas} aria-hidden="true" />
      <div className={cx('marcas', water && 'con-agua')} ref={marks} role="group" aria-label="Plano del escenario. Con una estación enfocada, las flechas la mueven e Intro la abre.">
        {board.zones.map(z => {
          const p = layout.zone.get(z.id)
          return p && s.zones.length > 0 && inUse(board, z.id) && (
            <button key={z.id} tabIndex={-1} className={cx('marca zona', isOn('zona', z.id) && 'elegida')} style={at(p.x, p.y)} onClick={() => select({ kind: 'zona', id: z.id })} aria-label={`Zona ${z.name}, agua a nivel ${z.level}`}>
              <span className="zona-nombre">{z.name}</span><span className="zona-nivel"><Icon name="ola" size={13} />{z.level}</span>
            </button>
          )
        })}
        {board.tracks.map(t => {
          const flood = water && floodTurn(water.levels, t), p = pointOn(board, t, board.gatesOfTrack.get(t.id)?.length ? 0.26 : 0.5), bad = worst('tramo', t.id) === 'error'
          if (!bad && t.crossings === undefined && (!water || flood === null)) return null
          return <span key={t.id} className="marca notas" style={at(p.x, p.y)}>
            {bad && <span className="nota grave"><Icon name="aviso" size={12} /></span>}
            {t.crossings !== undefined && !water && <span className="nota">×{Number.isFinite(t.crossings) ? t.crossings : '?'}</span>}
            {water && flood !== null && <Turn turn={flood!} water={water} />}
          </span>
        })}
        {board.stations.map(st => {
          const waiting = count(toGroups(st.waiting, st.id)), first = count(toGroups(st.waiting.filter(g => g.kind === 'prioritario'), st.id)), cap = st.refuge?.capacity
          const bad = worst('estacion', st.id) === 'error', flood = water && floodTurn(water.levels, st)
          return (
            <button key={st.id} data-estacion={st.id} data-agarre="estacion" data-id={st.id} style={at(st.x, st.y)} aria-pressed={tool.kind === 'via' ? tool.from === st.id : isOn('estacion', st.id)}
              className={cx('marca estacion', `rotulo-${layout.side.get(st.id) ?? 's'}`, st.refuge && 'refugio', st.transfer && 'transbordo', !st.refuge && !waiting && 'vacia', stationDanger(board, state, null, st.id) === 'cortada' && 'cortada',
                (isOn('estacion', st.id) || (tool.kind === 'via' && tool.from === st.id)) && 'elegida', drag?.id === st.id && 'en-mano')}
              onClick={() => (tool.kind === 'via' ? onPick(st.id) : select({ kind: 'estacion', id: st.id }))}
              onKeyDown={e => { const d = ARROWS[e.key]; if (!d || tool.kind !== 'mover' || e.ctrlKey || e.metaKey || e.altKey) return; e.preventDefault(); e.stopPropagation(); onNudge(st.id, ...d) }}
              aria-label={[st.name, st.refuge ? `refugio de ${cap} plazas` : waiting ? `esperan ${people(waiting)}` : 'sin gente esperando', bad && 'tiene errores'].filter(Boolean).join(', ')}>
              {st.refuge ? <span className="nodo"><b>{cap}</b></span>
                : <span className="nodo" style={{ '--n': Math.min(1, waiting / 90) } as CSSProperties}>{waiting > 0 && <b>{waiting}</b>}{first > 0 && <i className="cruz"><Icon name="prioritario" size={9} />{first}</i>}</span>}
              <span className="rotulo"><span className="nombre">{st.name || 'Sin nombre'}</span>
                {bad && <span className="estado grave"><Icon name="aviso" size={11} />revisar</span>}
                {water && flood !== null && <Turn turn={flood!} water={water} />}</span>
            </button>
          )
        })}
        {board.gates.map(g => {
          const t = g.track ? board.track.get(g.track) : undefined, p = t ? pointOn(board, t, 0.5) : layout.gate.get(g.id)
          return p && (
            <button key={g.id} tabIndex={-1} className={cx('marca puerta', g.closed ? 'cerrada' : 'abierta', isOn('compuerta', g.id) && 'elegida')} style={at(p.x, p.y, { '--giro': `${(layout.gateAngle.get(g.id) ?? 0) + Math.PI / 2}rad` })}
              onClick={() => select(t ? { kind: 'tramo', id: t.id } : { kind: 'compuerta', id: g.id })} aria-label={titleOf(s, 'compuerta', g)}>
              <span className="hoja" /><span className="rotulo-puerta">{g.closed ? 'cerrada' : 'compuerta'}</span>
            </button>
          )
        })}
        {board.trains.map(d => {
          const st = board.station.get(d.at)!, k = seats[st.id] ?? 0
          seats[st.id] = k + 1
          return (
            <button key={d.id} tabIndex={-1} className={cx('marca ficha', d.cls, isOn('tren', d.id) && 'elegida')} style={at(st.x, st.y, { '--baja': trainShift(st.id, k, !!st.refuge) })}
              onClick={() => select({ kind: 'tren', id: d.id })} aria-label={`${d.name}, ${CLASSES[d.cls].label.toLowerCase()}, empieza en ${st.name}`}><span>{d.name}</span></button>
          )
        })}
        {bendAt && <span className="marca curva" data-agarre="curva" data-id={picked!.id} style={at(bendAt.x, bendAt.y, { '--dx': aside.x, '--dy': aside.y })} title="Arrastra para curvar la vía"><i /></span>}
        {tool.kind === 'estacion' && hover && <span className="marca fantasma" style={at(hover.x, hover.y)}><i /></span>}
      </div>
      <div className="mapa-controles">
        <button className="icono" onClick={() => zoom(1.25)} aria-label="Acercar el plano" title="Acercar (+)"><Icon name="mas" /></button>
        <button className="icono" onClick={() => zoom(0.8)} aria-label="Alejar el plano" title="Alejar (−)"><Icon name="menos" /></button>
        <button className="icono" onClick={fit} aria-label="Encuadrar toda la red" title="Encuadrar (0)"><Icon name="encuadrar" /></button>
      </div>
    </div>
  )
}

const Turn = ({ turn, water }: { turn: number; water: Water }) => <span className="turno-agua" style={{ '--tono': floodColor(turn, water) } as CSSProperties}>{turn ? `turno ${turn}` : 'ya'}</span>

/** Una zona solo tiene sitio en el plano por lo que hay en ella. */
const inUse = (b: Board, zone: Id) => b.stations.some(x => x.zone === zone) || b.tracks.some(x => x.zone === zone)
/** Sitio del plano donde está algo, si tiene uno. */
function placeOf(b: Board, layout: ReturnType<typeof buildLayout>, kind: Kind, id: Id): Point | undefined {
  if (kind === 'estacion') return b.station.get(id)
  if (kind === 'tren') { const t = find(b.scenario, 'tren', id); return t && b.station.get(t.at) }
  if (kind === 'tramo') { const t = b.track.get(id); return t && pointOn(b, t, 0.5) }
  if (kind === 'compuerta') return layout.gate.get(id)
  return kind === 'zona' && inUse(b, id) ? layout.zone.get(id) : undefined
}
