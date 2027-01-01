import { describe, expect, it } from 'vitest'
import { HOME_PITCH, Rig, type Vec } from '../src/ui/map/view3d/rig.ts'

const rig = (o: Partial<Rig> = {}): Rig => {
  const r = Object.assign(new Rig(), { width: 1200, height: 700, cx: 600, cy: 350 }, o)
  r.goal = { x: 500, z: 320, dist: 1400, yaw: 0, pitch: HOME_PITCH }
  r.now = { ...r.goal }
  return r
}
const settle = (r: Rig, dt = 16) => { let n = 0; while (r.step(dt) && n++ < 2000); return n * dt }
const near = (p: { x: number; y: number }, x: number, y: number, tolerance = 0.5) => { expect(Math.abs(p.x - x)).toBeLessThan(tolerance); expect(Math.abs(p.y - y)).toBeLessThan(tolerance) }
const TURNS = [[0, HOME_PITCH], [0.7, 0.9], [-2.4, 0.5], [3, 1.4]] as const

describe('cámara 3D', () => {
  it('sin girar, el este queda a la derecha y el sur, abajo', () => {
    const r = rig(), at = (x: number, z: number) => r.project({ x, y: 0, z })
    near(at(500, 320), 600, 350)
    expect(at(600, 320).x).toBeGreaterThan(600)
    expect(at(500, 420).y).toBeGreaterThan(350)
    expect(r.project({ x: 500, y: 40, z: 320 }).y).toBeLessThan(350)
  })
  it.each(TURNS)('proyectar deshace buscar el suelo, con giro %f e inclinación %f', (yaw, pitch) => {
    const r = rig()
    Object.assign(r.now, { yaw, pitch })
    for (const [x, y] of [[600, 350], [200, 600], [1000, 420]] as const) near(r.project(r.ground(x, y, 25)), x, y)
  })
  it.each(TURNS)('al arrastrar, el punto cogido no se despega del cursor (giro %f)', (yaw, pitch) => {
    const r = rig({ groundAt: () => 30 })
    Object.assign(r.now, { yaw, pitch }); r.goal = { ...r.now }
    const p: Vec = r.surface(500, 400)
    r.hold(500, 400)
    for (let i = 1; i <= 10; i++) r.drag(500 + i * 21, 400 + i * 9, i * 16)
    near(r.project(p), 710, 490)
  })
  it('la rueda acerca lo que hay bajo el cursor, también a mitad de camino', () => {
    const r = rig(), p = r.surface(900, 500)
    for (let i = 0; i < 5; i++) { r.zoom(1.2, 900, 500); r.step(16) }
    near(r.project(p), 900, 500, 1)
    settle(r)
    near(r.project(p), 900, 500)
    expect(r.now.dist).toBeCloseTo(1400 / 1.2 ** 5, 3)
  })
  it('pellizcar mueve, acerca y gira con el punto medio cogido', () => {
    const r = rig(), p = r.surface(500, 300)
    r.pinch({ x: 500, y: 300 }, { x: 560, y: 330 }, 1.3, 0.2, 0)
    near(r.project(p), 560, 330)
    expect(r.now.yaw).toBeCloseTo(0.2)
  })
  it('al girar los dedos, el suelo gira con ellos', () => {
    const r = rig()
    r.now.pitch = 1.53; r.goal = { ...r.now }
    const a = r.ground(500, 350), b = r.ground(700, 350), turn = 0.3
    r.pinch({ x: 600, y: 350 }, { x: 600, y: 350 }, 1, turn, 0)
    near(r.project(a), 600 - 100 * Math.cos(turn), 350 - 100 * Math.sin(turn), 3)
    near(r.project(b), 600 + 100 * Math.cos(turn), 350 + 100 * Math.sin(turn), 3)
  })
  it('girar e inclinar no mueve lo que hay en el centro, aunque sea un monte', () => {
    const r = rig({ groundAt: () => 45 }), p = r.surface(600, 350)
    for (let i = 0; i < 20; i++) { r.orbit(23, -9, i * 16); near(r.project(p), 600, 350, 1) }
    expect(r.now.yaw).toBeLessThan(-2)
  })
  it('la matriz de WebGL proyecta igual que la cámara', () => {
    const r = rig({ cx: 700, cy: 300 })
    Object.assign(r.now, { yaw: 0.8, pitch: 0.7 })
    const m = r.matrix(new Float32Array(16), 50, 9000)
    for (const v of [{ x: 100, y: 30, z: 200 }, { x: 800, y: -10, z: 500 }]) {
      const c = [0, 1, 2, 3].map(i => m[i]! * v.x + m[4 + i]! * v.y + m[8 + i]! * v.z + m[12 + i]!), s = r.project(v)
      near({ x: (c[0]! / c[3]! + 1) * 600, y: (1 - c[1]! / c[3]!) * 350 }, s.x, s.y, 0.05)
      expect(c[3]).toBeCloseTo(s.depth, 1)
      expect(Math.abs(c[2]! / c[3]!)).toBeLessThan(1)
    }
  })
  it('en plano 2D no gira y equivale a mover y ampliar un dibujo', () => {
    const r = rig({ flat: true })
    r.orbit(200, 100, 0); r.zoom(1.3, 300, 200); settle(r)
    const k = r.scaleOf(), at = (x: number, z: number) => r.project({ x, y: 0, z })
    near(at(700, 100), 600 + (700 - r.now.x) * k, 350 + (100 - r.now.z) * k)
    expect(r.now.yaw).toBe(0)
  })
  it('soltar en marcha sigue un poco, y se para; parar antes de soltar no', () => {
    const go = (pause: number, painted = false) => {
      const r = rig()
      r.hold(600, 350)
      for (let i = 1; i <= 8; i++) { r.drag(600 + i * 15, 350, i * 16); if (painted) r.step(16, i * 16) }
      const x = r.now.x
      r.release(8 * 16 + pause)
      const time = settle(r)
      return { run: Math.abs(r.now.x - x) * r.scaleOf(), time }
    }
    const fling = go(5)
    expect(fling.run).toBeGreaterThan(60)
    expect(fling.run).toBeLessThan(400)
    expect(fling.time).toBeLessThan(2000)
    expect(go(5, true).run).toBeCloseTo(fling.run)
    expect(go(150).run).toBeLessThan(0.5)
  })
  it('en un equipo a siete imágenes por segundo también sigue al soltar', () => {
    const r = rig()
    r.hold(600, 350)
    for (let i = 1; i <= 4; i++) { r.drag(600 + i * 70, 350, i * 140); r.step(140, i * 140) }
    const x = r.now.x
    r.release(565)
    settle(r)
    expect((x - r.now.x) * r.scaleOf()).toBeGreaterThan(50)
  })
  it('se comporta igual a 30 que a 144 imágenes por segundo', () => {
    const run = (dt: number) => {
      const r = rig()
      r.hold(600, 350)
      for (let i = 1; i <= 8; i++) r.drag(600 + i * 15, 350 + i * 6, i * 16)
      r.release(130)
      for (let t = 0; t < 400; t += dt) r.step(dt)
      return r.now
    }
    const slow = run(1000 / 30), fast = run(1000 / 144)
    expect(Math.abs(slow.x - fast.x) * rig().scaleOf()).toBeLessThan(6)
    expect(Math.abs(slow.z - fast.z) * rig().scaleOf()).toBeLessThan(6)
  })
  it('sin animación no hay impulso ni suavizado', () => {
    const r = rig({ still: true })
    r.zoom(1.5)
    expect(r.now).toEqual(r.goal)
    r.hold(600, 350); r.drag(700, 350, 0); r.drag(800, 350, 16); r.release(20)
    expect(r.step(16)).toBe(false)
  })
  it('la sensibilidad cambia el giro pero no el arrastre', () => {
    const [low, high] = [0.5, 2].map(sense => { const r = rig({ sense }); r.orbit(100, 0, 0); const yaw = r.now.yaw; r.now.yaw = r.goal.yaw = 0; r.hold(600, 350); r.drag(700, 350, 0); return { yaw, x: r.now.x } })
    expect(high!.yaw / low!.yaw).toBeCloseTo(4)
    expect(high!.x).toBeCloseTo(low!.x)
  })
  it('no se sale del mapa, no se pone boca abajo y no atraviesa el suelo', () => {
    const r = rig({ limits: { x0: 0, x1: 1000, z0: 0, z1: 640, min: 100, max: 2000 } })
    for (let i = 0; i < 50; i++) { r.shift(-900, 400); r.orbit(200, 300, i); r.zoom(3) }
    settle(r)
    expect(r.now.x).toBeLessThanOrEqual(1000)
    expect(r.now.pitch).toBeLessThan(Math.PI / 2)
    expect(r.now.dist).toBeGreaterThanOrEqual(100)
    for (let i = 0; i < 50; i++) r.orbit(0, -300, i)
    expect(r.now.pitch).toBeGreaterThan(0.3)
  })
  it.each(TURNS)('encuadra todos los puntos en el hueco, sin desperdiciarlo (giro %f)', (yaw, pitch) => {
    const r = rig(), points: Vec[] = [[100, 80], [900, 100], [880, 560], [60, 500], [500, 300]].map(([x, z], i) => ({ x: x!, y: i * 12, z: z! }))
    const p = r.frameOf(points, { width: 1000, height: 560 }, yaw, pitch), s = points.map(v => r.project(v, p))
    const w = Math.max(...s.map(q => q.x)) - Math.min(...s.map(q => q.x)), h = Math.max(...s.map(q => q.y)) - Math.min(...s.map(q => q.y))
    expect(Math.max(w / 1000, h / 560)).toBeCloseTo(1, 2)
    expect((Math.max(...s.map(q => q.x)) + Math.min(...s.map(q => q.x))) / 2).toBeCloseTo(600, 0)
  })
  it('con la vista rasante, coger el suelo casi en el horizonte no lanza la ciudad de lado', () => {
    const r = rig()
    r.goal.pitch = r.now.pitch = 0.36
    const look = () => r.project({ x: 500, y: 0, z: 320 }), before = look()
    r.hold(300, 40)
    for (let i = 1; i <= 8; i++) r.drag(300, 40 + i * 5, i * 16)
    expect(Math.abs(look().x - before.x)).toBeLessThan(60)
    expect(look().y - before.y).toBeGreaterThan(5)
    expect(look().y - before.y).toBeLessThan(90)
  })
  it('con la vista rasante también se puede tirar hacia arriba desde lo alto, y al volver todo queda en su sitio', () => {
    const r = rig(), look = () => r.project({ x: 500, y: 0, z: 320 })
    r.goal.pitch = r.now.pitch = 0.36
    for (const [from, to] of [[150, 70], [270, 50]] as const) {
      const before = look()
      r.hold(330, from)
      let last = before.y
      for (let i = 1; i <= 16; i++) { r.drag(330, from + ((to - from) * i) / 16, i * 16); expect(Math.abs(look().y - last)).toBeLessThan(40); last = look().y }
      expect(before.y - look().y).toBeGreaterThan(Math.abs(to - from) * 0.5)
      r.drag(330, from, 400)
      expect(Math.hypot(look().x - before.x, look().y - before.y)).toBeLessThan(1)
      r.halt()
    }
  })
  it('acercar con una tecla en mitad de un arrastre no hace saltar el plano', () => {
    for (const flat of [false, true]) for (const factor of [1.2, 1 / 1.2]) {
      const r = rig()
      r.flat = flat
      r.confine(r.goal); r.confine(r.now)
      r.hold(150, 560)
      r.drag(190, 540, 16)
      const held = r.surface(190, 540)
      r.zoom(factor)
      r.drag(192, 540, 32)
      const s = r.project(held)
      expect(Math.hypot(s.x - 192, s.y - 540)).toBeLessThan(3)
    }
  })
  it('mover la cámara con el teclado mientras se tiene cogido el plano tampoco, ni lo lanza al soltar', () => {
    for (const keys of [{ yaw: 1 }, { pitch: -1 }, { x: -1 }, { zoom: 1 }]) for (const still of [false, true]) {
      const r = rig({ still })
      r.hold(150, 560)
      for (let i = 1; i <= 4; i++) r.drag(150 + i * 10, 560 - i * 5, i * 16)
      r.steer(keys, 64)
      for (let t = 80; t <= 700; t += 16) r.step(16, t)
      r.steer({ yaw: 0, pitch: 0, x: 0, zoom: 0 }, 700)
      settle(r)
      const spot = { x: 500, y: 0, z: 320 }, before = r.project(spot), at = { x: before.x, y: before.y }
      r.drag(192, 540, 1400)
      r.release(1410)
      settle(r)
      const after = r.project(spot)
      expect(Math.hypot(after.x - at.x, after.y - at.y)).toBeLessThan(6)
    }
  })
  it('acercar justo antes de soltar en marcha no da un impulso de más', () => {
    const go = (zoom: boolean) => {
      const r = rig(), spot = () => { const s = r.project({ x: 500, y: 0, z: 320 }); return { x: s.x, y: s.y } }
      r.hold(200, 520)
      for (let i = 1; i <= 10; i++) { if (zoom && i === 8) r.zoom(1.2); r.drag(200 + i * 6, 520, i * 16) }
      const a = spot()
      r.release(165)
      settle(r)
      const b = spot()
      return { x: b.x - a.x, y: b.y - a.y }
    }
    const plain = go(false), zoomed = go(true)
    expect(plain.x).toBeGreaterThan(20)
    expect(Math.abs(zoomed.y)).toBeLessThan(5)
    expect(zoomed.x).toBeGreaterThan(-1)
    expect(zoomed.x).toBeLessThan(plain.x * 1.6)
  })
  it('posar dos dedos quietos durante un viaje tampoco lo deja a medias', () => {
    const r = rig()
    r.fly({ x: 800, dist: 900 })
    for (let i = 0; i < 6; i++) r.step(16)
    r.hold(500, 300); r.step(16)
    r.hold(560, 300); r.release(300)
    settle(r)
    expect(r.now).toMatchObject({ x: 800, dist: 900 })
  })
  it('un clic mientras la cámara viaja no la deja a medias; un arrastre sí la para', () => {
    const go = (drag: boolean) => {
      const r = rig()
      r.fly({ x: 800, dist: 900, yaw: 0.8 })
      for (let i = 0; i < 6; i++) r.step(16)
      r.hold(600, 350)
      const x = r.now.x
      for (let i = 0; i < 4; i++) r.step(16)
      expect(r.now.x).toBeCloseTo(x, 1)
      if (drag) { r.drag(620, 350, 200); r.release(400) } else r.drop()
      settle(r)
      return r.now
    }
    expect(go(false)).toMatchObject({ x: 800, dist: 900, yaw: 0.8 })
    expect(go(true).x).toBeLessThan(700)
  })
  it('si cambia el alto del plano, lo que se ve conserva su tamaño', () => {
    const r = rig()
    r.zoom(1.6); settle(r)
    const scale = r.scaleOf()
    r.resize(1200, 480)
    expect(r.scaleOf()).toBeCloseTo(scale)
  })
  it('trae a la vista lo que recibe el foco aunque la cámara vaya a otro sitio, aunque quede detrás o por encima', () => {
    const limits = { x0: 0, x1: 1000, z0: 0, z1: 640, min: 120, max: 4000 }, places: Vec[] = [{ x: 20, y: 5, z: 600 }, { x: 960, y: 60, z: 30 }, { x: 500, y: 90, z: 640 }]
    for (const [dist, pitch] of [[1400, HOME_PITCH], [220, HOME_PITCH], [180, 0.42]] as const) for (const from of places) for (const to of places) {
      const r = rig({ limits })
      r.goal = { x: from.x, z: from.z, dist, yaw: 0.6, pitch }; r.now = { ...r.goal }
      r.bring(from, 70); for (let i = 0; i < 4; i++) r.step(16)
      r.bring(to, 70); settle(r)
      const s = r.project(to)
      expect(s.depth).toBeGreaterThan(1)
      expect(s.x).toBeGreaterThan(60); expect(s.x).toBeLessThan(1140)
      expect(s.y).toBeGreaterThan(60); expect(s.y).toBeLessThan(640)
    }
  })
  it('una tecla mantenida mueve lo mismo a 5, a 30 o a 144 imágenes por segundo', () => {
    const turned = (every: number) => {
      const r = rig()
      r.steer({ yaw: 1 }, 1000)
      for (let t = 1000 + every; t < 1350; t += every) r.step(every, t)
      r.steer({ yaw: 0 }, 1350)
      settle(r)
      return r.now.yaw
    }
    expect(turned(200)).toBeGreaterThan(0.3)
    expect(turned(200)).toBeCloseTo(turned(7), 1)
    expect(turned(33)).toBeCloseTo(turned(7), 1)
  })
  it('un toque de tecla entre dos fotogramas también mueve', () => {
    const r = rig()
    r.steer({ x: 1 }, 1000)
    r.steer({ x: 0 }, 1012)
    settle(r)
    expect(r.now.x).toBeGreaterThan(501)
  })
  it('vuelve al norte por el lado corto', () => {
    const r = rig()
    r.now.yaw = r.goal.yaw = Math.PI * 1.9
    r.fly({ yaw: 0 })
    expect(Math.abs(r.now.yaw)).toBeLessThan(0.4)
    settle(r)
    expect(r.now.yaw).toBeCloseTo(0)
  })
})
