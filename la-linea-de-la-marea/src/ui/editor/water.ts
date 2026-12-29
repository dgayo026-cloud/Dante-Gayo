import type { Id } from '../../engine/index.ts'
import { COLS, dryness, ROWS, type Terrain } from '../map/terrain.ts'

/** Niveles del agua al acabar cada turno, sin una sola orden. */
export interface Water { levels: readonly Record<Id, number>[] }

/** De más claro (se inunda antes) a más oscuro (después). La cifra va siempre al lado. */
const RAMP = ['#d4f1ff', '#8fd3f2', '#4ea9db', '#2b7fb8', '#205f93'] as const
export interface Band { from: number; to: number; color: string }
/** Tramos de turnos de la leyenda: el agua que ya está y cuatro partes parecidas de la misión. */
export function bands(w: Water): Band[] {
  const last = w.levels.length - 1, step = Math.max(1, Math.ceil(last / 4))
  const out: Band[] = [{ from: 0, to: 0, color: RAMP[0] }]
  for (let i = 0; i < 4 && i * step < last; i++) out.push({ from: i * step + 1, to: Math.min(last, (i + 1) * step), color: RAMP[i + 1]! })
  return out
}
export const floodColor = (turn: number, w: Water): string => bands(w).find(b => turn <= b.to)?.color ?? RAMP[4]

let last: { terrain: Terrain; water: Water; picture: HTMLCanvasElement } | null = null
/** Imagen del plano con cada celda del color del turno en que queda bajo el agua. */
export function floodPicture(terrain: Terrain, water: Water): HTMLCanvasElement {
  if (last?.terrain === terrain && last.water === water) return last.picture
  const picture = document.createElement('canvas')
  picture.width = COLS; picture.height = ROWS
  const g = picture.getContext('2d')!, img = g.createImageData(COLS, ROWS), dry = new Float32Array(terrain.height.length), done = new Uint8Array(dry.length)
  const list = bands(water).map(b => ({ ...b, rgb: [1, 3, 5].map(i => parseInt(b.color.slice(i, i + 2), 16)) }))
  water.levels.forEach((levels, turn) => {
    const rgb = list.find(b => turn <= b.to)!.rgb
    dryness(terrain, levels, dry)
    for (let i = 0; i < dry.length; i++) {
      // Lo que es mar en seco no se pinta: solo la tierra que se pierde.
      if (done[i] || dry[i]! >= 0 || terrain.height[i]! < 0) continue
      done[i] = 1
      // Se desvanece hacia la orilla para que no se vean las celdas.
      img.data.set([rgb[0]!, rgb[1]!, rgb[2]!, 190 * Math.min(1, terrain.height[i]! / 1.2)], i * 4)
    }
  })
  g.putImageData(img, 0, 0)
  last = { terrain, water, picture }
  return picture
}
