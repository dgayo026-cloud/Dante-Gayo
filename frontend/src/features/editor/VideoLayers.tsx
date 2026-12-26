import { useEffect, useRef } from 'react'
import type { TimeSource } from '@/features/player/timeSource'
import type { VideoBox } from '@/features/player/VideoPlayer'
import { drawLayers, readPalette, type LayerPalette, type LayerScene } from './drawLayers'

/** Lienzo de las capas. Pinta en el mismo aviso que trae el fotograma, sin pasar por React. */
export function VideoLayers({ box, time, scene }: { box: VideoBox; time: TimeSource; scene: LayerScene }) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const palette = useRef<LayerPalette | null>(null)

  useEffect(() => {
    const el = canvas.current, ctx = el?.getContext('2d')
    if (!el || !ctx) return
    palette.current ??= readPalette(el)
    const dpr = window.devicePixelRatio || 1
    el.width = Math.round(box.width * dpr); el.height = Math.round(box.height * dpr)
    const draw = () => { ctx.setTransform(dpr, 0, 0, dpr, 0, 0); drawLayers(ctx, box.width, box.height, time.t, scene, palette.current!) }
    draw()
    return time.subscribe(draw)
  }, [box.width, box.height, scene, time])

  return <canvas ref={canvas} aria-hidden style={{ position: 'absolute', inset: 0, width: '100%', height: '100%' }} />
}
