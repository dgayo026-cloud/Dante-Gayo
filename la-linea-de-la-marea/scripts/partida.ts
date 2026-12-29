// Reproduce una secuencia de órdenes y la cuenta turno a turno. Uso desde otros scripts.
import { compile, initialState, resolveTurn, type Order, type Scenario } from '../src/engine/index.ts'
import { eventText, orderText } from '../src/text/es.ts'

export function narrate(scenario: Scenario, turns: Order[][], log: (line: string) => void = console.log): void {
  const b = compile(scenario)
  let s = initialState(b)
  for (let i = 0; s.phase === 'jugando'; i++) {
    const queue = turns[i] ?? []
    const r = resolveTurn(b, s, queue)
    if (!r.ok) { log(`T${i + 1} cola no válida: ${JSON.stringify(r.issues)}`); return }
    s = r.state
    log(`T${i + 1}  ${queue.map(o => orderText(b, o)).join(' · ') || '(sin órdenes)'}`)
    for (const e of r.events) log(`      ${eventText(b, e)}`)
  }
}
