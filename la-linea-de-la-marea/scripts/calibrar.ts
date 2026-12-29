// Mapa de decisiones de una misión: qué se puede salvar según cuándo se cierre cada compuerta, y qué consiguen las políticas.
//   npx tsx scripts/calibrar.ts salinas [anchura]
import { compile, type Order, rescued } from '../src/engine/index.ts'
import { solve } from '../src/sim/solver.ts'
import { POLICIES, runPolicy, type PolicyName } from '../src/sim/policies.ts'

const [name = 'salinas', width = '150'] = process.argv.slice(2)
const mod = await import(`../src/scenarios/${name}.ts`) as Record<string, any>
const scenario = Object.values(mod).find(x => x && typeof x === 'object' && 'stations' in x)
const b = compile(scenario)
const w = Number(width)
const show = (q: Order[]) => q.map(o => o.type === 'ruta' ? `${o.train}→${o.legs.map(l => l.to + (l.mode === 'para' ? '' : `(${l.mode})`)).join('·') || `(${o.here})`}` : o.type === 'compuerta' ? `CIERRA ${o.gate}` : JSON.stringify(o)).join('  ')
const total = b.stations.reduce((n, s) => n + s.waiting.reduce((m, g) => m + g.n, 0), 0)
console.log(`${scenario.name}: ${total} personas, objetivo ${scenario.objective}, aforo ${b.refuges.reduce((n, r) => n + r.refuge!.capacity, 0)}`)
for (const p of Object.keys(POLICIES) as PolicyName[]) { const r = runPolicy(b, p); console.log(`  política ${p.padEnd(11)} salva ${String(r.rescued).padStart(3)}  ${r.win ? 'gana' : 'pierde'}`) }
for (const g of b.gates) {
  const row: string[] = []
  for (const at of [null, 1, 2, 3, 4, 5, 6, 7, 8]) {
    const r = solve(b, { width: w, modes: true, gates: { [g.id]: at }, value: (_, s) => rescued(s) * 10 })
    row.push(`${at ?? 'nunca'}:${r.rescued}`)
  }
  console.log(`  ${g.name} cerrada en el turno →  ${row.join('  ')}`)
}
const t0 = performance.now()
const best = solve(b, { width: w, modes: true })
console.log(`  mejor partida encontrada: ${best.rescued} personas, ${best.score} puntos (${Math.round(performance.now() - t0)} ms)`)
best.orders.forEach((q, i) => console.log(`   T${String(i + 1).padStart(2)}  ${show(q)}`))
// Agua sin tocar nada y con cada compuerta cerrada desde el principio.
import { initialState, resolveTurn } from '../src/engine/index.ts'
for (const close of [[], ...b.gates.map(g => [g.id])]) {
  let s = initialState(b)
  const rows: string[] = []
  const cuts: string[] = []
  while (s.phase === 'jugando') {
    const r = resolveTurn(b, s, s.turn === 0 ? close.map(gate => ({ type: 'compuerta' as const, gate, action: 'cerrar' as const })) : [])
    if (!r.ok) throw new Error(JSON.stringify(r.issues))
    s = r.state
    rows.push(b.zones.map(z => String(s.levels[z.id]).padStart(2)).join(' '))
    for (const e of r.events) if (['via-cortada', 'estacion-inundada', 'aislada'].includes(e.type)) cuts.push(`T${e.turn} ${e.type} ${e.track ?? e.station}`)
  }
  console.log(`\n  agua ${close.length ? 'con ' + close.join() + ' cerrada en T1' : 'sin tocar nada'}   (${b.zones.map(z => z.id).join(', ')})`)
  console.log('   ' + rows.map((r, i) => `T${i + 1}[${r}]`).join(' '))
  console.log('   ' + cuts.join(' · '))
}
