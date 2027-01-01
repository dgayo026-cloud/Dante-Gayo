import { QueryClientProvider } from '@tanstack/react-query'
import { render, screen } from '@testing-library/react'
import { expect, it } from 'vitest'
import { queryClient } from '@/api/queries'
import type { Job, JobMetrics } from '@/api/types'
import { JobRow, LastTimes, leftText, tookText } from './JobRow'

const job = (extra: Partial<Job> = {}) => ({ id: 'j1', kind: 'tracking', status: 'running', progress: 0.4, message: '', result: null, asset_id: 'v1', match_id: 'm', error: null, cancel_requested: false, eta_s: null, metrics: {}, created_at: '2026-01-01T10:00:00Z', ...extra }) as unknown as Job
const show = (j: Job) => render(<QueryClientProvider client={queryClient}><JobRow job={j} /></QueryClientProvider>)
const done = (metrics: JobMetrics, extra: Partial<Job> = {}) => job({ status: 'done', metrics, ...extra })

it('lo que falta se dice solo si hay con qué compararlo', () => {
  show(job())
  expect(screen.queryByText(/Falta/)).toBeNull()
  show(job({ eta_s: 720 }))
  expect(screen.getByText('Faltan unos 12 min, según trabajos parecidos en este ordenador')).toBeTruthy()
})
it('se redondea a lo que se puede saber', () => {
  const said = (eta_s: number) => leftText(job({ eta_s }))!.split(',').slice(0, -1).join(',')
  expect([0, 40, 60, 100, 5340, 5400, 9000].map(said)).toEqual(['Falta menos de un minuto', 'Falta menos de un minuto', 'Falta alrededor de 1 min', 'Faltan unos 2 min', 'Faltan unos 89 min', 'Faltan unas 1,5 h', 'Faltan unas 2,5 h'])
})
it('cancelándose ya no falta nada', () => expect(leftText(job({ eta_s: 300, cancel_requested: true }))).toBeNull())

it('al acabar dice cuánto tardó y a qué ritmo', () => {
  show(done({ wall_s: 750, video_s: 600, stages: [{ name: 'detectar', s: 700, reused: false }] }))
  expect(screen.getByText('Tardó 13 min. Son 1,3 min de cálculo por minuto de vídeo.')).toBeTruthy()
})
it('sin saber el vídeo no hay ritmo, y sin medidas no hay nada', () => {
  expect(tookText(done({ wall_s: 42 }))).toBe('Tardó 42 s.')
  expect(tookText(done({}))).toBeNull()
  expect(tookText(job({ metrics: { wall_s: 42 } }))).toBeNull()
})
it('si aprovechó algo ya calculado, no presume de ese ritmo', () => {
  expect(tookText(done({ wall_s: 30, video_s: 600, reused: true }))).toMatch(/^Tardó 30 s\. Aprovechó algo ya calculado/)
  expect(tookText(done({ wall_s: 30, video_s: 600, stages: [{ name: 'detectar', s: 0, reused: true }] }))).toMatch(/Aprovechó/)
})
it('de cada clase cuenta el último que acabó, y solo de ese vídeo', () => {
  render(<LastTimes kinds={['tracking', 'proposals']} assetId="v1" jobs={[
    done({ wall_s: 10 }), done({ wall_s: 20 }, { id: 'j2', created_at: '2026-01-02T10:00:00Z' }), done({ wall_s: 30 }, { id: 'j3', asset_id: 'v2', created_at: '2026-01-03T10:00:00Z' }), job({ id: 'j4', kind: 'proposals' }),
  ]} />)
  expect(screen.getAllByText(/Tardó/).map((x) => x.textContent)).toEqual(['Seguimiento de jugadores: Tardó 20 s.'])
})
