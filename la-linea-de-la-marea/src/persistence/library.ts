// Todo lo que se guarda en el navegador, cada cosa en su clave: las partidas activas por modo, las marcas, el progreso,
// las preferencias, las repeticiones y los borradores del editor. Un dato estropeado no impide leer los demás.
//
// Nada se borra sin que lo pidan. Si hay que escribir donde había algo ilegible, antes se guarda una copia aparte.
import { score, type Id, type Scenario } from '../engine/index.ts'
import type { GameMode, Session } from '../game/session.ts'
import type { Difficulty } from '../scenarios/difficulty.ts'
import { isId, isObj, own, readDraft, type Obj, type ValidationIssue } from '../scenarios/validate.ts'
import {
  GAME_MODES, fileText, isDifficulty, isMode, makeReplay, makeSave, makeScenarioFile, parseFile, readHeader, readResult, resultOf, sessionFromSave,
  type FileError, type ReplayFile, type ReplayResult, type SaveFile,
} from './format.ts'
import { ELSEWHERE, type KeyValueStore, type StoreResult } from './storage.ts'

export interface Preferences {
  sound: boolean
  /** auto: lo que pida el sistema con prefers-reduced-motion. */
  reducedMotion: 'auto' | 'si' | 'no'
  reducedEffects: boolean
  largeText: boolean
  tutorialDone: boolean
  /** Pasa los turnos sin animarlos. */
  autoAdvanceSkip: boolean
  /** Plano en 2D, aunque el navegador pueda con el 3D. */
  flatMap: boolean
  /** Sensibilidad de la cámara al girar, inclinar y acercar, de 0.4 a 2. Al arrastrar, el suelo siempre va con el cursor. */
  cameraSense: number
}
export const CAMERA_SENSE = { min: 0.4, max: 2 }
export const DEFAULT_PREFERENCES: Preferences = { sound: true, reducedMotion: 'auto', reducedEffects: false, largeText: false, tutorialDone: false, autoAdvanceSkip: false, flatMap: false, cameraSense: 1 }

export interface Damaged { status: 'danada'; raw: string; message: string; error: FileError }
export type LoadedGame = { status: 'vacia' } | { status: 'ok'; file: SaveFile } | Damaged

/** Mejor partida de una misión. Los puntos de cada dificultad no se comparan entre sí. */
export interface Best extends ReplayResult { signals: 0 | 1 | 2 | 3; savedAt: string }
export interface RecordOutcome {
  best: Best
  previous: Best | null
  improved: boolean
  /** Si no se pudo guardar, por qué. */
  stored: StoreResult
}
/** Cómo ha quedado apuntada una partida terminada. */
export interface Settled { record: RecordOutcome | null; replay: SavedReplay | null }
export interface CampaignProgress { completed: Id[]; unlocked: Id[]; next: Id | null }

export const MAX_REPLAYS = 20
export interface ReplayInfo { status: 'ok'; id: string; title: string; mission: string; mode: GameMode; difficulty: Difficulty; savedAt: string; result: ReplayResult }
export type ReplayEntry = ReplayInfo | (Damaged & { id: string })
export type SavedReplay = { ok: true; id: string; dropped: ReplayInfo[] } | Extract<StoreResult, { ok: false }>

export interface DraftInfo { status: 'ok'; id: string; name: string; savedAt: string }
export type DraftEntry = DraftInfo | (Damaged & { id: string })
export type LoadedDraft = { status: 'vacia' } | { status: 'ok'; scenario: Scenario; issues: ValidationIssue[]; savedAt: string } | Damaged

const PREFIX = 'marea/v1/'
const KEYS = { games: `${PREFIX}partida/`, bests: `${PREFIX}marcas`, progress: `${PREFIX}progreso`, preferences: `${PREFIX}preferencias`, replays: `${PREFIX}repeticion/`, drafts: `${PREFIX}borrador/`, aside: `${PREFIX}apartado/` }
const DONE: StoreResult = { ok: true }

export interface LibraryOptions {
  /** Misiones de la campaña, para reconocer las partidas guardadas. */
  missions?: readonly Scenario[]
  now?: () => Date
}

export class Library {
  /** Partidas cuyo contenido ya se sabe que está bien, para no volver a comprobarlo en cada guardado. */
  private sound = new Set<GameMode>()
  /** Lo que esta pestaña sabe que hay en cada hueco. Si al ir a escribir hay otra cosa, la ha puesto otra pestaña. */
  private known = new Map<GameMode, string | null>()
  /** Marcas, progreso y preferencias que no se han podido escribir: valen mientras la página siga abierta. */
  private unwritten = new Map<string, Obj>()
  private readonly store: KeyValueStore
  private readonly options: LibraryOptions
  constructor(store: KeyValueStore, options: LibraryOptions = {}) { this.store = store; this.options = options }
  private now(): Date { return this.options.now?.() ?? new Date() }

  // ── Partida activa, una por modo ──────────────────────────────────────────

  /** Guarda la partida en el hueco de su modo. Se llama al terminar de resolver cada turno. */
  saveGame(session: Session): StoreResult { return this.taken(session.mode) ? ELSEWHERE : this.putGame(makeSave(session, this.now())) }
  /** Da por visto lo que hay ahora en el hueco: a partir de aquí, guardar lo sustituye. Dice si es esta misma partida. */
  claim(session: Session): boolean {
    const raw = this.store.get(KEYS.games + session.mode)
    this.known.set(session.mode, raw)
    if (raw === null) return false
    const head = readHeader(raw), mine = makeSave(session)
    return head.ok && own(head.data, 'check') === mine.check && JSON.stringify(own(head.data, 'turns')) === JSON.stringify(mine.turns)
  }
  private taken(mode: GameMode): boolean { return this.known.has(mode) && this.store.get(KEYS.games + mode) !== this.known.get(mode) }
  /** Igual que `saveGame`, con un fichero ya leído por `parseFile`: para importar. Sustituye lo que haya. */
  putGame(file: SaveFile): StoreResult {
    const key = KEYS.games + file.mode
    if (!this.sound.has(file.mode)) {
      const old = this.loadGame(file.mode)
      if (old.status === 'danada') { const kept = this.setAside(key, old.raw); if (!kept.ok) return kept }
    }
    const text = fileText(file), r = this.store.set(key, text)
    if (r.ok) { this.sound.add(file.mode); this.known.set(file.mode, text) }
    return r
  }
  loadGame(mode: GameMode): LoadedGame {
    const raw = this.store.get(KEYS.games + mode)
    this.sound.delete(mode)
    if (raw !== null) {
      const r = parseFile(raw, { missions: this.options.missions })
      if (!r.ok) return damaged(raw, r.error, r.message, r.details)
      if (r.file.kind !== 'marea-partida' || r.file.mode !== mode) return damaged(raw, 'estructura', 'Lo guardado aquí no es una partida de este modo.')
      this.sound.add(mode)
      return { status: 'ok', file: r.file }
    }
    this.sound.add(mode)
    return { status: 'vacia' }
  }
  /** Las partidas que hay, sanas o dañadas. Las sanas primero y, entre ellas, la más reciente. */
  savedGames(): { mode: GameMode; game: Exclude<LoadedGame, { status: 'vacia' }> }[] {
    const when = (g: LoadedGame) => (g.status === 'ok' ? Date.parse(g.file.savedAt) : -Infinity)
    return GAME_MODES.flatMap(mode => { const game = this.loadGame(mode); return game.status === 'vacia' ? [] : [{ mode, game }] })
      .sort((p, q) => when(q.game) - when(p.game) || 0)
  }
  clearGame(mode: GameMode): void { this.store.remove(KEYS.games + mode); this.sound.add(mode); this.known.set(mode, null) }

  /** Cierra una partida terminada: marca, progreso y repetición, y deja libre su hueco. Si no cabe todo, el hueco se vacía antes
   *  para hacer sitio; y si ni así, la partida terminada se queda guardada para volver a intentarlo otro día. */
  settle(session: Session): Settled {
    if (session.mode === 'editor') return { record: null, replay: null }
    const mine = !this.taken(session.mode), keep = () => this.saveReplay(makeReplay(session, session.scenario.name, this.now()))
    const record = this.recordResult(session)
    let replay = keep()
    if ((!replay.ok || record?.stored.ok === false) && mine) {
      this.clearGame(session.mode)
      if (record) record.stored = this.flush()
      if (!replay.ok) replay = keep()
    }
    if (mine) { if (replay.ok && record?.stored.ok !== false) this.clearGame(session.mode); else this.saveGame(session) }
    return { record, replay }
  }
  /** Al abrir el juego: apunta las partidas que terminaron y no llegaron a cerrarse. */
  settlePending(): void {
    for (const { game } of this.savedGames()) if (game.status === 'ok' && game.file.state.phase === 'terminada') {
      const session = sessionFromSave(game.file)
      this.claim(session)
      this.settle(session)
    }
  }

  // ── Marcas y progreso ─────────────────────────────────────────────────────

  best(mission: Id, difficulty: Difficulty, mode: GameMode = 'campana'): Best | null {
    return readBest(own(this.readJson(KEYS.bests).value, `${mode}/${mission}/${difficulty}`))
  }
  /** Apunta una partida terminada. Las del editor y las ramas de práctica no cuentan: devuelve null. */
  recordResult(session: Session): RecordOutcome | null {
    const { mode, state, board } = session
    if (state.phase !== 'terminada' || mode === 'editor' || mode === 'practica') return null
    const mission = session.source.id, previous = this.best(mission, session.difficulty, mode)
    const mine: Best = { ...resultOf(board, state), signals: score(board, state).signals, savedAt: this.now().toISOString() }
    const improved = !previous || isBetter(mine, previous)
    let stored = improved ? this.patchJson(KEYS.bests, { [`${mode}/${mission}/${session.difficulty}`]: mine }) : DONE
    if ((mode === 'campana' || mode === 'reto') && mine.win) { const r = this.complete(mission); if (stored.ok) stored = r }
    return { best: improved ? mine : previous, previous, improved, stored }
  }

  private completed(): Id[] {
    const list = own(this.readJson(KEYS.progress).value, 'completed')
    return Array.isArray(list) ? [...new Set(list.filter(isId))] : []
  }
  private complete(mission: Id): StoreResult {
    const done = this.completed()
    return done.includes(mission) ? DONE : this.patchJson(KEYS.progress, { completed: [...done, mission] })
  }
  /** `missions` son los ID en orden. Está abierta la primera sin superar y todas las ya superadas, aunque cambie el orden. */
  progress(missions: readonly Id[]): CampaignProgress {
    const done = new Set(this.completed()), next = missions.find(id => !done.has(id)) ?? null
    return { completed: missions.filter(id => done.has(id)), unlocked: missions.filter(id => done.has(id) || id === next), next }
  }

  // ── Preferencias ──────────────────────────────────────────────────────────

  preferences(): Preferences {
    const v = this.readJson(KEYS.preferences).value, motion = own(v, 'reducedMotion'), d = DEFAULT_PREFERENCES
    const flag = (key: Exclude<keyof Preferences, 'reducedMotion' | 'cameraSense'>): boolean => { const x = own(v, key); return typeof x === 'boolean' ? x : d[key] }
    const sense = own(v, 'cameraSense')
    return {
      sound: flag('sound'), reducedMotion: motion === 'si' || motion === 'no' ? motion : 'auto', reducedEffects: flag('reducedEffects'),
      largeText: flag('largeText'), tutorialDone: flag('tutorialDone'), autoAdvanceSkip: flag('autoAdvanceSkip'), flatMap: flag('flatMap'),
      cameraSense: typeof sense === 'number' && Number.isFinite(sense) ? Math.max(CAMERA_SENSE.min, Math.min(CAMERA_SENSE.max, sense)) : d.cameraSense,
    }
  }
  setPreferences(change: Partial<Preferences>): StoreResult { return this.patchJson(KEYS.preferences, { ...this.preferences(), ...change }) }

  // ── Repeticiones ──────────────────────────────────────────────────────────

  /** Las más recientes primero. Lee la ficha de cada una sin volver a jugarla; de eso se encarga `loadReplay`. */
  replays(): ReplayEntry[] {
    return this.ids(KEYS.replays).sort((p, q) => Number(q) - Number(p)).map(id => replayEntry(id, this.store.get(KEYS.replays + id) ?? ''))
  }
  /** Con el cupo lleno se descartan las más antiguas, y se dice cuáles. Si la nueva no cabe, no se pierde ninguna. */
  saveReplay(file: ReplayFile): SavedReplay {
    const id = String(Math.max(0, ...this.ids(KEYS.replays).map(Number)) + 1)
    const r = this.store.set(KEYS.replays + id, fileText(file))
    if (!r.ok) return r
    const dropped = this.replays().filter(x => x.status === 'ok').slice(MAX_REPLAYS)
    for (const x of dropped) this.deleteReplay(x.id)
    return { ok: true, id, dropped }
  }
  loadReplay(id: string): { status: 'vacia' } | { status: 'ok'; file: ReplayFile } | Damaged {
    const raw = this.store.get(KEYS.replays + id)
    if (raw === null) return { status: 'vacia' }
    const r = parseFile(raw)
    if (!r.ok) return damaged(raw, r.error, r.message, r.details)
    return r.file.kind === 'marea-repeticion' ? { status: 'ok', file: r.file } : damaged(raw, 'estructura', 'Lo guardado aquí no es una repetición.')
  }
  deleteReplay(id: string): void { this.store.remove(KEYS.replays + id) }

  // ── Borradores del editor ─────────────────────────────────────────────────

  drafts(): DraftEntry[] {
    return this.ids(KEYS.drafts).sort((p, q) => Number(q) - Number(p)).map(id => {
      const raw = this.store.get(KEYS.drafts + id) ?? '', head = readHeader(raw)
      if (!head.ok) return { id, ...damaged(raw, head.error, head.message, head.details) }
      const s = own(head.data, 'scenario'), name = isObj(s) ? own(s, 'name') : null, savedAt = own(head.data, 'savedAt')
      if (typeof name !== 'string' || typeof savedAt !== 'string') return { id, ...damaged(raw, 'estructura', 'El borrador está incompleto.') }
      return { status: 'ok', id, name, savedAt }
    })
  }
  /** Guarda un borrador, valga o no para jugar. Sin `id` crea uno nuevo. */
  saveDraft(scenario: Scenario, id?: string): { ok: true; id: string } | Extract<StoreResult, { ok: false }> {
    const slot = id ?? String(Math.max(0, ...this.ids(KEYS.drafts).map(Number)) + 1), key = KEYS.drafts + slot
    const old = this.loadDraft(slot)
    if (old.status === 'danada') { const kept = this.setAside(key, old.raw); if (!kept.ok) return kept }
    const r = this.store.set(key, fileText(makeScenarioFile(scenario, this.now())))
    return r.ok ? { ok: true, id: slot } : r
  }
  loadDraft(id: string): LoadedDraft {
    const raw = this.store.get(KEYS.drafts + id)
    if (raw === null) return { status: 'vacia' }
    const head = readHeader(raw)
    if (!head.ok) return damaged(raw, head.error, head.message, head.details)
    const { scenario, issues } = readDraft(own(head.data, 'scenario')), savedAt = own(head.data, 'savedAt')
    if (head.kind !== 'marea-escenario' || !scenario) return damaged(raw, 'escenario', 'El borrador no se puede abrir.', issues.map(i => i.message))
    return { status: 'ok', scenario, issues, savedAt: typeof savedAt === 'string' ? savedAt : '' }
  }
  deleteDraft(id: string): void { this.store.remove(KEYS.drafts + id) }

  // ── Datos ilegibles que se han apartado ───────────────────────────────────

  asides(): { key: string; raw: string }[] {
    return this.store.keys().filter(k => k.startsWith(KEYS.aside)).sort().map(key => ({ key, raw: this.store.get(key) ?? '' }))
  }
  deleteAside(key: string): void { if (key.startsWith(KEYS.aside)) this.store.remove(key) }
  private setAside(key: string, raw: string): StoreResult {
    for (let n = 1; ; n++) {
      const slot = `${KEYS.aside}${key.slice(PREFIX.length)}/${n}`, there = this.store.get(slot)
      if (there === raw) return DONE
      if (there === null) return this.store.set(slot, raw)
    }
  }

  // ── Lectura y escritura ───────────────────────────────────────────────────

  /** Números de las claves que cuelgan de un prefijo. Otra cosa que haya ahí no es nuestra. */
  private ids(prefix: string): string[] {
    return this.store.keys().filter(k => k.startsWith(prefix)).map(k => k.slice(prefix.length)).filter(id => /^[1-9]\d{0,8}$/.test(id))
  }
  private readJson(key: string): { value: Obj; broken: string | null } {
    const raw = this.store.get(key), mine = this.unwritten.get(key)
    if (raw === null) return { value: { ...mine }, broken: null }
    try { const value: unknown = JSON.parse(raw); if (isObj(value)) return { value: { ...value, ...mine }, broken: null } } catch { /* se trata como dañado */ }
    return { value: { ...mine }, broken: raw }
  }
  private patchJson(key: string, change: object): StoreResult {
    const { value, broken } = this.readJson(key)
    if (broken !== null) { const kept = this.setAside(key, broken); if (!kept.ok) return kept }
    return this.write(key, { ...value, ...change }, change)
  }
  private write(key: string, value: object, change: object): StoreResult {
    const r = this.store.set(key, JSON.stringify(value))
    if (r.ok) this.unwritten.delete(key); else this.unwritten.set(key, { ...this.unwritten.get(key), ...change })
    return r
  }
  /** Vuelve a intentar lo que no se pudo escribir. */
  private flush(): StoreResult {
    let last = DONE
    for (const [key, change] of [...this.unwritten]) { const r = this.write(key, this.readJson(key).value, change); if (!r.ok) last = r }
    return last
  }
}

const damaged = (raw: string, error: FileError, message: string, details: readonly string[] = []): Damaged =>
  ({ status: 'danada', raw, error, message: [message, ...details.slice(0, 3)].join(' ') })

function readBest(x: unknown): Best | null {
  const result = readResult(x)
  if (!result || !isObj(x)) return null
  const signals = own(x, 'signals'), savedAt = own(x, 'savedAt')
  return (signals === 0 || signals === 1 || signals === 2 || signals === 3) && typeof savedAt === 'string' ? { ...result, signals, savedAt } : null
}
/** Una victoria va por delante de cualquier derrota, aunque la derrota sume más puntos por objetivos secundarios. */
const isBetter = (p: ReplayResult, q: ReplayResult): boolean =>
  p.win !== q.win ? p.win : p.score !== q.score ? p.score > q.score : p.people !== q.people ? p.people > q.people : p.turn < q.turn

function replayEntry(id: string, raw: string): ReplayEntry {
  const head = readHeader(raw)
  if (!head.ok) return { id, ...damaged(raw, head.error, head.message, head.details) }
  const get = (key: string) => own(head.data, key), scenario = get('scenario'), mission = isObj(scenario) ? own(scenario, 'name') : null
  const title = get('title'), mode = get('mode'), difficulty = get('difficulty'), savedAt = get('savedAt'), result = readResult(get('result'))
  if (typeof title !== 'string' || typeof mission !== 'string' || !isMode(mode) || !isDifficulty(difficulty) || typeof savedAt !== 'string' || !result)
    return { id, ...damaged(raw, 'estructura', 'La ficha de la repetición está incompleta.') }
  return { status: 'ok', id, title, mission, mode, difficulty, savedAt, result }
}
