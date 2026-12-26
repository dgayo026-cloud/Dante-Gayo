import { describe, expect, it } from 'vitest'
import type { Annotation } from '@/api/types'
import { conePath, dragHandle, fromDrag, handlesOf, moveBy, pauseBetween, visibleAt } from './geometry'

const size = { width: 1600, height: 900 }
const ann = (id: string, t_start: number, t_end: number, kind: Annotation['kind'] = 'arrow') => ({ id, kind, t_start, t_end, geometry: {}, style: {}, text: '' }) as unknown as Annotation

describe('dibujar', () => {
  it('el ángulo del cono se mide sobre la imagen, no sobre las fracciones', () => {
    // 160 px a la derecha y 160 px abajo son 45°, aunque en fracciones sean 0,1 y 0,178.
    const g = fromDrag('cone', { x: 0.5, y: 0.5 }, { x: 0.6, y: 0.5 + 160 / 900 }, size)
    expect(g.angle).toBeCloseTo(45, 6)
    expect(g.length).toBeCloseTo(Math.hypot(160, 160) / 1600, 6)
  })
  it('un clic sin arrastrar deja una figura que se ve', () => {
    const p = { x: 0.4, y: 0.4 }
    expect(fromDrag('circle', p, p, size)).toEqual({ x: 0.4, y: 0.4, rx: 0.03, ry: 0.02 })
    expect(fromDrag('spot', p, p, size).r).toBeGreaterThan(0)
  })
  it('abrir el cono por el lado cambia la apertura y no la dirección', () => {
    const g = { x: 0.5, y: 0.5, angle: 0, spread: 60, length: 0.2 }
    const side = { x: 0.5 + (100 / 1600), y: 0.5 + (100 / 900) }                // a 45° del eje
    expect(dragHandle('cone', g, 'side', side, size)).toMatchObject({ angle: 0, spread: 90 })
    expect(handlesOf('cone', g, size).tip).toEqual({ x: 0.7, y: 0.5 })
  })
  it('el contorno del cono empieza en su vértice, en píxeles', () => expect(conePath({ x: 0.5, y: 0.5, angle: 0, spread: 60, length: 0.1 }, size)).toMatch(/^M800\.0 450\.0L938\.6 370\.0A160\.0/))
  it('mover una flecha mueve los dos extremos', () => {
    expect(moveBy('arrow', { x1: 0.1, y1: 0.1, x2: 0.3, y2: 0.2 }, 0.1, 0.05)).toEqual({ x1: 0.2, y1: 0.15000000000000002, x2: 0.4, y2: 0.25 })
  })
})

describe('cuándo se ve', () => {
  const list = [ann('a', 10, 13), ann('b', 12, 15), ann('p', 12, 12.04, 'pause')]
  it('desde su inicio hasta su final, sin contar las pausas', () => {
    expect(visibleAt(list, 9.99).map((a) => a.id)).toEqual([])
    expect(visibleAt(list, 12.5).map((a) => a.id)).toEqual(['a', 'b'])
    expect(visibleAt(list, 13).map((a) => a.id)).toEqual(['b'])
  })
  it('la pausa salta al pasar reproduciendo, no al saltar por el vídeo ni al volver a arrancar en ella', () => {
    expect(pauseBetween(list, 11.98, 12.02)?.id).toBe('p')
    expect(pauseBetween(list, 5, 12.02)).toBeNull()
    expect(pauseBetween(list, 12.02, 12.06)).toBeNull()
  })
})
