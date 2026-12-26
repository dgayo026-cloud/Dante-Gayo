import { QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { api, ApiError, uploadAsset } from '@/api/client'
import { queryClient } from '@/api/queries'
import type { VideoAsset } from '@/api/types'
import { asset, match } from '@/features/setup/fixtures'
import { VideoTrouble } from './VideoTrouble'

vi.mock('@/api/client', async (original) => ({ ...(await original<typeof import('@/api/client')>()), uploadAsset: vi.fn() }))
HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) { this.open = true }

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
it('si lo que falta es el original, prepararlo otra vez no sirve: se ofrece traerlo', async () => {
  answers('original_no_encontrado', 'No encuentro el original.')
  vi.spyOn(api, 'match').mockResolvedValue(match())
  show()
  expect(await screen.findByText('No encuentro el original.')).toBeTruthy()
  expect(await screen.findByRole('button', { name: 'Traer el vídeo' })).toBeTruthy()
  expect(screen.queryByRole('button', { name: 'Volver a preparar el vídeo' })).toBeNull()
})
it('en una copia recuperada sin vídeos falta la copia y también el original: se descubre al prepararlo', async () => {
  answers('archivo_perdido', 'Falta un archivo generado por la aplicación.')
  vi.spyOn(api, 'match').mockResolvedValue(match())
  vi.spyOn(api, 'reprocessAsset').mockRejectedValue(new ApiError(409, 'original_no_encontrado', 'No encuentro el original.', null))
  show()
  fireEvent.click(await screen.findByRole('button', { name: 'Volver a preparar el vídeo' }))
  expect(await screen.findByRole('button', { name: 'Traer el vídeo' })).toBeTruthy()
  expect(screen.getByText('No encuentro el original.')).toBeTruthy()
})
it('mientras se prepara no es un fallo', () => {
  const fetch = vi.fn(); vi.stubGlobal('fetch', fetch)
  show({ status: 'processing', play_url: null })
  expect(screen.queryByRole('alert')).toBeNull()
  expect(fetch).not.toHaveBeenCalled()
})

describe('traer de vuelta el vídeo que falta', () => {
  const bring = async (got: string) => {
    answers('original_no_encontrado', 'No encuentro el original.')
    const m = match({ assets: [asset(), asset({ id: 'v2', label: 'Banda' })] })
    vi.spyOn(api, 'match').mockResolvedValue(m); vi.spyOn(api, 'projects').mockResolvedValue([])
    vi.mocked(uploadAsset).mockResolvedValue(asset({ id: got }))
    show()
    fireEvent.click(await screen.findByRole('button', { name: 'Traer el vídeo' }))
    fireEvent.change(screen.getByTestId('archivo'), { target: { files: [new File(['x'], 'partido.mp4', { type: 'video/mp4' })] } })
    fireEvent.click(await screen.findByRole('button', { name: 'Añadir al partido' }))
    await waitFor(() => expect(uploadAsset).toHaveBeenCalled())
  }
  afterEach(() => { vi.mocked(uploadAsset).mockReset() })
  it('si es el mismo, vuelve sin más', async () => {
    await bring('v1')
    await waitFor(() => expect(screen.queryByText('partido.mp4')).toBeNull())
    expect(screen.queryByText('No es el mismo vídeo')).toBeNull()
  })
  it.each([['nuevo', /Ha entrado como un vídeo nuevo, sin tus etiquetas/], ['v2', /Es el de «Banda»/]])('si no lo es (%s), lo dice y deja volver a intentarlo', async (got, text) => {
    await bring(got)
    expect(await screen.findByText(text)).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Traer el vídeo' })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Quitar partido.mp4 de la lista' }))
    expect(screen.queryByText('No es el mismo vídeo')).toBeNull()
  })
})
