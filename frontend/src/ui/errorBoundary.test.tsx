import { render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { afterEach, expect, it, vi } from 'vitest'
import { ErrorBoundary } from './ErrorBoundary'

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
