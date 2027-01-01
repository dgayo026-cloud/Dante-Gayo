// Une la cámara, el lienzo (3D o 2D) y los botones que van encima. Vive mientras vive el plano en pantalla.
import { sectorPowered, trackDanger, travelTime, type Board, type Id } from '../../engine/index.ts'
import { distanceToSegment } from '../../scenarios/geometry.ts'
import type { CityMapProps, Selection } from './CityMap.tsx'
import { trackLook, type RouteOverlay, type TrainSprite } from './draw.ts'
import { flatSprite, FlatPainter } from './flat.ts'
import { pointOn, type MapLayout } from './layout.ts'
import { buildTerrain, sample, type Terrain } from './terrain.ts'
import { isPlaying, LENGTH, shownLevels, trackLength, trainsAt, type TrainAt } from './trains.ts'
import { buildLand, rise, waterAt, type Land } from './view3d/land.ts'
import { CAR, CARS, GAP, gateSpot, PLACE, RAISED, type TrackFace, type TrainModel } from './view3d/models.ts'
import { HOME_PITCH, Rig, type Pose, type Vec } from './view3d/rig.ts'
import { Scene } from './view3d/scene.ts'
import { isSoft } from './view3d/support.ts'

/** Por debajo de esta escala el plano esconde rótulos y recoge en un montón los trenes de una misma estación. */
const FAR = 0.62
/** Lo más lejos que se pone la cámara para que quepa la red. */
const LEAST = 0.2
/** Por debajo de esta escala, vías y trenes dejan de encoger. */
const LEGIBLE = 1.05
const terrains = new WeakMap<Board, Terrain>(), lands = new WeakMap<Board, Land>()
const NONE: readonly RouteOverlay[] = []

/** Lo que aguanta este equipo. Se aprende sobre la marcha y vale para todos los planos de la sesión. */
const power = { sharp: 1, calm: false, asked: false }

export interface StageOptions {
  board: Board; layout: MapLayout; flat: boolean
  box: HTMLElement; screen: HTMLElement; marks: HTMLElement
  props: () => CityMapProps
  dodge: (marks: HTMLElement, lines: DOMRect[]) => void
  lost: () => void
  /** La cámara ha quedado mirando hacia otro lado: octavo de vuelta, de 0 a 7. */
  turned: (step: number) => void
  /** Desde dónde se miraba este mismo plano antes de rehacerlo. */
  view?: View | null
}
export interface View { pose: Pose; moved: boolean; turned: boolean }

export class Stage {
  readonly rig = new Rig()
  private readonly canvas = document.createElement('canvas')
  private readonly scene: Scene | null = null
  private readonly painter: FlatPainter | null = null
  private readonly land: Land | null = null
  private readonly watch: ResizeObserver
  private raf = 0
  private last = 0
  private drawn = 0
  private dirty = true
  private untidy = true
  private coarse = false
  private slow = 0
  private streak = 0
  private room = { width: 0, height: 0 }
  private home: Pose | null = null
  private around: Vec[] = []
  /** Se ve la red entera, pero no desde el lado de siempre. */
  private turned = false
  private from: CityMapProps | null = null
  private faces: ReadonlyMap<Id, TrackFace> = new Map()
  private facesKey = ''
  /** Sin decidir: el primer aviso siempre sale, aunque quien lo recibe venga de otro lado. */
  private step = -1
  private readonly lifts = new Map<Id, number>()
  private trains: { at: TrainAt; model: TrainModel | null; sprite: TrainSprite | null }[] = []
  private levels: number[] = []

  constructor(private readonly o: StageOptions) {
    const { board: b, flat, screen, box, layout } = o
    let terrain = terrains.get(b)
    if (!terrain) terrains.set(b, (terrain = buildTerrain(b)))
    screen.replaceChildren(this.canvas)
    box.setAttribute('data-listo', '')
    if (flat) this.painter = new FlatPainter(this.canvas, b, terrain)
    else {
      let land = lands.get(b)
      if (!land) lands.set(b, (land = buildLand(b, terrain, layout)))
      this.land = land
      if (!power.asked && isSoft()) Object.assign(power, { sharp: 0.6, calm: true })
      power.asked = true
      this.scene = new Scene(this.canvas, b, land, layout)
      this.canvas.addEventListener('webglcontextlost', e => { e.preventDefault(); if (this.raf) o.lost() })
      this.rig.top = land.top
      this.rig.groundAt = (x, z) => Math.max(sample(land.y, x, z), rise(waterAt(land, this.levels, this.levels.reduce((p, q) => p + q, 0) / Math.max(1, this.levels.length), x, z)))
    }
    this.rig.flat = flat
    const n = layout.bounds
    Object.assign(this.rig.limits, { x0: n.x0 - 80, x1: n.x1 + 80, z0: n.y0 - 80, z1: n.y1 + 80 })
    this.levels = this.shown()
    this.watch = new ResizeObserver(() => this.resize())
    this.watch.observe(box)
    this.resize()
    if (o.view?.moved || o.view?.turned) { this.rig.goal = { ...o.view.pose }; this.rig.now = { ...o.view.pose }; this.rig.moved = o.view.moved; this.turned = o.view.turned; this.arrange() }
    this.raf = requestAnimationFrame(this.frame)
  }
  get view(): View { return { pose: { ...this.rig.goal }, moved: this.rig.moved, turned: this.turned } }
  dispose(): void {
    cancelAnimationFrame(this.raf)
    this.raf = 0
    this.watch.disconnect()
    this.scene?.dispose()
    this.canvas.remove()
    this.o.box.removeAttribute('data-listo')
  }

  readonly wake = (): void => { this.dirty = true; this.untidy = true }
  tune(p: { sense: number; still: boolean }): void { this.rig.sense = p.sense; this.rig.still = p.still; this.wake() }
  /** Han cambiado los datos: se recolocan los botones ya y se pinta en el próximo fotograma. */
  changed(): void { this.wake(); this.compose(); this.arrange() }

  // ── Encuadre y botones ───────────────────────────────────

  private resize(): void {
    const { box, layout, board: b } = this.o, r = this.rig, w = box.clientWidth, h = box.clientHeight
    if (!w || !h) return
    r.resize(w, h)
    // Las pantallas que ponen algo encima del plano reservan su sitio desde la hoja de estilos.
    const css = getComputedStyle(box), free = (side: string) => parseFloat(css.getPropertyValue(`--libre-${side}`)) || 0
    const left = free('izquierda'), right = free('derecha'), top = (free('arriba') * h) / 100, bottom = (free('abajo') * h) / 100
    const narrow = w < 560, padX = narrow ? 26 : 22, padY = narrow ? 14 : 22
    r.cx = left + (w - left - right) / 2
    // En 3D los carteles y sus nombres salen por encima de la estación más alta.
    const sign = this.o.flat ? 0 : narrow ? 24 : 34
    r.cy = top + sign + (h - top - sign - bottom) / 2
    this.room = { width: Math.max(80, w - left - right - padX * 2), height: Math.max(80, h - top - sign - bottom - padY * 2) }
    const n = layout.bounds, sea = this.o.flat ? 0 : rise(1)
    const corners: Vec[] = [n.x0, n.x1].flatMap(x => [n.y0, n.y1].map(z => ({ x, y: sea, z })))
    const points = (boost: number): Vec[] => (this.o.flat ? corners : [...corners, ...b.stations.map(st => ({ x: st.x, y: rise(st.cota) + (st.refuge ? RAISED.refugio : RAISED.estacion) * boost, z: st.y }))])
    // Vista desde otro lado, las esquinas del plano no cuentan: solo lo que hay en él.
    this.around = b.stations.flatMap(st => [[-52, 0], [52, 0], [0, -52], [0, 52]].map(([dx, dz]) => ({ x: st.x + dx!, y: this.o.flat ? 0 : rise(st.cota), z: st.y + dz! })))
    if (!this.o.flat) for (const path of this.land!.paths.values()) for (let i = 0; i < path.points.length; i += 4) this.around.push(path.points[i]!)
    let pose = r.frameOf(points(1), this.room, 0, this.o.flat ? Math.PI / 2 : HOME_PITCH)
    if (!this.o.flat) {
      // En una pantalla pequeña se mira más desde arriba, mientras no obligue a alejarse: las estaciones se separan y caben los nombres.
      const small = Math.max(0, Math.min(1, (0.85 - r.scaleOf(pose)) / 0.35))
      for (let p = HOME_PITCH + 0.05, near = pose.dist * 1.01; p < HOME_PITCH + 0.46 * small; p += 0.05) { const q = r.frameOf(points(1), this.room, 0, p); if (q.dist > near) break; pose = q }
      // Con el plano lejos los carteles flotan más altos, y con eso cambia lo que hay que alejarse: se ajusta en unas vueltas.
      for (let i = 0; i < 4; i++) pose = r.frameOf(points(this.boostAt(r.scaleOf(pose))), this.room, 0, pose.pitch)
    }
    pose.dist = this.reach(pose.dist)
    r.limits.min = r.focal / (this.o.flat ? 3.2 : 5.5)
    r.limits.max = Math.max(r.focal / LEAST, pose.dist * 1.6)
    this.home = pose
    if (r.moved) { r.confine(r.goal); r.confine(r.now) }
    if (!r.moved) { if (this.turned) this.whole(r.goal.yaw, r.goal.pitch, true); else this.fit(true) }
    this.wake()
    this.compose()
    this.paint(performance.now(), true)
  }
  private reach(dist: number): number { const f = this.rig.focal; return Math.max(f / 1.5, Math.min(f / LEAST, dist)) }
  readonly fit = (quick?: unknown): void => { if (this.home) this.rig.fly({ ...this.home }, quick === true); this.rig.moved = this.turned = false; this.wake() }
  /** Encuadra la red entera desde otro lado. */
  private whole(yaw: number, pitch: number, quick = false): void { const pose = this.rig.frameOf(this.around, { ...this.room, width: this.room.width - 60 }, yaw, pitch); pose.dist = this.reach(pose.dist); this.rig.fly(pose, quick); this.rig.moved = false; this.turned = true; this.wake() }
  /** Gira o inclina con un botón. Si la red estaba entera a la vista, lo sigue estando. */
  private swivel(yaw: number, pitch: number): void { const r = this.rig; if (r.moved) r.turn(yaw, pitch); else this.whole(r.goal.yaw + yaw, r.goal.pitch + pitch); this.wake() }
  zoom(factor: number): void { this.rig.zoom(factor); this.wake() }
  zoomIn(): void { this.zoom(this.rig.width < 560 && !this.rig.moved ? 1.7 : 1.25) }
  spin(way: 1 | -1): void { this.swivel(way * Math.PI / 4, 0) }
  /** Alterna entre mirar desde arriba y la inclinación de siempre. */
  tilt(): void { const now = this.rig.goal.pitch; this.swivel(0, (now > 1.35 ? HOME_PITCH : 1.5) - now) }
  /** Trae a la vista un botón que ha quedado fuera. */
  reveal(el: HTMLElement): void {
    const r = this.rig, mark = this.anchor(el.dataset.marca ?? '')
    if (mark) { r.bring(mark, Math.min(70, r.width / 4, r.height / 4)); this.wake() }
  }
  /** Dónde cae un botón en pantalla, también si ha quedado detrás de la cámara: entonces, hacia donde está en el plano. */
  spot(el: HTMLElement): { x: number; y: number } {
    const r = this.rig, n = r.now, mark = this.anchor(el.dataset.marca ?? ''), a = el.getBoundingClientRect()
    if (!mark || r.project(mark).depth > 1) return { x: a.left + a.width / 2, y: a.top + a.height / 2 }
    const o = this.o.box.getBoundingClientRect(), s = Math.sin(n.yaw), c = Math.cos(n.yaw), x = mark.x - n.x, z = mark.z - n.z, k = r.scaleOf()
    return { x: o.left + r.cx + (x * c - z * s) * k, y: o.top + r.cy + (x * s + z * c) * k }
  }
  /** Qué hay bajo un punto vacío del plano: un tren o una vía. */
  pick(x: number, y: number): Selection | null {
    const { board: b } = this.o, r = this.rig
    let best: Selection | null = null, d = 18
    for (const t of this.trains) for (const [i, c] of (t.model?.cars ?? []).entries()) {
      // Parados, todos los vagones comparten punto y se reparten a los lados al dibujarlos.
      const m = t.model!, along = m.spread ? (i - (m.cars.length - 1) / 2) * (CAR + GAP) * this.boost : 0
      const p = this.offset({ ...c, x: c.x + c.dx * along, z: c.z + c.dz * along }, m.side), s = r.project(p), g = Math.hypot(s.x - x, s.y - y)
      if (g < Math.max(18, 7 * this.boost * r.scaleOf()) && g < d + 6) { d = Math.min(d, g); best = { kind: 'tren', id: t.at.id } }
    }
    if (best) return best
    d = 14
    for (const t of b.tracks) {
      const line = this.land ? this.land.paths.get(t.id)?.points ?? [] : Array.from({ length: 15 }, (_, i) => { const p = pointOn(b, t, i / 14); return { x: p.x, y: 0, z: p.y } })
      let old: { x: number; y: number } | null = null
      for (const q of line) {
        const s = r.project(q, r.now, { x: 0, y: 0, depth: 0 })
        if (s.depth <= 0) { old = null; continue }
        if (old) { const g = distanceToSegment({ x, y }, old, s); if (g < d) { d = g; best = { kind: 'tramo', id: t.id } } }
        old = s
      }
    }
    return best
  }

  // ── Estado que se enseña ─────────────────────────────────

  private boostAt(scale: number): number { return Math.max(1, Math.min(3.4, LEGIBLE / scale)) }
  private get boost(): number { return this.boostAt(this.rig.scaleOf()) }
  private offset(c: { x: number; y: number; z: number; dx: number; dz: number }, side: number, up = 0): Vec { const k = this.boost; return { x: c.x - c.dz * side * k, y: c.y + up * k, z: c.z + c.dx * side * k } }
  private shown(): number[] { const p = this.o.props(), l = shownLevels(p.state, p.playback); return this.o.board.zones.map(z => l[z.id] ?? 0) }

  private compose(): void {
    const { board: b, layout } = this.o, p = this.o.props(), scale = this.rig.scaleOf(), u = this.land ? this.boost : 1 / scale
    const picked = p.selection?.kind === 'tren' ? p.selection.id : null
    this.levels = this.shown()
    this.trains = trainsAt(b, p.state, p.playback, picked, u, scale < FAR).map(at => (this.land ? { at, model: this.model(at, this.land), sprite: null } : { at, model: null, sprite: flatSprite(b, layout, at, u) }))
    if (this.from === p || !this.land) return
    this.from = p
    const s = p.state, f = p.forecast ?? null, live = f?.during[0] ?? s, cls = picked ? b.train.get(picked)!.cls : null
    const list = b.tracks.map((t): [Id, TrackFace] => [t.id, {
      ...trackLook(b, s, t.id, trackDanger(b, s, f, t.id), sectorPowered(b, live, t.sector)), faded: !!cls && !!t.classes && !t.classes.includes(cls),
      selected: (p.selection?.kind === 'tramo' && p.selection.id === t.id) || p.highlight === t.id, time: cls ? travelTime(t, cls) : t.time,
    }]), key = JSON.stringify(list)
    if (key !== this.facesKey) { this.facesKey = key; this.faces = new Map(list) }
  }
  private model(t: TrainAt, land: Land): TrainModel {
    const { board: b, layout } = this.o, n = CARS[t.cls], base = { cls: t.cls, fill: t.fill, moving: t.moving, stalled: t.stalled, selected: t.selected }
    if ('track' in t.on) {
      const { track, p, forward } = t.on, path = land.paths.get(track)!, gap = ((CAR + GAP) * this.boost) / Math.max(1, trackLength(b, track)), way = forward ? 1 : -1
      const cars = Array.from({ length: n }, (_, i) => { const c = path.at(p + way * (i - (n - 1) / 2) * gap); return forward ? c : { ...c, dx: -c.dx, dz: -c.dz, slope: -c.slope } })
      return { ...base, cars, side: 0, spread: false }
    }
    const st = b.station.get(t.on.station)!, dir = layout.park.get(st.id)!, c = { x: st.x + land.berth.get(st.id)! * Math.min(this.boost, PLACE), y: rise(st.cota) + 0.4, z: st.y, dx: 1, dz: 0, slope: 0 }
    // Con el plano lejos, el tren que queda detrás del cartel se retira lo justo para asomar entero por encima.
    const { yaw, pitch } = this.rig.now, scale = this.rig.scaleOf(), sign = st.refuge ? RAISED.refugio : RAISED.estacion
    const behind = Math.max(0, -dir * Math.cos(yaw)) * Math.max(0, Math.min(1, (FAR + 0.12 - scale) / 0.12))
    const clear = Math.max(26, Math.min(52, (22 / (this.boost * scale) + (sign - RAISED.tren) * Math.cos(pitch)) / Math.sin(pitch)))
    return { ...base, cars: Array.from({ length: n }, () => c), side: dir * (23 + (clear - 23) * behind + t.on.row * (t.on.crowded ? 5 : 13)), spread: true }
  }
  /** Acerca las hojas de las compuertas a su sitio. Devuelve si alguna sigue en marcha. */
  private swing(dt: number): boolean {
    const p = this.o.props()
    let busy = false
    for (const g of this.o.board.gates) {
      const to = { abierta: 1, cerrando: 0.45, cerrada: 0 }[p.state.gates[g.id]!], at = this.lifts.get(g.id) ?? to, move = p.still ? 1 : dt / 700
      const now = Math.abs(to - at) <= move ? to : at + Math.sign(to - at) * move
      this.lifts.set(g.id, now)
      if (now !== at) busy = true
    }
    return busy
  }

  // ── Fotograma ────────────────────────────────────────────

  private readonly frame = (time: number): void => {
    this.raf = requestAnimationFrame(this.frame)
    if (document.hidden) return
    const p = this.o.props(), dt = this.last ? time - this.last : 16
    this.last = time
    const moving = this.rig.step(dt, time), playing = isPlaying(p.playback), swinging = this.swing(dt)
    const ambient = !p.still && !power.calm && (p.rain || !!p.routes?.some(r => r.strong)), due = ambient && time - this.drawn > 30
    if (moving || playing) this.untidy = true
    if (!this.dirty && !moving && !playing && !swinging && !due) {
      // Al pararse se repinta una vez con toda la nitidez y se ordenan los rótulos.
      if (this.coarse) this.paint(time, false)
      if (this.untidy) this.tidy()
      return
    }
    // Sin tarjeta gráfica, los trenes van a menos fotogramas para que la página siga respondiendo.
    if (playing && !moving && power.calm && time - this.drawn < 80) return
    const steady = moving || playing
    this.measure(time - this.drawn, steady, ambient)
    this.dirty = false
    if (playing || moving) this.compose()
    this.paint(time, steady || ambient)
    if (!steady && this.untidy) this.tidy()
  }
  /** Baja la definición mientras algo se mueve si el equipo no llega. La respuesta al dedo va antes que la nitidez. */
  private measure(gap: number, steady: boolean, ambient: boolean): void {
    if (!this.scene || (!steady && !ambient) || gap > 1000) { this.streak = 0; return }
    if (gap > (steady ? 30 : 75)) this.slow += gap > 90 ? 3 : 1
    else this.slow = Math.max(0, this.slow - 0.5)
    if (++this.streak < 6 || this.slow < 6) return
    this.slow = this.streak = 0
    if (power.sharp > 0.45) power.sharp *= 0.72
    else power.calm = true
  }

  private paint(time: number, busy: boolean): void {
    const { board: b } = this.o, r = this.rig, p = this.o.props(), full = Math.min(2, window.devicePixelRatio || 1)
    if (!r.width) return
    this.coarse = busy && !!this.scene && power.sharp < 1
    this.drawn = time
    const dpr = full * (this.coarse ? power.sharp : 1), w = Math.round(r.width * dpr), h = Math.round(r.height * dpr)
    if (this.canvas.width !== w || this.canvas.height !== h) { this.canvas.width = w; this.canvas.height = h }
    this.arrange()
    const scale = r.scaleOf(), picked = p.selection?.kind === 'tren' ? p.selection.id : null
    if (this.painter) {
      this.painter.draw({ ...p, picked, track: p.selection?.kind === 'tramo' ? p.selection.id : p.highlight ?? null, trains: new Map(this.trains.map(t => [t.at.id, t.sprite!])) },
        { scale, x: r.cx - r.now.x * scale, y: r.cy - r.now.z * scale, width: r.width, height: r.height, dpr }, time)
      return
    }
    const s = p.state, f = p.forecast ?? null, playing = isPlaying(p.playback), live = f?.during[0] ?? s, next = !playing && f?.steps[0] ? f.steps[0].state.levels : null
    this.scene!.update({
      levels: this.levels, next: next ? b.zones.map(z => next[z.id] ?? 0) : null, dark: b.sectors.filter(x => !sectorPowered(b, live, x.id)).map(x => x.id),
      faces: this.faces, routes: playing ? NONE : p.routes ?? NONE, trains: this.trains.map(t => t.model!),
      gates: new Map(b.gates.map(g => [g.id, { lift: this.lifts.get(g.id) ?? 1, chosen: p.selection?.kind === 'compuerta' && p.selection.id === g.id }])),
    })
    const rain = p.rain && !p.still && !power.calm
    this.scene!.draw(r, { dpr, boost: this.boost, time: p.still ? 0 : time / 1000, phase: p.still ? 0 : (time / 900) % 1, rain })
  }

  /** Punto de la ciudad sobre el que va cada botón. */
  private anchor(key: string): Vec | null {
    const { board: b, layout } = this.o, [kind, id] = [key.slice(0, key.indexOf(':')), key.slice(key.indexOf(':') + 1)], land = this.land, up = land ? this.boost : 0
    if (kind === 'estacion') { const st = b.station.get(id); return st ? { x: st.x, y: land ? rise(st.cota) + (st.refuge ? RAISED.refugio : RAISED.estacion) * up : 0, z: st.y } : null }
    if (kind === 'zona') { const q = layout.zone.get(id); return q ? { x: q.x, y: land ? this.rig.groundAt(q.x, q.y) : 0, z: q.y } : null }
    if (kind === 'compuerta') { const q = layout.gate.get(id); return q ? (land ? this.offset(gateSpot(b, land, layout, id), 0, RAISED.compuerta) : { x: q.x, y: 0, z: q.y }) : null }
    if (kind === 'notas') { const t = b.track.get(id); return t ? this.along(id, (b.gatesOfTrack.get(id)?.length ?? 0) > 0 ? 0.26 : 0.5) : null }
    if (kind === 'tren') {
      const t = this.trains.find(x => x.at.id === id)
      if (t?.sprite) return { x: t.sprite.x, y: 0, z: t.sprite.y }
      const cars = t?.model?.cars
      if (!cars) return null
      const p = cars[Math.floor((cars.length - 1) / 2)]!, q = cars[Math.ceil((cars.length - 1) / 2)]!
      return this.offset({ ...p, x: (p.x + q.x) / 2, y: (p.y + q.y) / 2, z: (p.z + q.z) / 2 }, t!.model!.side, RAISED.tren)
    }
    return null
  }
  private along(track: Id, p: number): Vec { const q = this.land?.paths.get(track)?.at(p); if (q) return q; const f = pointOn(this.o.board, this.o.board.track.get(track)!, p); return { x: f.x, y: 0, z: f.y } }

  /** Lleva cada botón a su sitio en pantalla. */
  private arrange(): void {
    const r = this.rig, { marks, box } = this.o, scale = r.scaleOf(), at = { x: 0, y: 0, depth: 0 }, rest = !this.untidy
    if (!r.width) return
    marks.classList.toggle('lejos', scale < FAR)
    box.toggleAttribute('data-movido', r.moved)
    for (const el of marks.children as Iterable<Element> as Iterable<HTMLElement>) {
      const key = el.dataset.marca
      const v = key ? this.anchor(key) : null
      if (!v) continue
      r.project(v, r.now, at)
      let { x, y } = at
      if (at.depth <= 1) { x = -9999; y = -9999 }
      else if (key!.startsWith('notas:')) {
        const id = key!.slice(6), a = r.project(this.along(id, 0.45)), c = r.project(this.along(id, 0.55)), l = Math.hypot(c.x - a.x, c.y - a.y) || 1, way = c.x >= a.x ? 1 : -1
        x += ((c.y - a.y) / l) * 21 * way
        y -= ((c.x - a.x) / l) * 21 * way
      } else if (this.land && key!.startsWith('tren:')) {
        const t = this.trains.find(q => q.at.id === el.dataset.tren)!, c = t.model!.cars[0]!, k = this.boost * r.scaleOf()
        const reach = ((LENGTH[t.at.cls] / 2 + 3) * Math.abs(c.dx * Math.cos(r.now.yaw) - c.dz * Math.sin(r.now.yaw)) + 7 * Math.abs(c.dx * Math.sin(r.now.yaw) + c.dz * Math.cos(r.now.yaw))) * k + 8
        const wide = `${Math.max(16, Math.round(reach / 3) * 3)}px`
        if (el.style.getPropertyValue('--medio') !== wide) el.style.setProperty('--medio', wide)
      }
      const q = rest ? 1 : 10
      el.style.transform = `translate(${Math.round(x * q) / q}px, ${Math.round(y * q) / q}px) translate(${el.dataset.tren ? '-30px' : '-50%'}, -50%)`
    }
  }
  /** Por dónde pasan las vías en pantalla. En el plano en 2D los nombres ya las esquivan de por sí. */
  private lines(): DOMRect[] {
    const out: DOMRect[] = [], r = this.rig, o = this.o.marks.getBoundingClientRect(), s = { x: 0, y: 0, depth: 0 }
    for (const path of this.land?.paths.values() ?? []) for (let i = 1; i < path.points.length - 1; i++) {
      r.project(path.points[i]!, r.now, s)
      if (s.depth > 1 && s.x > 0 && s.y > 0 && s.x < r.width && s.y < r.height) out.push(new DOMRect(o.x + s.x - 5, o.y + s.y - 5, 10, 10))
    }
    return out
  }
  private tidy(): void {
    this.untidy = false
    this.arrange()
    this.o.dodge(this.o.marks, this.lines())
    const step = ((Math.round(this.rig.now.yaw / (Math.PI / 4)) % 8) + 8) % 8
    if (step !== this.step) { this.step = step; this.o.turned(step) }
  }
}
