import { describe, expect, it } from 'vitest'
import { balance, compile, hashSeed, initialState, replay, rescued, type Order, type Scenario } from '../src/engine/index.ts'
import {
  FREE_DIFFICULTIES, FREE_SIZES, GENERATOR_VERSION, MAX_SEED, configCode, dailySeed, fallbackMap, generate, guidedRun, parseConfigCode,
  type FreeConfig, type FreeDifficulty, type FreeSize, type Generated,
} from '../src/scenarios/generator.ts'
import { planProblems } from '../src/scenarios/geometry.ts'
import { checkScenario } from '../src/scenarios/validate.ts'
import { runPolicy } from '../src/sim/policies.ts'
import { runReserve } from '../src/sim/reserva.ts'
import { REGRESSION_SEEDS, RESERVE_SEEDS } from '../src/sim/seeds.ts'

const SIZES = Object.keys(FREE_SIZES) as FreeSize[], DIFFICULTIES = Object.keys(FREE_DIFFICULTIES) as FreeDifficulty[]
const RANGE: Record<FreeSize, { stations: [number, number]; trains: [number, number] }> = {
  pequeno: { stations: [7, 8], trains: [2, 2] }, mediano: { stations: [9, 11], trains: [2, 3] }, grande: { stations: [12, 15], trains: [3, 4] },
}
/** Con la máquina ocupada un mapa grande puede tardar varios segundos. */
const SLOW = 60_000

const made = new Map<string, Generated>()
const get = (config: FreeConfig): Generated => {
  const code = configCode(config)
  if (!made.has(code)) made.set(code, generate(config))
  return made.get(code)!
}
const within = (n: number, [min, max]: [number, number]) => { expect(n).toBeGreaterThanOrEqual(min); expect(n).toBeLessThanOrEqual(max) }

/** Lo que tiene que cumplir cualquier mapa que llegue a quien juega, sea generado o de respaldo. */
function playable(s: Scenario, reference: { orders: Order[][]; people: number }): void {
  expect(checkScenario(s).filter(x => x.level === 'error')).toEqual([])
  expect(planProblems(s)).toEqual([])
  const b = compile(s)
  const names = [...s.zones, ...s.stations, ...s.trains].map(x => x.name)
  expect(new Set(names).size).toBe(names.length)
  // Cada zona se pinta con sus estaciones y sus vías: todo tiene que salir en una sola mancha.
  for (const z of s.zones) {
    const own = s.tracks.filter(t => t.zone === z.id), all = s.stations.filter(x => x.zone === z.id).map(x => x.id), seen = new Set(all.slice(0, 1))
    for (const id of seen) for (const t of own) if (t.a === id || t.b === id) seen.add(t.a === id ? t.b : t.a)
    expect(all.filter(id => !seen.has(id)), `la zona ${z.name} está partida`).toEqual([])
    expect(own.filter(t => !seen.has(t.a)).map(t => t.id), `la zona ${z.name} tiene vías sueltas`).toEqual([])
  }
  // La partida de referencia se puede repetir orden a orden, no pierde a nadie por el camino y gana.
  const r = replay(b, initialState(b), reference.orders), end = r.states.at(-1)!
  expect(r.ok).toBe(true)
  for (const x of r.states) { const sum = balance(b, x); expect(sum.total).toBe(sum.initial + sum.entered) }
  expect(rescued(end)).toBe(reference.people)
  expect(end.outcome?.win).toBe(true)
  expect(s.objective).toBeLessThan(reference.people)
  expect(s.objective).toBeLessThanOrEqual(b.refuges.reduce((n, x) => n + x.refuge!.capacity, 0))
  // Y sin mandar nada no se gana.
  const idle = replay(b, initialState(b), Array.from({ length: s.turns }, () => []))
  expect(idle.states.at(-1)!.outcome?.win).toBe(false)
}

function generated(config: FreeConfig): void {
  const g = get(config), s = g.scenario
  playable(s, g.reference)
  within(s.turns, [11, 18])
  if (g.fallback) return
  within(s.stations.length, RANGE[config.size].stations)
  within(s.trains.length, RANGE[config.size].trains)
  within(s.sources.length, [1, 3])
  expect(s.gates.length).toBeGreaterThan(0)
  expect(s.tracks.length, 'sin caminos alternativos').toBeGreaterThanOrEqual(s.stations.length)
  expect(s.events.some(e => e.chance !== undefined)).toBe(config.difficulty === 'temible')
  const b = compile(s), open = guidedRun(b, Object.fromEntries(b.gates.map(x => [x.id, null])), 8)
  expect(g.reference.people, 'cerrar no aporta nada').toBeGreaterThan(open.people)
}

describe('semillas y códigos', () => {
  it('el código lleva a la misma configuración, también con acentos, signos y emojis', () => {
    for (const seed of ['faro', 'Ría 12', 'ñandú', 'a.b-c_d~e', '¿qué?', '🌊 ola', '海'])
      expect(parseConfigCode(configCode({ seed, size: 'mediano', difficulty: 'dura' }))).toEqual({ ok: true, config: { seed, size: 'mediano', difficulty: 'dura' } })
    for (const size of SIZES) for (const difficulty of DIFFICULTIES)
      expect(parseConfigCode(` ${configCode({ seed: 'x', size, difficulty })} `)).toEqual({ ok: true, config: { seed: 'x', size, difficulty } })
    expect(configCode({ seed: '  dos   faros ', size: 'grande', difficulty: 'temible' })).toBe(`MAREA${GENERATOR_VERSION}-G-X-dos.faros`)
  })
  it('un código de otra versión se rechaza diciendo por qué', () => {
    const r = parseConfigCode(`MAREA${GENERATOR_VERSION + 1}-M-D-faro`)
    expect(r.ok).toBe(false)
    expect(!r.ok && r.error).toContain(`versión ${GENERATOR_VERSION + 1}`)
  })
  it.each(['', 'faro', 'MAREA-M-D-faro', `MAREA${GENERATOR_VERSION}-Z-D-faro`, `MAREA${GENERATOR_VERSION}-M-Q-faro`, `MAREA${GENERATOR_VERSION}-M-D-`, `MAREA${GENERATOR_VERSION}-M-D-~12`, `MAREA${GENERATOR_VERSION}-M-D-${'x'.repeat(MAX_SEED + 1)}`])('«%s» no vale y se explica', text => {
    const r = parseConfigCode(text)
    expect(r.ok).toBe(false)
    expect(!r.ok && r.error.length).toBeGreaterThan(10)
  })
  it('el reto diario depende solo de la fecha', () => {
    expect(dailySeed({ year: 2026, month: 3, day: 7 })).toBe('reto 2026-03-07')
    expect(dailySeed({ year: 2028, month: 2, day: 29 })).toBe('reto 2028-02-29')
    for (const date of [{ year: 2027, month: 2, day: 29 }, { year: 2026, month: 13, day: 1 }, { year: 2026, month: 4, day: 31 }, { year: 2026, month: 1, day: 0 }]) expect(() => dailySeed(date)).toThrow('no existe')
  })
  it('la misma semilla da el mismo mapa; con otra, otro', () => {
    const config: FreeConfig = { seed: 'Faro Viejo', size: 'pequeno', difficulty: 'dura' }, first = get(config)
    expect(generate({ ...config, seed: ' faro  viejo ' })).toEqual(first)
    expect(get({ ...config, seed: 'faro nuevo' }).scenario).not.toEqual(first.scenario)
  }, SLOW)
})

describe.each(SIZES)('mapas de tamaño %s', size => {
  it.each(DIFFICULTIES)('dificultad %s: válidos, dentro de medida y ganables', difficulty => {
    for (const seed of ['prueba 1', 'prueba 2']) generated({ seed, size, difficulty })
  }, SLOW)
})

describe('semillas de regresión', () => {
  it.each(REGRESSION_SEEDS.map(x => [configCode(x.config), x.why, x] as const))('%s: %s', (_, __, { config }) => generated(config), SLOW)
})

describe('semillas en las que reservar plazas sale al revés de lo esperado', () => {
  it.each(RESERVE_SEEDS.map(x => [configCode(x.config), x] as const))('%s', (_, { config, better }) => {
    const { scenario } = get(config), gain = runReserve(scenario).rescued - runPolicy(scenario, 'cercana').rescued
    expect(better ? gain : -gain).toBeGreaterThan(50)
  }, SLOW)
})

describe('mapa de respaldo', () => {
  it.each(DIFFICULTIES)('se puede jugar en dificultad %s y avisa de lo que es', difficulty => {
    const { scenario, reference } = fallbackMap({ seed: 'x', size: 'grande', difficulty })
    playable(scenario, reference)
    expect(scenario.name).toContain('respaldo')
  }, SLOW)
})

// Un código compartido promete el mismo mapa en cualquier copia del juego. Si esto falla, un cambio en el generador o en
// el motor ha cambiado los mapas: hay que subir GENERATOR_VERSION y copiar aquí las huellas nuevas.
describe('huellas de la versión del generador', () => {
  const PRINTS: Record<FreeSize, string> = { pequeno: '17f43613', mediano: '67900b69', grande: '7a12ce85' }
  it.each(SIZES)('tamaño %s', size => {
    const { scenario } = get({ seed: 'prueba 1', size, difficulty: 'dura' })
    expect(hashSeed(JSON.stringify(scenario)).toString(16)).toBe(PRINTS[size])
  }, SLOW)
})
