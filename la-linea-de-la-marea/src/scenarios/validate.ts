// Validación de escenarios. La usan por igual la campaña, el generador, el editor y los ficheros importados.
//
// Va en dos pasos. Primero se copia el dato campo a campo: lo que no está en el contrato no pasa. Después se comprueba
// que las piezas encajan entre sí. Un error impide jugar; un aviso señala algo que quizá no se quería.
import {
  CLASSES, canOpenDoors, compile, initialState, otherEnd, stationFlooded, substationFlooded, trackFlooded, travelTime,
  type Board, type EventDef, type GameEventType, type GroupDef, type GroupKind, type HardVariant, type Id, type Order, type RadioDef, type Scenario,
  type SecondaryDef, type Speaker, type StationDef, type TrackDef, type TrackKind, type TrainClass, type TrainDef, type TutorialStepDef,
} from '../engine/index.ts'
import { DIFFICULTIES } from './difficulty.ts'
import { PLAN, planProblems } from './geometry.ts'

export type RefKind =
  | 'estacion' | 'tramo' | 'zona' | 'paso' | 'fuente' | 'compuerta' | 'bomba' | 'sector' | 'cesion' | 'tren' | 'suceso' | 'objetivo' | 'general'
export type ValidationIssue = {
  level: 'error' | 'aviso'
  code: string
  message: string
  ref?: { kind: RefKind; id?: string; field?: string }
}
export type ScenarioResult = { ok: true; scenario: Scenario; issues: ValidationIssue[] } | { ok: false; issues: ValidationIssue[] }

/** Topes de tamaño. El editor los usa en sus campos y el importador para no montar tableros descomunales. */
export const LIMITS = {
  id: 40, name: 80, tagline: 240, briefing: 2000, text: 800, seed: 80,
  turns: 60, interventions: 9, level: 99, people: 9999, berths: 9, time: 20, priority: 99,
  zones: 24, links: 48, sources: 12, stations: 40, tracks: 80, gates: 24, pumps: 16, sectors: 12, feeders: 12, trains: 12,
  events: 60, secondary: 6, radio: 60, tutorial: 40, groups: 8,
} as const

const ID = /^[a-z0-9-]{1,40}$/
// El motor guarda el estado en objetos con los ID como claves; «constructor» ya existe en todos ellos.
const FORBIDDEN = new Set(['__proto__', 'constructor', 'prototype'])
export const isId = (x: unknown): x is Id => typeof x === 'string' && ID.test(x) && !FORBIDDEN.has(x)

export type Obj = Record<string, unknown>
export const isObj = (x: unknown): x is Obj => typeof x === 'object' && x !== null && !Array.isArray(x)
export const own = (o: Obj, key: string): unknown => (Object.hasOwn(o, key) ? o[key] : undefined)
const keysOf = <K extends string>(r: Record<K, unknown>): K[] => Object.keys(r) as K[]
const clip = (x: string): string => (x.length > 40 ? `${x.slice(0, 40)}…` : x)

/** JSON escribe NaN como null. Leerlo de vuelta como NaN lo deja en un campo fuera de rango y no echa a perder el borrador. */
const numeric = (x: unknown): unknown => (x === null ? NaN : x)

/** Quita los campos opcionales que no venían, para que la copia sea idéntica al original. */
function compact<T extends object>(o: T): T {
  for (const k of Object.keys(o) as (keyof T)[]) if (o[k] === undefined) delete o[k]
  return o
}

/** Examina un dato recién leído antes de interpretarlo. Devuelve el problema, o null si se puede seguir.
 *  No es recursiva: un fichero con miles de niveles no agota la pila. */
export function inspectData(input: unknown, max = { depth: 10, values: 200_000 }): string | null {
  const pending: { x: unknown; depth: number }[] = [{ x: input, depth: 0 }]
  let seen = 0
  for (let item = pending.pop(); item; item = pending.pop()) {
    if (++seen > max.values) return 'Contiene demasiados datos.'
    const { x, depth } = item
    if (typeof x !== 'object' || x === null) continue
    if (depth >= max.depth) return 'Los datos están anidados a demasiada profundidad.'
    const size = Array.isArray(x) ? x.length : Object.keys(x).length
    if (seen + pending.length + size > max.values) return 'Contiene demasiados datos.'
    if (!Array.isArray(x)) for (const k of Object.keys(x)) if (FORBIDDEN.has(k)) return `Contiene una clave no permitida: «${k}».`
    for (const v of Object.values(x)) pending.push({ x: v, depth: depth + 1 })
  }
  return null
}

// ── Paso 1: copia campo a campo ─────────────────────────────────────────────

const TRACK_KINDS: Record<TrackKind, 1> = { llana: 1, puente: 1, tunel: 1, rampa: 1 }
const GROUP_KINDS: Record<GroupKind, 1> = { general: 1, prioritario: 1 }
const SPEAKERS: Record<Speaker, 1> = { alma: 1, vera: 1, nico: 1, control: 1 }
const ORDER_TYPES: Record<Order['type'], 1> = { ruta: 1, compuerta: 1, bomba: 1, cesion: 1, fin: 1 }
const EVENT_TYPES: Record<EventDef['type'], 1> = { personas: 1, corte: 1, restablece: 1, oleada: 1, caudal: 1, obstaculo: 1 }
const SECONDARY_TYPES: Record<SecondaryDef['type'], 1> = {
  'trenes-fuera': 1, 'espera-maxima': 1, 'grupo-en-refugio': 1, 'estacion-seca': 1, 'entrega-en-cesion': 1, 'flota-a-salvo': 1, 'evacuar-origen': 1,
  'pocas-intervenciones': 1,
}
const DONE_TYPES: Record<TutorialStepDef['done']['type'], 1> = { 'tren-elegido': 1, 'ruta-en-cola': 1, turno: 1, suceso: 1, orden: 1, inspeccion: 1, leido: 1 }
const GAME_EVENTS: Record<GameEventType, 1> = {
  'compuerta-orden': 1, 'compuerta-cerrada': 1, 'compuerta-abierta': 1, 'bomba-on': 1, 'bomba-off': 1, 'cesion-on': 1, 'cesion-aviso': 1, 'cesion-off': 1,
  salida: 1, llegada: 1, espera: 1, parado: 1, reanuda: 1, 'puente-agotado': 1, sube: 1, baja: 1, transbordo: 1, 'sin-puertas': 1, 'refugio-lleno': 1,
  'agua-sube': 1, 'agua-baja': 1, 'via-cortada': 1, 'via-libre': 1, 'estacion-inundada': 1, 'estacion-seca': 1, 'subestacion-inundada': 1, 'subestacion-seca': 1,
  aislada: 1, reconectada: 1, atrapado: 1, corte: 1, restablece: 1, obstaculo: 1, 'obstaculo-fin': 1, oleada: 1, caudal: 1, personas: 1, 'falsa-alarma': 1, objetivo: 1, fin: 1,
}

/** El elemento que se está leyendo: cómo se nombra en los mensajes y a qué enlazan. Dentro de un subobjeto, `field` es el campo que lo contiene. */
interface Where { who: string; kind: RefKind; id?: string; field?: string }

class Reader {
  readonly issues: ValidationIssue[] = []
  /** Algún dato no tiene el tipo esperado, así que no hay escenario que montar. Un valor fuera de rango no llega a tanto. */
  broken = false
  private read = new Map<Obj, { w: Where; keys: Set<string> }>()
  /** Elementos que no son ni un objeto: se dice una vez y no campo por campo. */
  private quiet = new Set<Where>()

  fail(w: Where, field: string, code: string, text: string, breaks = true): void {
    if (breaks) this.broken = true
    if (this.issues.length < 200 && !this.quiet.has(w)) this.issues.push({ level: 'error', code, message: `${w.who}: ${text}`, ref: compact({ kind: w.kind, id: w.id, field: w.field ?? field }) })
  }
  get(o: Obj, key: string, w: Where): unknown {
    let r = this.read.get(o)
    if (!r) this.read.set(o, r = { w, keys: new Set() })
    r.keys.add(key)
    return own(o, key)
  }
  /** Campos que traía el dato y que nadie ha leído. */
  leftovers(): ValidationIssue[] {
    const out: ValidationIssue[] = []
    for (const [o, { w, keys }] of this.read) for (const k of Object.keys(o)) {
      if (keys.has(k) || o[k] === undefined || out.length >= 10) continue
      out.push({ level: 'aviso', code: 'campo-ignorado', message: `${w.who}: el campo «${clip(k)}» no se conoce y se ha descartado.`, ref: compact({ kind: w.kind, id: w.id, field: clip(k) }) })
    }
    return out
  }

  int(o: Obj, key: string, w: Where, label: string, min: number, max: number): number {
    const v = numeric(this.get(o, key, w))
    if (typeof v !== 'number') { this.fail(w, key, 'tipo', v === undefined ? `falta ${label}.` : `${label} tiene que ser un número entero entre ${min} y ${max}.`); return min }
    if (!Number.isInteger(v) || v < min || v > max) this.fail(w, key, 'rango', `${label} tiene que ser un número entero entre ${min} y ${max}.`, false)
    return v
  }
  optInt(o: Obj, key: string, w: Where, label: string, min: number, max: number): number | undefined {
    return this.get(o, key, w) === undefined ? undefined : this.int(o, key, w, label, min, max)
  }
  /** Coordenada del plano: solo afecta al dibujo, así que admite decimales. */
  coord(o: Obj, key: string, w: Where, label: string, size: number): number {
    const v = numeric(this.get(o, key, w))
    if (typeof v !== 'number') { this.fail(w, key, 'tipo', `falta ${label} en el plano.`); return 0 }
    if (!Number.isFinite(v) || Math.abs(v) > size * 2) this.fail(w, key, 'rango', `${label} se sale del plano.`, false)
    return v
  }
  bool(o: Obj, key: string, w: Where, label: string): boolean {
    const v = this.get(o, key, w)
    if (typeof v !== 'boolean') this.fail(w, key, 'tipo', `${label} tiene que ser sí o no.`)
    return v === true
  }
  optBool(o: Obj, key: string, w: Where, label: string): boolean | undefined {
    return this.get(o, key, w) === undefined ? undefined : this.bool(o, key, w, label)
  }
  text(o: Obj, key: string, w: Where, label: string, max: number, required = true): string {
    const v = this.get(o, key, w)
    if (typeof v !== 'string') { this.fail(w, key, 'tipo', v === undefined ? `falta ${label}.` : `${label} tiene que ser un texto.`); return '' }
    if (v.length > max) this.fail(w, key, 'texto-largo', `${label} no puede pasar de ${max} caracteres.`, false)
    else if (required && !v.trim()) this.fail(w, key, 'texto-vacio', `falta ${label}.`, false)
    else if (/[\u0000-\u0008\u000b-\u001f\u007f]/.test(v)) this.fail(w, key, 'texto-raro', `${label} contiene caracteres de control.`, false)
    return v
  }
  optText(o: Obj, key: string, w: Where, label: string, max: number): string | undefined {
    return this.get(o, key, w) === undefined ? undefined : this.text(o, key, w, label, max, false)
  }
  id(o: Obj, w: Where): Id {
    const v = this.get(o, 'id', w)
    if (typeof v !== 'string') { this.fail(w, 'id', 'tipo', 'falta el identificador.'); return '' }
    if (!isId(v)) this.fail(w, 'id', 'id', `el identificador «${clip(v)}» no vale: usa de 1 a 40 letras minúsculas sin tilde, cifras o guiones.`, false)
    return v
  }
  /** Referencia a otro elemento. Si existe o no se mira en el segundo paso. */
  ref(o: Obj, key: string, w: Where, label: string): Id {
    const v = this.get(o, key, w)
    if (typeof v !== 'string' || !v) { this.fail(w, key, 'tipo', `falta ${label}.`); return '' }
    return v
  }
  optRef(o: Obj, key: string, w: Where, label: string): Id | undefined {
    return this.get(o, key, w) === undefined ? undefined : this.ref(o, key, w, label)
  }
  oneOf<K extends string>(o: Obj, key: string, w: Where, label: string, options: Record<K, unknown>): K {
    const v = this.get(o, key, w), all = keysOf(options)
    if (typeof v === 'string' && Object.hasOwn(options, v)) return v as K
    this.fail(w, key, 'tipo', all.length > 8 ? `${label} no es ninguno de los conocidos.` : `${label} tiene que ser uno de estos: ${all.join(', ')}.`)
    return all[0]!
  }
  optOneOf<K extends string>(o: Obj, key: string, w: Where, label: string, options: Record<K, unknown>): K | undefined {
    return this.get(o, key, w) === undefined ? undefined : this.oneOf(o, key, w, label, options)
  }
  list<T>(o: Obj, key: string, w: Where, label: string, max: number, item: (x: unknown, i: number) => T): T[] {
    const v = this.get(o, key, w)
    if (!Array.isArray(v)) { this.fail(w, key, 'tipo', v === undefined ? `falta ${label}.` : `${label} no tiene formato de lista.`); return [] }
    if (v.length > max) { this.fail(w, key, 'lista-larga', `${label} no puede pasar de ${max} elementos y tiene ${v.length}.`); return [] }
    return Array.from(v, item)
  }
  obj(x: unknown, w: Where, field: string): Obj {
    if (isObj(x)) return x
    this.fail(w, field, 'tipo', 'no tiene el formato esperado.')
    this.quiet.add(w)
    return {}
  }
  /** Subobjeto opcional. Lo de dentro se lee con `inside`. */
  sub<T>(o: Obj, key: string, w: Where, read: (x: Obj, inside: Where) => T): T | undefined {
    const v = this.get(o, key, w), inside = { ...w, field: key }
    return v === undefined ? undefined : read(this.obj(v, inside, key), inside)
  }
}

function readScenario(input: unknown, r: Reader): Scenario {
  const all: Where = { who: 'Misión', kind: 'general' }
  const o = r.obj(input, all, '')
  if (r.get(o, 'schema', all) !== 1) r.fail(all, 'schema', 'version', 'el escenario usa un formato que esta versión del juego no conoce.')
  const what = (noun: string, kind: RefKind, x: unknown, i: number, name?: string): Where => {
    const id = isObj(x) ? own(x, 'id') : undefined, called = isObj(x) ? own(x, 'name') : undefined
    const label = name ?? (typeof called === 'string' && called.trim() ? called : typeof id === 'string' && id ? id : null)
    return compact({ who: label ? `${noun} «${clip(label)}»` : `${noun} número ${i + 1}`, kind, id: typeof id === 'string' && id ? clip(id) : undefined })
  }
  /** Lista de elementos con id. `noun` los nombra en los mensajes. */
  const items = <T>(key: string, label: string, max: number, noun: string, kind: RefKind, read: (x: Obj, w: Where) => T, name?: (x: Obj) => string | undefined): T[] =>
    r.list(o, key, all, label, max, (x, i) => { const w = what(noun, kind, x, i, isObj(x) ? name?.(x) : undefined); return read(r.obj(x, w, key), w) })
  const groups = (x: Obj, key: string, owner: Where): GroupDef[] => r.list(x, key, owner, 'la lista de personas', LIMITS.groups, g => {
    const w = { ...owner, field: key }, q = r.obj(g, w, key)
    return compact({
      n: r.int(q, 'n', w, 'el número de personas', 0, LIMITS.people),
      kind: r.optOneOf(q, 'kind', w, 'el tipo de grupo', GROUP_KINDS), label: r.optText(q, 'label', w, 'el nombre del grupo', LIMITS.name),
    })
  })
  const refs = (x: Obj, key: string, w: Where, label: string, max: number): Id[] => r.list(x, key, w, label, max, id => {
    if (typeof id !== 'string') r.fail(w, key, 'tipo', `${label} solo puede llevar identificadores.`)
    return typeof id === 'string' ? id : ''
  })
  const L = LIMITS

  const stationNames = new Map<string, string>()
  const stations = items('stations', 'la lista de estaciones', L.stations, 'Estación', 'estacion', (x, w): StationDef => {
    const st = compact({
      id: r.id(x, w), name: r.text(x, 'name', w, 'el nombre', L.name),
      x: r.coord(x, 'x', w, 'la posición horizontal', PLAN.width), y: r.coord(x, 'y', w, 'la posición vertical', PLAN.height),
      zone: r.ref(x, 'zone', w, 'la zona'), cota: r.int(x, 'cota', w, 'la cota', 0, L.level),
      platform: r.int(x, 'platform', w, 'la capacidad del andén', 0, L.people), long: r.bool(x, 'long', w, 'la opción de andén largo'),
      berths: r.int(x, 'berths', w, 'el número de trenes que caben', 1, L.berths), waiting: groups(x, 'waiting', w),
      refuge: r.sub(x, 'refuge', w, (q, at) => ({ capacity: r.int(q, 'capacity', at, 'el aforo del refugio', 1, L.people) })),
      transfer: r.optBool(x, 'transfer', w, 'la opción de transbordo'),
    })
    stationNames.set(st.id, st.name || st.id)
    return st
  })
  const ends = (x: Obj): string | undefined => {
    const [a, b] = [own(x, 'a'), own(x, 'b')].map(v => (typeof v === 'string' ? stationNames.get(v) : undefined))
    return a && b ? `${a}–${b}` : undefined
  }
  const secondary = items('secondary', 'la lista de objetivos secundarios', L.secondary, 'Objetivo', 'objetivo', (x, w): SecondaryDef => {
    const base = { id: r.id(x, w), text: r.text(x, 'text', w, 'el texto', L.text) }
    const type = r.oneOf(x, 'type', w, 'el tipo', SECONDARY_TYPES)
    const n = (min: number, max: number) => r.int(x, 'n', w, 'la cantidad', min, max)
    switch (type) {
      case 'trenes-fuera': return {
        ...base, type, stations: refs(x, 'stations', w, 'la lista de estaciones', L.stations), tracks: refs(x, 'tracks', w, 'la lista de tramos', L.tracks),
      }
      case 'espera-maxima': return { ...base, type, turns: r.int(x, 'turns', w, 'el número de turnos', 1, L.turns) }
      case 'grupo-en-refugio': return { ...base, type, refuge: r.ref(x, 'refuge', w, 'el refugio'), n: n(1, L.people) }
      case 'estacion-seca': case 'evacuar-origen': return { ...base, type, station: r.ref(x, 'station', w, 'la estación') }
      case 'entrega-en-cesion': return { ...base, type, n: n(1, L.people) }
      case 'pocas-intervenciones': return { ...base, type, n: n(0, L.interventions * L.turns) }
      case 'flota-a-salvo': return { ...base, type }
    }
  }, x => { const t = own(x, 'text'); return typeof t === 'string' && t.trim() ? t : undefined })
  const events = items('events', 'la lista de sucesos', L.events, 'Suceso', 'suceso', (x, w): EventDef => {
    const base = compact({
      id: r.id(x, w), turn: r.int(x, 'turn', w, 'el turno', 1, L.turns), notice: r.int(x, 'notice', w, 'los turnos de aviso', 0, L.turns),
      chance: r.optInt(x, 'chance', w, 'la probabilidad', 1, 100), text: r.optText(x, 'text', w, 'el texto', L.text),
    })
    const type = r.oneOf(x, 'type', w, 'el tipo', EVENT_TYPES)
    switch (type) {
      case 'personas': return compact({
        ...base, type, station: r.ref(x, 'station', w, 'la estación'), n: r.int(x, 'n', w, 'el número de personas', 1, L.people),
        kind: r.optOneOf(x, 'kind', w, 'el tipo de grupo', GROUP_KINDS), label: r.optText(x, 'label', w, 'el nombre del grupo', L.name),
      })
      case 'corte': case 'restablece': return { ...base, type, sector: r.ref(x, 'sector', w, 'el sector') }
      case 'oleada': return { ...base, type, amount: r.int(x, 'amount', w, 'la fuerza de la oleada', 1, L.level) }
      case 'caudal': return { ...base, type, source: r.ref(x, 'source', w, 'la fuente'), flow: r.int(x, 'flow', w, 'el caudal', 0, L.level) }
      case 'obstaculo': return { ...base, type, track: r.ref(x, 'track', w, 'el tramo'), turns: r.int(x, 'turns', w, 'la duración', 1, L.turns) }
    }
  })
  const radio = items('radio', 'la lista de mensajes de radio', L.radio, 'Mensaje de radio', 'general', (x, w): RadioDef => compact({
    id: r.id(x, w), who: r.oneOf(x, 'who', w, 'el personaje que habla', SPEAKERS), text: r.text(x, 'text', w, 'el texto', L.text),
    turn: r.optInt(x, 'turn', w, 'el turno', 0, L.turns),
    on: r.sub(x, 'on', w, (q, at) => compact({ type: r.oneOf(q, 'type', at, 'el suceso que lo activa', GAME_EVENTS), ref: r.optRef(q, 'ref', at, 'la referencia del suceso') })),
  }))
  const step = (x: Obj, w: Where): TutorialStepDef => {
    const d = r.obj(r.get(x, 'done', w), w, 'done')
    const type = r.oneOf(d, 'type', w, 'la condición para seguir', DONE_TYPES)
    const done = (): TutorialStepDef['done'] => {
      switch (type) {
        case 'tren-elegido': return compact({ type, train: r.optRef(d, 'train', w, 'el tren') })
        case 'ruta-en-cola': return compact({ type, train: r.optRef(d, 'train', w, 'el tren'), to: r.optRef(d, 'to', w, 'el destino') })
        case 'turno': return { type, n: r.int(d, 'n', w, 'el turno', 0, L.turns) }
        case 'suceso': return compact({ type, event: r.oneOf(d, 'event', w, 'el suceso', GAME_EVENTS), ref: r.optRef(d, 'ref', w, 'la referencia del suceso') })
        case 'orden': return { type, order: r.oneOf(d, 'order', w, 'la orden', ORDER_TYPES) }
        case 'inspeccion': return { type, ref: r.ref(d, 'ref', w, 'el elemento') }
        case 'leido': return { type }
      }
    }
    return compact({
      id: r.id(x, w), title: r.text(x, 'title', w, 'el título', L.name), text: r.text(x, 'text', w, 'el texto', L.text), done: done(),
      point: r.optText(x, 'point', w, 'el elemento señalado', L.name),
    })
  }
  const rules = { turns: [1, L.turns, 'el número de turnos'], objective: [1, L.people * 10, 'el objetivo'], interventions: [0, L.interventions, 'el número de intervenciones por turno'], horizon: [1, L.turns, 'el alcance de la previsión'] } as const
  const rule = (k: keyof typeof rules): number => r.int(o, k, k === 'objective' ? { who: 'Misión', kind: 'objetivo' } : all, rules[k][2], rules[k][0], rules[k][1])
  const variant = (h: Obj): HardVariant => {
    const at: Where = { who: DIFFICULTIES.temporal.name, kind: 'general', field: 'hard' }
    const v = (k: keyof typeof rules) => r.optInt(h, k, at, rules[k][2], rules[k][0], rules[k][1])
    return compact({ turns: v('turns'), objective: v('objective'), interventions: v('interventions'), horizon: v('horizon') })
  }
  const clock = r.text(o, 'clock', all, 'la hora de inicio', 5)
  if (clock && !/^([01]\d|2[0-3]):[0-5]\d$/.test(clock)) r.fail(all, 'clock', 'hora', 'la hora de inicio tiene que ir como 00:17.', false)

  return compact({
    schema: 1, id: r.id(o, all), name: r.text(o, 'name', all, 'el nombre', L.name), tagline: r.text(o, 'tagline', all, 'la frase de presentación', L.tagline, false),
    briefing: r.text(o, 'briefing', all, 'el parte inicial', L.briefing, false), clock,
    turns: rule('turns'), interventions: rule('interventions'), seed: r.text(o, 'seed', all, 'la semilla', L.seed), objective: rule('objective'),
    secondary, horizon: rule('horizon'),
    zones: items('zones', 'la lista de zonas', L.zones, 'Zona', 'zona', (x, w) => ({
      id: r.id(x, w), name: r.text(x, 'name', w, 'el nombre', L.name), level: r.int(x, 'level', w, 'el nivel de agua', 0, L.level), exposure: r.int(x, 'exposure', w, 'la exposición', 0, 9),
    })),
    links: items('links', 'la lista de pasos de agua', L.links, 'Paso de agua', 'paso', (x, w) => ({
      id: r.id(x, w), a: r.ref(x, 'a', w, 'la primera zona'), b: r.ref(x, 'b', w, 'la segunda zona'), sill: r.int(x, 'sill', w, 'el umbral', 0, L.level), rate: r.int(x, 'rate', w, 'el caudal máximo', 1, L.level),
    })),
    sources: items('sources', 'la lista de fuentes', L.sources, 'Fuente', 'fuente', (x, w) => ({
      id: r.id(x, w), name: r.text(x, 'name', w, 'el nombre', L.name), zone: r.ref(x, 'zone', w, 'la zona'), flow: r.int(x, 'flow', w, 'el caudal', 0, L.level), every: r.int(x, 'every', w, 'el intervalo entre entradas', 1, L.turns),
    })),
    stations,
    tracks: items('tracks', 'la lista de tramos', L.tracks, 'Tramo', 'tramo', (x, w): TrackDef => compact({
      id: r.id(x, w), a: r.ref(x, 'a', w, 'la primera estación'), b: r.ref(x, 'b', w, 'la segunda estación'), time: r.int(x, 'time', w, 'la duración', 1, L.time),
      kind: r.oneOf(x, 'kind', w, 'el tipo de vía', TRACK_KINDS), double: r.bool(x, 'double', w, 'la opción de vía doble'), zone: r.ref(x, 'zone', w, 'la zona'),
      cota: r.int(x, 'cota', w, 'la cota', 0, L.level), sector: r.ref(x, 'sector', w, 'el sector eléctrico'),
      crossings: r.optInt(x, 'crossings', w, 'el número de cruces que aguanta', 1, L.level),
      classes: own(x, 'classes') === undefined ? undefined : r.list(x, 'classes', w, 'la lista de clases admitidas', 3, c => r.oneOf({ c }, 'c', { ...w, field: 'classes' }, 'la clase de tren', CLASSES)),
      bend: r.sub(x, 'bend', w, (q, at) => ({ x: r.coord(q, 'x', at, 'el desvío horizontal', PLAN.width), y: r.coord(q, 'y', at, 'el desvío vertical', PLAN.height) })),
    }), ends),
    gates: items('gates', 'la lista de compuertas', L.gates, 'Compuerta', 'compuerta', (x, w) => compact({
      id: r.id(x, w), name: r.text(x, 'name', w, 'el nombre', L.name), track: r.optRef(x, 'track', w, 'el tramo'), link: r.optRef(x, 'link', w, 'el paso de agua'),
      delay: r.int(x, 'delay', w, 'la demora', 0, 1) as 0 | 1, reversible: r.bool(x, 'reversible', w, 'la opción de volver a abrir'), closed: r.optBool(x, 'closed', w, 'la opción de empezar cerrada'),
    })),
    pumps: items('pumps', 'la lista de bombas', L.pumps, 'Bomba', 'bomba', (x, w) => compact({
      id: r.id(x, w), name: r.text(x, 'name', w, 'el nombre', L.name), zone: r.ref(x, 'zone', w, 'la zona'), rate: r.int(x, 'rate', w, 'el drenaje por turno', 1, L.level),
      duration: r.int(x, 'duration', w, 'la duración', 1, L.turns), uses: r.int(x, 'uses', w, 'el número de arranques', 1, L.level), sector: r.optRef(x, 'sector', w, 'el sector eléctrico'),
    })),
    sectors: items('sectors', 'la lista de sectores', L.sectors, 'Sector', 'sector', (x, w) => compact({
      id: r.id(x, w), name: r.text(x, 'name', w, 'el nombre', L.name), powered: r.bool(x, 'powered', w, 'el suministro inicial'),
      substation: r.sub(x, 'substation', w, (q, at) => ({ zone: r.ref(q, 'zone', at, 'la zona de la subestación'), cota: r.int(q, 'cota', at, 'la cota de la subestación', 0, L.level) })),
    })),
    feeders: items('feeders', 'la lista de cesiones', L.feeders, 'Cesión', 'cesion', (x, w) => ({
      id: r.id(x, w), name: r.text(x, 'name', w, 'el nombre', L.name), from: r.ref(x, 'from', w, 'el sector que cede'), to: r.ref(x, 'to', w, 'el sector que recibe'), duration: r.int(x, 'duration', w, 'la duración', 1, L.turns),
    })),
    trains: items('trains', 'la lista de trenes', L.trains, 'Tren', 'tren', (x, w): TrainDef => compact({
      id: r.id(x, w), name: r.text(x, 'name', w, 'el nombre', L.name), cls: r.oneOf(x, 'cls', w, 'la clase', CLASSES), at: r.ref(x, 'at', w, 'la estación inicial'),
      priority: r.int(x, 'priority', w, 'la prioridad', -L.priority, L.priority), onboard: own(x, 'onboard') === undefined ? undefined : groups(x, 'onboard', w),
    })),
    events, radio,
    tutorial: own(o, 'tutorial') === undefined ? undefined : items('tutorial', 'la lista de pasos del tutorial', L.tutorial, 'Paso del tutorial', 'general', step, x => { const t = own(x, 'title'); return typeof t === 'string' && t.trim() ? t : undefined }),
    hard: r.sub(o, 'hard', all, variant),
  })
}

/** Lee un dato desconocido. Devuelve el escenario aunque tenga errores, siempre que se haya podido montar:
 *  es lo que necesita el editor para abrir un borrador a medias. */
export function readDraft(input: unknown): { scenario: Scenario | null; issues: ValidationIssue[] } {
  const bad = inspectData(input)
  if (bad) return { scenario: null, issues: [{ level: 'error', code: 'estructura', message: bad, ref: { kind: 'general' } }] }
  const r = new Reader(), scenario = readScenario(input, r)
  if (r.broken) return { scenario: null, issues: r.issues }
  return { scenario, issues: [...r.issues, ...coherence(scenario, r.issues.length === 0), ...r.leftovers()] }
}

export function parseScenario(input: unknown): ScenarioResult {
  const { scenario, issues } = readDraft(input)
  return scenario && !hasErrors(issues) ? { ok: true, scenario, issues } : { ok: false, issues }
}

/** Revisa un escenario ya montado: los mismos rangos que al importarlo y, además, su coherencia. */
export const checkScenario = (s: Scenario): ValidationIssue[] => readDraft(s).issues

export const hasErrors = (issues: readonly ValidationIssue[]): boolean => issues.some(i => i.level === 'error')

// ── Paso 2: coherencia ──────────────────────────────────────────────────────

const plural = (n: number, one: string, many: string): string => (n === 1 ? `1 ${one}` : `${n} ${many}`)
const sum = (groups: readonly GroupDef[], only?: GroupKind): number => groups.reduce((n, g) => n + (!only || (g.kind ?? 'general') === only ? g.n : 0), 0)
const index = <T extends { id: Id }>(list: readonly T[]): Map<Id, T> => new Map(list.map(x => [x.id, x]))

/** `sound`: todos los campos están en rango, así que se puede preguntar al motor. */
function coherence(s: Scenario, sound: boolean): ValidationIssue[] {
  const out: ValidationIssue[] = []
  const put = (level: ValidationIssue['level']) => (code: string, message: string, kind: RefKind, id?: Id, field?: string) => { out.push({ level, code, message, ref: compact({ kind, id, field }) }) }
  const error = put('error'), warn = put('aviso')

  const zone = index(s.zones), link = index(s.links), source = index(s.sources), station = index(s.stations), track = index(s.tracks)
  const gate = index(s.gates), pump = index(s.pumps), sector = index(s.sectors), feeder = index(s.feeders), train = index(s.trains), event = index(s.events)
  const st = (id: Id): string => station.get(id)?.name || `«${clip(id)}»`
  const tk = (t: TrackDef): string => `${st(t.a)}–${st(t.b)}`

  const lists: [readonly { id: Id }[], RefKind, string][] = [
    [s.zones, 'zona', 'zonas'], [s.links, 'paso', 'pasos de agua'], [s.sources, 'fuente', 'fuentes'], [s.stations, 'estacion', 'estaciones'], [s.tracks, 'tramo', 'tramos'],
    [s.gates, 'compuerta', 'compuertas'], [s.pumps, 'bomba', 'bombas'], [s.sectors, 'sector', 'sectores'], [s.feeders, 'cesion', 'cesiones'], [s.trains, 'tren', 'trenes'],
    [s.events, 'suceso', 'sucesos'], [s.secondary, 'objetivo', 'objetivos'], [s.radio, 'general', 'mensajes de radio'], [s.tutorial ?? [], 'general', 'pasos del tutorial'],
  ]
  for (const [list, kind, noun] of lists) {
    const seen = new Set<Id>(), told = new Set<Id>()
    for (const x of list) {
      if (seen.has(x.id) && !told.has(x.id)) { told.add(x.id); error('id-repetido', `Hay dos ${noun} con el identificador «${clip(x.id)}».`, kind, x.id, 'id') }
      seen.add(x.id)
    }
  }

  /** Comprueba que una referencia existe. `who` nombra al elemento que la hace. */
  const need = (map: ReadonlyMap<Id, unknown>, id: Id, what: string, who: string, kind: RefKind, owner: Id | undefined, field: string): boolean => {
    if (map.has(id)) return true
    error('referencia', `${who} usa ${what} que no existe: «${clip(id)}».`, kind, owner, field)
    return false
  }

  for (const x of s.stations) {
    need(zone, x.zone, 'una zona', x.name, 'estacion', x.id, 'zone')
    if (x.refuge && sum(x.waiting) > 0) error('refugio-con-espera', `${x.name} es un refugio y tiene ${plural(sum(x.waiting), 'persona', 'personas')} esperando. Quien espera tiene que estar en otra estación.`, 'estacion', x.id, 'waiting')
  }
  const pairs = new Map<string, TrackDef>()
  for (const t of s.tracks) {
    const a = need(station, t.a, 'una estación', `El tramo «${t.id}»`, 'tramo', t.id, 'a'), b = need(station, t.b, 'una estación', `El tramo «${t.id}»`, 'tramo', t.id, 'b')
    if (a && b && t.a === t.b) error('tramo-bucle', `El tramo «${t.id}» une ${st(t.a)} consigo misma.`, 'tramo', t.id, 'b')
    need(zone, t.zone, 'una zona', tk(t), 'tramo', t.id, 'zone')
    need(sector, t.sector, 'un sector eléctrico', tk(t), 'tramo', t.id, 'sector')
    if (t.classes && !t.classes.length) error('sin-clases', `${tk(t)} no admite ninguna clase de tren.`, 'tramo', t.id, 'classes')
    const key = [[t.a, t.b].sort().join('/'), t.bend?.x ?? 0, t.bend?.y ?? 0].join('/'), twin = pairs.get(key)
    if (twin && t.a !== t.b) warn('vias-superpuestas', `Hay dos vías entre ${st(t.a)} y ${st(t.b)} dibujadas una encima de otra. Desvía el trazado de una.`, 'tramo', t.id, 'bend')
    else pairs.set(key, t)
  }
  for (const k of s.links) {
    const a = need(zone, k.a, 'una zona', `El paso de agua «${k.id}»`, 'paso', k.id, 'a'), b = need(zone, k.b, 'una zona', `El paso de agua «${k.id}»`, 'paso', k.id, 'b')
    if (a && b && k.a === k.b) error('paso-bucle', `El paso de agua «${k.id}» une ${zone.get(k.a)!.name} consigo misma.`, 'paso', k.id, 'b')
  }
  for (const f of s.sources) need(zone, f.zone, 'una zona', f.name, 'fuente', f.id, 'zone')
  for (const g of s.gates) {
    if (g.track !== undefined) need(track, g.track, 'un tramo', g.name, 'compuerta', g.id, 'track')
    if (g.link !== undefined) need(link, g.link, 'un paso de agua', g.name, 'compuerta', g.id, 'link')
    if (g.track === undefined && g.link === undefined) error('compuerta-suelta', `${g.name} no corta ningún tramo ni ningún paso de agua.`, 'compuerta', g.id, 'track')
  }
  for (const p of s.pumps) {
    need(zone, p.zone, 'una zona', p.name, 'bomba', p.id, 'zone')
    if (p.sector !== undefined) need(sector, p.sector, 'un sector eléctrico', p.name, 'bomba', p.id, 'sector')
  }
  for (const x of s.sectors) if (x.substation) need(zone, x.substation.zone, 'una zona', `La subestación de ${x.name}`, 'sector', x.id, 'substation')
  for (const f of s.feeders) {
    const a = need(sector, f.from, 'un sector', f.name, 'cesion', f.id, 'from'), b = need(sector, f.to, 'un sector', f.name, 'cesion', f.id, 'to')
    if (a && b && f.from === f.to) error('cesion-propia', `${f.name}: ${sector.get(f.from)!.name} no puede cederse corriente a sí mismo.`, 'cesion', f.id, 'to')
  }

  if (!s.trains.length) error('sin-trenes', 'La misión no tiene ningún tren.', 'general', undefined, 'trains')
  const parked = new Map<Id, number>()
  for (const t of s.trains) {
    if (need(station, t.at, 'una estación', t.name, 'tren', t.id, 'at')) {
      const at = station.get(t.at)!, n = (parked.get(at.id) ?? 0) + 1
      parked.set(at.id, n)
      if (n > at.berths) error('anden-lleno', `${t.name} no cabe en ${at.name}: ahí ${at.berths === 1 ? 'solo cabe un tren' : `solo caben ${at.berths} trenes`}.`, 'tren', t.id, 'at')
      if (!canOpenDoors(at, t.cls)) error('anden-tren', `${t.name} es un ${CLASSES[t.cls].label.toLowerCase()} y empieza en ${at.name}, que tiene el andén corto.`, 'tren', t.id, 'at')
      if (sum(t.onboard ?? []) > 0 && at.id === t.id && at.waiting.length) error('id-compartido', `${t.name} y ${at.name} tienen el mismo identificador y sus viajeros se confundirían.`, 'tren', t.id, 'id')
    }
    const n = sum(t.onboard ?? []), room = CLASSES[t.cls].capacity
    if (n > room) error('tren-lleno', `${t.name} empieza con ${plural(n, 'persona', 'personas')} a bordo y tiene ${room} plazas.`, 'tren', t.id, 'onboard')
  }

  // Sucesos. Dos cambios de lo mismo en el mismo turno no tienen un orden que se pueda explicar.
  const sameTurn = new Map<string, EventDef>()
  for (const e of s.events) {
    const who = `El suceso «${e.id}» (turno ${e.turn})`
    if (e.turn > s.turns) error('suceso-fuera', `${who} cae después del final: la misión dura ${plural(s.turns, 'turno', 'turnos')}.`, 'suceso', e.id, 'turn')
    else if (s.hard?.turns !== undefined && e.turn > s.hard.turns) warn('suceso-fuera-temporal', `${who} no llega a ocurrir en ${DIFFICULTIES.temporal.name}, que dura ${plural(s.hard.turns, 'turno', 'turnos')}.`, 'suceso', e.id, 'turn')
    let target: string | null = null, about = ''
    switch (e.type) {
      case 'personas':
        if (need(station, e.station, 'una estación', who, 'suceso', e.id, 'station') && station.get(e.station)!.refuge)
          error('llegada-a-refugio', `${who} lleva gente a ${st(e.station)}, que es un refugio. Tiene que llegar a otra estación.`, 'suceso', e.id, 'station')
        break
      case 'corte': case 'restablece':
        if (need(sector, e.sector, 'un sector', who, 'suceso', e.id, 'sector')) { target = `sector/${e.sector}`; about = `la corriente de ${sector.get(e.sector)!.name}` }
        break
      case 'caudal':
        if (need(source, e.source, 'una fuente', who, 'suceso', e.id, 'source')) { target = `fuente/${e.source}`; about = `el caudal de ${source.get(e.source)!.name}` }
        break
      case 'obstaculo':
        if (need(track, e.track, 'un tramo', who, 'suceso', e.id, 'track')) { target = `tramo/${e.track}`; about = `el obstáculo de ${tk(track.get(e.track)!)}` }
        break
      case 'oleada':
        if (!s.zones.some(z => z.exposure > 0)) warn('suceso-sin-efecto', `${who} es una oleada, pero ninguna zona está expuesta.`, 'suceso', e.id)
    }
    if (!target) continue
    const other = sameTurn.get(`${target}/${e.turn}`)
    if (other) error('sucesos-contradictorios', `Los sucesos «${other.id}» y «${e.id}» cambian los dos ${about} en el turno ${e.turn}. Deja solo uno.`, 'suceso', e.id, 'turn')
    else sameTurn.set(`${target}/${e.turn}`, e)
  }
  idleEvents(s, warn)

  // Personas, aforo y objetivo, también en la variante difícil.
  const refuges = s.stations.filter(x => x.refuge)
  if (!refuges.length) error('sin-refugio', 'La misión no tiene ningún refugio.', 'general', undefined, 'stations')
  const capacity = refuges.reduce((n, x) => n + x.refuge!.capacity, 0)
  const people = (turns: number, only?: GroupKind): number =>
    s.stations.reduce((n, x) => n + (x.refuge ? 0 : sum(x.waiting, only)), 0) + s.trains.reduce((n, t) => n + sum(t.onboard ?? [], only), 0)
    + s.events.reduce((n, e) => n + (e.type === 'personas' && e.turn <= turns && (!only || (e.kind ?? 'general') === only) ? e.n : 0), 0)
  const variants = [{ prefix: '', turns: s.turns, objective: s.objective }]
  if (s.hard) variants.push({ prefix: `En ${DIFFICULTIES.temporal.name}, `, turns: s.hard.turns ?? s.turns, objective: s.hard.objective ?? s.objective })
  for (const v of variants) {
    const all = people(v.turns), say = (x: string) => (v.prefix ? v.prefix + x : x[0]!.toUpperCase() + x.slice(1))
    if (v.prefix && v.turns === s.turns && v.objective === s.objective) continue
    if (v.objective > all) error('objetivo-poblacion', say(`el objetivo pide salvar a ${v.objective} y en toda la misión solo hay ${plural(all, 'persona', 'personas')}.`), 'objetivo', undefined, 'objective')
    if (refuges.length && v.objective > capacity) error('objetivo-aforo', say(`el objetivo pide salvar a ${v.objective} y entre todos los refugios caben ${capacity}.`), 'objetivo', undefined, 'objective')
  }

  for (const o of s.secondary) {
    const who = `«${clip(o.text || o.id)}»`
    const has = (map: ReadonlyMap<Id, unknown>, id: Id, what: string, field: string) => need(map, id, what, `El objetivo ${who}`, 'objetivo', o.id, field)
    const never = (why: string, field?: string) => error('secundario-imposible', `El objetivo ${who} no se puede cumplir: ${why}`, 'objetivo', o.id, field)
    switch (o.type) {
      case 'trenes-fuera':
        for (const id of o.stations) has(station, id, 'una estación', 'stations')
        for (const id of o.tracks) has(track, id, 'un tramo', 'tracks')
        if (!o.stations.length && !o.tracks.length) error('secundario-vacio', `El objetivo ${who} no dice de dónde hay que sacar los trenes.`, 'objetivo', o.id, 'stations')
        break
      case 'grupo-en-refugio': {
        if (!has(station, o.refuge, 'una estación', 'refuge')) break
        const cap = station.get(o.refuge)!.refuge?.capacity, some = people(s.turns, 'prioritario')
        if (cap === undefined) never(`${st(o.refuge)} no es un refugio.`, 'refuge')
        else if (o.n > cap) never(`en ${st(o.refuge)} caben ${cap} y pide ${o.n}.`, 'n')
        if (o.n > some) never(`pide ${o.n} personas del grupo prioritario y en la misión hay ${some}.`, 'n')
        break
      }
      case 'estacion-seca':
        if (has(station, o.station, 'una estación', 'station')) {
          const x = station.get(o.station)!
          if ((zone.get(x.zone)?.level ?? 0) >= x.cota) never(`${x.name} ya empieza inundada.`, 'station')
        }
        break
      case 'entrega-en-cesion': {
        const most = Math.min(Math.max(0, ...s.trains.map(t => CLASSES[t.cls].capacity)), Math.max(0, ...refuges.map(x => x.refuge!.capacity)))
        if (!s.feeders.length) never('la misión no tiene ninguna cesión de corriente.')
        else if (s.interventions === 0) never('no hay intervenciones con las que ceder corriente.')
        if (s.trains.length && refuges.length && o.n > most) never(`ningún tren puede bajar a ${o.n} personas de una vez en un refugio; el máximo es ${most}.`, 'n')
        break
      }
      case 'evacuar-origen':
        if (has(station, o.station, 'una estación', 'station')) {
          const x = station.get(o.station)!
          const late = s.events.find(e => e.type === 'personas' && e.station === x.id && e.turn === s.turns)
          const n = sum(x.waiting) + s.events.reduce((m, e) => m + (e.type === 'personas' && e.station === x.id ? e.n : 0), 0)
          if (x.refuge) never(`${x.name} es un refugio.`, 'station')
          else if (n === 0) never(`en ${x.name} no hay nadie ni se espera a nadie.`, 'station')
          else if (n > capacity) never(`de ${x.name} salen ${n} personas y entre todos los refugios caben ${capacity}.`, 'station')
          else if (late) never(`el último grupo de ${x.name} llega cuando la misión ya termina.`, 'station')
        }
        break
      case 'pocas-intervenciones':
        if (o.n >= s.interventions * s.turns || !(s.gates.length + s.pumps.length + s.feeders.length)) warn('secundario-regalado', `El objetivo ${who} se cumple siempre: no se pueden dar más de ${o.n} órdenes de campo.`, 'objetivo', o.id, 'n')
        break
      case 'espera-maxima': case 'flota-a-salvo': break
    }
  }

  // Radio y tutorial: una referencia puede ser a cualquier elemento del mapa.
  const anything = new Map<Id, unknown>([zone, link, source, station, track, gate, pump, sector, feeder, train, event].flatMap(m => [...m.entries()] as [Id, unknown][]))
  for (const x of s.radio) {
    if (x.on?.ref !== undefined) need(anything, x.on.ref, 'un elemento', `El mensaje de radio «${x.id}»`, 'general', x.id, 'radio')
    if (x.turn === undefined && !x.on) warn('radio-muda', `El mensaje de radio «${x.id}» no dice cuándo suena.`, 'general', x.id, 'radio')
    else if (!x.on && x.turn! >= s.turns) warn('radio-muda', `El mensaje de radio «${x.id}» sonaría en el turno ${x.turn}, con la misión ya terminada.`, 'general', x.id, 'radio')
  }
  for (const x of s.tutorial ?? []) {
    const d = x.done, who = `El paso del tutorial «${x.title}»`
    if ((d.type === 'tren-elegido' || d.type === 'ruta-en-cola') && d.train !== undefined) need(train, d.train, 'un tren', who, 'general', x.id, 'tutorial')
    if (d.type === 'ruta-en-cola' && d.to !== undefined) need(station, d.to, 'una estación', who, 'general', x.id, 'tutorial')
    if (d.type === 'suceso' && d.ref !== undefined) need(anything, d.ref, 'un elemento', who, 'general', x.id, 'tutorial')
    if (d.type === 'inspeccion') need(anything, d.ref, 'un elemento', who, 'general', x.id, 'tutorial')
  }

  if (s.stations.every(x => Number.isFinite(x.x) && Number.isFinite(x.y))) for (const p of planProblems(s)) switch (p.type) {
    case 'cruce': warn('cruce', `${tk(track.get(p.tracks[0])!)} y ${tk(track.get(p.tracks[1])!)} se cruzan en el plano sin que haya una estación.`, 'tramo', p.tracks[0], 'bend'); break
    case 'estacion-sobre-via': warn('estacion-sobre-via', `${st(p.station)} está dibujada encima de la vía ${tk(track.get(p.track)!)} y parece que para ahí.`, 'estacion', p.station, 'x'); break
    case 'estaciones-juntas': warn('estaciones-juntas', `${st(p.stations[0])} y ${st(p.stations[1])} están tan cerca que se pisan los rótulos.`, 'estacion', p.stations[1], 'x'); break
    case 'fuera': warn('fuera-del-plano', `${st(p.station)} queda pegada al borde del plano o fuera de él.`, 'estacion', p.station, 'x'); break
  }

  // compile() guarda el tablero de cada objeto: con una copia, un borrador modificado sobre sí mismo no reutiliza uno viejo.
  if (sound && !hasErrors(out)) playability(compile({ ...s }), variants, error, warn)
  return out
}

/** Cortes de lo que ya está cortado, y cosas así. Tras un suceso dudoso ya no se sabe el estado y se deja de opinar. */
function idleEvents(s: Scenario, warn: (code: string, message: string, kind: RefKind, id?: Id, field?: string) => void): void {
  const now = new Map<string, unknown>([...s.sectors.map(x => [`s/${x.id}`, x.powered] as const), ...s.sources.map(x => [`f/${x.id}`, x.flow] as const)])
  for (const e of [...s.events].sort((p, q) => p.turn - q.turn || (p.id < q.id ? -1 : 1))) {
    if (e.type !== 'corte' && e.type !== 'restablece' && e.type !== 'caudal') continue
    const key = e.type === 'caudal' ? `f/${e.source}` : `s/${e.sector}`, value = e.type === 'caudal' ? e.flow : e.type === 'restablece'
    if (!now.has(key)) continue
    if (now.get(key) === value) warn('suceso-sin-efecto', `El suceso «${e.id}» (turno ${e.turn}) no cambia nada: ${e.type === 'corte' ? 'el sector ya está sin corriente' : e.type === 'restablece' ? 'el sector ya tiene corriente' : 'la fuente ya tiene ese caudal'}.`, 'suceso', e.id, 'type')
    else now.set(key, e.chance !== undefined && e.chance < 100 ? null : value)
  }
}

// ── Lo que se puede saber sin jugar ─────────────────────────────────────────

type Say = (code: string, message: string, kind: RefKind, id?: Id, field?: string) => void

function playability(b: Board, variants: { prefix: string; turns: number; objective: number }[], error: Say, warn: Say): void {
  const s = b.scenario, start = initialState(b)
  const name = (id: Id) => b.station.get(id)!.name
  const tk = (t: TrackDef) => `${name(t.a)}–${name(t.b)}`

  for (const x of b.stations) if (stationFlooded(b, start, x.id)) warn('nace-inundado', `${x.name} ya empieza inundada: el agua de ${b.zone.get(x.zone)!.name} está a nivel ${start.levels[x.zone]} y su cota es ${x.cota}.`, 'estacion', x.id, 'cota')
  for (const t of b.tracks) if (trackFlooded(b, start, t.id)) warn('nace-inundado', `${tk(t)} ya empieza bajo el agua: el nivel de ${b.zone.get(t.zone)!.name} es ${start.levels[t.zone]} y su cota es ${t.cota}.`, 'tramo', t.id, 'cota')
  for (const x of b.sectors) if (substationFlooded(b, start, x.id)) warn('nace-inundado', `La subestación de ${x.name} ya empieza inundada.`, 'sector', x.id, 'substation')

  // Tramos que no se podrán usar en toda la misión, haga lo que haga el jugador. El agua no cuenta: podría bajar.
  const ownPower = (id: Id) => b.sector.get(id)!.powered || b.events.some(e => e.type === 'restablece' && e.sector === id)
  const lit = new Set(b.sectors.filter(x => ownPower(x.id) || (s.interventions > 0 && b.feeders.some(f => f.to === x.id && ownPower(f.from)))).map(x => x.id))
  const shut = (t: TrackDef) => (b.gatesOfTrack.get(t.id) ?? []).some(g => g.closed && (!g.reversible || s.interventions === 0))
  const usable = b.tracks.filter(t => lit.has(t.sector) && !shut(t))
  const admits = (t: TrackDef, cls: TrainClass) => !t.classes || t.classes.includes(cls)

  const open = new Set(usable)
  /** Estaciones a las que llega cada tren, con un tramo menos si se pide. */
  const coverage = (without?: Id): Set<Id>[] => b.trains.map(d => {
    const seen = new Set([d.at]), queue = [d.at]
    for (let i = 0; i < queue.length; i++) for (const t of b.at.get(queue[i]!)!) {
      if (t.id === without || !open.has(t) || !admits(t, d.cls)) continue
      const to = otherEnd(t, queue[i]!)
      if (!seen.has(to)) { seen.add(to); queue.push(to) }
    }
    return seen
  })
  const opens = (id: Id, i: number) => canOpenDoors(b.station.get(id)!, b.trains[i]!.cls)
  /** Estaciones desde las que se puede acabar en un refugio, con transbordos si hacen falta. */
  const withExit = (cover: Set<Id>[]): Set<Id> => {
    const good = new Set(b.refuges.map(r => r.id))
    for (let changed = true; changed;) {
      changed = false
      cover.forEach((zone, i) => {
        if (![...zone].some(q => good.has(q) && opens(q, i) && (b.station.get(q)!.refuge || b.station.get(q)!.transfer))) return
        for (const p of zone) if (!good.has(p) && opens(p, i)) { good.add(p); changed = true }
      })
    }
    return good
  }

  const cover = coverage(), exits = withExit(cover)
  const crowd = (id: Id) => sum(b.station.get(id)!.waiting) + b.events.reduce((n, e) => n + (e.type === 'personas' && e.station === id ? e.n : 0), 0)
  for (const x of b.stations) {
    const n = crowd(x.id), who = n ? ` Ahí hay ${plural(n, 'persona', 'personas')} que nadie puede recoger.` : ''
    if (!cover.some(z => z.has(x.id))) warn(x.refuge ? 'refugio-inalcanzable' : 'estacion-inalcanzable', `Ningún tren puede llegar a ${x.name}.${who}`, 'estacion', x.id)
    else if (!cover.some((z, i) => z.has(x.id) && opens(x.id, i))) {
      if (x.refuge) warn('refugio-inalcanzable', `Ningún tren puede bajar gente en ${x.name}: el andén es corto y allí solo llegan trenes de evacuación.`, 'estacion', x.id, 'long')
      else if (n) warn('anden-corto', `El andén de ${x.name} es corto y allí solo llegan trenes de evacuación, que no pueden abrir puertas.${who}`, 'estacion', x.id, 'long')
    } else if (n && !exits.has(x.id)) warn('sin-salida', `Quien suba en ${x.name} no puede llegar a ningún refugio.${who}`, 'estacion', x.id)
  }
  b.trains.forEach((d, i) => { if (cover[i]!.size === 1 && b.stations.length > 1) warn('tren-encerrado', `${d.name} no puede salir de ${name(d.at)}: ninguna vía de ahí admite su clase o está abierta.`, 'tren', d.id, 'at') })

  const crowded = b.stations.filter(x => !x.refuge && crowd(x.id) > 0)
  if (crowded.some(x => exits.has(x.id))) for (const t of usable) {
    if ((b.gatesOfTrack.get(t.id) ?? []).length) continue
    const left = withExit(coverage(t.id))
    if (!crowded.some(x => left.has(x.id))) warn('sin-alternativa', `Toda la evacuación depende de ${tk(t)}: si ese tramo se corta no queda ningún desvío ni hay compuerta que lo proteja.`, 'tramo', t.id)
  }

  for (const o of s.secondary) if (o.type === 'trenes-fuera') {
    const stuck = b.trains.find((_, i) => [...cover[i]!].every(id => o.stations.includes(id)) && usable.every(t => !cover[i]!.has(t.a) || !admits(t, b.trains[i]!.cls) || o.tracks.includes(t.id)))
    if (stuck) error('secundario-imposible', `El objetivo «${clip(o.text)}» no se puede cumplir: ${stuck.name} no puede llegar a ningún otro sitio.`, 'objetivo', o.id, 'stations')
  }

  const far = distances(b, usable, admits)
  for (const v of variants) {
    const r = bestCase(b, far, v.turns, crowd)
    if (!v.prefix) for (const x of r.late) if (exits.has(x.station)) {
      const n = plural(x.n, 'persona', 'personas')
      warn('fuera-de-plazo', x.event ? `Las ${n} que llegan a ${name(x.station)} en el turno ${x.event.turn} no tienen tiempo de alcanzar un refugio.` : `Las ${n} de ${name(x.station)} no tienen tiempo de alcanzar un refugio en ${plural(v.turns, 'turno', 'turnos')}.`, x.event ? 'suceso' : 'estacion', x.event?.id ?? x.station, x.event ? 'turn' : 'waiting')
    }
    if (v.objective > r.people) warn('objetivo-tiempo', `${v.prefix || 'Parece imposible: '}aun sin agua ni esperas, en ${plural(v.turns, 'turno', 'turnos')} se podría salvar como mucho a ${r.people} y el objetivo es ${v.objective}.`, 'objetivo', undefined, 'objective')
  }
}

type Far = Record<TrainClass | 'relevo', (from: Id, to: Id) => number>

/** Turnos de viaje entre cada par de estaciones y por clase (Floyd–Warshall), con todas las vías libres.
 *  «relevo» toma en cada tramo el tren más rápido de la flota: es lo mejor que puede dar un viaje con transbordos. */
function distances(b: Board, usable: readonly TrackDef[], admits: (t: TrackDef, cls: TrainClass) => boolean): Far {
  const at = new Map(b.stations.map((x, i) => [x.id, i])), n = b.stations.length
  const table = (...classes: TrainClass[]) => {
    const d = Array.from({ length: n }, (_, i) => Array.from({ length: n }, (_, j) => (i === j ? 0 : Infinity)))
    for (const t of usable) for (const cls of classes) if (admits(t, cls)) {
      const i = at.get(t.a)!, j = at.get(t.b)!
      d[i]![j] = d[j]![i] = Math.min(d[i]![j]!, travelTime(t, cls))
    }
    for (let k = 0; k < n; k++) for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) if (d[i]![k]! + d[k]![j]! < d[i]![j]!) d[i]![j] = d[i]![k]! + d[k]![j]!
    return (from: Id, to: Id): number => d[at.get(from)!]![at.get(to)!]!
  }
  return { ligero: table('ligero'), metropolitano: table('metropolitano'), evacuacion: table('evacuacion'), relevo: table(...new Set(b.trains.map(d => d.cls))) }
}

interface Late { station: Id; n: number; event?: EventDef }

/** Cota optimista: cuánta gente se podría salvar sin agua, sin esperas y con los trenes siempre llenos. Ninguna partida la supera.
 *  Cada tren tarda en su primera entrega lo que cuesta recoger y volver; las siguientes, al menos la ida y vuelta más corta. */
function bestCase(b: Board, far: Far, turns: number, crowd: (id: Id) => number): { people: number; late: Late[] } {
  const home = (cls: TrainClass, from: Id): number => Math.min(...b.refuges.filter(r => canOpenDoors(r, cls)).map(r => far[cls](from, r.id)))
  const pickups = (cls: TrainClass) => b.stations.filter(x => !x.refuge && canOpenDoors(x, cls) && (x.transfer || crowd(x.id) > 0))
  let fleet = 0
  for (const d of b.trains) {
    const stops = pickups(d.cls), aboard = sum(d.onboard ?? []) > 0
    const first = Math.min(aboard ? Math.max(1, home(d.cls, d.at)) : Infinity, ...stops.map(p => Math.max(1, far[d.cls](d.at, p.id)) + home(d.cls, p.id)))
    const cycle = Math.min(...b.refuges.flatMap(r => stops.map(p => far[d.cls](r.id, p.id) + home(d.cls, p.id))))
    if (first <= turns) fleet += CLASSES[d.cls].capacity * (1 + (Number.isFinite(cycle) ? Math.floor((turns - first) / cycle) : 0))
  }
  // Con transbordos, el viaje al refugio puede acabarlo un tren más rápido que el que recoge.
  const relay = b.stations.some(x => x.transfer)
  const soonest = (station: Id, ready: number): number => Math.min(...b.trains.filter(d => canOpenDoors(b.station.get(station)!, d.cls)).map(d =>
    Math.max(ready, far[d.cls](d.at, station)) + (relay ? Math.min(...b.refuges.map(r => far.relevo(station, r.id))) : home(d.cls, station))))
  const late: Late[] = []
  let savable = b.trains.reduce((n, d) => n + sum(d.onboard ?? []), 0)
  const add = (station: Id, n: number, ready: number, event?: EventDef) => {
    if (!n) return
    if (soonest(station, ready) <= turns) savable += n
    else late.push(compact({ station, n, event }))
  }
  for (const x of b.stations) if (!x.refuge) add(x.id, sum(x.waiting), 1)
  for (const e of b.events) if (e.type === 'personas' && e.turn <= turns) add(e.station, e.n, e.turn + 1, e)
  const room = b.refuges.reduce((n, r) => n + (b.trains.some(d => canOpenDoors(r, d.cls) && far[d.cls](d.at, r.id) < Infinity) ? r.refuge!.capacity : 0), 0)
  return { people: Math.min(fleet, savable, room), late }
}
