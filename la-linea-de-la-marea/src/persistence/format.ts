// Formatos de fichero, con versión. Un fichero es un dato: se comprueba entero antes de tocar nada y, si es una partida
// o una repetición, se vuelve a jugar con el motor. El estado que trae escrito no se usa: se devuelve el recalculado.
import {
  ENGINE_VERSION, compile, fingerprint, initialState, replay, rescued, score, validateOrders,
  type Board, type GameState, type Leg, type Order, type Scenario, type StopMode,
} from '../engine/index.ts'
import { Session, type GameMode } from '../game/session.ts'
import { DIFFICULTIES, withDifficulty, type Difficulty } from '../scenarios/difficulty.ts'
import { inspectData, isId, isObj, own, readDraft, type Obj, type ValidationIssue } from '../scenarios/validate.ts'
import { issueText } from '../text/es.ts'

export const FILE_SCHEMA = 1
/** La interfaz puede mirar `File.size` antes de leer el fichero entero. */
export const MAX_FILE_BYTES = 2 * 1024 * 1024

interface Played { engine: number; mode: GameMode; difficulty: Difficulty; scenario: Scenario; seed: string; turns: Order[][]; check: string }
export interface SaveFile extends Played { kind: 'marea-partida'; schema: 1; savedAt: string; state: GameState }
export interface ReplayResult { win: boolean; people: number; score: number; turn: number }
export interface ReplayFile extends Played { kind: 'marea-repeticion'; schema: 1; savedAt: string; title: string; result: ReplayResult }
export interface ScenarioFile { kind: 'marea-escenario'; schema: 1; savedAt: string; scenario: Scenario }
export type GameFile = SaveFile | ReplayFile | ScenarioFile

// ── Escribir ────────────────────────────────────────────────────────────────

const played = (s: Session): Played => ({
  engine: ENGINE_VERSION, mode: s.mode, difficulty: s.difficulty, scenario: s.source, seed: s.source.seed,
  turns: s.history.map(q => [...q]), check: fingerprint(s.state),
})
/** La partida hasta el último turno resuelto. Las órdenes que aún están en cola no se guardan. */
export const makeSave = (s: Session, now = new Date()): SaveFile => ({ kind: 'marea-partida', schema: FILE_SCHEMA, savedAt: now.toISOString(), ...played(s), state: s.state })
export const makeReplay = (s: Session, title: string, now = new Date()): ReplayFile =>
  ({ kind: 'marea-repeticion', schema: FILE_SCHEMA, savedAt: now.toISOString(), title: title.trim().slice(0, MAX_TITLE) || s.source.name, ...played(s), result: resultOf(s.board, s.state) })
export const makeScenarioFile = (scenario: Scenario, now = new Date()): ScenarioFile => ({ kind: 'marea-escenario', schema: FILE_SCHEMA, savedAt: now.toISOString(), scenario })

export const fileText = (file: GameFile): string => JSON.stringify(file)
export const sessionFromSave = (file: SaveFile): Session => new Session({ scenario: file.scenario, mode: file.mode, difficulty: file.difficulty, history: file.turns })

export const resultOf = (b: Board, s: GameState): ReplayResult => ({ win: !!s.outcome?.win, people: rescued(s), score: score(b, s).total, turn: s.turn })

/** Vuelve a jugar un fichero. `states[n]` es la partida tras n turnos, para avanzar, retroceder o saltar. */
export function playback(file: Pick<Played, 'scenario' | 'difficulty' | 'turns'>): { board: Board; states: GameState[]; ok: boolean } {
  const board = compile(withDifficulty(file.scenario, file.difficulty)), r = replay(board, initialState(board), file.turns)
  return { board, states: r.states, ok: r.ok }
}

// ── Leer ────────────────────────────────────────────────────────────────────

export type FileError =
  | 'grande' | 'no-json' | 'estructura' | 'version' | 'escenario' | 'mision-desconocida' | 'ordenes' | 'no-coincide'
export interface ParseFailure {
  ok: false
  error: FileError
  /** Frase para la pantalla. `details` precisa dónde está el fallo. */
  message: string
  details: string[]
  /** Solo en ficheros de escenario que se pueden montar pero tienen errores: sirve para abrirlos en el editor. */
  draft?: Scenario
}
export type ParseResult<F extends GameFile = GameFile> = { ok: true; file: F; issues: ValidationIssue[] } | ParseFailure
export interface ParseOptions {
  /** Misiones de la campaña. Si se dan, una partida de campaña tiene que ser de una de ellas. */
  missions?: readonly Scenario[]
}

const MAX_TITLE = 120
const MODES: Record<GameMode, 1> = { campana: 1, reto: 1, libre: 1, editor: 1, practica: 1 }
export const GAME_MODES = Object.keys(MODES) as GameMode[]
const STOPS: Record<StopMode, 1> = { para: 1, pasa: 1, prioritario: 1, deja: 1 }
const KINDS: Record<GameFile['kind'], string> = { 'marea-partida': 'partida', 'marea-repeticion': 'repetición', 'marea-escenario': 'escenario' }

// Sirven igual para un fichero importado que para lo guardado en el navegador.
const TEXT: Record<FileError, string> = {
  grande: 'Ocupa demasiado: el máximo son 2 MB.',
  'no-json': 'No se puede leer: no es JSON válido. Puede estar cortado.',
  estructura: 'No tiene la estructura de una partida, una repetición o un escenario de este juego.',
  version: 'Es de otra versión del juego.',
  escenario: 'El escenario tiene errores.',
  'mision-desconocida': 'La partida es de una misión de campaña que no existe en esta versión.',
  ordenes: 'Las órdenes guardadas no son válidas.',
  'no-coincide': 'Al repetir las órdenes sale un resultado distinto del guardado. Puede que lo hayan modificado.',
}
const fail = (error: FileError, ...details: string[]): ParseFailure => ({ ok: false, error, message: TEXT[error], details })

/** Primera criba: tamaño, JSON, tipo de fichero y versión. No mira el contenido. */
export function readHeader(text: string): { ok: true; kind: GameFile['kind']; data: Obj } | ParseFailure {
  if (text.length > MAX_FILE_BYTES || new TextEncoder().encode(text).length > MAX_FILE_BYTES) return fail('grande')
  let data: unknown
  try { data = JSON.parse(text.replace(/^\uFEFF/, '')) } catch { return fail('no-json') }
  if (!isObj(data)) return fail('estructura', 'El contenido no es un objeto.')
  const kind = own(data, 'kind'), schema = own(data, 'schema'), engine = own(data, 'engine')
  if (typeof kind !== 'string' || !Object.hasOwn(KINDS, kind)) return fail('estructura', 'No dice qué clase de fichero es («kind»).')
  const noun = KINDS[kind as GameFile['kind']]
  if (!isCount(schema)) return fail('estructura', 'Falta la versión del formato («schema»).')
  if (schema !== FILE_SCHEMA) return fail('version', `La ${noun === 'escenario' ? 'versión del' : 'versión de la'} ${noun} es la ${schema} y este juego lee la ${FILE_SCHEMA}.${schema > FILE_SCHEMA ? ' Actualiza el juego para abrirlo.' : ''}`)
  if (kind !== 'marea-escenario') {
    if (!isCount(engine)) return fail('estructura', 'Falta la versión de las reglas («engine»).')
    if (engine !== ENGINE_VERSION) return fail('version', `La ${noun} se jugó con la versión ${engine} de las reglas y este juego usa la ${ENGINE_VERSION}: el resultado no sería el mismo.`)
  }
  const bad = inspectData(data)
  return bad ? fail('estructura', bad) : { ok: true, kind: kind as GameFile['kind'], data }
}

const isCount = (x: unknown): x is number => typeof x === 'number' && Number.isSafeInteger(x) && x >= 0
const isDate = (x: unknown): x is string => typeof x === 'string' && x.length <= 40 && Number.isFinite(Date.parse(x))
export const isDifficulty = (x: unknown): x is Difficulty => typeof x === 'string' && Object.hasOwn(DIFFICULTIES, x)
export const isMode = (x: unknown): x is GameMode => typeof x === 'string' && Object.hasOwn(MODES, x)
export function readResult(x: unknown): ReplayResult | null {
  if (!isObj(x)) return null
  const win = own(x, 'win'), people = own(x, 'people'), points = own(x, 'score'), turn = own(x, 'turn')
  return typeof win === 'boolean' && isCount(people) && isCount(points) && isCount(turn) ? { win, people, score: points, turn } : null
}

function readOrder(x: unknown): Order | null {
  if (!isObj(x)) return null
  const id = (key: string) => { const v = own(x, key); return isId(v) ? v : null }
  const stop = (o: Obj, key: string) => { const v = own(o, key); return typeof v === 'string' && Object.hasOwn(STOPS, v) ? v as StopMode : null }
  switch (own(x, 'type')) {
    case 'ruta': {
      const train = id('train'), here = stop(x, 'here'), list = own(x, 'legs')
      if (!train || !here || !Array.isArray(list) || list.length > 400) return null
      const legs: Leg[] = []
      for (const l of list) {
        const track = isObj(l) && own(l, 'track'), to = isObj(l) && own(l, 'to'), mode = isObj(l) && stop(l, 'mode')
        if (!isId(track) || !isId(to) || !mode) return null
        legs.push({ track, to, mode })
      }
      return { type: 'ruta', train, legs, here }
    }
    case 'compuerta': {
      const gate = id('gate'), action = own(x, 'action')
      return gate && (action === 'cerrar' || action === 'abrir') ? { type: 'compuerta', gate, action } : null
    }
    case 'bomba': { const pump = id('pump'); return pump ? { type: 'bomba', pump } : null }
    case 'cesion': { const feeder = id('feeder'); return feeder ? { type: 'cesion', feeder } : null }
    case 'fin': return { type: 'fin' }
    default: return null
  }
}

/** Copia las órdenes campo a campo. Devuelve el texto del primer fallo si algo no vale. */
function readTurns(x: unknown, s: Scenario): Order[][] | string {
  if (!Array.isArray(x)) return 'Falta la lista de turnos.'
  if (x.length > s.turns) return `Hay órdenes para ${x.length} turnos y la misión dura ${s.turns}.`
  // En una cola solo cabe una orden por elemento, y la de terminar.
  const most = s.trains.length + s.gates.length + s.pumps.length + s.feeders.length + 1
  const turns: Order[][] = []
  for (const [i, q] of x.entries()) {
    if (!Array.isArray(q)) return `El turno ${i + 1} no es una lista de órdenes.`
    if (q.length > most) return `El turno ${i + 1} tiene ${q.length} órdenes y en este mapa caben ${most}.`
    const queue: Order[] = []
    for (const [k, raw] of q.entries()) {
      const order = readOrder(raw)
      if (!order) return `La orden ${k + 1} del turno ${i + 1} no se entiende.`
      queue.push(order)
    }
    turns.push(queue)
  }
  return turns
}

export const sameScenario = (p: Scenario, q: Scenario): boolean => JSON.stringify(readDraft(p).scenario) === JSON.stringify(readDraft(q).scenario)

/** Lee un fichero importado o guardado. No cambia nada: quien llama decide qué hacer con el resultado. */
export function parseFile(text: string, options: ParseOptions = {}): ParseResult {
  const head = readHeader(text)
  if (!head.ok) return head
  const { kind, data } = head, savedAt = own(data, 'savedAt')
  if (!isDate(savedAt)) return fail('estructura', 'La fecha de guardado no es válida.')

  const { scenario, issues } = readDraft(own(data, 'scenario'))
  const errors = issues.filter(i => i.level === 'error').map(i => i.message)
  if (!scenario || errors.length) {
    const out = fail(issues.some(i => i.code === 'version') ? 'version' : 'escenario', ...errors)
    return kind === 'marea-escenario' && scenario ? { ...out, draft: scenario } : out
  }
  if (kind === 'marea-escenario') return { ok: true, file: { kind, schema: FILE_SCHEMA, savedAt, scenario }, issues }

  const mode = own(data, 'mode'), difficulty = own(data, 'difficulty'), check = own(data, 'check'), seed = own(data, 'seed')
  if (!isMode(mode)) return fail('estructura', 'El modo de juego no es ninguno de los conocidos.')
  if (!isDifficulty(difficulty)) return fail('estructura', 'La dificultad no es ninguna de las conocidas.')
  if (typeof check !== 'string' || !/^[0-9a-f]{8}$/.test(check)) return fail('estructura', 'Falta la huella del resultado («check»).')
  if (seed !== scenario.seed) return fail('estructura', 'La semilla del fichero no es la del escenario.')
  const title = own(data, 'title'), result = readResult(own(data, 'result'))
  if (kind === 'marea-partida' && !isObj(own(data, 'state'))) return fail('estructura', 'Falta el estado de la partida.')
  if (kind === 'marea-repeticion') {
    if (typeof title !== 'string' || !title.trim() || title.length > MAX_TITLE) return fail('estructura', `El título tiene que ser un texto de 1 a ${MAX_TITLE} caracteres.`)
    if (!result) return fail('estructura', 'Falta el resultado de la repetición o no es válido.')
  }
  if ((mode === 'campana' || mode === 'reto') && options.missions) {
    const mission = options.missions.find(m => m.id === scenario.id)
    if (!mission) return fail('mision-desconocida', `No hay ninguna misión «${scenario.id}» en la campaña.`)
    if (!sameScenario(mission, scenario)) issues.push({ level: 'aviso', code: 'mision-distinta', message: `La misión «${scenario.name}» de este fichero no es la misma que la del juego. Se abre como práctica y no cuenta para la campaña.`, ref: { kind: 'general' } })
  }

  const turns = readTurns(own(data, 'turns'), withDifficulty(scenario, difficulty))
  if (typeof turns === 'string') return fail('ordenes', turns)
  const run = playback({ scenario, difficulty, turns }), state = run.states.at(-1)!
  if (!run.ok) {
    const at = run.states.length - 1, why = validateOrders(run.board, state, turns[at]!)[0]
    return fail('ordenes', `Turno ${at + 1}: ${why ? issueText(run.board, why) : 'las órdenes no se pueden aplicar.'}`)
  }
  if (fingerprint(state) !== check) return fail('no-coincide')
  const base = { schema: FILE_SCHEMA, engine: ENGINE_VERSION, savedAt, mode, difficulty, scenario, seed, turns, check } as const
  if (kind === 'marea-partida') return { ok: true, file: { kind, ...base, state }, issues }
  const real = resultOf(run.board, state)
  if (!result || real.win !== result.win || real.people !== result.people || real.score !== result.score || real.turn !== result.turn) return fail('no-coincide')
  return { ok: true, file: { kind, ...base, title: title as string, result: real }, issues }
}
