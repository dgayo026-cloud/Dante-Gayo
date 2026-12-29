// Recorre todos los niveles: los valida, repite sus partidas de referencia y señala el primer turno que no cuadre.
//   npm run catalogo              campaña, retos y ejemplos
//   npm run catalogo -- fijar     vuelve a escribir las huellas tras un cambio de reglas deliberado
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { compile, fingerprint, initialState, rescued, resolveTurn, type Order, type Scenario } from '../src/engine/index.ts'
import { parseFile } from '../src/persistence/format.ts'
import { CAMPAIGN, PUZZLES } from '../src/scenarios/campaign.ts'
import { checkScenario } from '../src/scenarios/validate.ts'
import { issueText } from '../src/text/es.ts'
import { cruces, esperas, ordenes } from '../tests/cruces.ts'

const FILE = new URL('../tests/huellas.json', import.meta.url), EXAMPLES = new URL('../ejemplos/', import.meta.url)
const fixing = process.argv.includes('fijar')
const known: Record<string, string[]> = existsSync(FILE) ? JSON.parse(readFileSync(FILE, 'utf8')) : {}
const seen: Record<string, string[]> = {}
let failures = 0
const bad = (text: string) => { failures++; console.log(`    FALLA  ${text}`) }

function check(scenario: Scenario): boolean {
  const issues = checkScenario(scenario), errors = issues.filter(i => i.level === 'error')
  for (const e of errors) bad(`${e.code}: ${e.message}`)
  for (const w of issues.filter(i => i.level === 'aviso')) console.log(`    aviso  ${w.message}`)
  return !errors.length
}
/** Repite una partida turno a turno contra las huellas guardadas. */
function run(id: string, scenario: Scenario, name: string, game: { orders: Order[][]; people: number }, wins: boolean): void {
  const b = compile(scenario), key = `${id}/${name}`, marks: string[] = [], old = known[key]
  let s = initialState(b)
  for (const [i, orders] of game.orders.entries()) {
    const r = resolveTurn(b, s, orders)
    if (!r.ok) return bad(`${name}: en el turno ${i + 1}, ${issueText(b, r.issues[0]!)}`)
    s = r.state
    marks.push(fingerprint(s))
    if (!fixing && old && old[i] !== marks[i]) return bad(`${name}: diverge en el turno ${i + 1} (se esperaba ${old[i] ?? 'el final'} y sale ${marks[i]})`)
  }
  seen[key] = marks
  if (!fixing && !old) console.log(`    aviso  ${name}: sin huellas guardadas; usa «npm run catalogo -- fijar»`)
  if (s.phase !== 'terminada') return bad(`${name}: no llega al final, se queda en el turno ${s.turn}`)
  if (rescued(s) !== game.people) return bad(`${name}: salva a ${rescued(s)} y debía salvar a ${game.people}`)
  if (s.outcome!.win !== wins) return bad(`${name}: ${s.outcome!.win ? 'gana y debía perder' : 'pierde y debía ganar'}`)
  console.log(`    bien   ${name}: ${game.people} a salvo de ${scenario.objective} en ${s.turn} turnos`)
}

for (const { scenario, games } of [...CAMPAIGN, ...PUZZLES]) {
  console.log(`  ${scenario.name}`)
  if (!check(scenario)) continue
  run(scenario.id, scenario, 'ganadora', games.win, true)
  run(scenario.id, scenario, 'perdedora', games.loss, false)
  if (games.other) run(scenario.id, scenario, 'otra-victoria', games.other, true)
}
console.log(`  ${cruces.name} (comprobación de vías y andenes)`)
{
  const b = compile(cruces)
  let s = initialState(b), wrong = false
  for (const orders of ordenes) {
    const r = resolveTurn(b, s, orders)
    if (!r.ok) { bad(`en el turno ${s.turn + 1}, ${issueText(b, r.issues[0]!)}`); wrong = true; break }
    s = r.state
    const list = (rows: readonly unknown[][]) => rows.map(x => x.slice(1).join(' ')).sort().join(', ') || 'nadie'
    const got = list(r.events.filter(e => e.type === 'espera').map(e => [s.turn, e.train, e.reason, e.other])), want = list(esperas.filter(x => x[0] === s.turn))
    if (got !== want) { bad(`turno ${s.turn}: debía esperar ${want} y espera ${got}`); wrong = true; break }
  }
  if (!wrong) run(cruces.id, cruces, 'tres-trenes', { orders: ordenes, people: 80 }, true)
}
if (existsSync(EXAMPLES)) for (const f of readdirSync(EXAMPLES).filter(x => x.endsWith('.json'))) {
  console.log(`  ejemplos/${f}`)
  const r = parseFile(readFileSync(new URL(f, EXAMPLES), 'utf8'))
  if (!r.ok) bad([r.message, ...r.details].join(' '))
  else { for (const w of r.issues) console.log(`    aviso  ${w.message}`); console.log(`    bien   ${r.file.kind}: ${r.file.scenario.name}`) }
}
if (fixing) { writeFileSync(FILE, `${JSON.stringify(seen, null, 1)}\n`); console.log(`  Huellas guardadas de ${Object.keys(seen).length} partidas.`) }
console.log(failures ? `${failures} fallos` : 'Todo el catálogo está bien')
process.exit(failures ? 1 : 0)
