import { QueryClientProvider } from '@tanstack/react-query'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { StrictMode, useState } from 'react'
import { MemoryRouter } from 'react-router'
import { afterEach, expect, it, vi } from 'vitest'
import { api } from '@/api/client'
import { queryClient } from '@/api/queries'
import { EvidenceDrawer, type EvidenceRequest } from './EvidenceDrawer'

afterEach(() => vi.restoreAllMocks())

function Page() {
  const [request, setRequest] = useState<EvidenceRequest | null>(null)
  return <>{['Pases', 'Tiros'].map((title) => <button key={title} onClick={() => setRequest({ title, events: [] })}>{title}</button>)}<EvidenceDrawer request={request} onClose={() => setRequest(null)} /></>
}
it('al cerrar el vídeo de una cifra, el foco vuelve a la última que se abrió', async () => {
  vi.spyOn(api, 'projects').mockReturnValue(new Promise(() => undefined))
  vi.spyOn(api, 'taxonomies').mockReturnValue(new Promise(() => undefined))
  render(<StrictMode><QueryClientProvider client={queryClient}><MemoryRouter><Page /></MemoryRouter></QueryClientProvider></StrictMode>)
  await userEvent.click(screen.getByRole('button', { name: 'Pases' }))
  expect(document.activeElement).toBe(screen.getByRole('dialog'))
  await userEvent.keyboard('{Escape}')
  expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Pases' }))
  // Con el panel abierto se puede pulsar otra cifra: manda esa.
  await userEvent.click(screen.getByRole('button', { name: 'Pases' }))
  await userEvent.click(screen.getByRole('button', { name: 'Tiros' }))
  await userEvent.click(screen.getByRole('button', { name: 'Cerrar' }))
  expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Tiros' }))
})
