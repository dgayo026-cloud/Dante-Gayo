import type { Scenario } from '../engine/types.ts'

export type Difficulty = 'guardia' | 'temporal'
export const DIFFICULTIES: Record<Difficulty, { name: string; text: string }> = {
  guardia: { name: 'Guardia', text: 'Previsión a tres turnos y objetivo holgado.' },
  temporal: { name: 'Temporal', text: 'La previsión alcanza un turno menos y el objetivo aprieta. Las reglas son las mismas.' },
}

const cache = new WeakMap<Scenario, Scenario>()

/** El mismo escenario con los cambios de su variante difícil. Las marcas de cada dificultad se guardan aparte. */
export function withDifficulty(scenario: Scenario, difficulty: Difficulty): Scenario {
  if (difficulty === 'guardia' || !scenario.hard) return scenario
  const known = cache.get(scenario)
  if (known) return known
  const { hard, ...rest } = scenario
  const out: Scenario = { ...rest, ...hard }
  cache.set(scenario, out)
  return out
}
