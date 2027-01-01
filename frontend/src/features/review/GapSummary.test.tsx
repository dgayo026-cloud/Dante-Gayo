import type { UseQueryResult } from '@tanstack/react-query'
import { fireEvent, render, screen, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { expect, it, vi } from 'vitest'
import type { ReviewGapKind, ReviewSummary } from '@/api/types'
import { clock, match } from '@/features/editor/pruebas'
import { GapSummary, totalText } from './GapSummary'

const total = (kind: ReviewGapKind, extra: Partial<ReviewSummary['totals'][number]> = {}) => ({ kind, seconds: null, n: null, ratio: null, reason: null, ...extra })
const gap = (kind: ReviewGapKind, t_start: number, item_id: string | null = null) => ({ kind, asset_id: 'v1', t_start, t_end: t_start + 4, clock: clock(`00:${t_start}`), detail: `Hueco ${t_start}`, item_id })
const summary = (extra: Partial<ReviewSummary> = {}): ReviewSummary => ({
  totals: [total('no_ball', { seconds: 720, n: 40, ratio: 0.4 }), total('player_lost', { seconds: 8, n: 2, ratio: 0.004 }), total('shirt_change', { reason: 'Este seguimiento es anterior y no lo guardó.' }), total('zoom', { seconds: 0, n: 0, ratio: 0 }), total('cut', { n: 3 })],
  analysed_s: 1800, gaps: [gap('player_lost', 20, 'asunto'), gap('player_lost', 50), gap('no_ball', 30)], open_by_kind: {}, ...extra,
}) as ReviewSummary
const show = (data: ReviewSummary, props = {}) => render(<MemoryRouter><GapSummary match={match()} q={{ data } as UseQueryResult<ReviewSummary>} {...props} /></MemoryRouter>)

it('lo que no se ha calculado se dice con su motivo, y nunca es un cero', () => {
  expect(totalText(total('zoom'))).toEqual({ value: 'Sin dato', note: 'No se ha calculado en este partido.' })
  expect(totalText(total('zoom', { reason: 'Falta el seguimiento.' }))).toEqual({ value: 'Sin dato', note: 'Falta el seguimiento.' })
  show(summary())
  const cell = screen.getByText('Cambios de camiseta').closest('li')!
  expect(cell.textContent).toContain('Sin dato')
  expect(cell.textContent).toContain('Este seguimiento es anterior y no lo guardó.')
  expect(cell.textContent).not.toMatch(/\d/)
})
it('un cero calculado no se confunde con no saber', () => expect(totalText(total('zoom', { seconds: 0, n: 0, ratio: 0 })).value).toBe('Ninguno'))
it('da el tiempo y qué parte es de lo analizado; si es muy poco, no lo redondea a cero', () => {
  expect(totalText(total('no_ball', { seconds: 720, n: 40, ratio: 0.4 }))).toEqual({ value: '12:00 min', note: '40 % de lo analizado · 40 veces' })
  expect(totalText(total('player_lost', { seconds: 8, n: 1, ratio: 0.004 }))).toEqual({ value: '8 s', note: 'menos del 1 % de lo analizado · 1 vez' })
  expect(totalText(total('cut', { n: 3, seconds: 18 }))).toEqual({ value: '3 cambios de plano', note: '18 s de repeticiones, primeros planos o sin campo' })
  expect(totalText(total('cut', { n: 0, seconds: 18 }))).toEqual({ value: '18 s', note: '' })
})
it('al pulsar uno salen sus intervalos: el que tiene pendiente lo abre en la bandeja, y el resto van al vídeo', () => {
  const onItem = vi.fn()
  show(summary(), { inTray: (id: string) => id === 'asunto', onItem })
  expect(screen.queryByRole('list', { name: /Intervalos/ })).toBeNull()
  const button = screen.getByRole('button', { name: /perdido8 s/ })
  fireEvent.click(button)
  expect(button.getAttribute('aria-expanded')).toBe('true')
  const list = screen.getByRole('list', { name: /Intervalos/ })
  expect(within(list).getAllByRole('listitem')).toHaveLength(2)
  fireEvent.click(within(list).getByRole('button', { name: /Hueco 20/ }))
  expect(onItem).toHaveBeenCalledExactlyOnceWith('asunto')
  expect(within(list).getByRole('link', { name: /Hueco 50/ }).getAttribute('href')).toBe('/partido/m/editor?video=v1&t=50')
  fireEvent.click(button)
  expect(screen.queryByRole('list', { name: /Intervalos/ })).toBeNull()
})
it('si no caben todos los intervalos, lo dice', () => {
  show(summary({ gaps_left_out: 39 }))
  fireEvent.click(screen.getByRole('button', { name: /Balón perdido/ }))
  expect(screen.getByText(/se enseñan los más largos/)).toBeTruthy()
})
it('un pendiente que ya no está en la bandeja se abre en el vídeo', () => {
  show(summary(), { inTray: () => false, onItem: vi.fn() })
  fireEvent.click(screen.getByRole('button', { name: /perdido8 s/ }))
  expect(screen.getByRole('link', { name: /Hueco 20/ })).toBeTruthy()
})
