import { act, render, screen } from '@testing-library/react'
import { MemoryRouter, RouterProvider } from 'react-router'
import { afterEach, expect, it, vi } from 'vitest'
import { ErrorBoundary } from './ErrorBoundary'

vi.mock('@/pages/PlayersPage', () => { throw new TypeError('Failed to fetch dynamically imported module') })
afterEach(() => vi.restoreAllMocks())
const Broken = (): never => { throw new Error('x is undefined') }
it('una pantalla que falla lo dice en español y se recupera al ir a otra', () => {
  vi.spyOn(console, 'error').mockImplementation(() => undefined)
  const view = render(<MemoryRouter><ErrorBoundary resetKey="/editor"><Broken /></ErrorBoundary></MemoryRouter>)
  expect(screen.getByText('Esta pantalla no se ha podido mostrar')).toBeTruthy()
  expect(screen.getByRole('button', { name: 'Volver a cargar' })).toBeTruthy()
  expect(screen.getByText('Detalle técnico').closest('details')!.open).toBe(false)
  view.rerender(<MemoryRouter><ErrorBoundary resetKey="/datos"><p>otra pantalla</p></ErrorBoundary></MemoryRouter>)
  expect(screen.getByText('otra pantalla')).toBeTruthy()
})
it('si no llega el código de una pantalla, lo dice en su hueco y el menú sigue llevando a las demás', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => undefined)
  window.history.replaceState(null, '', '/nada')
  const { router } = await import('@/router')
  render(<RouterProvider router={router} />)
  await act(() => router.navigate('/jugadores'))
  expect(await screen.findByText('Esta pantalla no se ha podido mostrar')).toBeTruthy()
  expect(screen.getByRole('link', { name: 'Equipos' })).toBeTruthy()
  await act(() => router.navigate('/nada'))
  expect(screen.queryByText('Esta pantalla no se ha podido mostrar')).toBeNull()
})
