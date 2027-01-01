// El plano en 2D, pintado en un lienzo. Se usa si el navegador no tiene WebGL2 o si se elige en Ajustes.
import { sectorPowered, trackDanger, type Board, type Forecast, type GameState, type Id } from '../../engine/index.ts'
import type { Playback } from '../playback.ts'
import { drawRain, drawRoute, drawTerrain, drawTrack, drawTrain, INK, trackLook, type RouteOverlay, type TrainSprite, type View } from './draw.ts'
import { pointOn, type MapLayout } from './layout.ts'
import type { Terrain } from './terrain.ts'
import { isPlaying, shownLevels, type TrainAt } from './trains.ts'

export interface FlatFrame {
  state: GameState; forecast?: Forecast | null; playback?: Playback | null; routes?: RouteOverlay[]
  picked: Id | null; track: Id | null; trains: ReadonlyMap<Id, TrainSprite>; still: boolean; rain: boolean
}

export function flatSprite(b: Board, layout: MapLayout, t: TrainAt, u: number): TrainSprite {
  const base = { cls: t.cls, fill: t.fill, stalled: t.stalled, selected: t.selected, moving: t.moving }
  if ('track' in t.on) {
    const def = b.track.get(t.on.track)!, step = t.on.forward ? 0.04 : -0.04, a = pointOn(b, def, t.on.p), c = pointOn(b, def, Math.max(0, Math.min(1, t.on.p + step)))
    return { ...base, x: a.x, y: a.y, angle: Math.atan2(c.y - a.y, c.x - a.x) }
  }
  const st = b.station.get(t.on.station)!, dir = layout.park.get(st.id)!
  return { ...base, x: st.x, y: st.y + dir * ((st.refuge ? 33 : 30) + t.on.row * (t.on.crowded ? 6 : 19)) * u, angle: 0 }
}

export class FlatPainter {
  private cache: { key: string; canvas: HTMLCanvasElement } | null = null
  private readonly ctx: CanvasRenderingContext2D
  constructor(canvas: HTMLCanvasElement, private readonly b: Board, private readonly terrain: Terrain) { this.ctx = canvas.getContext('2d')! }

  draw(p: FlatFrame, v: View, now: number): void {
    const { ctx, b } = this
    if (!v.width) return
    const u = 1 / v.scale, s = p.state, f = p.forecast ?? null, playing = isPlaying(p.playback), levels = shownLevels(s, p.playback)
    const next = !playing && f?.steps[0] ? f.steps[0].state.levels : null
    // Con las órdenes en cola ya aplicadas: una cesión enseña lo que apaga antes de avanzar.
    const live = f?.during[0] ?? s, dark = b.sectors.filter(x => !sectorPowered(b, live, x.id)).map(x => x.id)
    const key = [v.scale, v.x, v.y, v.width, v.height, v.dpr, dark.join(), Object.values(levels).map(n => n.toFixed(3)).join(), next ? Object.values(next).join() : ''].join('|')
    if (this.cache?.key !== key) {
      const c = this.cache?.canvas ?? document.createElement('canvas')
      c.width = ctx.canvas.width; c.height = ctx.canvas.height
      const g = c.getContext('2d')!
      g.setTransform(1, 0, 0, 1, 0, 0)
      g.fillStyle = INK.sea
      g.fillRect(0, 0, c.width, c.height)
      g.setTransform(v.scale * v.dpr, 0, 0, v.scale * v.dpr, v.x * v.dpr, v.y * v.dpr)
      drawTerrain(g, this.terrain, { levels, next, lit: x => !x || !dark.includes(x), u })
      this.cache = { key, canvas: c }
    }
    ctx.setTransform(1, 0, 0, 1, 0, 0)
    ctx.drawImage(this.cache.canvas, 0, 0)
    if (p.rain && !p.still) { ctx.setTransform(v.dpr, 0, 0, v.dpr, 0, 0); drawRain(ctx, v.width, v.height, now) }
    ctx.setTransform(v.scale * v.dpr, 0, 0, v.scale * v.dpr, v.x * v.dpr, v.y * v.dpr)

    const cls = p.picked ? b.train.get(p.picked)!.cls : null
    for (const t of b.tracks) {
      const look = trackLook(b, s, t.id, trackDanger(b, s, f, t.id), sectorPowered(b, live, t.sector))
      drawTrack(ctx, b, t, { ...look, faded: !!cls && !!t.classes && !t.classes.includes(cls), selected: p.track === t.id }, cls, u)
    }
    const list = [...(p.routes ?? [])].sort((x, y) => Number(x.strong) - Number(y.strong))
    if (!playing) for (const r of list) drawRoute(ctx, b, r, u, p.still ? 0 : (now / 900) % 1)
    for (const sp of p.trains.values()) drawTrain(ctx, sp, u)
  }
}
