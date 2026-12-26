import { QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import type { ReactNode } from 'react'
import { MemoryRouter } from 'react-router'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { api } from '@/api/client'
import { queryClient } from '@/api/queries'
import type { AnalysisRun, Job, MatchDetail } from '@/api/types'
import { match } from '@/features/setup/fixtures'
import { Toasts } from '@/ui'
import { Proposals, proposalText, trackedAssets, useAnnounceProposals } from './Proposals'
import { ReplaceConfirmed } from './ReplaceConfirmed'

const run = (kind: string, extra: Partial<AnalysisRun> = {}) => ({ id: kind + (extra.asset_id ?? ''), asset_id: 'v1', kind, status: 'done', is_active: true, profile: 'equilibrado', t_start: 0, t_end: 60, stats: {}, ...extra }) as AnalysisRun
const job = (status: Job['status'], result: unknown = null) => ({ id: 'j1', kind: 'proposals', status, progress: 0.5, message: '', result, asset_id: 'v1', match_id: 'm', error: null }) as unknown as Job
const wrap = (node: ReactNode) => <MemoryRouter><QueryClientProvider client={queryClient}>{node}</QueryClientProvider></MemoryRouter>

beforeEach(() => queryClient.clear())
afterEach(() => vi.restoreAllMocks())

it('dice qué ha salido y, si no hay nada, por qué', () => {
  expect(proposalText({ proposed: 12, found: 20 })).toBe('He propuesto 12 jugadas.')
  expect(proposalText({ proposed: 0, found: 5, ball_visible_s: 90 })).toMatch(/ya las tenías/)
  expect(proposalText({ proposed: 0, found: 0, ball_visible_s: 9.2 })).toBe('No he encontrado jugadas: el balón solo se ve 9 s.')
  expect(proposalText({})).toMatch(/no se ve el balón/)
})
it('una caja dibujada a mano no es un seguimiento del que sacar jugadas', () => {
  expect(trackedAssets([run('tracking', { profile: 'manual' }), run('cuts'), run('tracking', { asset_id: 'v2' }), run('tracking', { asset_id: 'v3', is_active: false })])).toEqual(['v2'])
})
it('no se ofrece hasta que hay seguimiento, y busca en todos los vídeos que lo tienen', async () => {
  const runs = vi.spyOn(api, 'runs').mockResolvedValue([])
  const start = vi.spyOn(api, 'startAnalysis').mockResolvedValue({} as never)
  const view = render(wrap(<Proposals match={match()} />))
  await waitFor(() => expect(runs).toHaveBeenCalled())
  expect(screen.queryByRole('button')).toBeNull()
  view.unmount(); queryClient.clear()
  runs.mockResolvedValue([run('tracking'), run('tracking', { asset_id: 'v2' })])
  render(wrap(<Proposals match={match()} />))
  expect(await screen.findByText('Experimental')).toBeTruthy()
  fireEvent.click(await screen.findByRole('button', { name: 'Proponer jugadas' }))
  await waitFor(() => expect(start.mock.calls).toEqual([['v1', { kind: 'proposals' }], ['v2', { kind: 'proposals' }]]))
})
it('avisa al terminar una sola vez, y no de lo que ya estaba terminado al entrar', () => {
  const Watch = ({ m }: { m: MatchDetail }) => { useAnnounceProposals(m); return <Toasts /> }
  const view = render(wrap(<Watch m={match({ jobs: [job('done', { proposed: 3 })] })} />))
  expect(screen.queryByText(/He propuesto/)).toBeNull()
  view.rerender(wrap(<Watch m={match({ jobs: [job('running')] })} />))
  view.rerender(wrap(<Watch m={match({ jobs: [job('done', { proposed: 12, found: 12 })] })} />))
  view.rerender(wrap(<Watch m={match({ jobs: [job('done', { proposed: 12, found: 12 })] })} />))
  expect(screen.getAllByText('He propuesto 12 jugadas.')).toHaveLength(1)
  expect(screen.getByRole('button', { name: 'Revisar' })).toBeTruthy()
})
it('llevar lo confirmado al seguimiento nuevo dice antes a cuánto afecta', async () => {
  const links = (...status: string[]) => ({ links: status.map((s, i) => ({ id: i, status: s })) })
  vi.spyOn(api, 'tracks').mockResolvedValue([links('confirmed', 'proposed'), links('confirmed')] as never)
  const change = vi.fn()
  const view = render(wrap(<ReplaceConfirmed assetId="v1" checked={false} onChange={change} />))
  fireEvent.click(screen.getByRole('checkbox'))
  expect(change).toHaveBeenCalledWith(true)
  expect(api.tracks).not.toHaveBeenCalled()
  view.rerender(wrap(<ReplaceConfirmed assetId="v1" checked onChange={change} />))
  expect(await screen.findByText(/Los 2 tramos que confirmaste/)).toBeTruthy()
})
