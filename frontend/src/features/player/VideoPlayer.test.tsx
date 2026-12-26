import { QueryClientProvider } from '@tanstack/react-query'
import { act, render, waitFor } from '@testing-library/react'
import { createRef } from 'react'
import { afterEach, expect, test, vi } from 'vitest'
import { queryClient } from '@/api/queries'
import type { VideoAsset } from '@/api/types'
import { VideoPlayer, type PlayerHandle } from './VideoPlayer'

const asset = { id: 'vid_1', n_frames: 250, frames_url: '/frames', play_url: '/play', duration_s: 10, width: 16, height: 9 } as unknown as VideoAsset
const FRAMES = Float64Array.from({ length: 250 }, (_, i) => i / 25)

/** Un vídeo de mentira: jsdom no reproduce, así que el orden de los avisos lo pone la prueba. */
function setup() {
  let tick: ((now: number, meta: { mediaTime: number }) => void) | null = null
  const state = { currentTime: 0, seeking: false, readyState: 4 }
  const P = HTMLVideoElement.prototype as unknown as Record<string, unknown>
  P.requestVideoFrameCallback = (fn: typeof tick) => { tick = fn; return 1 }
  P.cancelVideoFrameCallback = () => undefined
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} })
  const onFrame = vi.fn(), ref = createRef<PlayerHandle>()
  const { container } = render(<QueryClientProvider client={queryClient}><VideoPlayer ref={ref} asset={asset} initialTime={6.02} onFrame={onFrame} /></QueryClientProvider>)
  const v = container.querySelector('video')!
  Object.defineProperty(v, 'currentTime', { get: () => state.currentTime, set: (x) => { state.currentTime = x; state.seeking = true } })
  Object.defineProperty(v, 'seeking', { get: () => state.seeking })
  Object.defineProperty(v, 'readyState', { get: () => state.readyState })
  return {
    ref, onFrame, state, frame: (t: number) => act(() => tick!(0, { mediaTime: t })),
    metadata: () => act(() => { v.dispatchEvent(new Event('loadedmetadata')) }),
    seeked: () => act(() => { state.seeking = false; v.dispatchEvent(new Event('seeked')) }),
  }
}

afterEach(() => { queryClient.clear(); vi.unstubAllGlobals() })

test('un aviso atrasado del fotograma 0 no pisa el instante al que se ha saltado', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => ({ arrayBuffer: async () => FRAMES.buffer })))
  const p = setup()
  p.metadata(); p.seeked()
  await waitFor(() => expect(p.ref.current!.time()).toBe(6))
  p.frame(0)
  expect(p.ref.current!.time()).toBe(6)
  expect(p.onFrame).toHaveBeenLastCalledWith(6)
})

test('sin los tiempos de los fotogramas tampoco se queda en el 0', () => {
  vi.stubGlobal('fetch', vi.fn(() => new Promise(() => undefined)))
  const p = setup()
  p.frame(0); p.metadata(); p.seeked(); p.frame(0)
  expect(p.ref.current!.time()).toBeCloseTo(6.02, 5)
  p.frame(6)
  expect(p.ref.current!.time()).toBe(6)
})

test('avanzar fotograma a fotograma encadena aunque el aviso anterior llegue tarde', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => ({ arrayBuffer: async () => FRAMES.buffer })))
  const p = setup()
  p.metadata(); p.seeked()
  await waitFor(() => expect(p.ref.current!.time()).toBe(6))
  act(() => p.ref.current!.step(1)); p.frame(6); act(() => p.ref.current!.step(1))
  p.seeked(); p.frame(6.04)
  expect(p.ref.current!.time()).toBeCloseTo(6.08, 5)
})
