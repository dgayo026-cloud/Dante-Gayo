/** Dibujo de las capas de seguimiento. Se llama una vez por fotograma presentado. */
import type { Id } from '@/api/types'
import { followAt, sampleAt, trailOf, velocityAt, type Box, type LayerData } from './layers'
import type { LayerId, LayerPref } from './prefs'

export interface LayerPalette { accent: string; own: string; rival: string; neutral: string; ink: string; paper: string; font: string }
export function readPalette(el: Element): LayerPalette {
  const css = getComputedStyle(el), v = (n: string) => css.getPropertyValue(n).trim()
  return { accent: v('--accent'), own: v('--s1'), rival: v('--s2'), neutral: v('--ink-2'), ink: v('--ink'), paper: v('--bg'), font: v('--font-narrow') }
}

export interface LayerScene {
  data: LayerData
  layers: Record<LayerId, LayerPref>
  playerId: Id | null
  ownTeamId: Id | null
  /** Candidatos señalados en revisión: pista y letra o número que la nombra. */
  candidates?: { trackId: Id; name: string; active: boolean }[]
  labels: { proposed: string }
}

function tag(ctx: CanvasRenderingContext2D, pal: LayerPalette, text: string, cx: number, bottom: number, W: number, solid: boolean) {
  ctx.font = `600 13px ${pal.font}`
  const w = ctx.measureText(text).width + 10
  const left = Math.max(2, Math.min(W - w - 2, cx - w / 2)), top = Math.max(2, bottom - 18)
  ctx.setLineDash([])
  ctx.fillStyle = solid ? pal.accent : pal.paper
  ctx.fillRect(left, top, w, 18)
  if (!solid) { ctx.strokeStyle = pal.accent; ctx.lineWidth = 1; ctx.setLineDash([3, 2]); ctx.strokeRect(left + 0.5, top + 0.5, w - 1, 17); ctx.setLineDash([]) }
  ctx.fillStyle = solid ? pal.paper : pal.ink
  ctx.textBaseline = 'middle'
  ctx.fillText(text, left + 5, top + 9.5)
}

function arrow(ctx: CanvasRenderingContext2D, x1: number, y1: number, x2: number, y2: number) {
  const a = Math.atan2(y2 - y1, x2 - x1)
  ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2)
  ctx.moveTo(x2 - 7 * Math.cos(a - 0.5), y2 - 7 * Math.sin(a - 0.5)); ctx.lineTo(x2, y2); ctx.lineTo(x2 - 7 * Math.cos(a + 0.5), y2 - 7 * Math.sin(a + 0.5))
  ctx.stroke()
}

export function drawLayers(ctx: CanvasRenderingContext2D, W: number, H: number, at: number, scene: LayerScene, pal: LayerPalette) {
  ctx.clearRect(0, 0, W, H)
  const { layers, data } = scene
  const px = (b: Box) => ({ x: b.x * W, y: b.y * H, w: b.w * W, h: b.h * H })
  const use = (id: LayerId) => { ctx.globalAlpha = layers[id].opacity; return layers[id].on }
  ctx.lineJoin = 'round'; ctx.lineCap = 'round'

  if (use('boxes')) {
    for (const track of data.tracks) {
      if (track.cls === 'ball') continue
      const s = sampleAt(track, at)
      if (!s) continue
      const b = px(s)
      ctx.strokeStyle = track.team_id === null ? pal.neutral : track.team_id === scene.ownTeamId ? pal.own : pal.rival
      ctx.lineWidth = 1.5
      ctx.setLineDash(s.interpolated ? [2, 3] : [])
      ctx.strokeRect(b.x, b.y, b.w, b.h)
    }
    ctx.setLineDash([])
  }

  if (use('ball')) {
    for (const track of data.tracks) {
      if (track.cls !== 'ball') continue
      const s = sampleAt(track, at)
      if (!s) continue
      const b = px(s), r = Math.max(6, b.w)
      ctx.strokeStyle = pal.ink; ctx.lineWidth = 2; ctx.setLineDash(s.interpolated ? [2, 3] : [])
      ctx.beginPath(); ctx.arc(b.x + b.w / 2, b.y + b.h / 2, r, 0, 7); ctx.stroke()
    }
    ctx.setLineDash([])
  }

  const follow = scene.playerId ? followAt(data, scene.playerId, at) : null
  if (follow?.kind === 'visible') {
    const { track, box } = follow, b = px(box), cx = b.x + b.w / 2, foot = b.y + b.h
    const sure = track.identity === 'confirmed'
    ctx.strokeStyle = pal.accent
    if (use('trail')) {
      ctx.lineWidth = 2; ctx.setLineDash(sure ? [] : [5, 4])
      for (const line of trailOf(track, at, 2)) { ctx.beginPath(); line.forEach((p, i) => (i ? ctx.lineTo(p.x * W, p.y * H) : ctx.moveTo(p.x * W, p.y * H))); ctx.stroke() }
    }
    if (use('vectors')) {
      const v = velocityAt(track, at)
      ctx.lineWidth = 2; ctx.setLineDash([])
      if (v && Math.hypot(v.dx * W, v.dy * H) > 6) arrow(ctx, cx, foot, cx + v.dx * W, foot + v.dy * H)
    }
    if (use('marker')) {
      const rx = Math.max(11, b.w * 0.75), ry = rx * 0.36
      // Trazo oscuro debajo: el acento sobre césped claro o líneas blancas no se distingue.
      ctx.setLineDash(sure && !box.interpolated ? [] : [6, 4])
      for (const [style, width] of [[pal.paper, 5], [pal.accent, 2.5]] as const) {
        ctx.strokeStyle = style; ctx.lineWidth = width
        ctx.beginPath(); ctx.ellipse(cx, foot, rx, ry, 0, 0, 7); ctx.stroke()
      }
      ctx.setLineDash([])
      ctx.fillStyle = pal.accent; ctx.strokeStyle = pal.paper; ctx.lineWidth = 2
      ctx.beginPath(); ctx.moveTo(cx - 6, b.y - 12); ctx.lineTo(cx + 6, b.y - 12); ctx.lineTo(cx, b.y - 4); ctx.closePath(); ctx.stroke(); ctx.fill()
    }
    // En la bandeja, el candidato ya lleva su número encima: con el nombre se taparían.
    const numbered = scene.candidates?.some((c) => c.trackId === track.id)
    if (!numbered && use('number')) {
      const name = [track.number, track.player_name].filter((v) => v !== null && v !== '').join(' · ')
      if (name || !sure) tag(ctx, pal, sure ? name : `${name} ${scene.labels.proposed}`.trim(), cx, b.y - 14, W, sure)
    } else if (!numbered && !sure && layers.marker.on) { ctx.globalAlpha = layers.marker.opacity; tag(ctx, pal, scene.labels.proposed, cx, b.y - 14, W, false) }
  }

  ctx.globalAlpha = 1
  for (const c of scene.candidates ?? []) {
    const track = data.tracks.find((x) => x.id === c.trackId && sampleAt(x, at))
    const s = track && sampleAt(track, at)
    if (!s) continue
    const b = px(s)
    ctx.strokeStyle = pal.paper; ctx.lineWidth = 5; ctx.setLineDash([]); ctx.strokeRect(b.x - 3, b.y - 3, b.w + 6, b.h + 6)
    ctx.strokeStyle = c.active ? pal.accent : pal.ink; ctx.lineWidth = 2; ctx.strokeRect(b.x - 3, b.y - 3, b.w + 6, b.h + 6)
    tag(ctx, pal, c.name, b.x + b.w / 2, b.y - 6, W, c.active)
  }
}
