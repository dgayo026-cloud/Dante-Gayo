// Pinta la ciudad en 3D. No decide nada: recibe lo que ya ha resuelto el motor y una cámara.
import type { Board, Id } from '../../../engine/index.ts'
import { isSoft } from './support.ts'
import { PLAN } from '../../../scenarios/geometry.ts'
import type { RouteOverlay } from '../draw.ts'
import type { MapLayout } from '../layout.ts'
import { CELL, COLS, MARGIN, ROWS } from '../terrain.ts'
import { Brush, STRIDE } from './brush.ts'
import { elements, Mesh, Program, quadIndex } from './gl.ts'
import { waterAt, type Land } from './land.ts'
import { buildMovers, buildPlaces, buildRoutes, buildTracks, buildWorks, PLACE, type TrackFace, type TrainModel } from './models.ts'
import type { Rig } from './rig.ts'
import { BLOCK, BLOCK_F, BLOCK_V, GRID, HAZE, LAMPS, LAND_F, LAND_V, RAIN_F, RAIN_V, SEA_F, SEA_V, STROKE, STROKE_F, STROKE_V, ZONES } from './shaders.ts'

export interface World {
  /** Nivel de cada zona, en el orden del tablero. */
  levels: number[]
  /** Niveles previstos al acabar el turno, si se están planificando órdenes. */
  next: number[] | null
  dark: readonly string[]
  faces: ReadonlyMap<Id, TrackFace>
  routes: readonly RouteOverlay[]
  trains: readonly TrainModel[]
  gates: ReadonlyMap<Id, { lift: number; chosen: boolean }>
}
const mean = (v: readonly number[]) => v.reduce((a, b) => a + b, 0) / Math.max(1, v.length)
/** Cuadriláteros que caben en el índice compartido. */
const QUADS = 60000
const FAR_OUT = 9000

/** A esta profundidad el agua ya no deja ver el fondo. */
const DEEP = 5.5
/** Triángulos de la cuadrícula ordenados por cota: con el agua a un nivel, de cada lista basta el principio. Mar adentro, donde todo es llano, el mar va en piezas más grandes. */
export function tiles(l: Land) {
  const cells = (COLS - 1) * (ROWS - 1), BIG = 4, LOW = -128, SPAN = 256
  /** Ordena por cota entera sin perder el orden de la cuadrícula, que es el que aprovecha la tarjeta gráfica. */
  const pack = (keys: Int16Array, side: Uint8Array) => {
    const start = new Uint32Array(SPAN + 1)
    for (let i = 0; i < cells; i++) if (side[i]) start[keys[i]! - LOW + 1]!++
    for (let k = 0; k < SPAN; k++) start[k + 1]! += start[k]!
    const next = start.slice(), index = new Uint32Array(start[SPAN]! * 6)
    for (let i = 0; i < cells; i++) {
      const n = side[i]!
      if (!n) continue
      const a = i + Math.floor(i / (COLS - 1)), b = a + n, c = a + n * COLS, d = c + n
      let o = next[keys[i]! - LOW]!++ * 6
      index[o++] = a; index[o++] = c; index[o++] = b; index[o++] = b; index[o++] = c; index[o] = d
    }
    /** Cuántos índices hay hasta esa cota. */
    return { index, upTo: (v: number) => start[Math.max(0, Math.min(SPAN, Math.floor(v) - LOW + 1))]! * 6 }
  }
  const key = (v: number) => Math.max(LOW, Math.min(LOW + SPAN - 1, Math.floor(v)))
  const land = new Int16Array(cells), sea = new Int16Array(cells), one = new Uint8Array(cells).fill(1), side = new Uint8Array(cells).fill(1)
  for (let r = 0, i = 0; r < ROWS - 1; r++) for (let c = 0; c < COLS - 1; c++, i++) {
    const a = r * COLS + c, p = l.cota[a]!, q = l.cota[a + 1]!, s = l.cota[a + COLS]!, t = l.cota[a + COLS + 1]!
    land[i] = key(-Math.max(p, q, s, t) - DEEP)
    sea[i] = key(Math.min(p, q, s, t))
  }
  for (let r = 0; r + BIG < ROWS; r += BIG) for (let c = 0; c + BIG < COLS; c += BIG) {
    let open = true
    for (let v = r; v <= r + BIG && open; v++) for (let u = c; u <= c + BIG; u++) if (l.calm[v * COLS + u]! < 1) { open = false; break }
    if (!open) continue
    for (let v = r; v < r + BIG; v++) side.fill(0, v * (COLS - 1) + c, v * (COLS - 1) + c + BIG)
    side[r * (COLS - 1) + c] = BIG
    sea[r * (COLS - 1) + c] = LOW
  }
  return { land: pack(land, one), sea: pack(sea, side) }
}

export class Scene {
  private readonly gl: WebGL2RenderingContext
  private readonly programs: Record<'land' | 'sea' | 'block' | 'stroke' | 'rain', Program>
  private readonly ground: Mesh
  private readonly water: Mesh
  private readonly horizon: Mesh
  private readonly blocks: Mesh
  private readonly cells: ReturnType<typeof tiles>
  private readonly brush = new Brush()
  private readonly works: Mesh
  private readonly places: Mesh
  private readonly tracks: Mesh
  private readonly routes: Mesh
  private readonly movers: Mesh
  private readonly count = { land: 0, sea: 0, blocks: 0, works: 0, places: 0, tracks: 0, routes: 0, movers: 0 }
  private readonly matrix = new Float32Array(16)
  private readonly mass: Float32Array
  private levels = new Float32Array(ZONES)
  private next: Float32Array | null = null
  private lamps = new Float32Array(LAMPS)
  private means: [number, number] = [0, 0]
  private seen: { faces?: unknown; routes?: unknown; lights?: string } = {}

  constructor(canvas: HTMLCanvasElement, private readonly b: Board, private readonly land: Land, private readonly layout: MapLayout) {
    const gl = canvas.getContext('webgl2', { antialias: !isSoft(), alpha: false, powerPreference: 'high-performance' })
    if (!gl) throw new Error('Sin WebGL2')
    this.gl = gl
    this.programs = {
      land: new Program(gl, LAND_V, LAND_F, GRID), sea: new Program(gl, SEA_V, SEA_F, GRID), block: new Program(gl, BLOCK_V, BLOCK_F, BLOCK),
      stroke: new Program(gl, STROKE_V, STROKE_F, STROKE), rain: new Program(gl, RAIN_V, RAIN_F, []),
    }
    const t = land.terrain, size = COLS * ROWS, W = 15, data = new Float32Array(size * W)
    for (let i = 0, o = 0; i < size; i++) {
      data[o++] = (i % COLS) * CELL - MARGIN; data[o++] = Math.floor(i / COLS) * CELL - MARGIN; data[o++] = land.cota[i]!; data[o++] = land.y[i]!
      data[o++] = land.normal[i * 3]!; data[o++] = land.normal[i * 3 + 1]!; data[o++] = land.normal[i * 3 + 2]!
      data[o++] = t.zoneA[i]!; data[o++] = t.zoneB[i]!; data[o++] = t.mix[i]!; data[o++] = land.calm[i]!
      data[o++] = t.sea[i]!; data[o++] = land.lamp[i * 2]!; data[o++] = land.lamp[i * 2 + 1]!; data[o++] = land.shade[i]!
    }
    this.cells = tiles(land)
    const sizes = [2, 1, 1, 3, 4, 1, 2, 1]
    this.ground = new Mesh(gl, [{ sizes, data }], elements(gl, this.cells.land.index))
    this.water = new Mesh(gl, [{ sizes, data }], elements(gl, this.cells.sea.index))

    // Mar hasta el horizonte: un marco alrededor de la cuadrícula, siempre a la media de los niveles.
    const x = [-FAR_OUT, -MARGIN, (COLS - 1) * CELL - MARGIN, PLAN.width + FAR_OUT], y = [-FAR_OUT, -MARGIN, (ROWS - 1) * CELL - MARGIN, PLAN.height + FAR_OUT]
    const corners: number[] = []
    for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) if (r !== 1 || c !== 1) for (const [u, v] of [[c, r], [c + 1, r], [c + 1, r + 1], [c, r + 1]] as const) corners.push(x[u]!, y[v]!, -60, -60, 0, 1, 0, 0, 0, 1, 1, 999, 0, 0, 0)
    const quads = quadIndex(gl, QUADS)
    this.horizon = new Mesh(gl, [{ sizes, data: new Float32Array(corners) }], quads)

    const cube = new Brush()
    cube.box({ x: 0, y: 0, z: 0, dx: 1, dz: 0, slope: 0 }, [-0.5, 0.5], [0, 1], [-0.5, 0.5], { rgb: [0, 0, 0] })
    const corner = new Float32Array(cube.quads * 12)
    for (let i = 0; i < cube.quads * 4; i++) corner.set(cube.view.subarray(i * STRIDE + 6, i * STRIDE + 9), i * 3)
    const h = land.buildings
    this.count.blocks = h.length
    this.mass = new Float32Array(h.flatMap(q => [q.base, q.height, q.seed, 1]))
    this.blocks = new Mesh(gl, [{ sizes: [3], data: corner }, { sizes: [4], data: new Float32Array(h.flatMap(q => [q.x, q.z, q.w, q.d])), divisor: 1 }, { sizes: [4], data: this.mass, divisor: 1 }], quads)

    const stroke = [3, 3, 3, 4, 3, 2], empty = () => new Mesh(gl, [{ sizes: stroke, data: new Float32Array(0) }], quads)
    this.works = empty(); this.places = empty(); this.tracks = empty(); this.routes = empty(); this.movers = empty()
    buildWorks(this.brush.clear(), b, land, layout)
    this.pour('works')
    buildPlaces(this.brush.clear(), b, land, layout)
    this.pour('places')
    gl.enable(gl.DEPTH_TEST)
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA)
    const [r, g, z] = [1, 3, 5].map(i => parseInt(HAZE.slice(i, i + 2), 16) / 255)
    gl.clearColor(r!, g!, z!, 1)
  }
  private pour(name: 'works' | 'places' | 'tracks' | 'routes' | 'movers'): void {
    this[name].fill(0, this.brush.view)
    this.count[name] = Math.min(QUADS, this.brush.quads)
  }

  /** Pone al día lo que haya cambiado desde la última vez. */
  update(w: World): void {
    const { b, land } = this
    this.levels.set(w.levels.slice(0, ZONES))
    this.next = w.next ? Float32Array.from({ length: ZONES }, (_, i) => w.next![i] ?? 0) : null
    this.means = [mean(w.levels), mean(w.next ?? w.levels)]
    this.count.land = this.cells.land.upTo(-Math.min(...w.levels))
    this.count.sea = this.cells.sea.upTo(Math.max(...w.levels))
    if (this.seen.faces !== w.faces) { this.seen.faces = w.faces; buildTracks(this.brush.clear(), b, land, w.faces); this.pour('tracks') }
    if (this.seen.routes !== w.routes) { this.seen.routes = w.routes; buildRoutes(this.brush.clear(), b, land, w.routes); this.pour('routes') }
    buildMovers(this.brush.clear(), b, land, this.layout, w.trains, w.gates)
    this.pour('movers')
    const lights = `${w.dark.join()}|${w.levels.map(n => n.toFixed(1)).join()}`
    if (this.seen.lights !== lights) {
      // Sin corriente o con el agua en la puerta no hay luz.
      this.seen.lights = lights
      const dark = new Set(w.dark), dry = (cota: number, x: number, y: number) => cota - 0.2 > waterAt(land, w.levels, this.means[0], x, y)
      land.buildings.forEach((q, i) => { this.mass[i * 4 + 3] = (!q.sector || !dark.has(q.sector)) && dry(q.cota, q.x, q.z) ? 1 : 0 })
      this.blocks.fill(2, this.mass)
      b.stations.forEach((st, i) => {
        const near = b.tracks.filter(t => t.a === st.id || t.b === st.id), lit = !near.length || near.some(t => !t.sector || !dark.has(t.sector))
        if (i < LAMPS) this.lamps[i] = lit && dry(st.cota, st.x, st.y) ? (st.refuge ? 1.25 : 0.9) : 0.12
      })
    }
  }

  draw(rig: Rig, o: { dpr: number; boost: number; time: number; phase: number; rain: boolean }): void {
    const gl = this.gl, eye = rig.basis().eye, p = rig.now
    if (gl.isContextLost()) return
    const view = rig.matrix(this.matrix, Math.max(2, p.dist * 0.06), p.dist * 5 + 3000)
    const base = { uView: view, uEye: [eye.x, eye.y, eye.z], uDist: p.dist, uBoost: o.boost, uTime: o.time % 4000, uLevels: this.levels, uNext: this.next ?? this.levels, uMean: this.means, uLamps: this.lamps, uForecast: this.next ? 1 : 0, uPhase: o.phase }
    const { land, sea, block, stroke, rain } = this.programs
    gl.viewport(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight)
    gl.depthMask(true)
    gl.depthFunc(gl.LEQUAL)
    gl.disable(gl.BLEND)
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT)
    this.paint(land.use(base), this.ground, this.count.land)
    block.use(base)
    gl.bindVertexArray(this.blocks.vao)
    gl.drawElementsInstanced(gl.TRIANGLES, 30, gl.UNSIGNED_INT, 0, this.count.blocks)
    gl.enable(gl.BLEND)
    this.paint(stroke.use({ ...base, uHidden: 0 }), this.works, this.count.works * 6)
    // Los andenes no crecen tanto como las vías: desde lejos taparían el barrio.
    this.paint(stroke.use({ uBoost: Math.min(o.boost, PLACE) }), this.places, this.count.places * 6)
    sea.use(base)
    this.paint(sea, this.horizon, 48)
    this.paint(sea, this.water, this.count.sea)
    // Lo que importa para jugar se ve siempre: primero, atenuado, lo que queda detrás de algo; luego, lo que está a la vista.
    stroke.use({ ...base, uHidden: 1 })
    gl.depthFunc(gl.GREATER)
    gl.depthMask(false)
    this.signs()
    stroke.use({ ...base, uHidden: 0 })
    gl.depthFunc(gl.LEQUAL)
    gl.depthMask(true)
    this.signs()
    if (o.rain) {
      gl.disable(gl.DEPTH_TEST)
      rain.use({ uSize: [rig.width, rig.height], uTime: o.time % 4000, uDrift: [-p.yaw * 500 - p.x * rig.scaleOf(p), -p.z * rig.scaleOf(p)] })
      gl.bindVertexArray(this.works.vao)
      gl.drawArrays(gl.LINES, 0, Math.min(1400, Math.round((rig.width * rig.height) / 1500)) * 2)
      gl.enable(gl.DEPTH_TEST)
    }
    gl.bindVertexArray(null)
  }
  private paint(_: Program, m: Mesh, n: number): void { if (n) { this.gl.bindVertexArray(m.vao); this.gl.drawElements(this.gl.TRIANGLES, n, this.gl.UNSIGNED_INT, 0) } }
  private signs(): void { for (const k of ['tracks', 'routes', 'movers'] as const) this.paint(this.programs.stroke, this[k], this.count[k] * 6) }

  /** Devuelve la memoria de vídeo ya, sin esperar a que el navegador recoja el lienzo. */
  dispose(): void { this.gl.getExtension('WEBGL_lose_context')?.loseContext() }
}
