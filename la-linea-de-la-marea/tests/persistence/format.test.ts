import { beforeAll, describe, expect, it } from 'vitest'
import { ENGINE_VERSION, fingerprint, type Scenario } from '../../src/engine/index.ts'
import { Session, type GameMode } from '../../src/game/session.ts'
import {
  MAX_FILE_BYTES, fileText, makeReplay, makeSave, makeScenarioFile, parseFile, playback, sessionFromSave, type ReplayFile,
} from '../../src/persistence/format.ts'
import { withDifficulty, type Difficulty } from '../../src/scenarios/difficulty.ts'
import { salinas } from '../../src/scenarios/salinas.ts'
import { runPolicy } from '../../src/sim/policies.ts'

/** Juega Salinas con órdenes de verdad, a través de la sesión, hasta el turno que se pida. */
function play(until = Infinity, difficulty: Difficulty = 'guardia', mode: GameMode = 'campana'): Session {
  const s = new Session({ scenario: salinas, mode, difficulty })
  for (const queue of runPolicy(withDifficulty(salinas, difficulty), 'compuertas').orders) {
    if (s.state.turn >= until) break
    for (const o of queue) expect(s.put(o)).toEqual([])
    s.advance()
    s.settle()
  }
  return s
}
let half: Session, full: Session, save: string, replay: string
beforeAll(() => { half = play(5); full = play(); save = fileText(makeSave(half)); replay = fileText(makeReplay(full, 'Primera noche')) })

/** El fichero con un cambio hecho a mano. */
const altered = (text: string, change: (f: any) => void): string => { const f = JSON.parse(text); change(f); return JSON.stringify(f) }

describe('ida y vuelta', () => {
  it.each<[string, () => Session]>([
    ['a medias', () => half], ['terminada', () => full], ['recién empezada', () => play(0)], ['en Temporal', () => play(6, 'temporal')],
  ])('una partida %s vuelve igual y sigue igual', (_, get) => {
    const before = get(), r = parseFile(fileText(makeSave(before)))
    if (!r.ok || r.file.kind !== 'marea-partida') throw new Error('no se ha leído')
    const after = sessionFromSave(r.file)
    expect(after.state).toEqual(before.state)
    expect(after.history).toEqual(before.history)
    expect([after.mode, after.difficulty, after.source]).toEqual([before.mode, before.difficulty, before.source])
    const [p, q] = [before, after].map(s => { const twin = new Session({ scenario: s.source, mode: s.mode, difficulty: s.difficulty, history: s.history }); twin.advance(); return fingerprint(twin.state) })
    expect(p).toBe(q)
  })
  it('las partidas de prueba hacen algo', () => {
    expect(half.state.turn).toBe(5)
    expect(full.state.phase).toBe('terminada')
    expect(full.history.flat().length).toBeGreaterThan(5)
  })
  it('durante la animación de un turno se guarda ya resuelto', () => {
    const s = play(3)
    s.advance()
    const r = parseFile(fileText(makeSave(s)))
    expect(r.ok && r.file.kind === 'marea-partida' && r.file.state.turn).toBe(4)
  })
  it('una repetición acaba en el mismo resultado y se puede recorrer', () => {
    const r = parseFile(replay)
    if (!r.ok || r.file.kind !== 'marea-repeticion') throw new Error('no se ha leído')
    expect(r.file.result).toEqual((JSON.parse(replay) as ReplayFile).result)
    expect(r.file.title).toBe('Primera noche')
    const { states } = playback(r.file)
    expect(states).toHaveLength(full.state.turn + 1)
    expect(states.at(-1)).toEqual(full.state)
    expect(fingerprint(states[5]!)).toBe(fingerprint(half.state))
  })
  it('un escenario vuelve igual', () => {
    const r = parseFile(fileText(makeScenarioFile(salinas)))
    expect(r.ok && r.file.scenario).toEqual(salinas)
  })
  it('acepta la marca de orden de bytes que añaden algunos editores', () => expect(parseFile('\uFEFF' + save).ok).toBe(true))
})

describe('ficheros rotos', () => {
  it.each<[string, () => string, string]>([
    ['JSON cortado', () => save.slice(0, save.length / 2), 'no-json'],
    ['texto cualquiera', () => 'hola', 'no-json'],
    ['vacío', () => '', 'no-json'],
    ['NaN escrito a mano', () => save.replace(/"turns":\d+/, '"turns":NaN'), 'no-json'],
    ['miles de niveles', () => '['.repeat(500_000), 'no-json'],
    ['más de 2 MB', () => ' '.repeat(MAX_FILE_BYTES + 1), 'grande'],
    ['más de 2 MB contando bytes', () => JSON.stringify('ñ'.repeat(MAX_FILE_BYTES / 2)), 'grande'],
    ['una lista', () => '[]', 'estructura'],
    ['null', () => 'null', 'estructura'],
    ['otra clase de fichero', () => altered(save, f => { f.kind = 'toString' }), 'estructura'],
    ['sin versión', () => altered(save, f => { delete f.schema }), 'estructura'],
    ['un formato futuro', () => altered(save, f => { f.schema = 2; f.loQueSea = {} }), 'version'],
    ['otras reglas', () => altered(save, f => { f.engine = ENGINE_VERSION + 1 }), 'version'],
    ['un escenario de formato futuro', () => altered(save, f => { f.scenario.schema = 2 }), 'version'],
    ['__proto__ en la raíz', () => save.replace('{', '{"__proto__":{"roto":1},'), 'estructura'],
    ['__proto__ en una orden', () => altered(save, f => { f.turns[0] = [JSON.parse('{"type":"fin","__proto__":{"roto":1}}')] }), 'estructura'],
    ['un modo inventado', () => altered(save, f => { f.mode = 'constructor' }), 'estructura'],
    ['una dificultad inventada', () => altered(save, f => { f.difficulty = 'imposible' }), 'estructura'],
    ['una fecha que no lo es', () => altered(save, f => { f.savedAt = 'ayer' }), 'estructura'],
    ['otra semilla', () => altered(save, f => { f.seed = 'otra' }), 'estructura'],
    ['sin estado', () => altered(save, f => { delete f.state }), 'estructura'],
    ['sin huella', () => altered(save, f => { f.check = 12 }), 'estructura'],
    ['repetición sin título', () => altered(replay, f => { f.title = ' ' }), 'estructura'],
    ['repetición con un resultado a medias', () => altered(replay, f => { delete f.result.people }), 'estructura'],
    ['escenario con referencias inexistentes', () => altered(save, f => { f.scenario.trains[0].at = 'luna' }), 'escenario'],
    ['escenario con un infinito', () => save.replace(/"cota":\d+/, '"cota":1e999'), 'escenario'],
    ['escenario con decimales', () => altered(save, f => { f.scenario.stations[0].refuge.capacity = 10.5 }), 'escenario'],
    ['escenario con listas enormes', () => altered(save, f => { f.scenario.events = Array(2000).fill(f.scenario.events[0]) }), 'escenario'],
    ['turnos que no son una lista', () => altered(save, f => { f.turns = { length: 3 } }), 'ordenes'],
    ['más turnos que la misión', () => altered(save, f => { f.turns = Array(61).fill([]) }), 'ordenes'],
    ['una cola enorme', () => altered(save, f => { f.turns[0] = Array(5000).fill({ type: 'fin' }) }), 'ordenes'],
    ['una ruta enorme', () => altered(save, f => { f.turns[0] = [{ type: 'ruta', train: 'gaviota', here: 'para', legs: Array(401).fill({ track: 'eje', to: 'mercado', mode: 'para' }) }] }), 'ordenes'],
    ['una orden inventada', () => altered(save, f => { f.turns[0] = [{ type: 'explota' }] }), 'ordenes'],
    ['un modo de parada inventado', () => altered(save, f => { f.turns[0] = [{ type: 'ruta', train: 'gaviota', here: 'valueOf', legs: [] }] }), 'ordenes'],
    ['un tren inexistente', () => altered(save, f => { f.turns[0] = [{ type: 'ruta', train: 'luna', here: 'para', legs: [] }] }), 'ordenes'],
    ['una ruta que salta', () => altered(save, f => { f.turns[0] = [{ type: 'ruta', train: 'gaviota', here: 'para', legs: [{ track: 'ramal', to: 'astilleros', mode: 'para' }] }] }), 'ordenes'],
    ['un final sin objetivo cumplido', () => altered(save, f => { f.turns[0] = [{ type: 'fin' }] }), 'ordenes'],
    ['un turno menos', () => altered(save, f => { f.turns.pop() }), 'no-coincide'],
    ['otra huella', () => altered(save, f => { f.check = '00000000' }), 'no-coincide'],
    ['una marca inflada', () => altered(replay, f => { f.result.score += 500 }), 'no-coincide'],
    ['un escenario retocado para ganar', () => altered(replay, f => { f.scenario.stations.find((x: any) => !x.refuge).waiting = [{ n: 1 }] }), 'no-coincide'],
  ])('%s', (_, make, error) => {
    const r = parseFile(make())
    expect(r.ok ? 'aceptado' : r.error).toBe(error)
    expect(r.ok ? '' : r.message).not.toBe('')
    expect(({} as Record<string, unknown>).roto).toBeUndefined()
  })
  it('cada error tiene su propio mensaje y dice dónde está el fallo', () => {
    const bad = [save.slice(1), '[]', altered(save, f => { f.schema = 2 }), altered(save, f => { f.scenario.trains[0].at = 'luna' }), altered(save, f => { f.turns[2] = [{ type: 'bomba', pump: 'x' }] }), altered(save, f => { f.check = '00000000' })].map(t => parseFile(t))
    const messages = bad.map(r => (r.ok ? '' : r.message))
    expect(new Set(messages).size).toBe(bad.length)
    expect(!bad[2]!.ok && bad[2]!.details[0]).toContain('Actualiza el juego')
    expect(!bad[3]!.ok && bad[3]!.details[0]).toContain('usa una estación que no existe')
    expect(!bad[4]!.ok && bad[4]!.details[0]).toMatch(/^Turno 3: /)
  })
  it('no se cree el estado que trae el fichero: lo vuelve a calcular', () => {
    const r = parseFile(altered(save, f => { f.state.turn = 1; f.state.sheltered = { refugio: [{ id: 'x', origin: 'x', kind: 'general', n: 9999 }] }; f.state.trains = null }))
    expect(r.ok && r.file.kind === 'marea-partida' && r.file.state).toEqual(half.state)
  })
  it('lo que sobra en el fichero no llega al resultado', () => {
    const r = parseFile(altered(save, f => { f.sorpresa = 1; f.turns[0].forEach((o: any) => { o.sorpresa = 1 }) }))
    expect(r.ok && JSON.stringify(r.file)).not.toContain('sorpresa')
  })
  it('un escenario con errores se puede abrir como borrador, pero no jugar', () => {
    const r = parseFile(altered(fileText(makeScenarioFile(salinas)), f => { f.scenario.trains = [] }))
    expect(r.ok).toBe(false)
    expect(!r.ok && r.draft?.name).toBe(salinas.name)
    const broken = parseFile(altered(fileText(makeScenarioFile(salinas)), f => { f.scenario.trains = 3 }))
    expect(!broken.ok && 'draft' in broken).toBe(false)
  })
  it('una partida de campaña tiene que ser de una misión conocida', () => {
    const r = parseFile(save, { missions: [{ ...salinas, id: 'otra' }] })
    expect(!r.ok && r.error).toBe('mision-desconocida')
    const same = parseFile(save, { missions: [structuredClone(salinas)] })
    expect(same.ok && same.issues.some(i => i.code === 'mision-distinta')).toBe(false)
    const changed = parseFile(save, { missions: [{ ...salinas, tagline: 'Otra frase' }] })
    expect(changed.ok && changed.issues.some(i => i.code === 'mision-distinta')).toBe(true)
  })
})

describe('tamaños extremos', () => {
  it('un mapa en el límite se guarda y se vuelve a leer en un tiempo razonable', () => {
    const cols = 8, rows = 5
    const id = (c: number, r: number) => `e${c}-${r}`
    const cells = Array.from({ length: cols * rows }, (_, i) => [i % cols, Math.floor(i / cols)] as const)
    const track = (a: string, b: string): Scenario['tracks'][number] => ({ id: `${a}-${b}`, a, b, time: 1, kind: 'llana', double: true, zone: 'z', cota: 50, sector: 's' })
    const s: Scenario = {
      ...salinas, turns: 60, objective: 1, secondary: [], radio: [], tutorial: undefined, hard: undefined, links: [], gates: [], pumps: [], feeders: [], sources: [], events: [],
      zones: [{ id: 'z', name: 'Zona', level: 0, exposure: 0 }], sectors: [{ id: 's', name: 'Sector', powered: true }],
      stations: cells.map(([c, r]) => ({ id: id(c, r), name: id(c, r), x: 60 + c * 120, y: 60 + r * 120, zone: 'z', cota: 50, platform: 99, long: true, berths: 9, waiting: c ? [{ n: 90 }] : [], ...(c ? {} : { refuge: { capacity: 900 } }) })),
      tracks: cells.flatMap(([c, r]) => [...(c + 1 < cols ? [track(id(c, r), id(c + 1, r))] : []), ...(r + 1 < rows ? [track(id(c, r), id(c, r + 1))] : [])]),
      trains: Array.from({ length: 12 }, (_, i) => ({ id: `t${i}`, name: `Tren ${i}`, cls: 'ligero' as const, at: id(i % cols, i % rows), priority: i })),
    }
    const g = new Session({ scenario: s, mode: 'editor', difficulty: 'guardia' })
    const back = Array.from({ length: cols - 1 }, (_, i) => i)
    for (let turn = 0; turn < 60 && g.state.phase === 'jugando'; turn++) {
      if (turn % 16 === 0) for (const [i, t] of s.trains.entries()) {
        const p = g.state.trains[t.id]!.place, [c, r] = (p.kind === 'station' ? p.station : p.to).slice(1).split('-').map(Number) as [number, number]
        const leg = (from: number, to: number) => ({ track: `${id(Math.min(from, to), r)}-${id(Math.max(from, to), r)}`, to: id(to, r), mode: 'para' as const })
        expect(g.put({ type: 'ruta', train: t.id, here: 'para', legs: [...back.filter(k => k < c).reverse().map(k => leg(k + 1, k)), ...back.map(k => leg(k, k + 1)), ...back.map(k => leg(k + 1, k)).reverse()].slice(0, 21 - (i % 3)) })).toEqual([])
      }
      g.advance(); g.settle()
    }
    const text = fileText(makeSave(g)), t0 = performance.now(), r = parseFile(text)
    expect(r.ok).toBe(true)
    expect(text.length).toBeLessThan(MAX_FILE_BYTES)
    expect(performance.now() - t0).toBeLessThan(2000)
  })
})
