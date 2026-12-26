import { render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { expect, it } from 'vitest'
import type { MatchDetail, Team } from '@/api/types'
import { match } from '@/features/setup/fixtures'
import { ColorsHint } from './ColorsHint'

const team = (id: string, color_primary: string | null) => ({ id, color_primary }) as Team
const text = (p: Partial<MatchDetail>) => render(<MemoryRouter><ColorsHint match={match(p)} /></MemoryRouter>).container.textContent

it('avisa mientras falte el color de alguna de las dos camisetas, y lleva a ponerlo', () => {
  expect(text({ home_team_id: 'a', away_team_id: 'b', teams: [team('a', '#1f55c8'), team('b', null)] })).toContain('Falta el color de alguna camiseta')
  expect(screen.getByRole('link', { name: 'Poner colores' }).getAttribute('href')).toBe('/partido/m/configurar?paso=equipos')
  expect(text({ home_team_id: 'a', teams: [team('a', '#1f55c8')] })).toContain('Falta el color')
})
it('no molesta con los dos puestos, ni en un entrenamiento', () => {
  expect(text({ home_team_id: 'a', away_team_id: 'b', teams: [team('a', '#1f55c8'), team('b', '#f0dc28')] })).toBe('')
  expect(text({ kind: 'training' as MatchDetail['kind'] })).toBe('')
})
