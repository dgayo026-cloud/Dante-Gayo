import { QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { api } from '@/api/client'
import { queryClient } from '@/api/queries'
import type { VideoAsset } from '@/api/types'
import { asset } from '@/features/setup/fixtures'
import { VideoTrouble } from './VideoTrouble'

const show = (extra: Partial<VideoAsset> = {}) => render(<QueryClientProvider client={queryClient}><VideoTrouble asset={asset(extra)} /></QueryClientProvider>)
const answers = (code: string, message: string) => vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ error: { code, message } }), { status: 409 })))
beforeEach(() => queryClient.clear())
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals() })

it('dice lo que le pasa según el servidor y lo vuelve a preparar desde ahí', async () => {
  answers('archivo_perdido', 'Falta un archivo generado por la aplicación.')
  const again = vi.spyOn(api, 'reprocessAsset').mockResolvedValue({} as never)
  show()
  expect(await screen.findByText('Falta un archivo generado por la aplicación.')).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: 'Volver a preparar el vídeo' }))
  await waitFor(() => expect(again).toHaveBeenCalledWith('v1'))
})
it('si lo que falta es el original, prepararlo otra vez no sirve: no se ofrece', async () => {
  answers('original_no_encontrado', 'No encuentro el original.')
  show()
  expect(await screen.findByText('No encuentro el original.')).toBeTruthy()
  expect(screen.queryByRole('button')).toBeNull()
})
it('mientras se prepara no es un fallo', () => {
  const fetch = vi.fn(); vi.stubGlobal('fetch', fetch)
  show({ status: 'processing', play_url: null })
  expect(screen.queryByRole('alert')).toBeNull()
  expect(fetch).not.toHaveBeenCalled()
})
