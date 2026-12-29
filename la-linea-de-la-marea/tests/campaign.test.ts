import { describe, expect, it } from 'vitest'
import { balance, compile, initialState, replay, rescued, type Order, type Scenario } from '../src/engine/index.ts'
import { CAMPAIGN } from '../src/scenarios/campaign.ts'
import { withDifficulty } from '../src/scenarios/difficulty.ts'
import { planProblems } from '../src/scenarios/geometry.ts'
import { checkScenario, hasErrors } from '../src/scenarios/validate.ts'
import { runPolicy } from '../src/sim/policies.ts'

function play(scenario: Scenario, orders: Order[][]) {
  const b = compile(scenario), r = replay(b, initialState(b), orders)
  return { b, r }
}

describe.each(CAMPAIGN.map(m => [m.scenario.name, m] as const))('%s', (_, { scenario, games }) => {
  it('es válida, también en Temporal, y el plano se lee', () => {
    expect(hasErrors(checkScenario(scenario))).toBe(false)
    expect(hasErrors(checkScenario(withDifficulty(scenario, 'temporal')))).toBe(false)
    expect(planProblems(scenario)).toEqual([])
  })
  it.each([['ganadora', games.win, true], ['perdedora', games.loss, false], ...(games.other ? [['otra victoria', games.other, true] as const] : [])] as const)('partida %s', (_, game, wins) => {
    const { b, r } = play(scenario, game.orders)
    expect(r.ok).toBe(true)
    expect(r.state.phase).toBe('terminada')
    expect(r.state.outcome?.win).toBe(wins)
    expect(rescued(r.state)).toBe(game.people)
    for (const s of r.states) { const x = balance(b, s); expect(x.total).toBe(x.initial + x.entered) }
  })
  it('la partida ganadora también vale en Temporal', () => {
    const { r } = play(withDifficulty(scenario, 'temporal'), games.win.orders)
    expect(r.ok && r.state.outcome?.win).toBe(true)
  })
  it('no se gana sin hacer nada', () => {
    const { r } = play(scenario, Array.from({ length: scenario.turns }, () => []))
    expect(r.state.outcome?.win).toBe(false)
  })
  it('perseguir siempre el andén más cercano no basta', () => {
    expect(runPolicy(scenario, 'cercana').win).toBe(false)
  })
})
