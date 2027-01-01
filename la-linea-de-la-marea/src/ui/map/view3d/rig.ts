// Cámara del plano 3D. Es solo aritmética, sin Three.js ni DOM, para poder probarla.
//
// El suelo usa las medidas del plano: X hacia el este, Z hacia el sur, Y hacia arriba. La cámara mira a un punto del suelo
// desde una distancia, un giro y una inclinación. Hay dos posturas: `goal`, a la que se quiere llegar, y `now`, la que se
// pinta. Al arrastrar, las dos van juntas y el suelo no se despega del dedo; el resto se suaviza por tiempo, no por fotograma.
export interface Pose { x: number; z: number; dist: number; yaw: number; pitch: number }
export interface Vec { x: number; y: number; z: number }
export interface Screen { x: number; y: number; depth: number }

const RAD = Math.PI / 180
export const FOV = 30 * RAD
export const HOME_PITCH = 49 * RAD
const PITCH = { min: 20 * RAD, max: 88 * RAD }
/** Milisegundos en los que la cámara recorre dos tercios de lo que le falta. */
const SOFT = 70, FLY = 190
/** Lo que tarda en apagarse el impulso al soltar. */
const GLIDE = 240
/** Un impulso más antiguo que esto no cuenta: quien para el dedo antes de soltar no quiere que siga. */
const FRESH = 70

const clamp = (n: number, a: number, b: number) => Math.max(a, Math.min(b, n))

export interface Limits { x0: number; x1: number; z0: number; z1: number; min: number; max: number }

export class Rig {
  goal: Pose = { x: 0, z: 0, dist: 1000, yaw: 0, pitch: HOME_PITCH }
  now: Pose = { ...this.goal }
  width = 0
  height = 0
  /** Dónde cae en pantalla el punto al que se mira: el centro del hueco libre, no el del lienzo. */
  cx = 0
  cy = 0
  limits: Limits = { x0: -Infinity, x1: Infinity, z0: -Infinity, z1: Infinity, min: 90, max: 6000 }
  /** Quien juega ha movido la cámara desde el último encuadre. */
  moved = false
  /** Sin suavizado ni impulso, para quien pide menos movimiento. */
  still = false
  /** Multiplica giro, inclinación, rueda y teclas. El arrastre siempre es uno a uno. */
  sense = 1
  /** Altura del suelo en un punto, para agarrar una ladera y no el nivel del mar. */
  groundAt: (x: number, z: number) => number = () => 0
  held = false
  /** Plano visto desde justo encima y sin girar: así las mismas cuentas mueven también el plano en 2D. */
  flat = false
  /** Altura de lo más alto del terreno. La cámara no baja de ahí. */
  top = 0

  private tau = SOFT
  private glide = { x: 0, z: 0, yaw: 0, pitch: 0 }
  private trail: { t: number; x: number; z: number; yaw: number; pitch: number }[] = []
  private anchor: Vec | null = null
  private keys = { x: 0, z: 0, yaw: 0, pitch: 0, zoom: 0 }
  private push = 0
  /** Hasta qué momento está ya contado lo que llevan pulsadas las teclas. */
  private since = 0
  private pivot: Vec | null = null
  /** Cuánto más abajo del cursor se ha cogido el suelo. Solo cuenta cerca del horizonte. */
  private slip = 0
  /** Dónde está el cursor mientras hay algo cogido. */
  private at = { x: 0, y: 0 }
  /** Cómo quedó la cámara tras el último gesto. Si ya no está así, la ha movido otra cosa: una tecla, la rueda, un viaje. */
  private seat: Pose | null = null
  /** Adónde iba la cámara cuando el botón la paró. Si al final era un clic, termina el viaje. */
  private pending: Pose | null = null

  /** Cambia el hueco. Si quien juega ha colocado la cámara, la ciudad se sigue viendo al mismo tamaño. */
  resize(width: number, height: number): void {
    const old = this.focal
    this.width = width
    this.height = height
    if (this.moved && old > 0) for (const p of [this.goal, this.now, this.pending]) if (p) p.dist *= this.focal / old
  }
  /** Fila de la pantalla por encima de la cual el suelo queda tan lejos que un píxel son calles enteras. */
  private horizon(p: Pose = this.now): number { return this.flat ? -Infinity : this.cy - this.focal * Math.tan(p.pitch) * 0.286 }

  /** Píxeles de distancia focal. */
  get focal(): number { return this.height / 2 / Math.tan(FOV / 2) }
  /** Píxeles por unidad del plano a la distancia del punto al que se mira. */
  scaleOf(p: Pose = this.now): number { return this.focal / p.dist }

  basis(p: Pose = this.now) {
    const sy = Math.sin(p.yaw), cy = Math.cos(p.yaw), sp = Math.sin(p.pitch), cp = Math.cos(p.pitch)
    const back = { x: sy * cp, y: sp, z: cy * cp }
    return {
      eye: { x: p.x + back.x * p.dist, y: back.y * p.dist, z: p.z + back.z * p.dist },
      front: { x: -back.x, y: -back.y, z: -back.z }, right: { x: cy, y: 0, z: -sy }, up: { x: -sy * sp, y: cp, z: -cy * sp },
    }
  }

  project(v: Vec, p: Pose = this.now, out: Screen = { x: 0, y: 0, depth: 0 }): Screen {
    const { eye, front, right, up } = p === this.now ? this.frame() : this.basis(p)
    const x = v.x - eye.x, y = v.y - eye.y, z = v.z - eye.z
    const depth = x * front.x + y * front.y + z * front.z, k = this.focal / Math.max(depth, 1e-3)
    out.x = this.cx + (x * right.x + z * right.z) * k
    out.y = this.cy - (x * up.x + y * up.y + z * up.z) * k
    out.depth = depth
    return out
  }
  private cached: { key: string; basis: ReturnType<Rig['basis']> } | null = null
  /** La base de la postura que se pinta: se pide cientos de veces por fotograma. */
  private frame() {
    const p = this.now, key = `${p.x},${p.z},${p.dist},${p.yaw},${p.pitch}`
    if (this.cached?.key !== key) this.cached = { key, basis: this.basis(p) }
    return this.cached.basis
  }

  /** La misma proyección, como matriz por columnas para WebGL. */
  matrix(out: Float32Array, near: number, far: number): Float32Array {
    const { eye, front, right, up } = this.frame(), f = this.focal, w = this.width, h = this.height
    const kx = (2 * f) / w, ky = (2 * f) / h, ox = (2 * this.cx) / w - 1, oy = 1 - (2 * this.cy) / h, a = (far + near) / (far - near), b = (-2 * far * near) / (far - near)
    const dot = (v: Vec) => -(v.x * eye.x + v.y * eye.y + v.z * eye.z), rx = dot(right), uy = dot(up), fz = dot(front)
    const cols = [[right.x, up.x, front.x], [right.y, up.y, front.y], [right.z, up.z, front.z], [rx, uy, fz]] as const
    cols.forEach(([r, u, d], i) => { out[i * 4] = r * kx + d * ox; out[i * 4 + 1] = u * ky + d * oy; out[i * 4 + 2] = d * a + (i === 3 ? b : 0); out[i * 4 + 3] = d })
    return out
  }

  /** Punto del suelo bajo un píxel, a la altura `level`. Cerca del horizonte se queda en un sitio lejano pero finito. */
  ground(px: number, py: number, level = 0, p: Pose = this.now): Vec {
    const { eye, front, right, up } = this.basis(p), f = this.focal, dx = px - this.cx, dy = this.cy - py
    const d = { x: front.x * f + right.x * dx + up.x * dy, y: front.y * f + up.y * dy, z: front.z * f + right.z * dx + up.z * dy }
    const length = Math.hypot(d.x, d.y, d.z), t = (level - eye.y) / Math.min(d.y, -0.09 * length)
    return { x: eye.x + d.x * t, y: level, z: eye.z + d.z * t }
  }
  /** Igual, pero siguiendo el relieve. */
  surface(px: number, py: number, p: Pose = this.now): Vec {
    let v = this.ground(px, py, 0, p)
    for (let i = 0; i < 3; i++) v = this.ground(px, py, Math.max(0, this.groundAt(v.x, v.z)), p)
    return v
  }

  // ── Gestos ───────────────────────────────────────────────

  /** El dedo o el botón baja: a partir de aquí el suelo va cogido de ese punto. */
  hold(px: number, py: number): void {
    const g = this.goal, n = this.now, going = Math.abs(g.x - n.x) + Math.abs(g.z - n.z) + Math.abs(g.dist - n.dist) > 0.01 || Math.abs(g.yaw - n.yaw) + Math.abs(g.pitch - n.pitch) > 1e-4
    // Con un segundo dedo la cámara ya está parada: el viaje a medias sigue siendo el del primero.
    const trip = going ? g : this.pending
    this.halt()
    this.pending = trip
    this.held = true
    this.grip(px, py)
  }
  private grip(px: number, py: number): void {
    this.at = { x: px, y: py }
    // Desde el horizonte se coge el suelo de algo más abajo: si no, un gesto corto tiraría la ciudad entera de lado.
    this.slip = Math.max(0, this.horizon() - py)
    this.anchor = this.surface(px, py + this.slip)
    this.pivot = null
    this.trail = []
    this.seat = { ...this.now }
  }
  /** Si algo ha movido la cámara con el plano cogido, se vuelve a coger bajo el cursor. Si no, el plano saltaría, o saldría lanzado al soltar. */
  private regrip(): void {
    const s = this.seat, n = this.now
    if (s && (s.x !== n.x || s.z !== n.z || s.dist !== n.dist || s.yaw !== n.yaw || s.pitch !== n.pitch)) this.grip(this.at.x, this.at.y)
  }
  /** Se suelta sin haber arrastrado. */
  drop(): void {
    this.held = false
    this.anchor = this.pivot = null
    if (this.pending) this.goal = this.pending
    this.pending = null
  }
  /** El punto cogido vuelve a quedar bajo el cursor. Uno a uno: no hay sensibilidad que valga. */
  drag(px: number, py: number, t: number): void {
    if (!this.anchor) return
    this.regrip()
    const top = this.horizon(), row = py + this.slip, level = this.anchor!.y, p = this.ground(px, Math.max(row, top), level), reach = this.now.dist * 1.2
    // Más arriba de esa fila se sigue tirando al ritmo de justo debajo. Se mide en la columna del centro para no ir de lado.
    if (row < top) { const a = this.ground(this.cx, top, level), b = this.ground(this.cx, 2 * top - row, level); p.x += a.x - b.x; p.z += a.z - b.z }
    this.at = { x: px, y: py }
    this.now.x += clamp(this.anchor!.x - p.x, -reach, reach)
    this.now.z += clamp(this.anchor!.z - p.z, -reach, reach)
    this.goal.x = this.now.x
    this.goal.z = this.now.z
    this.confine(this.now)
    this.confine(this.goal)
    this.seat = { ...this.now }
    this.mark(t)
  }
  /** Gira e inclina con el ratón alrededor de lo que hay en el centro. `dx` y `dy` en píxeles. */
  orbit(dx: number, dy: number, t: number): void {
    if (this.flat) return
    this.regrip()
    this.pivot ??= this.surface(this.cx, this.cy, this.goal)
    this.turn(-dx * 0.0055 * this.sense, dy * 0.0042 * this.sense, this.pivot)
    this.now = { ...this.goal }
    this.seat = { ...this.now }
    this.mark(t)
  }
  /** Cambia giro e inclinación sin que se mueva de su sitio en pantalla el punto `about`, o lo que haya en el centro. */
  turn(yaw: number, pitch: number, about: Vec = this.surface(this.cx, this.cy, this.goal)): void {
    const g = this.goal, was = this.project(about, { ...g })
    g.yaw += yaw
    g.pitch += pitch
    this.confine(g)
    const p = this.ground(was.x, was.y, about.y, g)
    g.x += about.x - p.x
    g.z += about.z - p.z
    this.confine(g)
    this.tau = SOFT
    this.moved = true
  }
  /** Acerca o aleja sin que se mueva lo que hay bajo ese píxel: si no se dice cuál, lo que hay cogido o el centro.
   *  `direct` para el pellizco, que ya viene suave. */
  zoom(factor: number, px = this.held ? this.at.x : this.cx, py = this.held ? this.at.y : this.cy, direct = false): void {
    const g = this.goal, row = Math.max(py, this.horizon(g)), before = this.surface(px, row, g)
    g.dist = clamp(g.dist / factor, this.limits.min, this.limits.max)
    const after = this.ground(px, row, before.y, g)
    g.x += before.x - after.x
    g.z += before.z - after.z
    this.confine(g)
    this.tau = SOFT
    this.moved = true
    if (direct || this.still || this.held) this.now = { ...g }
    this.pending = null
  }
  /** Dos dedos: arrastra, acerca y gira a la vez, con el punto medio cogido. `turn` es lo que han girado los dedos. */
  pinch(from: { x: number; y: number }, to: { x: number; y: number }, factor: number, turn: number, t: number): void {
    const g = this.goal, low = Math.max(0, this.horizon(g) - Math.min(from.y, to.y)), before = this.surface(from.x, from.y + low, g)
    g.dist = clamp(g.dist / factor, this.limits.min, this.limits.max)
    g.yaw += turn
    this.confine(g)
    const after = this.ground(to.x, to.y + low, before.y, g), reach = g.dist * 1.2
    g.x += clamp(before.x - after.x, -reach, reach)
    g.z += clamp(before.z - after.z, -reach, reach)
    this.confine(g)
    this.now = { ...g }
    this.mark(t)
  }
  /** Al soltar, sigue con el impulso que llevaba. */
  release(t: number): void {
    if (this.pending) return this.drop()
    this.held = false
    this.anchor = null
    this.pivot = null
    // A pocas imágenes por segundo puede haber un solo aviso reciente: entonces cuenta desde el anterior.
    const last = this.trail.at(-1), prior = this.trail.at(-2), first = this.trail.find(p => p !== last && t - p.t < 110) ?? (last && prior && last.t - prior.t < 250 ? prior : null)
    if (!this.still && last && first && t - last.t < FRESH) {
      const dt = Math.max(16, last.t - first.t), top = this.now.dist * 0.0022
      const v = { x: (last.x - first.x) / dt, z: (last.z - first.z) / dt, yaw: (last.yaw - first.yaw) / dt, pitch: (last.pitch - first.pitch) / dt }
      const speed = Math.hypot(v.x, v.z), k = speed > top ? top / speed : 1
      this.glide = { x: v.x * k, z: v.z * k, yaw: clamp(v.yaw, -0.005, 0.005), pitch: clamp(v.pitch, -0.003, 0.003) }
    }
    this.trail = []
  }
  /** Para en seco cualquier movimiento pendiente. */
  halt(): void {
    this.glide = { x: 0, z: 0, yaw: 0, pitch: 0 }
    this.trail = []
    this.goal = { ...this.now }
    this.pending = null
  }
  private mark(t: number): void {
    this.moved = true
    this.pending = null
    this.trail.push({ t, x: this.goal.x, z: this.goal.z, yaw: this.goal.yaw, pitch: this.goal.pitch })
    if (this.trail.length > 12) this.trail.shift()
  }

  /** Teclas mantenidas: cada eje de -1 a 1, en el sentido de la pantalla. */
  steer(keys: Partial<Rig['keys']>, t: number): void {
    if (this.steering) this.march(t - this.since)
    else this.push = 0
    this.since = t
    Object.assign(this.keys, keys)
  }
  /** Mueve lo que toca por el rato que las teclas llevan pulsadas. Cuenta el tiempo real y no los fotogramas: un toque
   *  entre dos fotogramas también mueve, y en un equipo lento la cámara no va más despacio. */
  private march(ms: number): void {
    const k = this.keys
    // Un corte largo no cuenta entero: la cámara daría un salto.
    for (let left = clamp(ms, 0, 400); left > 0; left -= 16) {
      const d = Math.min(16, left)
      // Las teclas arrancan suaves: un toque mueve poco y mantenerlas coge velocidad.
      this.push = Math.min(1, this.push + d / 220)
      const v = (0.25 + 0.75 * this.push) * d * this.sense
      if (k.x || k.z) this.shift(-k.x * v * 0.85, -k.z * v * 0.85)
      if (k.yaw || k.pitch) this.turn(k.yaw * v * 0.0017, k.pitch * v * 0.0011)
      if (k.zoom) this.zoom(Math.exp(k.zoom * v * 0.0018))
    }
    this.tau = SOFT
    this.moved = true
    this.pending = null
    this.confine(this.goal)
  }
  get steering(): boolean { const k = this.keys; return !!(k.x || k.z || k.yaw || k.pitch || k.zoom) }

  /** Desplaza lo que se ve unos píxeles. */
  shift(dx: number, dy: number): void {
    const g = this.goal, k = 1 / this.scaleOf(g), s = Math.sin(g.yaw), c = Math.cos(g.yaw), deep = dy / Math.sin(g.pitch)
    g.x -= (dx * c + deep * s) * k
    g.z -= (-dx * s + deep * c) * k
    this.confine(g)
    this.moved = true
    if (this.still) this.now = { ...g }
  }

  // ── Viajes ───────────────────────────────────────────────

  /** Va a una postura con calma. Gira por el lado corto. */
  fly(to: Partial<Pose>, quick = false): void {
    this.glide = { x: 0, z: 0, yaw: 0, pitch: 0 }
    Object.assign(this.goal, to)
    const lap = Math.PI * 2
    this.now.yaw += Math.round((this.goal.yaw - this.now.yaw) / lap) * lap
    this.confine(this.goal)
    this.tau = FLY
    this.pending = null
    if (quick || this.still) this.now = { ...this.goal }
  }
  /** Trae a la vista un punto de la ciudad moviendo lo justo. Cuenta con dónde va a acabar la cámara, no con dónde está. */
  bring(v: Vec, edge: number): void {
    const inside = (p: Pose) => { const s = this.project(v, { ...p }); return s.depth > 1 && s.x > edge - 1 && s.x < this.width - edge + 1 && s.y > edge - 1 && s.y < this.height - edge + 1 }
    if (inside(this.goal)) return
    const g = { ...this.goal }, s = this.project(v, g), ahead = s.depth > 1
    const p = this.ground(ahead ? clamp(s.x, edge, this.width - edge) : this.cx, ahead ? clamp(s.y, edge, this.height - edge) : this.cy, v.y, g)
    const to = { ...g, x: g.x + v.x - p.x, z: g.z + v.z - p.z }
    this.confine(to)
    // Más alto que la cámara o fuera de los límites: se mira a su base y se sube hasta que quepa.
    if (!inside(to)) { to.x = v.x; to.z = v.z; for (let i = 0; i < 20 && !inside(to); i++) { to.pitch += 0.08; to.dist *= 1.06; this.confine(to) } }
    this.fly(to)
    this.moved = true
  }

  /** Postura desde la que se ven todos los puntos dentro del hueco dado, centrados en él. */
  frameOf(points: readonly Vec[], room: { width: number; height: number }, yaw = 0, pitch = HOME_PITCH): Pose {
    const p: Pose = { x: 0, z: 0, dist: 1500, yaw, pitch }
    if (!points.length || !this.height) return p
    for (const v of points) { p.x += v.x / points.length; p.z += v.z / points.length }
    for (let i = 0; i < 24; i++) {
      let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity
      for (const v of points) { const s = this.project(v, { ...p }); x0 = Math.min(x0, s.x); x1 = Math.max(x1, s.x); y0 = Math.min(y0, s.y); y1 = Math.max(y1, s.y) }
      const k = this.scaleOf(p), dx = (x0 + x1) / 2 - this.cx, dy = (y0 + y1) / 2 - this.cy, s = Math.sin(yaw), c = Math.cos(yaw), deep = dy / Math.sin(pitch)
      p.x += (dx * c + deep * s) / k
      p.z += (-dx * s + deep * c) / k
      p.dist = clamp(p.dist * Math.max((x1 - x0) / Math.max(40, room.width), (y1 - y0) / Math.max(40, room.height)), 60, 9000)
    }
    return p
  }

  /** Avanza el tiempo. Devuelve si algo se sigue moviendo. */
  step(dt: number, t = 0): boolean {
    const g = this.goal, n = this.now
    dt = Math.min(dt, 100)
    // La hora de un fotograma puede ser algo anterior a la de la tecla que se acaba de pulsar.
    if (this.steering && t > this.since) { this.march(t - this.since); this.since = t }
    const q = this.glide
    let coasting = false
    if (!this.held && (q.x || q.z || q.yaw || q.pitch)) {
      // Integral exacta del frenado: el recorrido no depende de los fotogramas por segundo.
      const fade = Math.exp(-dt / GLIDE), run = GLIDE * (1 - fade)
      g.x += q.x * run; g.z += q.z * run; g.yaw += q.yaw * run; g.pitch += q.pitch * run
      n.x += q.x * run; n.z += q.z * run; n.yaw += q.yaw * run; n.pitch += q.pitch * run
      q.x *= fade; q.z *= fade; q.yaw *= fade; q.pitch *= fade
      coasting = Math.hypot(q.x, q.z) * this.scaleOf() > 0.006 || Math.abs(q.yaw) + Math.abs(q.pitch) > 0.00003
      if (!coasting) this.glide = { x: 0, z: 0, yaw: 0, pitch: 0 }
      this.confine(g)
      this.confine(n)
    }
    const a = this.still ? 1 : 1 - Math.exp(-dt / this.tau)
    // El centro avanza en la misma proporción que la distancia. Con otra curva, lo que hay bajo el cursor resbalaría.
    const dist = Math.exp(Math.log(n.dist) + (Math.log(g.dist) - Math.log(n.dist)) * a)
    const along = Math.abs(g.dist - n.dist) > n.dist * 1e-5 ? (dist - n.dist) / (g.dist - n.dist) : a
    n.x += (g.x - n.x) * along
    n.z += (g.z - n.z) * along
    n.dist = dist
    n.yaw += (g.yaw - n.yaw) * a
    n.pitch += (g.pitch - n.pitch) * a
    const left = Math.hypot(g.x - n.x, g.z - n.z) * this.scaleOf() + (Math.abs(g.yaw - n.yaw) + Math.abs(g.pitch - n.pitch)) * 600 + Math.abs(Math.log(g.dist / n.dist)) * 600
    if (left < 0.12) { this.now = { ...g }; return coasting || this.steering }
    return true
  }

  confine(p: Pose): void {
    const l = this.limits
    p.x = clamp(p.x, l.x0, l.x1)
    p.z = clamp(p.z, l.z0, l.z1)
    p.dist = clamp(p.dist, l.min, l.max)
    if (this.flat) { p.yaw = 0; p.pitch = Math.PI / 2; return }
    // De cerca no se inclina tanto: la cámara acabaría dentro de un monte.
    const low = Math.asin(Math.min(0.9, (this.top + 14) / p.dist))
    p.pitch = clamp(p.pitch, Math.max(PITCH.min, low), PITCH.max)
  }
}
