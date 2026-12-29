// Juega un lote de mapas de Turno libre y resume si están equilibrados.
//   npm run simular -- [n=50] [tamaño|todos] [dificultad|todas] [--prefijo=lote] [--nota="qué ha cambiado"]
//
// Sin tamaño ni dificultad reparte las semillas entre las nueve combinaciones. El lote se divide en procesos y cada mapa
// depende solo de su semilla, así que el resultado no cambia con el número de núcleos.
import { fork } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { availableParallelism } from 'node:os'
import { fileURLToPath } from 'node:url'
import { compile, initialState, replay, rescued, score } from '../src/engine/index.ts'
import {
  GENERATOR_VERSION, configCode, everyone, generate, guidedRun, singleTrips,
  type FreeConfig, type FreeDifficulty, type FreeSize, type GatePlan, type GuidedRun,
} from '../src/scenarios/generator.ts'
import { runPolicy, type PolicyName } from '../src/sim/policies.ts'
import { runReserve } from '../src/sim/reserva.ts'
import { solve } from '../src/sim/solver.ts'

const SIZES: FreeSize[] = ['pequeno', 'mediano', 'grande']
const DIFFICULTIES: FreeDifficulty[] = ['tranquila', 'dura', 'temible']
/** Reglas sencillas con las que se compara cada mapa. */
type Rule = PolicyName | 'reserva'
const NAMES: Rule[] = ['cercana', 'riesgo', 'compuertas', 'reserva']

interface Row {
  code: string; size: FreeSize; difficulty: FreeDifficulty
  attempts: number; fallback: boolean; cpu: number
  stations: number; trains: number; turns: number; people: number; objective: number
  policies: Record<Rule, { people: number; score: number; win: boolean; isolated: number; waits: number }>
  /** Lo mejor que se ha encontrado con cualquiera de los buscadores. */
  best: { people: number; score: number; win: boolean; isolated: number; waits: number; by: 'referencia' | 'destinos' | 'tramos' }
  /** Partida de referencia del generador, con la que fijó el objetivo. */
  reference: number
  /** Lo que salva el solucionador general, que decide tramo a tramo, con pocos estados. */
  solver: number
  single: number
  /** Lo mejor sin cerrar nada y, por compuerta, sin cerrarla, a tiempo y en el primer turno. «Conjunta»: mejora la mejor
   *  partida. «Alternativa»: la mejor partida no la usa, pero cerrarla sola gana a no cerrar ninguna. */
  open: number
  gates: { never: number; timely: number; first: number; turn: number; use: 'conjunta' | 'alternativa' | 'igual' | 'inferior' }[]
}

function play(config: FreeConfig): Row {
  const t0 = process.cpuUsage().user
  const g = generate(config), cpu = Math.round((process.cpuUsage().user - t0) / 1000)
  const s = g.scenario, b = compile(s), T = s.turns
  const waits = (st: { trains: Record<string, { waited: number }> }) => b.trains.reduce((n, d) => n + st.trains[d.id]!.waited, 0)
  const policies = {} as Row['policies']
  let single = 0
  for (const p of NAMES) {
    const r = p === 'reserva' ? runReserve(b) : runPolicy(b, p)
    if (p === 'cercana') single = singleTrips(r.state)
    policies[p] = { people: r.rescued, score: r.score, win: r.win, isolated: r.state.isolated.length, waits: waits(r.state) }
  }
  const none: GatePlan = Object.fromEntries(b.gates.map(x => [x.id, null]))
  const moments = [0.2, 0.33, 0.45, 0.57, 0.7].map(x => Math.round(T * x))
  const best = (list: GuidedRun[]) => list.reduce((p, q) => (q.people > p.people ? q : p))
  const open = guidedRun(b, none, 24)
  // Cada compuerta por su cuenta y, a partir de ahí, el mejor plan conjunto: hay mapas en los que solo sirve cerrar las dos.
  const alone = b.gates.map(x => best(moments.map(at => guidedRun(b, { ...none, [x.id]: at }, 12))))
  const both = Object.fromEntries(b.gates.map((x, i) => [x.id, alone[i]!.plan[x.id] ?? null]))
  const known: GatePlan = { ...none }
  g.reference.orders.forEach((queue, t) => { for (const o of queue) if (o.type === 'compuerta' && o.action === 'cerrar') known[o.gate] ??= t + 1 })
  let top = best([open, ...alone, guidedRun(b, known, 30), guidedRun(b, both, 24), guidedRun(b, Object.fromEntries(b.gates.map(x => [x.id, Math.round(T / 2)])), 24)])
  for (const x of b.gates) if (b.gates.length > 1) for (const at of moments) {
    const r = guidedRun(b, { ...top.plan, [x.id]: at }, 12)
    if (r.people > top.people) top = r
  }
  const extra: GuidedRun[] = [], seen = (g: GuidedRun) => { extra.push(g); return g }
  const gates: Row['gates'] = b.gates.map((x, i) => {
    const at = top.plan[x.id] ?? null, others = (when: number | null) => seen(guidedRun(b, { ...top.plan, [x.id]: when }, 24)).people
    const timely = at === null ? alone[i]!.people : top.people, never = at === null ? open.people : others(null)
    const first = at === null ? seen(guidedRun(b, { ...none, [x.id]: 1 }, 24)).people : others(1)
    return { never, timely, first, turn: at ?? alone[i]!.plan[x.id]!, use: at !== null && timely > never ? 'conjunta' : alone[i]!.people > open.people ? 'alternativa' : timely === never ? 'igual' : 'inferior' }
  })
  const proven = replay(b, initialState(b), g.reference.orders)
  if (!proven.ok) throw new Error(`${configCode(config)}: la partida de referencia no se puede repetir`)
  // El buscador por tramos usa además bombas, cesiones y órdenes que el otro no contempla. Se le da el mejor plan de compuertas.
  const step = solve(b, { width: b.trains.length > 3 ? 3 : b.trains.length > 2 ? 6 : 20, gates: top.plan, fields: b.trains.length < 3 })
  const ends = [{ by: 'referencia' as const, state: proven.state }, { by: 'destinos' as const, state: best([top, ...extra]).state }, { by: 'tramos' as const, state: step.state }]
  const end = ends.reduce((p, q) => (rescued(q.state) > rescued(p.state) ? q : p)), people = rescued(end.state)
  return {
    code: configCode(config), size: config.size, difficulty: config.difficulty, attempts: g.attempts, fallback: g.fallback, cpu,
    stations: b.stations.length, trains: b.trains.length, turns: T, people: everyone(b), objective: s.objective, policies, single,
    best: { people, score: score(b, end.state).total, win: people >= s.objective, isolated: end.state.isolated.length, waits: waits(end.state), by: end.by },
    reference: g.reference.people, solver: step.rescued, open: open.people, gates,
  }
}

// ── Reparto ─────────────────────────────────────────────────────────────────

async function main(): Promise<void> {
  const args = process.argv.slice(2), plain = args.filter(a => !a.startsWith('--'))
  const flag = (name: string): string | undefined => args.find(a => a.startsWith(`--${name}=`))?.slice(name.length + 3)
  const n = Number(plain[0] ?? 50), size = plain[1] ?? 'todos', difficulty = plain[2] ?? 'todas', prefix = flag('prefijo') ?? 'lote', note = flag('nota') ?? ''
  const sizes = SIZES.filter(x => size === 'todos' || x === size), levels = DIFFICULTIES.filter(x => difficulty === 'todas' || x === difficulty)
  if (!Number.isInteger(n) || n < 1 || n > 1000 || !sizes.length || !levels.length) {
    console.error('Uso: npm run simular -- [n de 1 a 1000] [pequeno|mediano|grande|todos] [tranquila|dura|temible|todas] [--prefijo=lote] [--nota="…"]')
    process.exit(1)
  }
  const jobs = Array.from({ length: n }, (_, i): FreeConfig => ({ seed: `${prefix} ${i + 1}`, size: sizes[i % sizes.length]!, difficulty: levels[Math.floor(i / sizes.length) % levels.length]! }))
  const t0 = performance.now()
  const rows = await share(jobs)
  const seconds = (performance.now() - t0) / 1000
  const report = summarize(rows)
  print(report, seconds)
  if (args.includes('--sin-guardar')) return
  save({ n, size, difficulty, prefix, note, seconds: Math.round(seconds) }, report, rows)
}

/** Un proceso por núcleo. Cada uno pide el siguiente mapa al terminar el suyo. */
function share(jobs: FreeConfig[]): Promise<Row[]> {
  const rows: Row[] = new Array(jobs.length), workers = Math.min(jobs.length, Math.max(1, Math.min(8, availableParallelism())))
  let next = 0, alive = workers
  return new Promise((resolve, reject) => {
    for (let w = 0; w < workers; w++) {
      const child = fork(fileURLToPath(import.meta.url), [])
      let mine = -1
      child.on('message', (m: Row | 'listo') => {
        if (m !== 'listo') rows[mine] = m
        mine = next++
        child.send(jobs[mine] ?? 'fin')
      })
      child.on('error', reject)
      child.on('exit', code => { if (code) reject(new Error(`Un proceso ha fallado con código ${code}`)); else if (--alive === 0) resolve(rows) })
    }
  })
}

// ── Resumen ─────────────────────────────────────────────────────────────────

type Report = ReturnType<typeof summarize>
const percent = (n: number, of: number): number => (of ? Math.round((100 * n) / of) : 0)
const spread = (list: number[]): { min: number; median: number; max: number } => {
  const l = [...list].sort((p, q) => p - q)
  return { min: l[0] ?? 0, median: l[Math.floor(l.length / 2)] ?? 0, max: l.at(-1) ?? 0 }
}

function group(rows: Row[]) {
  const gates = rows.flatMap(r => r.gates), n = rows.length
  const turns = rows.reduce((t, r) => t + r.trains * r.turns, 0)
  const by = <T>(f: (r: Row, p: Rule) => T) => Object.fromEntries(NAMES.map(p => [p, rows.map(r => f(r, p))])) as Record<Rule, T[]>
  const sum = (l: number[]) => l.reduce((p, q) => p + q, 0)
  const wins = by((r, p) => r.policies[p].win), scores = by((r, p) => r.policies[p].score), isolated = by((r, p) => r.policies[p].isolated), waits = by((r, p) => r.policies[p].waits)
  const each = <T, U>(o: Record<Rule, T[]>, f: (l: T[]) => U) => Object.fromEntries(NAMES.map(p => [p, f(o[p])])) as Record<Rule, U>
  return {
    maps: n,
    winRate: { ...each(wins, l => percent(l.filter(Boolean).length, n)), buscador: percent(rows.filter(r => r.best.win).length, n) },
    score: { ...each(scores, spread), buscador: spread(rows.map(r => r.best.score)) },
    isolatedPerMap: { ...each(isolated, l => +(sum(l) / n).toFixed(1)), buscador: +(sum(rows.map(r => r.best.isolated)) / n).toFixed(1) },
    /** Parte de los turnos de tren que se van esperando vía o andén, en tanto por ciento. */
    waiting: { ...each(waits, l => percent(sum(l), turns)), buscador: percent(sum(rows.map(r => r.best.waits)), turns) },
    gates: {
      total: gates.length,
      joint: gates.filter(g => g.use === 'conjunta').length,
      alternative: gates.filter(g => g.use === 'alternativa').length,
      same: gates.filter(g => g.use === 'igual').length,
      worse: gates.filter(g => g.use === 'inferior').length,
      /** Cerrarla nada más empezar da lo mismo o más que esperar: ahí no hay dilema. */
      firstTurnBest: gates.filter(g => (g.use === 'conjunta' || g.use === 'alternativa') && g.first >= g.timely).length,
      mapsWithoutUse: rows.filter(r => !r.gates.some(g => g.use === 'conjunta' || g.use === 'alternativa')).length,
      gain: percent(sum(rows.map(r => r.best.people - r.open)), sum(rows.map(r => r.open))),
    },
    /** Objetivo respecto a lo mejor encontrado, en tanto por ciento. */
    demand: percent(sum(rows.map(r => r.objective)), sum(rows.map(r => r.best.people))),
    /** Cuánto se acerca la referencia del generador a lo mejor que encuentra un buscador con más tiempo. */
    reference: percent(sum(rows.map(r => r.reference)), sum(rows.map(r => r.best.people))),
    solver: percent(sum(rows.map(r => r.solver)), sum(rows.map(r => r.best.people))),
    saved: percent(sum(rows.map(r => r.best.people)), sum(rows.map(r => r.people))),
    automatic: rows.filter(r => NAMES.every(p => r.policies[p].win) || r.single >= r.objective).map(r => r.code),
    tight: rows.filter(r => r.best.people < r.objective * 1.04).map(r => r.code),
    reserve: {
      better: rows.filter(r => r.policies.reserva.people > r.policies.cercana.people).length,
      same: rows.filter(r => r.policies.reserva.people === r.policies.cercana.people).length,
      worse: rows.filter(r => r.policies.reserva.people < r.policies.cercana.people).length,
      total: sum(rows.map(r => r.policies.reserva.people)), near: sum(rows.map(r => r.policies.cercana.people)),
      /** Las tres mayores ventajas y las tres mayores pérdidas. */
      extremes: (() => {
        const l = [...rows].sort((p, q) => q.policies.reserva.people - q.policies.cercana.people - p.policies.reserva.people + p.policies.cercana.people)
        return [...new Set([...l.slice(0, 3), ...l.slice(-3)])].map(r => ({ code: r.code, reserve: r.policies.reserva.people, near: r.policies.cercana.people, best: r.best.people }))
      })(),
    },
    generation: { attempts: spread(rows.map(r => r.attempts)), fallback: rows.filter(r => r.fallback).map(r => r.code), cpuMs: spread(rows.map(r => r.cpu)) },
  }
}
function summarize(rows: Row[]) {
  const split = <K extends string>(keys: K[], of: (r: Row) => K) => Object.fromEntries(keys.map(k => [k, rows.filter(r => of(r) === k)] as const).filter(([, l]) => l.length).map(([k, l]) => [k, group(l)]))
  return { all: group(rows), bySize: split(SIZES, r => r.size), byDifficulty: split(DIFFICULTIES, r => r.difficulty) }
}

function print(r: Report, seconds: number): void {
  console.log(`${r.all.maps} mapas en ${seconds.toFixed(1)} s`)
  const line = (name: string, g: Report['all']) => console.log(
    `${name.padEnd(10)} n ${String(g.maps).padStart(3)} · gana ${NAMES.map(p => g.winRate[p]).join('/')}/${g.winRate.buscador} % · pide ${g.demand} % de lo mejor (referencia ${g.reference} %, solucionador ${g.solver} %) · salva ${g.saved} % · esperas ${NAMES.map(p => g.waiting[p]).join('/')}/${g.waiting.buscador} %`
    + ` · compuertas útil/alternativa/igual/peor ${g.gates.joint}/${g.gates.alternative}/${g.gates.same}/${g.gates.worse}, T1 ${g.gates.firstTurnBest}, sin uso ${g.gates.mapsWithoutUse}, +${g.gates.gain} % · regaladas ${g.automatic.length} · justas ${g.tight.length} · respaldo ${g.generation.fallback.length} · CPU ${g.generation.cpuMs.median}/${g.generation.cpuMs.max} ms`)
  line('todos', r.all)
  for (const [k, g] of Object.entries(r.bySize)) line(k, g)
  for (const [k, g] of Object.entries(r.byDifficulty)) line(k, g)
  if (r.all.automatic.length) console.log('  se ganan solas:', r.all.automatic.join('  '))
  if (r.all.tight.length) console.log('  casi imposibles:', r.all.tight.join('  '))
}

interface Batch { n: number; size: string; difficulty: string; prefix: string; note: string; seconds: number }
interface Past { batch: Batch; all: Report['all'] }

/** El JSON guarda el último lote entero y, de los anteriores, solo sus cifras: así se ve qué cambió con cada ajuste.
 *  Repetir un lote con la misma nota lo sustituye en el historial. */
function save(batch: Batch, report: Report, rows: Row[]): void {
  const dir = new URL('../docs/', import.meta.url), json = new URL('simulacion.json', dir)
  if (!existsSync(dir)) mkdirSync(dir)
  const old = existsSync(json) ? (JSON.parse(readFileSync(json, 'utf8')) as { history?: Past[] }).history ?? [] : []
  const history: Past[] = [...old.filter(h => h.batch.note !== batch.note), { batch, all: report.all }]
  // Una fila por línea: el fichero se puede comparar con el del lote anterior sin que pese el doble.
  const lines = (list: unknown[]) => `[\n${list.map(x => '  ' + JSON.stringify(x)).join(',\n')}\n ]`
  writeFileSync(json, `{\n "generator": ${GENERATOR_VERSION},\n "batch": ${JSON.stringify(batch)},\n "report": ${JSON.stringify(report)},\n "history": ${lines(history)},\n "rows": ${lines(rows)}\n}\n`)
  writeFileSync(new URL('SIMULACION.md', dir), markdown(batch, report, history))
  console.log('Guardado en docs/simulacion.json y docs/SIMULACION.md')
}

const TITLES: Record<string, string> = { pequeno: 'Pequeño', mediano: 'Mediano', grande: 'Grande', tranquila: 'Tranquila', dura: 'Dura', temible: 'Temible' }

function markdown(batch: Batch, r: Report, history: Past[]): string {
  const table = (head: string[], body: (string | number)[][]) => [`| ${head.join(' | ')} |`, `|${head.map((_, i) => (i ? '--:' : '---')).join('|')}|`, ...body.map(l => `| ${l.join(' | ')} |`)].join('\n')
  const a = r.all, g = a.gates, range = (x: { min: number; median: number; max: number }) => `${x.min} a ${x.max}, mediana ${x.median}`
  const groups: [string, Report['all']][] = [['Todos', a], ...Object.entries({ ...r.bySize, ...r.byDifficulty }).map(([k, x]): [string, Report['all']] => [TITLES[k]!, x])]
  const list = (codes: string[]) => (codes.length ? codes.map(c => `\`${c}\``).join(', ') : 'ninguna')
  const strategies: [string, keyof Report['all']['winRate']][] = [['Refugio más cercano', 'cercana'], ['Primero lo que se inunda', 'riesgo'], ['Cierre preventivo', 'compuertas'], ['Reservar plazas para la más amenazada', 'reserva'], ['Mejor partida encontrada', 'buscador']]
  return `# Simulación de Turno libre

Lo escribe \`npm run simular\`; los datos de cada mapa están en \`simulacion.json\`. Último lote: ${batch.n} mapas, semillas «${batch.prefix} 1» a «${batch.prefix} ${batch.n}», versión ${GENERATOR_VERSION} del generador, ${batch.seconds} segundos.

## Resultado por estrategia

${table(['Estrategia', 'Gana', 'Puntuación', 'Estaciones aisladas por mapa', 'Turnos de tren esperando'], strategies.map(([name, k]) => [name, `${a.winRate[k]} %`, range(a.score[k]), String(a.isolatedPerMap[k]).replace('.', ','), `${a.waiting[k]} %`]))}

Las cuatro primeras son reglas sencillas que miran la previsión del juego. La mejor partida encontrada sale de dos búsquedas y de la referencia con la que el generador fija el objetivo; esa referencia salva el ${a.reference} % de lo mejor que se ha encontrado con más tiempo. El solucionador general, con pocos estados, se queda en el ${a.solver} %.

## Por tamaño y dificultad

${table(['Grupo', 'Mapas', 'Ganan las reglas (cercano / inunda / cierre / reserva)', 'Objetivo sobre lo mejor', 'Gente que se puede salvar', 'Mejora por cerrar'], groups.map(([name, x]) => [name, x.maps, `${NAMES.map(p => x.winRate[p]).join(' / ')} %`, `${x.demand} %`, `${x.saved} %`, `+${x.gates.gain} %`]))}

## Reservar plazas frente a ir a lo más cercano

La regla «reserva» manda cada tren a la estación que antes se va a cortar y no gasta sus plazas por el camino. Salva a más gente que ir al refugio más cercano en ${a.reserve.better} mapas, a la misma en ${a.reserve.same} y a menos en ${a.reserve.worse}. En conjunto salva a ${a.reserve.total} personas y la otra, a ${a.reserve.near}.

${table(['Mapa', 'Reserva', 'Más cercano', 'La mejor encontrada'], a.reserve.extremes.map(x => [`\`${x.code}\``, x.reserve, x.near, x.best]))}

Lo que se aprende de los mapas donde sale al revés de lo esperado está en \`RESERVA.md\`.

## Compuertas

De ${g.total} compuertas, ${g.joint} se cierran en la mejor partida, ${g.alternative} sirven como plan alternativo, ${g.same} dan lo mismo y en ${g.worse} cerrar sale peor que no cerrar ninguna. En ${g.firstTurnBest} da igual o compensa cerrar en el primer turno. Mapas en los que cerrar no sirve de nada: ${g.mapsWithoutUse}.

## Mapas extremos

- Se ganan hagas lo que hagas: ${list(a.automatic)}.
- Casi imposibles, con menos de un 4 % de margen: ${list(a.tight)}.
- Han acabado en el mapa de respaldo: ${list(a.generation.fallback)}.

El generador prueba ${range(a.generation.attempts)} candidatos por mapa y gasta ${a.generation.cpuMs.median} ms de procesador de mediana y ${a.generation.cpuMs.max} ms como máximo en este lote.

## Qué se ha cambiado con estos datos

${table(['Lote', 'Mapas', 'Ganan las reglas', 'Compuertas útil / alternativa / igual / peor', 'Mejor en el turno 1', 'Extremos (solas / casi imposibles / respaldo)', 'Esperas', 'CPU mediana / máx'], history.map(h => [h.batch.note || 'Sin nota', h.all.maps, `${NAMES.map(p => h.all.winRate[p] ?? '—').join(' / ')} %`, `${h.all.gates.joint} / ${h.all.gates.alternative} / ${h.all.gates.same} / ${h.all.gates.worse}`, h.all.gates.firstTurnBest, `${h.all.automatic.length} / ${h.all.tight.length} / ${h.all.generation.fallback.length}`, `${h.all.waiting.buscador} %`, `${h.all.generation.cpuMs.median} / ${h.all.generation.cpuMs.max} ms`]))}

## Límites

- Nadie ha jugado estos mapas para este informe. Los porcentajes son de programas, no de personas.
- La búsqueda conoce desde el primer turno todos los sucesos, también los que aún no se han anunciado, y sabe si los inciertos se van a cumplir. Quien juega no, así que «se puede ganar» no quiere decir «se gana a la primera».
- Las reglas sencillas no usan bombas y solo miran los dos a cuatro turnos que enseña la previsión. Una persona atenta debería hacerlo mejor que ellas y peor que la búsqueda; el objetivo se coloca entre las dos.
- La búsqueda por destinos cierra compuertas, pero no usa bombas ni vuelve a abrir. El solucionador general sí, solo en mapas de dos trenes. Quien juega tiene ahí un margen que estas cifras no recogen.
- La búsqueda guarda pocos estados por turno. Lo que encuentra es un mínimo garantizado, porque la partida se vuelve a jugar entera en el motor, pero puede haber partidas mejores.
- «Peor» o «da lo mismo» en una compuerta se mide en cinco momentos de cierre y en el de la partida de referencia, no en todos.
- El tiempo de procesador depende de la máquina y de lo ocupada que esté. No sirve para comparar lotes de días distintos.
`
}

if (process.send) {
  process.on('message', (m: FreeConfig | 'fin') => { if (m === 'fin') process.exit(0); process.send!(play(m)) })
  process.send('listo')
} else await main()
