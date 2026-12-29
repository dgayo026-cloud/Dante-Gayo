import { beforeAll, describe, expect, it } from 'vitest'
import type { Scenario } from '../../src/engine/index.ts'
import { Session, type GameMode } from '../../src/game/session.ts'
import { makeReplay, makeSave, sessionFromSave } from '../../src/persistence/format.ts'
import { DEFAULT_PREFERENCES, Library, MAX_REPLAYS } from '../../src/persistence/library.ts'
import { localStorageStore, memoryStore } from '../../src/persistence/storage.ts'
import { withDifficulty, type Difficulty } from '../../src/scenarios/difficulty.ts'
import { salinas } from '../../src/scenarios/salinas.ts'
import { runPolicy } from '../../src/sim/policies.ts'

const orders = (s: Scenario, d: Difficulty) => runPolicy(withDifficulty(s, d), 'compuertas').orders
/** Partida de Salinas hasta el turno que se pida, con las órdenes de una política. */
const play = (until = 99, mode: GameMode = 'campana', difficulty: Difficulty = 'guardia', scenario = salinas) =>
  new Session({ scenario, mode, difficulty, history: orders(scenario, difficulty).slice(0, until) })
/** Salinas con un objetivo que cualquiera cumple, y otra que nadie cumple. */
const easy: Scenario = { ...salinas, objective: 1, hard: undefined }
const idle = (scenario: Scenario, mode: GameMode = 'campana') => new Session({ scenario, mode, difficulty: 'guardia', history: Array.from({ length: scenario.turns }, () => []) })

let half: Session, won: Session, lost: Session
beforeAll(() => { half = play(4); won = play(99, 'campana', 'guardia', easy); lost = idle(salinas) })
const dump = (store: ReturnType<typeof memoryStore>) => Object.fromEntries(store.keys().sort().map(k => [k, store.get(k)]))

describe('partida activa', () => {
  it('se recupera tal como quedó', () => {
    const lib = new Library(memoryStore())
    expect(lib.loadGame('campana')).toEqual({ status: 'vacia' })
    expect(lib.saveGame(half)).toEqual({ ok: true })
    const g = lib.loadGame('campana')
    if (g.status !== 'ok') throw new Error(g.status)
    expect(sessionFromSave(g.file).state).toEqual(half.state)
  })
  it('la de un modo no pisa la de otro', () => {
    const store = memoryStore(), lib = new Library(store)
    lib.saveGame(half)
    const before = store.get('marea/v1/partida/campana')
    for (const mode of ['libre', 'editor', 'practica'] as const) lib.saveGame(play(2, mode))
    lib.clearGame('libre')
    expect(store.get('marea/v1/partida/campana')).toBe(before)
    expect(lib.loadGame('libre').status).toBe('vacia')
    expect(lib.savedGames().map(x => x.mode).sort()).toEqual(['campana', 'editor', 'practica'])
  })
  it('la lista empieza por la más reciente', () => {
    let day = 1
    const lib = new Library(memoryStore(), { now: () => new Date(Date.UTC(2026, 0, day)) })
    for (const mode of ['editor', 'campana', 'libre'] as const) { day++; lib.saveGame(play(1, mode)) }
    expect(lib.savedGames().map(x => x.mode)).toEqual(['libre', 'campana', 'editor'])
  })
  it('una dañada se devuelve en bruto, no se borra y no estorba a lo demás', () => {
    const store = memoryStore(), lib = new Library(store)
    lib.saveGame(half); lib.saveGame(play(2, 'libre')); lib.setPreferences({ sound: false })
    const raw = store.get('marea/v1/partida/campana')!.slice(0, 200)
    store.set('marea/v1/partida/campana', raw)
    const again = new Library(store), g = again.loadGame('campana')
    expect(g).toMatchObject({ status: 'danada', raw, error: 'no-json' })
    expect(g.status === 'danada' && g.message).toContain('no es JSON válido')
    expect(again.loadGame('libre').status).toBe('ok')
    expect(again.preferences().sound).toBe(false)
    expect(again.savedGames().map(x => x.game.status)).toEqual(['ok', 'danada'])
    expect(store.get('marea/v1/partida/campana')).toBe(raw)
  })
  it('guardar encima de una dañada conserva antes una copia, aunque nadie la haya mirado', () => {
    const store = memoryStore(undefined, { 'marea/v1/partida/campana': '{"kind":"marea-partida"' }), lib = new Library(store)
    expect(lib.saveGame(half).ok).toBe(true)
    expect(lib.saveGame(half).ok).toBe(true)
    expect(lib.asides()).toEqual([{ key: 'marea/v1/apartado/partida/campana/1', raw: '{"kind":"marea-partida"' }])
    expect(lib.loadGame('campana').status).toBe('ok')
    lib.deleteAside('marea/v1/partida/campana')
    expect(lib.loadGame('campana').status).toBe('ok')
    lib.deleteAside('marea/v1/apartado/partida/campana/1')
    expect(lib.asides()).toEqual([])
  })
  it('una partida guardada en el hueco de otro modo no se da por buena', () => {
    const store = memoryStore(), lib = new Library(store)
    lib.saveGame(half)
    store.set('marea/v1/partida/libre', store.get('marea/v1/partida/campana')!)
    expect(lib.loadGame('libre').status).toBe('danada')
  })
})

describe('almacenamiento que falla', () => {
  it('lleno: avisa y deja intacto lo que había', () => {
    const size = JSON.stringify(makeSave(half)).length, store = memoryStore(size + 40), lib = new Library(store)
    expect(lib.saveGame(half).ok).toBe(true)
    const before = dump(store), r = lib.saveGame(play())
    expect(r).toMatchObject({ ok: false, reason: 'lleno' })
    expect(!r.ok && r.message).toContain('Exporta')
    expect(lib.saveReplay(makeReplay(won, 'Otra'))).toMatchObject({ ok: false, reason: 'lleno' })
    expect(lib.saveDraft(salinas)).toMatchObject({ ok: false, reason: 'lleno' })
    expect(lib.recordResult(won)).toMatchObject({ improved: true, stored: { ok: false } })
    expect(dump(store)).toEqual(before)
    expect(lib.loadGame('campana').status).toBe('ok')
  })
  it('si no cabe la copia de lo dañado, no escribe encima', () => {
    const raw = 'x'.repeat(500), store = memoryStore(700, { 'marea/v1/partida/campana': raw })
    expect(new Library(store).saveGame(half)).toMatchObject({ ok: false, reason: 'lleno' })
    expect(store.get('marea/v1/partida/campana')).toBe(raw)
  })
  it('localStorage bloqueado o lleno nunca lanza', () => {
    const blocked = localStorageStore(() => { throw new DOMException('no', 'SecurityError') })
    expect([blocked.get('a'), blocked.keys(), blocked.remove('a')]).toEqual([null, [], undefined])
    expect(blocked.set('a', 'b')).toMatchObject({ ok: false, reason: 'no-disponible' })
    const full = localStorageStore(() => ({ setItem() { throw new DOMException('lleno', 'QuotaExceededError') } }) as unknown as Storage)
    expect(full.set('a', 'b')).toMatchObject({ ok: false, reason: 'lleno' })
    const lib = new Library(blocked)
    expect(lib.preferences()).toEqual(DEFAULT_PREFERENCES)
    expect(lib.saveGame(half).ok).toBe(false)
    expect(lib.replays()).toEqual([])
  })
  it('localStorage normal guarda y lista', () => {
    const map = new Map<string, string>()
    const area = { get length() { return map.size }, key: (i: number) => [...map.keys()][i] ?? null, getItem: (k: string) => map.get(k) ?? null, setItem: (k: string, v: string) => { map.set(k, v) }, removeItem: (k: string) => { map.delete(k) } } as unknown as Storage
    map.set('otra-pagina', 'x')
    const lib = new Library(localStorageStore(() => area))
    expect(lib.saveGame(half).ok).toBe(true)
    expect(lib.loadGame('campana').status).toBe('ok')
    lib.clearGame('campana')
    expect([...map.keys()]).toEqual(['otra-pagina'])
  })
})

describe('marcas y campaña', () => {
  it('guarda la mejor por misión y dificultad, y una victoria gana a cualquier derrota', () => {
    const lib = new Library(memoryStore())
    expect(won.state.outcome?.win).toBe(true)
    expect(lib.recordResult(lost)).toMatchObject({ improved: true, previous: null, best: { win: false, signals: 0 } })
    expect(lib.recordResult(won)).toMatchObject({ improved: true, best: { win: true } })
    expect(lib.recordResult(lost)).toMatchObject({ improved: false, best: { win: true } })
    expect(lib.best('salinas', 'guardia')?.people).toBe(Object.values(won.state.sheltered).flat().reduce((n, g) => n + g.n, 0))
    expect(lib.best('salinas', 'temporal')).toBeNull()
  })
  it('ni las partidas a medias ni las del editor o de práctica cuentan', () => {
    const store = memoryStore(), lib = new Library(store)
    expect([half, idle(easy, 'editor'), idle(easy, 'practica')].map(s => lib.recordResult(s))).toEqual([null, null, null])
    expect(store.keys()).toEqual([])
  })
  it('ganar en libre deja marca pero no abre misiones', () => {
    const lib = new Library(memoryStore())
    lib.recordResult(play(99, 'libre', 'guardia', easy))
    expect(lib.best('salinas', 'guardia', 'libre')?.win).toBe(true)
    expect(lib.best('salinas', 'guardia')).toBeNull()
    expect(lib.progress(['salinas', 'anden'])).toEqual({ completed: [], unlocked: ['salinas'], next: 'salinas' })
  })
  it('perder no desbloquea; ganar abre la siguiente', () => {
    const lib = new Library(memoryStore()), ids = ['salinas', 'anden', 'hospital']
    lib.recordResult(lost)
    expect(lib.progress(ids).unlocked).toEqual(['salinas'])
    lib.recordResult(won)
    expect(lib.progress(ids)).toEqual({ completed: ['salinas'], unlocked: ['salinas', 'anden'], next: 'anden' })
    expect(lib.progress(['nueva', ...ids])).toEqual({ completed: ['salinas'], unlocked: ['nueva', 'salinas'], next: 'nueva' })
    expect(lib.progress(['salinas']).next).toBeNull()
  })
  it('aguanta marcas y progreso estropeados', () => {
    const store = memoryStore(undefined, {
      'marea/v1/marcas': JSON.stringify({ 'campana/salinas/guardia': { win: 'sí', people: -3 }, 'campana/anden/guardia': { win: true, people: 9, score: 90, turn: 4, signals: 1, savedAt: '2026-01-01' } }),
      'marea/v1/progreso': JSON.stringify({ completed: ['anden', 7, null, '__proto__', 'anden'] }),
    })
    const lib = new Library(store)
    expect(lib.best('salinas', 'guardia')).toBeNull()
    expect(lib.best('anden', 'guardia')?.people).toBe(9)
    expect(lib.progress(['salinas', 'anden']).completed).toEqual(['anden'])
    store.set('marea/v1/marcas', '{{{')
    expect(lib.recordResult(won)?.stored.ok).toBe(true)
    expect(lib.asides().map(x => x.raw)).toEqual(['{{{'])
  })
})

describe('preferencias', () => {
  it('cambia solo lo que se pide', () => {
    const store = memoryStore()
    new Library(store).setPreferences({ largeText: true })
    new Library(store).setPreferences({ reducedMotion: 'si' })
    expect(new Library(store).preferences()).toEqual({ ...DEFAULT_PREFERENCES, largeText: true, reducedMotion: 'si' })
  })
  it.each(['', 'null', '[1]', '{"sound":"no","reducedMotion":7,"largeText":true'])('con %j usa los valores de fábrica', raw => {
    expect(new Library(memoryStore(undefined, { 'marea/v1/preferencias': raw })).preferences()).toEqual(DEFAULT_PREFERENCES)
  })
  it('un campo estropeado no arrastra a los demás', () => {
    expect(new Library(memoryStore(undefined, { 'marea/v1/preferencias': '{"sound":"no","largeText":true}' })).preferences()).toEqual({ ...DEFAULT_PREFERENCES, largeText: true })
  })
})

describe('repeticiones', () => {
  it('guarda, lista y vuelve a abrir', () => {
    const lib = new Library(memoryStore()), r = lib.saveReplay(makeReplay(won, 'Una'))
    if (!r.ok) throw new Error(r.reason)
    expect(lib.replays()).toMatchObject([{ status: 'ok', id: r.id, title: 'Una', mission: salinas.name, result: { win: true } }])
    const back = lib.loadReplay(r.id)
    expect(back.status === 'ok' && back.file.turns).toEqual(won.history)
    lib.deleteReplay(r.id)
    expect(lib.loadReplay(r.id).status).toBe('vacia')
  })
  it('con el cupo lleno descarta la más antigua y dice cuál; las dañadas no se tocan', () => {
    const store = memoryStore(), lib = new Library(store)
    for (let i = 1; i <= MAX_REPLAYS; i++) expect(lib.saveReplay(makeReplay(half, `R${i}`))).toMatchObject({ ok: true, dropped: [] })
    store.set('marea/v1/repeticion/1', 'rota')
    expect(lib.saveReplay(makeReplay(half, 'R21'))).toMatchObject({ ok: true, dropped: [] })
    expect(lib.saveReplay(makeReplay(half, 'R22'))).toMatchObject({ ok: true, dropped: [{ title: 'R2' }] })
    const list = lib.replays()
    expect(list).toHaveLength(MAX_REPLAYS + 1)
    expect(list[0]).toMatchObject({ title: 'R22' })
    expect(list.at(-1)).toMatchObject({ status: 'danada', id: '1', raw: 'rota' })
  })
})

describe('borradores', () => {
  it('guarda uno con errores y lo vuelve a abrir con ellos', () => {
    const lib = new Library(memoryStore()), draft = { ...structuredClone(salinas), name: 'A medias', trains: [] }
    const r = lib.saveDraft(draft)
    if (!r.ok) throw new Error(r.reason)
    expect(lib.drafts()).toMatchObject([{ status: 'ok', id: r.id, name: 'A medias' }])
    const back = lib.loadDraft(r.id)
    expect(back.status === 'ok' && back.scenario).toEqual(draft)
    expect(back.status === 'ok' && back.issues.some(i => i.code === 'sin-trenes')).toBe(true)
  })
  it('sobrescribe el suyo y no toca los demás ni la partida activa', () => {
    const store = memoryStore(), lib = new Library(store)
    lib.saveGame(half)
    const a = lib.saveDraft(salinas), b = lib.saveDraft({ ...salinas, name: 'Dos' })
    if (!a.ok || !b.ok) throw new Error('no guarda')
    expect(lib.saveDraft({ ...salinas, name: 'Uno' }, a.id)).toEqual({ ok: true, id: a.id })
    expect(lib.drafts().map(d => d.status === 'ok' && d.name)).toEqual(['Dos', 'Uno'])
    store.set(`marea/v1/borrador/${b.id}`, '???')
    expect(lib.loadDraft(b.id)).toMatchObject({ status: 'danada', raw: '???' })
    expect(lib.loadDraft(a.id).status).toBe('ok')
    lib.deleteDraft(a.id)
    expect(lib.drafts().map(d => d.id)).toEqual([b.id])
    expect(lib.loadGame('campana').status).toBe('ok')
  })
})

describe('cerrar una partida terminada', () => {
  const missions = [salinas.id, 'otra']
  it('apunta marca, progreso y repetición, y deja libre el hueco', () => {
    const lib = new Library(memoryStore())
    lib.saveGame(won)
    const r = lib.settle(won)
    expect(r).toMatchObject({ record: { improved: true, stored: { ok: true } }, replay: { ok: true } })
    expect(lib.loadGame('campana').status).toBe('vacia')
    expect(lib.replays()).toHaveLength(1)
    expect(lib.progress(missions).completed).toEqual([salinas.id])
  })
  it('sin sitio para todo, vacía antes el hueco de la partida y lo vuelve a intentar', () => {
    const probe = memoryStore(), size = (st: typeof probe) => st.keys().reduce((n, k) => n + k.length + st.get(k)!.length, 0)
    new Library(probe).saveGame(won)
    const game = size(probe), room = memoryStore()
    new Library(room).settle(won)
    const store = memoryStore(Math.max(game, size(room)) + 40), lib = new Library(store)
    expect(lib.saveGame(won).ok).toBe(true)
    expect(lib.settle(won)).toMatchObject({ record: { stored: { ok: true } }, replay: { ok: true } })
    expect(new Library(store).progress(missions).completed).toEqual([salinas.id])
  })
  it('si no se puede escribir nada, la victoria cuenta mientras la página siga abierta', () => {
    const lib = new Library(memoryStore(10)), r = lib.settle(won)
    expect(r.record).toMatchObject({ improved: true, stored: { ok: false, reason: 'lleno' } })
    expect(lib.progress(missions)).toMatchObject({ completed: [salinas.id], next: 'otra' })
    expect(lib.best(salinas.id, 'guardia')?.win).toBe(true)
    expect(lib.setPreferences({ sound: false }).ok).toBe(false)
    expect(lib.preferences().sound).toBe(false)
  })
  it('una que terminó y no llegó a cerrarse se cierra al volver', () => {
    const store = memoryStore()
    new Library(store).saveGame(won)
    const lib = new Library(store)
    lib.settlePending()
    expect(lib.savedGames()).toEqual([])
    expect(lib.progress(missions).completed).toEqual([salinas.id])
    lib.saveGame(half)
    lib.settlePending()
    expect(lib.savedGames(), 'las que van a medias no se tocan').toHaveLength(1)
  })
})

describe('dos pestañas', () => {
  it('no se guarda encima de lo que ha puesto la otra hasta que se decide', () => {
    const store = memoryStore(), mine = new Library(store), other = new Library(store)
    mine.claim(half)
    expect(mine.saveGame(play(2)).ok).toBe(true)
    other.claim(half)
    expect(other.saveGame(play(6)).ok).toBe(true)
    expect(mine.saveGame(play(3))).toMatchObject({ ok: false, reason: 'otra-pestana' })
    const g = mine.loadGame('campana')
    expect(g.status === 'ok' && g.file.state.turn).toBe(6)
    mine.settle(won)
    expect(mine.loadGame('campana').status, 'terminar aquí no borra la de allí').toBe('ok')
    mine.claim(half)
    expect(mine.saveGame(play(3)).ok).toBe(true)
  })
  it('reconoce si lo guardado es la misma partida', () => {
    const lib = new Library(memoryStore())
    expect(lib.claim(half)).toBe(false)
    lib.saveGame(half)
    expect(lib.claim(half)).toBe(true)
    expect(lib.claim(play(2))).toBe(false)
  })
})
