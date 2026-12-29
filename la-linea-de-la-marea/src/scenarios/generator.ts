// Turno libre: escenarios a partir de una semilla, un tamaño y una dificultad.
//
// Cada candidato se construye en este orden: zonas sobre una rejilla, columna vertebral, ramales y circuito alternativo,
// agua, cotas, gente, flota y sucesos. Las cotas se eligen mirando cómo sube el agua en ese mapa, no al revés, para que
// los cortes caigan en turnos que dejen decidir. Después se juega con el motor de verdad y de ahí sale el objetivo.
//
// Misma versión, semilla, tamaño y dificultad dan siempre el mismo escenario. Los límites se cuentan en candidatos y
// partidas simuladas, nunca en milisegundos: así el resultado no depende de la máquina.
import {
  CLASSES, Rng, applyOrders, canOpenDoors, classAllowed, cloneState, compile, count, hashSeed, initialPeople, initialState, must,
  otherEnd, rescued, resolveTurn, secondaryStatus, stationFlooded, trackBlock, trackStall, travelTime, validateOrders,
  type Board, type EventDef, type FeederDef, type GameState, type GateDef, type GroupDef, type Id, type Leg, type Order, type PumpDef, type Scenario,
  type SecondaryDef, type SectorDef, type SourceDef, type StationDef, type TrackDef, type TrainClass, type TrainDef, type WaterLinkDef, type ZoneDef,
} from '../engine/index.ts'
import { runPolicy } from '../sim/policies.ts'
import { PLAN, planProblems } from './geometry.ts'

/** Cambia siempre que una semilla pueda dar otro mapa. Va en la cadena para compartir. */
export const GENERATOR_VERSION = 1

export type FreeSize = 'pequeno' | 'mediano' | 'grande'
export type FreeDifficulty = 'tranquila' | 'dura' | 'temible'
export interface FreeConfig { seed: string; size: FreeSize; difficulty: FreeDifficulty }

export interface Generated {
  scenario: Scenario
  /** Candidatos construidos hasta dar con este. */
  attempts: number
  /** Se agotaron los intentos y es el mapa de respaldo. */
  fallback: boolean
  /** Por qué se descartó cada candidato anterior. */
  rejected: string[]
  /** Partida con la que se comprobó que el mapa se puede ganar. */
  reference: { orders: Order[][]; people: number }
}

// ── Semillas y cadena para compartir ────────────────────────────────────────

export const FREE_SIZES: Record<FreeSize, { name: string; text: string }> = {
  pequeno: { name: 'Pequeño', text: 'De 7 a 8 estaciones y dos trenes.' },
  mediano: { name: 'Mediano', text: 'De 9 a 11 estaciones y dos o tres trenes.' },
  grande: { name: 'Grande', text: 'De 12 a 15 estaciones y tres o cuatro trenes.' },
}
export const FREE_DIFFICULTIES: Record<FreeDifficulty, { name: string; text: string }> = {
  tranquila: { name: 'Tranquila', text: 'Previsión a cuatro turnos, agua más lenta y objetivo con margen.' },
  dura: { name: 'Dura', text: 'Previsión a tres turnos. El objetivo pide usar bien las compuertas.' },
  temible: { name: 'Temible', text: 'Previsión a dos turnos, avisos que pueden no confirmarse y poco margen de error.' },
}

export const MAX_SEED = 40
/** Semilla tal y como se guarda: sin espacios sobrantes y con un largo máximo. */
export const cleanSeed = (text: string): string => [...text.normalize('NFC').replace(/\s+/g, ' ').trim()].slice(0, MAX_SEED).join('').trim()
/** Mayúsculas y minúsculas dan el mismo mapa: una semilla se dicta y se vuelve a escribir a mano. */
const seedKey = (config: FreeConfig): string => `libre/${GENERATOR_VERSION}/${config.size}/${config.difficulty}/${cleanSeed(config.seed).toLowerCase()}`

const SIZE_CODE: Record<FreeSize, string> = { pequeno: 'P', mediano: 'M', grande: 'G' }
const DIFFICULTY_CODE: Record<FreeDifficulty, string> = { tranquila: 'T', dura: 'D', temible: 'X' }
const keyOf = <K extends string>(map: Record<K, string>, code: string): K | undefined => (Object.keys(map) as K[]).find(k => map[k] === code)

/** Letras y cifras quedan legibles, el espacio pasa a punto y lo demás va como ~ y cuatro cifras hexadecimales. */
const encodeSeed = (seed: string): string => {
  let out = ''
  for (let i = 0; i < seed.length; i++) {
    const c = seed[i]!
    out += /[A-Za-z0-9_-]/.test(c) ? c : c === ' ' ? '.' : `~${c.charCodeAt(0).toString(16).padStart(4, '0')}`
  }
  return out
}

/** Cadena corta con todo lo necesario para repetir el mapa, por ejemplo «MAREA1-M-D-faro.viejo». */
export const configCode = (config: FreeConfig): string =>
  `MAREA${GENERATOR_VERSION}-${SIZE_CODE[config.size]}-${DIFFICULTY_CODE[config.difficulty]}-${encodeSeed(cleanSeed(config.seed))}`

export type ParsedCode = { ok: true; config: FreeConfig } | { ok: false; error: string }
export function parseConfigCode(text: string): ParsedCode {
  const fail = (error: string): ParsedCode => ({ ok: false, error })
  const m = /^MAREA(\d{1,6})-([A-Z])-([A-Z])-(.*)$/i.exec(text.trim())
  if (!m) return fail('Eso no es un código de Turno libre. Tienen esta forma: MAREA1-M-D-faro.')
  const version = Number(m[1])
  if (version !== GENERATOR_VERSION) return fail(
    `El código es de la versión ${version} del generador y este juego usa la ${GENERATOR_VERSION}: la misma semilla daría otro mapa.`)
  const size = keyOf(SIZE_CODE, m[2]!.toUpperCase()), difficulty = keyOf(DIFFICULTY_CODE, m[3]!.toUpperCase()), raw = m[4]!
  if (!size) return fail(`El tamaño «${m[2]}» no existe. Puede ser P, M o G.`)
  if (!difficulty) return fail(`La dificultad «${m[3]}» no existe. Puede ser T, D o X.`)
  if (!/^(?:[A-Za-z0-9_.-]|~[0-9a-f]{4})+$/i.test(raw)) return fail(raw ? 'La semilla del código está incompleta o tiene caracteres que no valen.' : 'Al código le falta la semilla.')
  const seed = raw.replace(/~([0-9a-f]{4})|\./gi, (all, hex: string | undefined) => (hex ? String.fromCharCode(parseInt(hex, 16)) : all === '.' ? ' ' : all))
  if (cleanSeed(seed) !== seed || !seed) return fail('La semilla del código no es válida.')
  return { ok: true, config: { seed, size, difficulty } }
}

/** Semilla del reto de una fecha. La fecha la elige quien juega; aquí no se consulta el reloj. */
export function dailySeed(date: { year: number; month: number; day: number }): string {
  const { year, month, day } = date
  const leap = (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0
  const days = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][month - 1]
  if (![year, month, day].every(Number.isInteger) || year < 1 || year > 9999 || days === undefined || day < 1 || day > days)
    throw new Error(`La fecha ${day}/${month}/${year} no existe.`)
  const pad = (n: number, w: number) => String(n).padStart(w, '0')
  return `reto ${pad(year, 4)}-${pad(month, 2)}-${pad(day, 2)}`
}

// ── Nombres ─────────────────────────────────────────────────────────────────

const NAMES = {
  city: ['Puerto Albor', 'Villa Espuma', 'Cala Dorada', 'Ría Serena', 'Punta Candil', 'Bahía Zarza', 'Marisma Alta', 'Puerto Ceniza', 'Ensenada Azul',
    'Puerto Garúa', 'Ría de Almez', 'Cabo Lucero', 'Santa Brisa', 'Puerto Cántaro', 'Ribalta', 'Costa Tilo', 'Villa Garza', 'Puerto Níspero',
    'Boca Clara', 'Isla Retama', 'Puerto Sauce', 'Cala Ventura', 'Punta Jara', 'Vega del Mar', 'Puerto Ámbar', 'Ría Moral', 'Cabo Alheña', 'Villa Noray'],
  coastZone: ['La Escollera', 'Los Rederos', 'Playa Honda', 'Las Marismas', 'El Rompeolas', 'Arenal Bajo', 'Los Esteros', 'La Bocana', 'Caño Chico',
    'El Fondeadero', 'La Restinga', 'Puerto Viejo', 'Las Salitreras', 'El Espigón'],
  centreZone: ['El Ensanche', 'Los Tejares', 'El Arrabal', 'Huerta Nueva', 'Relojeros', 'Las Acequias', 'La Vega', 'Los Telares', 'El Llano',
    'La Sedería', 'Las Hilaturas', 'El Mercado Viejo', 'Los Almacenes'],
  highZone: ['La Loma', 'Cerro del Viento', 'Las Eras', 'Alto del Molino', 'La Atalaya', 'Los Pinares', 'Cuesta Blanca', 'El Altozano'],
  sea: ['Mar abierto', 'La bocana', 'Canal de entrada', 'Rebalse del dique', 'Ensenada sur', 'Paso del faro'],
  river: ['Río Almez', 'Río Tordo', 'Arroyo Hondo', 'Río Cárdeno', 'Colector viejo', 'Arroyo de la Seda'],
  coast: ['Faro Chico', 'Lonja Vieja', 'Varadero', 'Calafates', 'Dique Sur', 'Playa Larga', 'Boya Roja', 'Cofradía', 'Carpinteros', 'Embarcadero',
    'Las Nasas', 'Bajamar', 'Conchas', 'Caracola', 'Puerto Chico', 'Tinglados', 'Ancla Vieja', 'Gabarras', 'Santelmo', 'Pescadores', 'Cala Mora',
    'Almadraba', 'Las Drizas', 'Paseo Marítimo', 'Remeros', 'La Quilla', 'Sardinal', 'Farolas', 'Cordeleros', 'Muelle Nuevo', 'Arrecife', 'Sirena'],
  centre: ['Reloj', 'Soportales', 'Plaza del Olmo', 'Teatro', 'Correos', 'Alameda', 'Tranvías', 'Imprenta', 'Biblioteca', 'Dos Fuentes', 'Hilanderas',
    'Puerta Nueva', 'Jardines', 'Molinillo', 'Cuatro Calles', 'Academia', 'Campanas', 'Botica', 'Los Tilos', 'Plaza Baja', 'Ateneo', 'La Noria',
    'Ronda', 'Panaderos', 'Cisterna', 'Gran Vía Baja', 'Alfareros', 'Estafeta', 'Conservatorio', 'Puente Chico', 'Naranjos', 'Costureras', 'Lavadero', 'Pasaje Mayor'],
  refuge: ['Refugio del Cerro', 'Colegio Mirador', 'Hospital Alto', 'Observatorio', 'Pabellón Alto', 'Polideportivo', 'Seminario', 'Depósito Alto',
    'Refugio del Pinar', 'Monasterio', 'Escuela del Viento', 'Cuartel Alto', 'Ermita Alta', 'Invernadero', 'Sanatorio', 'Casa del Guarda', 'Palacio de Ferias', 'Instituto Norte'],
  train: ['Garza', 'Lubina', 'Cormorán', 'Chorlito', 'Nutria', 'Petrel', 'Frailecillo', 'Caballa', 'Jurel', 'Charrán', 'Zarapito', 'Marsopa', 'Dorada',
    'Bonito', 'Andarríos', 'Pardela', 'Besugo', 'Ostrero', 'Delfín', 'Anguila', 'Avoceta', 'Salmonete', 'Archibebe', 'Mero'],
}
const PRIORITY_LABELS = ['pacientes de la clínica', 'niños de la escuela', 'residentes mayores', 'personas en silla de ruedas']

const slug = (text: string): Id => text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')

/** Reparte nombres sin repetir dentro de un mapa. */
class Namer {
  private bags = new Map<keyof typeof NAMES, string[]>()
  private used = new Set<Id>()
  constructor(private rng: Rng) {}
  take(kind: keyof typeof NAMES): { id: Id; name: string } {
    if (!this.bags.has(kind)) this.bags.set(kind, this.rng.shuffle(NAMES[kind]))
    for (;;) {
      const name = this.bags.get(kind)!.pop()
      if (name === undefined) throw new Error(`Se han agotado los nombres de «${kind}»`)
      const id = slug(name)
      if (!this.used.has(id)) { this.used.add(id); return { id, name } }
    }
  }
}

// ── Trazado: zonas, estaciones y vías ───────────────────────────────────────

type Role = 'costa' | 'centro' | 'alta'
type Side = 'sur' | 'norte' | 'este' | 'oeste'
type Shape = 'simple' | 'lateral' | 'serie' | 'costas' | 'doble'
interface Cell { a: number; d: number }
interface Site extends Cell { id: Id; name: string; x: number; y: number; zone: number; role: Role }
interface Edge { a: number; b: number; use: 'vecina' | 'compuerta' | 'paso' | 'rampa' | 'puente' | 'alta'; zone: number }
interface Zone { id: Id; name: string; role: Role }
/** Unión entre dos zonas por la que pasan el agua y una vía. */
interface Join { from: number; to: number; gate: boolean; edge: number }
interface Plan { side: Side; shape: Shape; zones: Zone[]; sites: Site[]; edges: Edge[]; joins: Join[]; unit: number }

/** Se lanza al descartar un candidato. El mensaje acaba en `rejected`. */
class Discard extends Error {}

const GRIDS: Record<FreeSize, { sides: Side[]; a: number; d: number }[]> = {
  pequeno: [{ sides: ['sur', 'norte'], a: 4, d: 3 }, { sides: ['este', 'oeste'], a: 3, d: 4 }],
  mediano: [{ sides: ['sur', 'norte'], a: 5, d: 3 }, { sides: ['sur', 'norte', 'este', 'oeste'], a: 4, d: 4 }, { sides: ['este', 'oeste'], a: 3, d: 5 }],
  grande: [{ sides: ['sur', 'norte'], a: 5, d: 4 }, { sides: ['este', 'oeste'], a: 4, d: 5 }],
}
/** «Serie» no va en los grandes: la costa queda tan lejos de los refugios que no da tiempo ni a salvar a la mitad. */
const SHAPES: Record<FreeSize, Shape[]> = {
  pequeno: ['simple', 'lateral', 'lateral'],
  mediano: ['lateral', 'serie', 'costas', 'costas'],
  grande: ['lateral', 'costas', 'costas', 'doble', 'doble'],
}
const MARGIN = { x: 95, y: 80 }
/** Separación mínima entre estaciones. Algo más que la que exige el plano, para que quepan los rótulos. */
const GAP = 120

function placeCell(rng: Rng, side: Side, size: Cell, c: Cell, shift: number): { x: number; y: number } {
  const across = side === 'sur' || side === 'norte'
  const w = PLAN.width - 2 * MARGIN.x, h = PLAN.height - 2 * MARGIN.y
  const stepA = (across ? w : h) / (size.a - 1), stepD = (across ? h : w) / (size.d - 1)
  const a = c.a * stepA + (shift + rng.int(-10, 10) / 100) * stepA
  const d = c.d * stepD + (rng.int(-9, 9) / 100) * stepD
  const far = across ? h : w
  const depth = side === 'sur' || side === 'este' ? far - d : d
  const snap = (v: number, max: number) => Math.round(Math.max(60, Math.min(max - 60, v)) / 10) * 10
  return across ? { x: snap(MARGIN.x + a, PLAN.width), y: snap(MARGIN.y + depth, PLAN.height) } : { x: snap(MARGIN.x + depth, PLAN.width), y: snap(MARGIN.y + a, PLAN.height) }
}

/** Escoge `n` celdas que se tocan entre sí: así cada zona sale como una mancha y no como islas sueltas. */
function growPatch(rng: Rng, region: Cell[], n: number): Cell[] {
  if (region.length < n) throw new Discard('no caben las estaciones de una zona')
  const out = [rng.pick(region)]
  while (out.length < n) {
    const near = region.filter(c => !out.includes(c) && out.some(o => Math.abs(o.a - c.a) <= 1 && Math.abs(o.d - c.d) <= 1))
    if (!near.length) throw new Discard('una zona queda partida en dos')
    out.push(rng.pick(near))
  }
  return out.sort((p, q) => p.d - q.d || p.a - q.a)
}

function drawPlan(rng: Rng, namer: Namer, config: FreeConfig): Plan {
  const grid = rng.pick(GRIDS[config.size]), side = rng.pick(grid.sides), size: Cell = { a: grid.a, d: grid.d }
  let shape = rng.pick(SHAPES[config.size])
  if (shape === 'serie' && size.d < 4) shape = 'lateral'
  if (shape === 'costas' && size.a < 4) shape = 'serie'

  // Cuántas estaciones tiene cada franja.
  const total = config.size === 'pequeno' ? rng.int(7, 8) : config.size === 'mediano' ? rng.int(9, 11) : rng.int(12, 15)
  const high = config.size === 'pequeno' ? 2 : config.size === 'mediano' ? (total >= 10 && rng.chance(60) ? 3 : 2) : 3
  const coastRows = size.d === 5 ? 2 : 1
  const coastMax = Math.min(coastRows * size.a, total - high - 3)
  const twoCoasts = shape === 'costas' || shape === 'doble'
  const coast = Math.max(twoCoasts ? 4 : 2, Math.min(coastMax, Math.round((total - high) * rng.int(40, 50) / 100)))
  const centre = total - high - coast

  const cells = (from: number, to: number): Cell[] => {
    const out: Cell[] = []
    for (let d = from; d < to; d++) for (let a = 0; a < size.a; a++) out.push({ a, d })
    return out
  }
  const cut = size.a % 2 ? (size.a - 1) / 2 + rng.int(0, 1) : size.a / 2
  const zones: Zone[] = [], patches: Cell[][] = []
  const addZone = (role: Role, region: Cell[], n: number) => {
    zones.push({ ...namer.take(role === 'costa' ? 'coastZone' : role === 'centro' ? 'centreZone' : 'highZone'), role })
    patches.push(growPatch(rng, region, n))
  }
  const seaside = cells(0, coastRows), inland = cells(coastRows, size.d - 1)
  if (twoCoasts) {
    const first = Math.floor(coast / 2)
    const left = seaside.filter(c => c.a < cut), right = seaside.filter(c => c.a >= cut)
    const n = left.length <= right.length ? first : coast - first
    addZone('costa', left, Math.min(n, left.length))
    addZone('costa', right, coast - Math.min(n, left.length))
  } else addZone('costa', seaside, coast)
  if (shape === 'simple' || shape === 'costas') addZone('centro', inland, centre)
  else if (shape === 'serie') {
    const low = Math.max(1, Math.min(size.a, Math.floor(centre / 2)))
    addZone('centro', inland.filter(c => c.d === coastRows), low)
    addZone('centro', inland.filter(c => c.d > coastRows), centre - low)
  } else {
    const other = shape === 'doble' ? Math.floor(centre / 2) : Math.max(1, Math.floor(centre / 3)), flip = rng.chance(50)
    const left = inland.filter(c => c.a < cut), right = inland.filter(c => c.a >= cut)
    if (shape === 'doble') { addZone('centro', left, Math.min(other, left.length)); addZone('centro', right, centre - Math.min(other, left.length)) }
    else { addZone('centro', flip ? left : right, centre - other); addZone('centro', flip ? right : left, other) }
  }
  // Los refugios se reparten por la franja alta; sus vías los unirán.
  zones.push({ ...namer.take('highZone'), role: 'alta' })
  patches.push(rng.shuffle(cells(size.d - 1, size.d)).slice(0, high).sort((p, q) => p.a - q.a))

  const shifts = Array.from({ length: size.d }, () => rng.int(-14, 14) / 100)
  const sites: Site[] = patches.flatMap((patch, zone) => patch.map(c => {
    const role = zones[zone]!.role
    return { ...c, ...placeCell(rng, side, size, c, shifts[c.d]!), ...namer.take(role === 'costa' ? 'coast' : role === 'centro' ? 'centre' : 'refuge'), zone, role }
  }))
  for (let i = 0; i < sites.length; i++) for (let j = i + 1; j < sites.length; j++) if (span(sites[i]!, sites[j]!) < GAP * GAP) throw new Discard('dos estaciones quedan demasiado juntas')
  const across = side === 'sur' || side === 'norte'
  const unit = ((PLAN.width - 2 * MARGIN.x) / ((across ? size.a : size.d) - 1) + (PLAN.height - 2 * MARGIN.y) / ((across ? size.d : size.a) - 1)) / 2
  const plan: Plan = { side, shape, zones, sites, edges: [], joins: [], unit }
  layTracks(rng, plan, config)
  return plan
}

/** Distancia al cuadrado. Con coordenadas enteras se compara sin errores de redondeo. */
const span = (p: { x: number; y: number }, q: { x: number; y: number }): number => (p.x - q.x) ** 2 + (p.y - q.y) ** 2

const stationShell = (s: Site): StationDef =>
  ({ id: s.id, name: s.name, x: s.x, y: s.y, zone: '', cota: 1, platform: 1, long: true, berths: 1, waiting: [] })
const trackShell = (p: Plan, e: Edge, i: number): TrackDef =>
  ({ id: `via-${i + 1}`, a: p.sites[e.a]!.id, b: p.sites[e.b]!.id, time: 1, kind: 'llana', double: false, zone: '', cota: 1, sector: '' })

function layTracks(rng: Rng, plan: Plan, config: FreeConfig): void {
  const { sites, edges, zones } = plan
  const shells = sites.map(stationShell)
  const degree = (i: number) => edges.filter(e => e.a === i || e.b === i).length
  const linked = (i: number, j: number) => edges.some(e => (e.a === i && e.b === j) || (e.a === j && e.b === i))
  const reach = (plan.unit * 2.05) ** 2
  const fits = (a: number, b: number): boolean => {
    if (a === b || linked(a, b) || span(sites[a]!, sites[b]!) > reach || degree(a) >= 4 || degree(b) >= 4) return false
    const tracks = [...edges, { a, b, use: 'vecina', zone: 0 } as Edge].map((e, i) => trackShell(plan, e, i))
    return planProblems({ stations: shells, tracks }).length === 0
  }
  const pairs = (as: number[], bs: number[]): [number, number][] => {
    const out: [number, number][] = []
    for (const a of as) for (const b of bs) if (as !== bs || a < b) out.push([a, b])
    return out.sort((p, q) => span(sites[p[0]]!, sites[p[1]]!) - span(sites[q[0]]!, sites[q[1]]!) || p[0] - q[0] || p[1] - q[1])
  }
  const of = (zone: number): number[] => sites.flatMap((s, i) => (s.zone === zone ? [i] : []))
  const add = (a: number, b: number, use: Edge['use'], zone: number): number => edges.push({ a, b, use, zone }) - 1
  const connect = (as: number[], bs: number[], use: Edge['use'], zone: number, among: number, why: string): number => {
    const options = pairs(as, bs).filter(([a, b]) => fits(a, b)).slice(0, among)
    if (!options.length) throw new Discard(why)
    const [a, b] = rng.pick(options)
    return add(a, b, use, zone)
  }

  // Columna vertebral: cada zona por dentro y luego las uniones entre zonas, de la costa hacia arriba.
  const highZone = zones.length - 1
  for (let z = 0; z < highZone; z++) {
    const all = of(z), inside = [all[0]!]
    while (inside.length < all.length) {
      const next = pairs(inside, all.filter(i => !inside.includes(i))).find(([a, b]) => fits(a, b))
      if (!next) throw new Discard('una zona no se puede unir por dentro sin cruzar vías')
      add(next[0], next[1], 'vecina', z)
      inside.push(next[1])
    }
  }
  const coasts = zones.flatMap((z, i) => (z.role === 'costa' ? [i] : [])), centres = zones.flatMap((z, i) => (z.role === 'centro' ? [i] : []))
  const join = (from: number, to: number, gate: boolean) =>
    plan.joins.push({ from, to, gate, edge: connect(of(from), of(to), gate ? 'compuerta' : 'paso', from, gate ? 2 : 1, 'dos zonas vecinas no se pueden unir') })
  coasts.forEach((c, k) => join(c, plan.shape === 'doble' ? centres[k]! : centres[0]!, true))
  if (plan.shape === 'serie') join(centres[0]!, centres[1]!, true)
  else if (centres.length === 2) join(centres[0]!, centres[1]!, false)

  // Refugios. Al menos una rampa por zona del centro que llegue; el resto, por la línea alta.
  const refuges = of(highZone), inland = centres.flatMap(of)
  const pending = new Set(refuges)
  const first = connect(plan.shape === 'serie' ? of(centres[1]!) : inland, refuges, 'rampa', highZone, 2, 'ningún refugio queda al alcance del centro')
  pending.delete(edges[first]!.b)
  const climbers = () => new Set(edges.filter(e => e.use === 'rampa').map(e => e.a))
  while (pending.size) {
    const done = refuges.filter(r => !pending.has(r))
    // Las subidas a refugios sueltos salen de un pie que ya tenga otra: así la zona alta queda de una pieza.
    const chain = pairs(done, [...pending]).find(([a, b]) => fits(a, b)), ramp = pairs([...climbers()], [...pending]).find(([a, b]) => fits(a, b))
    const pick = chain && (!ramp || rng.chance(50)) ? { pair: chain, use: 'alta' as const } : ramp ? { pair: ramp, use: 'rampa' as const } : null
    if (!pick) throw new Discard('un refugio queda sin acceso')
    add(pick.pair[0], pick.pair[1], pick.use, highZone)
    pending.delete(pick.pair[1])
  }
  // Circuito alternativo: otra subida desde una estación del centro que aún no la tenga.
  if (climbers().size < 2 || (config.size === 'grande' && climbers().size < 3)) {
    const more = pairs(inland.filter(i => !climbers().has(i)), refuges).filter(([a, b]) => fits(a, b))
    if (more.length) add(more[0]![0], more[0]![1], 'rampa', highZone)
    if (climbers().size < 2 && refuges.reduce((n, r) => n + edges.filter(e => e.use === 'rampa' && e.b === r).length, 0) < 2) throw new Discard('solo hay una subida a los refugios')
  }
  // Puente: segunda salida de la costa, con los cruces contados. No deja pasar agua.
  const bridges = config.size === 'grande' ? (rng.chance(75) ? 1 : 0) + (rng.chance(25) ? 1 : 0) : rng.chance(config.size === 'mediano' ? 65 : 50) ? 1 : 0
  for (const c of rng.shuffle(coasts).slice(0, bridges)) {
    const doors = new Set(plan.joins.flatMap(j => [edges[j.edge]!.a, edges[j.edge]!.b]))
    const options = pairs(of(c), inland).filter(([a, b]) => !(doors.has(a) && doors.has(b)) && fits(a, b))
    const wide = options.filter(([a]) => !doors.has(a))
    if (options.length) { const [a, b] = (wide.length ? wide : options)[0]!; add(a, b, 'puente', c) }
  }
  // Atajos dentro de una zona, donde quepan.
  for (let k = config.size === 'grande' ? 2 : config.size === 'mediano' ? 1 : rng.int(0, 1); k > 0; k--) {
    const options = zones.flatMap((_, z) => (z === highZone ? [] : pairs(of(z), of(z)).slice())).filter(([a, b]) => a < b && fits(a, b))
    if (options.length) { const [a, b] = rng.pick(options.slice(0, 3)); add(a, b, 'vecina', sites[a]!.zone) }
  }
}

// ── Agua, cotas, gente, flota y sucesos ─────────────────────────────────────

/** Ajustes que se aplican a un candidato que falla por poco, sin volver a sortear nada. */
interface Tuning { coast: number; centre: number; crowd: number }
const UNTUNED: Tuning = { coast: 0, centre: 0, crowd: 1 }

/** Turno en el que conviene que se corte cada cosa, como fracción de la misión. Las cotas salen de aquí. */
const DUE_SHIFT: Record<FreeDifficulty, number> = { tranquila: 0.08, dura: 0, temible: -0.05 }
const TURNS: Record<FreeSize, [number, number]> = { pequeno: [11, 13], mediano: [13, 15], grande: [16, 18] }
/** Topes de población. */
const PEOPLE: Record<FreeSize, [number, number]> = { pequeno: [110, 220], mediano: [160, 330], grande: [240, 480] }

interface Draft {
  config: FreeConfig
  plan: Plan
  base: Scenario
  /** Turno deseado de corte por estación y por vía. */
  due: Record<Id, number>
}

function draftScenario(rng: Rng, config: FreeConfig, id: Id): Draft {
  const namer = new Namer(rng), { size, difficulty } = config
  const plan = drawPlan(rng, namer, config)
  const { sites, edges, joins, zones } = plan
  const T = rng.int(...TURNS[size]), at = (from: number, to: number) => Math.round((T * rng.int(from, to)) / 100)
  const calm = difficulty === 'tranquila', wild = difficulty === 'temible'
  const coasts = zones.flatMap((z, i) => (z.role === 'costa' ? [i] : [])), centres = zones.flatMap((z, i) => (z.role === 'centro' ? [i] : []))
  const zoneDefs: ZoneDef[] = zones.map(z => ({ id: z.id, name: z.name, level: z.role === 'costa' ? rng.int(1, 2) : 0, exposure: z.role === 'costa' ? 1 : 0 }))

  // Vías. El tiempo sale del largo dibujado, para que el plano no engañe.
  const time = (e: Edge): number => { const r = Math.sqrt(span(sites[e.a]!, sites[e.b]!)) / plan.unit; return r < 1.28 ? 1 : r < 1.95 ? 2 : 3 }
  const degree = (i: number) => edges.filter(e => e.a === i || e.b === i).length
  const kinds = { vecina: 'llana', paso: 'llana', compuerta: 'tunel', rampa: 'rampa', puente: 'puente', alta: 'llana' } as const
  const tracks: TrackDef[] = edges.map((e, i) => {
    const role = zones[e.zone]!.role
    const t: TrackDef = {
      id: `via-${String(i + 1).padStart(2, '0')}`, a: sites[e.a]!.id, b: sites[e.b]!.id, time: time(e), kind: kinds[e.use],
      double: role === 'centro' && e.use !== 'rampa' ? rng.chance(size === 'grande' ? 60 : 45) : e.use === 'alta' && rng.chance(40),
      zone: zones[e.zone]!.id, cota: 1, sector: role === 'costa' ? 'costa' : 'ciudad',
    }
    if (e.use === 'puente') t.crossings = rng.int(calm ? 4 : 3, calm ? 6 : 5)
    return t
  })
  // Alguna cuesta arranca en terreno inundable: perderla es parte del problema. La zona alta debe seguir de una pieza.
  let low = size === 'grande' ? 2 : 1
  for (const i of rng.shuffle(edges.flatMap((e, k) => (e.use === 'rampa' ? [k] : [])))) {
    const t = tracks[i]!, alta = t.zone
    if (!low) break
    t.zone = zones[sites[edges[i]!.a]!.zone]!.id
    if (zoneIsWhole(sites.map(x => ({ id: x.id, zone: zones[x.zone]!.id })), tracks, alta)) low--; else t.zone = alta
  }

  // Pasos de agua, compuertas y fuentes.
  const links: WaterLinkDef[] = joins.map((j, k) => ({
    id: `paso-${k + 1}`, a: zones[j.from]!.id, b: zones[j.to]!.id,
    sill: zones[j.from]!.role === 'costa' ? rng.int(2, 3) : rng.int(1, 2), rate: zones[j.from]!.role === 'costa' && !calm ? 2 : rng.int(1, 2),
  }))
  const gates: GateDef[] = joins.flatMap((j, k) => (j.gate ? [{
    id: `compuerta-${k + 1}`, name: `Compuerta de ${sites[edges[j.edge]!.a]!.name}`, track: tracks[j.edge]!.id, link: `paso-${k + 1}`,
    delay: !calm && rng.chance(30) ? 1 as const : 0 as const, reversible: calm && rng.chance(30),
  }] : []))
  const sources: SourceDef[] = coasts.map((z, k) => ({ ...namer.take('sea'), zone: zones[z]!.id, flow: 1, every: k === 1 && rng.chance(40) ? 2 : 1 }))
  if (sources.length < 3 && size !== 'pequeno' && rng.chance(calm ? 0 : wild ? 55 : 30))
    sources.push({ ...namer.take('river'), zone: zones[centres.at(-1)!]!.id, flow: 1, every: rng.int(3, 4) })

  const events: EventDef[] = []
  const notice = calm ? 4 : wild ? 2 : 3
  sources.forEach((s, k) => {
    if (k < coasts.length && (k === 0 || rng.chance(70))) events.push({ id: `pleamar-${k + 1}`, type: 'caudal', source: s.id, flow: 2, turn: at(calm ? 38 : 26, calm ? 50 : 42), notice })
  })
  if (!calm && rng.chance(size === 'pequeno' ? 40 : 60)) events.push({ id: 'oleada', type: 'oleada', amount: 1, turn: at(40, 70), notice, ...(wild ? { chance: 10 * rng.int(4, 7) } : {}) })

  // Flota.
  const trainCount = size === 'pequeno' ? 2 : size === 'mediano' ? rng.int(2, 3) : rng.int(3, 4)
  const heavy = trainCount >= 3 && !(calm && size === 'mediano') && rng.chance(size === 'grande' ? 60 : 40)
  const classes: TrainClass[] = trainCount === 2 ? ['metropolitano', rng.chance(65) ? 'ligero' : 'metropolitano']
    : trainCount === 3 ? ['metropolitano', 'ligero', heavy ? 'evacuacion' : 'metropolitano'] : ['metropolitano', 'ligero', heavy ? 'evacuacion' : 'metropolitano', 'metropolitano']
  const inland = sites.flatMap((s, i) => (s.role === 'centro' ? [i] : [])), seaside = sites.flatMap((s, i) => (s.role === 'costa' ? [i] : []))
  const byDegree = [...inland].sort((p, q) => degree(q) - degree(p) || p - q)
  const hub = byDegree[0]!
  const start: number[] = [hub, rng.pick(seaside), sites.findIndex(s => s.role === 'alta'), byDegree.find(i => i !== hub) ?? rng.pick(seaside)]
  if (classes[2] === 'metropolitano' && inland.length > 1) { const other = start[2]!; start[2] = start[3]!; start[3] = other }
  const order = rng.shuffle(classes.map((_, i) => i + 1))
  const trains: TrainDef[] = classes.map((cls, i) => ({ ...namer.take('train'), cls, at: sites[start[i]!]!.id, priority: order[i]! }))
  for (const t of tracks) if (t.kind === 'puente' && classes.includes('ligero') && rng.chance(40)) t.classes = ['ligero']

  // Gente: la costa pesa más y su extremo, más todavía.
  const seats = classes.reduce((n, c) => n + CLASSES[c].capacity, 0)
  const hops = gateHops(plan), away = turnsToRefuge(plan, tracks), lower = [...inland, ...seaside]
  const trip = lower.reduce((n, i) => n + away[i]!, 0) / lower.length
  const wanted = Math.max(PEOPLE[size][0], Math.min(PEOPLE[size][1], Math.round((seats * T * rng.int(size === 'grande' ? 78 : 92, size === 'grande' ? 98 : 115)) / (100 * (1.6 * trip + 1.2)))))
  const weights = sites.map((s, i) => (s.role === 'alta' ? 0 : s.role === 'costa' ? rng.int(100, 150) + 40 * Math.min(2, hops[i]!) : rng.int(60, 120)))
  const sum = weights.reduce((n, w) => n + w, 0)
  const crowd = weights.map(w => Math.max(w ? 8 : 0, Math.min(90, Math.round((wanted * w) / sum))))
  // Parte de la gente llega más tarde.
  const lateAt = rng.shuffle([...inland, ...seaside]).slice(0, size === 'pequeno' ? rng.int(0, 1) : size === 'mediano' ? rng.int(1, 2) : rng.int(2, 3))
  lateAt.forEach((i, k) => {
    const n = Math.round(crowd[i]! * rng.int(30, 50) / 100)
    if (n < 6) return
    crowd[i]! -= n
    events.push({ id: `llegada-${k + 1}`, type: 'personas', station: sites[i]!.id, n, turn: at(15, sites[i]!.role === 'costa' ? 32 : 50), notice })
  })
  const special = !calm && rng.chance(45) || rng.chance(20) ? rng.pick(seaside) : -1
  const groups = (i: number): GroupDef[] => {
    const n = crowd[i]!
    if (i !== special || n < 20) return n ? [{ n }] : []
    const p = rng.int(8, 14)
    return [{ n: n - p }, { n: p, kind: 'prioritario', label: rng.pick(PRIORITY_LABELS) }]
  }

  // Refugios con aforos distintos: el cercano no basta para todos.
  const refuges = sites.flatMap((s, i) => (s.role === 'alta' ? [i] : []))
  const people = crowd.reduce((n, x) => n + x, 0) + events.reduce((n, e) => n + (e.type === 'personas' ? e.n : 0), 0)
  const room = (people * rng.int(96, 114)) / 100, share = refuges.length === 2 ? rng.shuffle([42, 58]) : rng.shuffle([26, 34, 40])
  const longAt = new Set([hub, ...refuges, ...start.filter((_, i) => classes[i] === 'evacuacion')])
  if (heavy) {
    // El tren de evacuación necesita andén largo donde haya gente que justifique traerlo.
    const crowded = [...inland, ...seaside].sort((p, q) => crowd[q]! - crowd[p]! || p - q)
    crowded.slice(0, 2).forEach(i => longAt.add(i))
    for (const i of crowded.slice(2)) if (rng.chance(45)) longAt.add(i)
  }
  const stations: StationDef[] = sites.map((s, i) => {
    const waiting = groups(i), n = crowd[i]!
    const st: StationDef = {
      id: s.id, name: s.name, x: s.x, y: s.y, zone: zones[s.zone]!.id, cota: 1, platform: Math.ceil(Math.max(40, n * 1.4) / 10) * 10,
      long: !heavy || longAt.has(i), berths: s.role === 'alta' || degree(i) >= 3 || i === hub ? 2 : rng.int(1, 2), waiting,
    }
    if (s.role === 'alta') return { ...st, platform: 120, waiting: [], refuge: { capacity: Math.max(30, Math.round((room * share[refuges.indexOf(i)]!) / 500) * 5) } }
    return i === hub || (size === 'grande' && i === byDegree[1]) ? { ...st, platform: Math.max(90, st.platform), transfer: true } : st
  })

  // Suministro.
  const sectors: SectorDef[] = [{ id: 'ciudad', name: 'Sector Ciudad', powered: true }, { id: 'costa', name: 'Sector Costa', powered: true }]
  const feeders: FeederDef[] = []
  if (!calm && size !== 'pequeno' && rng.chance(45)) {
    const turn = at(30, 50)
    events.push({ id: 'corte', type: 'corte', sector: 'costa', turn, notice }, { id: 'restablece', type: 'restablece', sector: 'costa', turn: turn + rng.int(2, 3), notice: 9 })
    feeders.push({ id: 'cesion', name: 'Ciudad a Costa', from: 'ciudad', to: 'costa', duration: 3 })
  }
  // En Temible hay siempre al menos un suceso que puede no cumplirse.
  if (!calm && (rng.chance(wild ? 60 : 40) || (wild && !events.some(e => e.chance !== undefined)))) {
    const options = tracks.filter((_, i) => edges[i]!.use === 'vecina' || edges[i]!.use === 'rampa' || edges[i]!.use === 'paso')
    events.push({ id: 'obstaculo', type: 'obstaculo', track: rng.pick(options).id, turns: rng.int(1, 2), turn: at(20, 60), notice: 2, ...(wild ? { chance: 10 * rng.int(4, 7) } : {}) })
  }
  const pumps: PumpDef[] = []
  if (rng.chance(size === 'pequeno' ? 45 : 70)) {
    const z = centres[0]!, where = rng.pick(sites.filter(s => s.zone === z))
    pumps.push({ id: 'bomba', name: `Bomba de ${where.name}`, zone: zones[z]!.id, rate: rng.int(1, 2), duration: 3, uses: calm ? 2 : 1, sector: 'ciudad' })
  }

  // Turnos deseados de corte.
  const shift = DUE_SHIFT[difficulty], due: Record<Id, number> = {}
  const jitter = () => rng.int(-3, 3) / 100
  sites.forEach((s, i) => { due[s.id] = s.role === 'costa' ? 0.74 - 0.06 * Math.min(2, hops[i]!) + shift + jitter() : 0.61 + 0.05 * Math.min(3, hops[i]!) + shift + jitter() })
  tracks.forEach((t, i) => {
    const e = edges[i]!, low = Math.min(due[t.a]!, due[t.b]!)
    due[t.id] = e.use === 'compuerta' ? 0.76 + shift + jitter() : e.use === 'puente' ? 0.95 + shift : e.use === 'rampa' ? 0.6 + shift + jitter() * 2 : low - 0.03
  })

  const hour = rng.pick([22, 23, 0, 1, 2, 3, 4, 5]), minute = rng.int(1, 58)
  const base: Scenario = {
    schema: 1, id, name: '', tagline: '', briefing: '', clock: `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`,
    turns: T, interventions: 2, seed: id, objective: 1, secondary: [], horizon: calm ? 4 : wild ? 2 : 3,
    zones: zoneDefs, links, sources, stations, tracks, gates, pumps, sectors, feeders, trains, events, radio: [],
  }
  return { config, plan, base, due }
}

/** Vías que hay desde cada estación hasta la puerta de su zona más cercana al mar o a la compuerta. */
function gateHops(plan: Plan): number[] {
  const { sites, edges, joins } = plan
  const doors = new Set(joins.filter(j => j.gate).flatMap(j => [edges[j.edge]!.a, edges[j.edge]!.b]))
  const out: number[] = sites.map((_, i) => (doors.has(i) ? 0 : 9))
  for (let k = 0; k < sites.length; k++) for (const e of edges) {
    if (sites[e.a]!.zone !== sites[e.b]!.zone) continue
    out[e.a] = Math.min(out[e.a]!, out[e.b]! + 1)
    out[e.b] = Math.min(out[e.b]!, out[e.a]! + 1)
  }
  return out
}

/** Turnos desde cada estación hasta el refugio más cercano, sin agua ni esperas. */
function turnsToRefuge(plan: Plan, tracks: readonly TrackDef[]): number[] {
  const out: number[] = plan.sites.map(s => (s.role === 'alta' ? 0 : 99))
  for (let k = 0; k < plan.sites.length; k++) plan.edges.forEach((e, i) => {
    out[e.a] = Math.min(out[e.a]!, out[e.b]! + tracks[i]!.time)
    out[e.b] = Math.min(out[e.b]!, out[e.a]! + tracks[i]!.time)
  })
  return out
}

/** El mismo mapa con más o menos gente, andenes y aforo en proporción. */
function withCrowd(s: Scenario, factor: number): Scenario {
  const scale = (n: number) => Math.max(1, Math.round(n * factor)), five = (n: number) => Math.round((n * factor) / 5) * 5
  return {
    ...s,
    stations: s.stations.map(x => ({ ...x, platform: x.refuge ? x.platform : Math.ceil(scale(x.platform) / 10) * 10, waiting: x.waiting.map(g => ({ ...g, n: scale(g.n) })), ...(x.refuge ? { refuge: { capacity: five(x.refuge.capacity) } } : {}) })),
    events: s.events.map(e => (e.type === 'personas' ? { ...e, n: scale(e.n) } : e)),
  }
}

/** Pone las cotas mirando la subida real del agua con las compuertas abiertas. */
function settle(draft: Draft, tuning: Tuning): Scenario {
  const { base, plan, due } = draft, T = base.turns
  const roles = new Map(plan.zones.map(z => [z.id, z.role]))
  const s = tuning.crowd === 1 ? base : withCrowd(base, tuning.crowd)
  const dry = compile({ ...s, trains: [], stations: s.stations.map(x => ({ ...x, cota: 99 })), tracks: s.tracks.map(x => ({ ...x, cota: 99 })) })
  const series = [initialState(dry)]
  for (let st = series[0]!; st.phase === 'jugando';) {
    const r = resolveTurn(dry, st, [])
    if (!r.ok) throw new Discard('el agua no se puede simular')
    st = r.state
    series.push(st)
  }
  const cota = (zone: Id, id: Id): number => {
    const role = roles.get(zone)!
    if (role === 'alta') return 12
    let peak = 0
    const from = Math.max(3, Math.round(due[id]! * T) + (role === 'costa' ? tuning.coast : tuning.centre))
    for (let t = 0; t <= T; t++) {
      const n = series[t]?.levels[zone] ?? 0
      if (t >= from && n > peak) return n
      peak = Math.max(peak, n)
    }
    return peak + 1
  }
  return {
    ...s,
    stations: s.stations.map(x => ({ ...x, cota: cota(x.zone, x.id) })),
    tracks: s.tracks.map(x => ({ ...x, cota: cota(x.zone, x.id) })),
  }
}

// ── Partida de referencia ───────────────────────────────────────────────────
//
// Búsqueda en haz por destinos. El buscador general (src/sim/solver.ts) prueba tramo a tramo y con pocos estados se
// queda corto; aquí cada tren elige una estación y va por el camino que llega antes, con las compuertas fijadas de
// antemano. Como el agua no depende de los trenes, sus cortes se calculan una sola vez por plan de compuertas.
// Conoce todos los sucesos, también los que quien juega no ha oído aún.

/** Turno en el que se manda cerrar cada compuerta, o null para dejarla abierta. */
export type GatePlan = Record<Id, number | null>
export interface GuidedRun { plan: GatePlan; orders: Order[][]; state: GameState; people: number }

interface Path { arrive: number; via: TrackDef | null; from: Id }
type Paths = Map<Id, Path>
/** Lo que se sabe del mapa en cada turno con un plan de compuertas, sin contar trenes. */
interface Timeline {
  b: Board; plan: GatePlan; during: GameState[]; memo: Map<string, Paths>; limited: Id[]
  /** Por turno: si no se puede entrar en la vía, si un tren se queda parado dentro y si el andén está bajo el agua. */
  shut: Map<Id, boolean[]>; stall: Map<Id, boolean[]>; wet: Map<Id, boolean[]>
}

function closings(b: Board, s: GameState, plan: GatePlan): Order[] {
  const out: Order[] = []
  for (const g of b.gates) {
    const when = plan[g.id]
    if (when == null || s.turn + 1 < when || s.gates[g.id] !== 'abierta' || out.length >= b.scenario.interventions) continue
    const order: Order = { type: 'compuerta', gate: g.id, action: 'cerrar' }
    if (!validateOrders(b, s, [order]).length) out.push(order)
  }
  return out
}

function timeline(b: Board, plan: GatePlan): Timeline {
  const during: GameState[] = []
  for (let s = initialState(b); s.phase === 'jugando';) {
    const queue = closings(b, s, plan), now = cloneState(s)
    for (const g of b.gates) if (now.gates[g.id] === 'cerrando') now.gates[g.id] = 'cerrada'
    applyOrders(b, now, queue, () => {})
    during.push(now)
    const r = resolveTurn(b, s, queue)
    if (!r.ok) break
    s = r.state
  }
  const table = (ids: readonly { id: Id }[], test: (s: GameState, id: Id) => boolean) => new Map(ids.map(x => [x.id, during.map(s => test(s, x.id))]))
  return {
    b, plan, during, memo: new Map(), limited: b.tracks.filter(t => t.crossings !== undefined).map(t => t.id),
    shut: table(b.tracks, (s, id) => !!trackBlock(b, s, id)), stall: table(b.tracks, (s, id) => !!trackStall(b, s, id)), wet: table(b.stations, (s, id) => stationFlooded(b, s, id)),
  }
}

/** Primera llegada posible a cada estación saliendo después de `turn`. `spent` marca los puentes ya agotados. */
function pathsFrom(tl: Timeline, from: Id, turn: number, cls: TrainClass, spent: string): Paths {
  const key = `${from}|${turn}|${cls}|${spent}`, known = tl.memo.get(key)
  if (known) return known
  const { b, during: { length: last } } = tl
  const best: Paths = new Map([[from, { arrive: turn, via: null, from }]]), done = new Set<Id>()
  for (;;) {
    let here: Id | null = null
    for (const [id, p] of best) if (!done.has(id) && (here === null || p.arrive < best.get(here)!.arrive)) here = id
    if (here === null) break
    done.add(here)
    const at = best.get(here)!.arrive
    for (const t of b.at.get(here)!) {
      const to = otherEnd(t, here)
      if (done.has(to) || !classAllowed(t, cls) || spent.includes(t.id)) continue
      const d = travelTime(t, cls), shut = tl.shut.get(t.id)!, stall = tl.stall.get(t.id)!, known = best.get(to)?.arrive ?? Infinity
      for (let enter = at + 1; enter + d - 1 <= last && enter + d - 1 < known; enter++) {
        if (shut[enter - 1]) continue
        let clear = true
        for (let k = enter + 1; k < enter + d && clear; k++) clear = !stall[k - 1]
        if (clear) { best.set(to, { arrive: enter + d - 1, via: t, from: here }); break }
      }
    }
  }
  tl.memo.set(key, best)
  return best
}

function legsTo(paths: Paths, goal: Id): Leg[] {
  const legs: Leg[] = []
  for (let id = goal, p = paths.get(id)!; p.via; id = p.from, p = paths.get(id)!) legs.unshift({ track: p.via.id, to: id, mode: 'para' })
  return legs
}

const spentBridges = (tl: Timeline, s: GameState): string => tl.limited.filter(id => s.tracks[id]!.crossings === 0).join(',')
const opensAt = (tl: Timeline, station: Id, turn: number, cls: TrainClass): boolean =>
  canOpenDoors(tl.b.station.get(station)!, cls) && !tl.wet.get(station)![Math.max(0, Math.min(turn, tl.during.length) - 1)]

/** Primera llegada a un refugio con sitio. */
function homeward(tl: Timeline, s: GameState, paths: Paths, cls: TrainClass, room: Record<Id, number>): { refuge: Id; arrive: number } | null {
  let best: { refuge: Id; arrive: number } | null = null
  for (const r of tl.b.refuges) {
    const p = paths.get(r.id)
    if (!p || (room[r.id] ?? 0) <= 0 || !opensAt(tl, r.id, Math.max(p.arrive, s.turn + 1), cls)) continue
    if (!best || p.arrive < best.arrive) best = { refuge: r.id, arrive: p.arrive }
  }
  return best
}

const waitingAt = (b: Board, s: GameState, id: Id, turn: number): number =>
  count(s.waiting[id] ?? []) + b.events.reduce((n, e) => n + (e.type === 'personas' && e.station === id && e.turn > s.turn && e.turn < turn && (e.chance ?? 100) >= 100 ? e.n : 0), 0)
const freeRoom = (b: Board, s: GameState): Record<Id, number> => Object.fromEntries(b.refuges.map(r => [r.id, r.refuge!.capacity - count(s.sheltered[r.id]!)]))

/** Un tren decide si está en una estación sin ruta, con una que ya no se va a poder cumplir o tras dos turnos esperando
 *  a otro: dos trenes que se cierran el paso no salen nunca si nadie cambia de idea. */
function mustDecide(s: GameState, train: Id): boolean {
  const t = s.trains[train]!
  return t.place.kind === 'station' && (!t.route.length || t.hold?.reason === 'agua' || t.hold?.reason === 'compuerta' || t.hold?.reason === 'aguante'
    || (t.since !== null && s.turn - t.since >= 1))
}

function destinations(tl: Timeline, s: GameState, train: Id, limit: number): (Order | null)[] {
  const { b } = tl, t = s.trains[train]!, cls = must(b.train, train).cls
  const here = (t.place as { station: Id }).station, T = b.scenario.turns, spent = spentBridges(tl, s)
  const paths = pathsFrom(tl, here, s.turn, cls, spent), room = freeRoom(b, s)
  const aboard = count(t.onboard), seats = CLASSES[cls].capacity - aboard
  const list: { rate: number; order: Order | null }[] = []
  const go = (goal: Id, mode: 'para' | 'pasa' = 'para'): Order =>
    ({ type: 'ruta', train, here: 'para', legs: legsTo(paths, goal).map(l => (l.to === goal ? l : { ...l, mode })) })
  if (aboard) for (const r of b.refuges) {
    const p = paths.get(r.id)
    if (r.id === here || !p || p.arrive > T || room[r.id]! <= 0 || !opensAt(tl, r.id, p.arrive, cls)) continue
    list.push({ rate: (Math.min(aboard, room[r.id]!) * 12) / (p.arrive - s.turn + 1), order: go(r.id) })
  }
  if (seats > 0) for (const st of b.stations) {
    if (st.refuge) continue
    const p = paths.get(st.id)
    if (!p || p.arrive > T) continue
    const first = st.id === here ? s.turn + 1 : p.arrive
    const crowd = Math.min(seats, waitingAt(b, s, st.id, first + (st.id === here ? 1 : 0)))
    if (crowd <= 0 || !opensAt(tl, st.id, first, cls)) continue
    const back = homeward(tl, s, pathsFrom(tl, st.id, first, cls, spent), cls, room)
    if (!back || back.arrive > T) continue
    const rate = ((crowd + aboard * 0.6) * 10) / (back.arrive - s.turn)
    if (st.id === here) list.push({ rate, order: t.route.length ? { type: 'ruta', train, here: 'para', legs: [] } : null })
    else {
      list.push({ rate, order: go(st.id) })
      // Pasar de largo por el camino para llegar vacío a quien se queda antes sin salida.
      const legs = legsTo(paths, st.id)
      if (crowd > seats / 2 && legs.slice(0, -1).some(l => count(s.waiting[l.to] ?? []) > 0)) list.push({ rate: rate * 0.8, order: go(st.id, 'pasa') })
    }
  }
  list.sort((p, q) => q.rate - p.rate)
  const out = list.slice(0, limit).map(x => x.order)
  return out.length ? out : [null]
}

/** Valor de un estado a mitad de partida. Cada tren acaba lo que lleva entre manos y sigue encadenando el viaje que más
 *  gente salva por turno, sin contar esperas. Es optimista, pero ordena bien los estados y casi no cuesta. */
function promise(tl: Timeline, s: GameState): number {
  const { b } = tl, T = b.scenario.turns, spent = spentBridges(tl, s), room = freeRoom(b, s)
  let v = rescued(s) * 10
  const left: Record<Id, number> = {}
  for (const st of b.stations) if (!st.refuge) left[st.id] = waitingAt(b, s, st.id, T)
  interface Runner { cls: TrainClass; at: Id; turn: number; load: number; trips: number }
  const runners: Runner[] = []
  const pick = (r: Runner) => {
    const n = Math.min(CLASSES[r.cls].capacity - r.load, left[r.at] ?? 0)
    if (n > 0 && r.turn <= T && opensAt(tl, r.at, r.turn, r.cls)) { r.load += n; left[r.at]! -= n }
  }
  const deliver = (r: Runner) => {
    const n = Math.min(r.load, room[r.at] ?? 0)
    if (n <= 0 || r.turn > T || !opensAt(tl, r.at, r.turn, r.cls)) return
    r.load -= n
    room[r.at]! -= n
    // Lo que ya va a bordo vale más que lo que solo está planeado, y antes más que después.
    v += n * ((r.trips ? 8.5 : 9.5) - 0.08 * (r.turn - s.turn))
  }
  for (const d of b.trains) {
    const t = s.trains[d.id]!, on = t.place.kind === 'track'
    if (on && t.hold?.reason === 'agua') continue
    const r: Runner = { cls: d.cls, at: t.place.kind === 'track' ? t.place.to : t.place.station, turn: s.turn + (t.place.kind === 'track' ? t.place.total - t.place.progress : 0), load: count(t.onboard), trips: 0 }
    const stop = () => { if (b.station.get(r.at)!.refuge) deliver(r); else pick(r) }
    if (on && t.mode === 'para') stop()
    if (!mustDecide(s, d.id)) for (const l of t.route) {
      r.turn += travelTime(must(b.track, l.track), d.cls)
      r.at = l.to
      if (l.mode === 'para') stop()
    }
    runners.push(r)
  }
  for (let guard = 0; guard < 40; guard++) {
    let r: Runner | null = null
    for (const x of runners) if (x.turn < T && (!r || x.turn < r.turn)) r = x
    if (!r) break
    const paths = pathsFrom(tl, r.at, r.turn, r.cls, spent), seats = CLASSES[r.cls].capacity - r.load
    const home = r.load ? homeward(tl, s, paths, r.cls, room) : null
    let goal: Id | null = home && home.arrive <= T ? home.refuge : null, arrive = home?.arrive ?? 0
    let rate = goal ? (r.load + 6) / (arrive - r.turn + 0.5) : 0
    if (seats > 0) for (const st of b.stations) {
      const gain = Math.min(seats, left[st.id] ?? 0), p = gain > 0 ? paths.get(st.id) : undefined
      if (!p || p.arrive > T) continue
      const first = Math.max(p.arrive, r.turn + 1)
      if (!opensAt(tl, st.id, first, r.cls)) continue
      const back = homeward(tl, s, pathsFrom(tl, st.id, first, r.cls, spent), r.cls, room)
      if (!back || back.arrive > T) continue
      const x = (r.load + gain) / (back.arrive - r.turn + 0.5)
      if (x > rate) { rate = x; goal = st.id; arrive = first }
    }
    if (!goal) { r.turn = T; continue }
    r.at = goal
    r.turn = arrive
    if (b.station.get(goal)!.refuge) { deliver(r); r.trips++ } else pick(r)
  }
  return v
}

/** Huella de lo que cambia entre estados del mismo turno. El agua, la corriente y las compuertas dependen solo del plan. */
function nodeKey(b: Board, s: GameState): string {
  let k = ''
  for (const d of b.trains) {
    const t = s.trains[d.id]!, p = t.place
    k += p.kind === 'station' ? `${p.station};` : `${p.track}>${p.to}${p.progress};`
    for (const l of t.route) k += l.mode[1]! + l.track
    k += `:${count(t.onboard)}|`
  }
  for (const st of b.stations) k += `${count((st.refuge ? s.sheltered : s.waiting)[st.id]!)},`
  return k
}

/** Mejor partida que encuentra el haz con las compuertas cerradas según `plan`. */
export function guidedRun(b: Board, plan: GatePlan, width: number): GuidedRun {
  interface Node { s: GameState; trail: { queue: Order[]; before: Node['trail'] } | null; v: number }
  const tl = timeline(b, plan)
  let beam: Node[] = [{ s: initialState(b), trail: null, v: 0 }], best: Node | null = null
  while (beam.length) {
    const next = new Map<string, Node>()
    for (const node of beam) {
      const field = closings(b, node.s, plan)
      const free = b.trains.filter(d => mustDecide(node.s, d.id)), limit = free.length <= 1 ? 5 : free.length === 2 ? 3 : 2
      let queues: Order[][] = [field]
      for (const d of free) {
        const options = destinations(tl, node.s, d.id, limit)
        queues = queues.flatMap(q => options.map(o => (o ? [...q, o] : q)))
      }
      for (const queue of queues) {
        const r = resolveTurn(b, node.s, queue)
        if (!r.ok) continue
        const s = r.state, trail = { queue, before: node.trail }
        s.log = []
        if (s.phase === 'terminada') {
          const v = rescued(s) * 10 - s.turn * 0.1
          if (!best || v > best.v) best = { s, trail, v }
          continue
        }
        const key = nodeKey(b, s)
        if (!next.has(key)) next.set(key, { s, trail, v: promise(tl, s) })
      }
    }
    beam = [...next.values()].sort((p, q) => q.v - p.v).slice(0, width)
  }
  if (!best) throw new Discard('no se pudo jugar la partida de referencia')
  const orders: Order[][] = []
  for (let t = best.trail; t; t = t.before) orders.unshift(t.queue)
  return { plan, orders, state: best.s, people: rescued(best.s) }
}

// ── Validación y objetivo ───────────────────────────────────────────────────

/** Parte de la mejor partida encontrada que pide el objetivo. */
const DEMAND: Record<FreeDifficulty, number> = { tranquila: 0.74, dura: 0.82, temible: 0.9 }
/** Estados por turno al tantear y al fijar la partida de referencia. */
const WIDTH = { scan: 8, final: 30 }
/** Cuánto tiene que ganar la mejor partida a no cerrar nada y a cerrar en el primer turno. Con menos, la diferencia
 *  puede ser ruido del haz. */
const MIN_GAIN = 1.04
const MAX_CANDIDATES = 80
/** Partidas simuladas a partir de las cuales no se prueba otro candidato. En los mapas grandes cada una cuesta más.
 *  Los candidatos que fallan por el trazado se descartan antes de jugar y apenas cuestan. */
const MAX_GAMES: Record<FreeSize, number> = { pequeno: 150, mediano: 110, grande: 70 }

/** Toda la gente que hay o habrá en la misión. */
export const everyone = (b: Board): number => initialPeople(b) + b.events.reduce((n, e) => n + (e.type === 'personas' && e.turn <= b.scenario.turns ? e.n : 0), 0)

/** Comprobaciones que no necesitan jugar: dibujo, zonas de una pieza, accesos y aforo. Devuelve el primer defecto. */
function structuralFlaw(s: Scenario): string | null {
  const b = compile(s)
  if (planProblems(s).length) return 'el plano se presta a confusión'
  for (const z of s.zones) if (!zoneIsWhole(s.stations, s.tracks, z.id)) return `la zona ${z.name} queda en varios trozos`
  const tl = timeline(b, {}), T = s.turns, room = freeRoom(b, initialState(b))
  for (const st of b.stations) {
    const n = waitingAt(b, tl.during[0]!, st.id, T)
    if (st.refuge || !n) continue
    const ok = b.trains.some(d => {
      const p = pathsFrom(tl, d.at, 0, d.cls, '').get(st.id)
      if (!p) return false
      const first = Math.max(1, p.arrive), back = homeward(tl, tl.during[0]!, pathsFrom(tl, st.id, first, d.cls, ''), d.cls, room)
      return first <= T && opensAt(tl, st.id, first, d.cls) && !!back && back.arrive <= T
    })
    if (!ok) return `ningún tren puede sacar a la gente de ${st.name} antes de que se corte`
  }
  for (const d of b.trains) if (!b.refuges.some(r => canOpenDoors(r, d.cls) && pathsFrom(tl, d.at, 0, d.cls, '').has(r.id))) return `${d.name} no puede llegar a ningún refugio`
  return null
}

function zoneIsWhole(all: readonly { id: Id; zone: Id }[], lines: readonly { a: Id; b: Id; zone: Id }[], zone: Id): boolean {
  const stations = all.filter(x => x.zone === zone).map(x => x.id), tracks = lines.filter(t => t.zone === zone)
  // Dos vías de la zona que comparten estación se tocan, aunque la estación sea de otra.
  const parts = [...stations.map(id => [id]), ...tracks.map(t => [t.a, t.b])]
  if (!parts.length) return false
  const seen = new Set(parts[0]), rest = parts.slice(1)
  for (let moved = true; moved;) {
    moved = false
    for (let i = rest.length - 1; i >= 0; i--) if (rest[i]!.some(id => seen.has(id))) { for (const id of rest[i]!) seen.add(id); rest.splice(i, 1); moved = true }
  }
  return rest.length === 0
}

/** Techo de gente que cabe mover: plazas por viajes, con el viaje de ida y vuelta más corto de cada tren. */
function transportBound(s: Scenario): number {
  const b = compile(s), tl = timeline(b, {}), room = freeRoom(b, initialState(b))
  let n = 0
  for (const d of b.trains) {
    let cycle = Infinity
    for (const r of b.refuges) {
      if (!canOpenDoors(r, d.cls)) continue
      const paths = pathsFrom(tl, r.id, 0, d.cls, '')
      for (const st of b.stations) {
        const p = paths.get(st.id)
        if (st.refuge || !p || !canOpenDoors(st, d.cls) || !waitingAt(b, tl.during[0]!, st.id, s.turns)) continue
        const back = homeward(tl, tl.during[0]!, pathsFrom(tl, st.id, p.arrive, d.cls, ''), d.cls, room)
        if (back) cycle = Math.min(cycle, back.arrive)
      }
    }
    if (cycle < Infinity) n += CLASSES[d.cls].capacity * Math.ceil(s.turns / cycle)
  }
  return n
}

/** Casi no hacer nada: lo que se salva si cada tren hace un único viaje. Sale del registro de una partida ya jugada. */
export function singleTrips(s: GameState): number {
  const done = new Set<Id>()
  let n = 0
  for (const e of s.log) if (e.type === 'baja' && e.train && !done.has(e.train)) { done.add(e.train); n += e.n ?? 0 }
  return n
}

const noGates = (b: Board): GatePlan => Object.fromEntries(b.gates.map(g => [g.id, null]))

interface Assessment {
  /** La mejor partida encontrada y la mejor sin cerrar ninguna compuerta. */
  best: GuidedRun
  open: GuidedRun
  /** Estados finales de todas las partidas jugadas; el primero es el de la mejor. */
  finals: GameState[]
  objective: number
  /** Compuertas que sobran. */
  useless: Id[]
}
type Verdict = { ok: true; a: Assessment } | { ok: false; why: string; tune?: (t: Tuning) => Tuning }

/** Juega un candidato de lo más barato a lo más caro y se detiene en cuanto deja de servir. */
function examine(s: Scenario, { size, difficulty }: FreeConfig, spent: { games: number }): Verdict {
  const b = compile(s), T = s.turns, all = everyone(b)
  // Una partida con el haz ancho cuesta como tres de tanteo, y las tres políticas, como seis.
  const played = new Map<string, GuidedRun>()
  const scan = (plan: GatePlan): GuidedRun => {
    const key = b.gates.map(g => plan[g.id] ?? 0).join()
    if (!played.has(key)) { spent.games += 1; played.set(key, guidedRun(b, plan, WIDTH.scan)) }
    return played.get(key)!
  }
  const settleOn = (plan: GatePlan) => { spent.games += 3; return guidedRun(b, plan, WIDTH.final) }
  const no = (why: string, tune?: (t: Tuning) => Tuning): Verdict => ({ ok: false, why, ...(tune ? { tune } : {}) })

  // 1. Tanteo: abierto del todo y con todo cerrado a media misión. Da la medida de cuánta gente cabe mover.
  const none = noGates(b)
  let open = scan(none)
  if (open.people > all * 0.88) return no('sobra tiempo sin tocar ninguna compuerta', t => ({ ...t, crowd: t.crowd * 1.25 }))
  const half = scan(Object.fromEntries(b.gates.map(g => [g.id, Math.round(T * 0.52)])))
  const seen = Math.max(open.people, half.people)
  if (seen < all * 0.5) return no('no hay tiempo de salvar ni a la mitad', t => ({ coast: t.coast + 1, centre: t.centre + 1, crowd: t.crowd * Math.max(0.65, seen / all / 0.6) }))

  // 2. Cada compuerta por su cuenta en varios momentos, y luego todas en el mejor de cada una.
  const top = (list: GuidedRun[]) => list.reduce((p, q) => (q.people > p.people ? q : p))
  const alone = b.gates.map(g => top([0.38, 0.52, 0.66].map(x => scan({ ...none, [g.id]: Math.round(T * x) }))))
  const both = b.gates.length > 1 ? [scan(Object.fromEntries(b.gates.map((g, i) => [g.id, alone[i]!.plan[g.id] ?? null])))] : []
  let best = top([open, half, ...alone, ...both])
  if (best.people <= open.people) return no('cerrar una compuerta nunca mejora la partida')
  // Una compuerta se queda si hace falta en la mejor partida o si sirve como otra manera de aguantar. Las que no
  // aportan nada se quitan: nadie las cierra, así que la partida es la misma y dejan de ser una trampa.
  const useless: Id[] = []
  b.gates.forEach((g, i) => {
    const used = best.plan[g.id] !== null && best.people > scan({ ...best.plan, [g.id]: null }).people
    if (used) return
    if (alone[i]!.people <= open.people) useless.push(g.id)
    if (best.plan[g.id] !== null) best = scan({ ...best.plan, [g.id]: null })
  })
  // Con dos costas puede compensar dar una por perdida desde el principio; cerrarlo todo sin esperar, no.
  const atOnce = Object.fromEntries(b.gates.map(g => [g.id, best.plan[g.id] === null ? null : 1])), hasty = 'lo mejor es cerrar en el primer turno'
  if (scan(atOnce).people * MIN_GAIN > best.people) return no(hasty)

  // 3. Referencia definitiva, con más estados.
  const wide = settleOn(best.plan), wideOpen = settleOn(none)
  if (wide.people > best.people) best = wide
  if (wideOpen.people > open.people) open = wideOpen
  if (best.people < open.people * MIN_GAIN) return no('cerrar una compuerta nunca mejora la partida')
  if (settleOn(atOnce).people * MIN_GAIN > best.people) return no(hasty)
  const waits = b.trains.reduce((n, d) => n + best.state.trains[d.id]!.waited, 0) / (b.trains.length * T)
  if (waits > 0.2) return no('los trenes pasan demasiado tiempo esperando vía')
  if (best.people < all * 0.55) return no('no hay tiempo de salvar ni a la mitad')
  if (best.people < PEOPLE[size][0] * 0.6) return no('queda muy poca gente para un mapa de este tamaño')

  // 4. Políticas y objetivo: por debajo de la referencia y por encima de lo que se consigue sin pensar.
  spent.games += 6
  const runs = (['cercana', 'riesgo', 'compuertas'] as const).map(p => runPolicy(b, p))
  const [near = 0, risk = 0, gated = 0] = runs.map(r => r.rescued)
  const calm = difficulty === 'tranquila'
  const floor = Math.max(Math.ceil(singleTrips(runs[0]!.state) * 1.2), calm ? Math.min(near, risk, gated) : Math.max(near, risk)) + 1
  const ceiling = Math.min(Math.floor(best.people * (difficulty === 'temible' ? 0.95 : 0.9)), b.refuges.reduce((n, r) => n + r.refuge!.capacity, 0), transportBound(s))
  const objective = Math.max(Math.round((best.people * DEMAND[difficulty]) / 5) * 5, Math.ceil(floor / 5) * 5)
  if (objective > ceiling) return no('una política sencilla casi iguala la mejor partida')
  return { ok: true, a: { best, open, finals: [best.state, open.state, ...runs.map(r => r.state)], objective, useless } }
}

// ── Objetivos secundarios y textos ──────────────────────────────────────────

/** Dos objetivos opcionales que alguna de las partidas jugadas cumple y alguna no. */
function pickSecondary(rng: Rng, s: Scenario, a: Assessment): SecondaryDef[] {
  const b = compile(s), options: SecondaryDef[] = []
  const saved = (id: Id) => a.finals[1]!.stats.everFlooded.includes(id) && !a.finals[0]!.stats.everFlooded.includes(id)
  const dry = rng.shuffle(b.stations.filter(x => !x.refuge && saved(x.id)))[0]
  if (dry) options.push({ id: 'seca', type: 'estacion-seca', text: `Que el agua no llegue a ${dry.name}`, station: dry.id })
  const group = b.stations.flatMap(x => x.waiting.filter(g => g.kind === 'prioritario').map(g => ({ at: x, g })))[0]
  if (group) for (const r of b.refuges) {
    const n = Math.ceil(group.g.n * 0.75)
    options.push({ id: `grupo-${r.id}`, type: 'grupo-en-refugio', text: `Llevar al menos ${n} ${group.g.label ?? 'personas del grupo prioritario'} a ${r.name}`, refuge: r.id, n })
  }
  for (const x of rng.shuffle(b.stations.filter(x => !x.refuge && x.waiting.length))) options.push({ id: `todos-${x.id}`, type: 'evacuar-origen', text: `Sacar a todos de ${x.name}`, station: x.id })
  options.push({ id: 'flota', type: 'flota-a-salvo', text: 'Que ningún tren acabe parado en la vía ni en una estación inundada' })
  options.push({ id: 'esperas', type: 'espera-maxima', text: 'Que ningún tren pierda tres turnos esperando vía o andén', turns: 3 })
  const met = (o: SecondaryDef) => a.finals.map(f => secondaryStatus(b, f, o) === 'cumplido')
  const fair = options.filter(o => { const m = met(o); return m.some(Boolean) && !m.every(Boolean) })
  const out: SecondaryDef[] = []
  // Primero lo que cumple la mejor partida: se sabe que es compatible con ganar.
  for (const o of [...fair.filter(o => met(o)[0]), ...fair]) if (out.length < 2 && !out.some(x => x.type === o.type)) out.push(o)
  return out
}

const listed = (list: string[]): string => (list.length < 2 ? list.join('') : `${list.slice(0, -1).join(', ')} y ${list.at(-1)}`)

function describe(rng: Rng, draft: Draft, s: Scenario): Pick<Scenario, 'name' | 'tagline' | 'briefing' | 'radio'> {
  const { plan } = draft, b = compile(s), tl = timeline(b, {})
  const city = rng.pick(NAMES.city), coasts = plan.zones.filter(z => z.role === 'costa'), centres = plan.zones.filter(z => z.role === 'centro')
  const people = (x: StationDef) => x.waiting.reduce((n, g) => n + g.n, 0)
  const far = [...b.stations].filter(x => coasts.some(z => z.id === x.zone)).sort((p, q) => people(q) - people(p) || (p.id < q.id ? -1 : 1))[0]!
  const bridge = b.tracks.find(t => t.kind === 'puente'), heavy = b.trains.find(t => t.cls === 'evacuacion'), gate = b.gates[0]!
  const tagline = plan.shape === 'serie' && b.gates.length > 1 ? 'Dos compuertas en fila: cada cierre protege lo de arriba y deja sin salida lo de abajo.'
    : coasts.length === 2 && b.gates.length > 1 ? `Dos entradas de agua y dos compuertas: decide si aguanta más ${coasts[0]!.name} o ${coasts[1]!.name}.`
      : bridge ? `Vacía ${coasts[0]!.name} antes de cerrar o confía en un puente que solo aguanta ${bridge.crossings} cruces.`
        : `Si cierras pronto dejas gente en ${coasts[0]!.name}; si esperas, el agua llega a ${centres[0]!.name}.`
  const briefing = [
    `El agua entra por ${coasts.map(z => z.name).join(' y por ')}. En ${far.name} esperan ${people(far)} personas. Los refugios están arriba: ${listed(b.refuges.map((x, i) => `${x.name} (${x.refuge!.capacity}${i ? '' : ' plazas'})`))}.`,
    `La ${gate.name} frena el agua antes de que alcance ${centres[0]!.name}, pero ${gate.reversible ? 'mientras está cerrada no pasa ningún tren. Se puede volver a abrir' : 'también corta la vía, y no se vuelve a abrir'}.`,
    heavy ? `El tren ${heavy.name} lleva ${CLASSES.evacuacion.capacity} plazas y solo abre puertas en los andenes largos.` : '',
  ].filter(Boolean).join(' ')

  const radio: Scenario['radio'] = []
  // Lo primero que se corta si no se toca nada: sale de la simulación, no de una estimación.
  let first: { t: TrackDef; turn: number } | null = null
  for (const t of b.tracks) {
    const k = tl.during.findIndex(x => trackBlock(b, x, t.id) === 'agua')
    if (k > 0 && (!first || k < first.turn)) first = { t, turn: k }
  }
  const at = (id: Id) => must(b.station, id).name
  if (first) radio.push({ id: 'alma', who: 'alma', turn: 0, text: `Aquí Alma, control de vía. Si no cerramos nada, lo primero que se corta es ${at(first.t.a)}–${at(first.t.b)}, al acabar el turno ${first.turn}. Cuenta con eso.` })
  const group = b.stations.flatMap(x => x.waiting.filter(g => g.kind === 'prioritario').map(g => ({ x, g })))[0]
  if (group) radio.push({ id: 'vera', who: 'vera', turn: 1, text: `Soy Vera. En ${group.x.name} hay ${group.g.n} ${group.g.label}. Están al final del andén: si no lo indicas, suben los últimos.` })
  const pump = b.pumps[0]
  if (pump) radio.push({ id: 'nico', who: 'nico', turn: 2, text: `Nico, en las bombas. La de ${pump.name.replace('Bomba de ', '')} quita ${pump.rate === 1 ? 'un nivel' : `${pump.rate} niveles`} por turno durante ${pump.duration} turnos y ${pump.uses === 1 ? 'solo arranca una vez' : `arranca ${pump.uses} veces`}.` })
  return { name: `${city}, ${s.clock}`, tagline, briefing, radio }
}

// ── Generación ──────────────────────────────────────────────────────────────

/** Reajustes de un mismo candidato antes de pasar al siguiente. Medido: insistir más no acierta mejor que sortear otro. */
/** Solo se reajusta cuando sobra o falta tiempo, que se ve con una o dos partidas. Si fallan las compuertas se pasa al
 *  siguiente: mover las cotas lo arreglaba en 23 de 141 casos, y un candidato nuevo se acepta en la mitad. */
const MAX_TUNES = 1

export function generate(config: FreeConfig): Generated {
  const key = seedKey(config), code = `${SIZE_CODE[config.size]}${DIFFICULTY_CODE[config.difficulty]}`.toLowerCase()
  const id = `libre${GENERATOR_VERSION}-${code}-${hashSeed(key).toString(16).padStart(8, '0')}`
  const rejected: string[] = []
  const spent = { games: 0 }, enough = () => spent.games >= MAX_GAMES[config.size]
  for (let i = 0; i < MAX_CANDIDATES && !enough(); i++) {
    try {
      const rng = new Rng(`${key}/${i}`), draft = draftScenario(rng, config, id)
      let tuning = UNTUNED
      for (let k = 0; k <= MAX_TUNES && !enough(); k++) {
        const s = settle(draft, tuning), flaw = structuralFlaw(s)
        if (flaw) throw new Discard(flaw)
        const verdict = examine(s, config, spent)
        if (verdict.ok) {
          const { best, objective, useless } = verdict.a
          const map: Scenario = { ...s, objective, gates: s.gates.filter(g => !useless.includes(g.id)) }
          const done: Scenario = { ...map, ...describe(rng, draft, map), secondary: pickSecondary(rng, s, verdict.a) }
          return { scenario: done, attempts: rejected.length + 1, fallback: false, rejected, reference: { orders: best.orders, people: best.people } }
        }
        if (!verdict.tune || k === MAX_TUNES) throw new Discard(verdict.why)
        rejected.push(`${verdict.why}; se reajusta`)
        tuning = verdict.tune(tuning)
      }
    } catch (e) {
      if (!(e instanceof Discard)) throw e
      rejected.push(e.message)
    }
  }
  return { ...fallbackMap(config, id), attempts: rejected.length + 1, fallback: true, rejected }
}

/** Mapa fijo para cuando ningún candidato sirve. No depende de la semilla y su objetivo está comprobado en las pruebas. */
export function fallbackMap(config: FreeConfig, id: Id = 'libre-respaldo'): Pick<Generated, 'scenario' | 'reference'> {
  const st = (sid: Id, name: string, x: number, y: number, zone: Id, cota: number, n: number, more: Partial<StationDef> = {}): StationDef =>
    ({ id: sid, name, x, y, zone, cota, platform: Math.max(40, Math.ceil(n * 0.14) * 10), long: true, berths: 2, waiting: n ? [{ n }] : [], ...more })
  const tk = (tid: Id, a: Id, b: Id, time: number, kind: TrackDef['kind'], zone: Id, cota: number, more: Partial<TrackDef> = {}): TrackDef =>
    ({ id: tid, a, b, time, kind, double: false, zone, cota, sector: zone === 'costa' ? 'costa' : 'ciudad', ...more })
  const scenario: Scenario = {
    schema: 1, id: `${id}-respaldo`, name: 'Mapa de respaldo, 02:10',
    tagline: 'Si cierras pronto dejas gente en Playa Honda; si esperas, el agua llega al Ensanche.',
    briefing: 'Con esta semilla no ha salido ningún mapa equilibrado, así que este es el de respaldo: siempre el mismo. Con otra semilla saldrá uno nuevo. El agua entra por Playa Honda y la Compuerta de Varadero la frena antes del Ensanche, pero también corta la vía.',
    clock: '02:10', turns: 12, interventions: 2, seed: `respaldo/${seedKey(config)}`, objective: { tranquila: 140, dura: 155, temible: 170 }[config.difficulty],
    horizon: { tranquila: 4, dura: 3, temible: 2 }[config.difficulty],
    secondary: [
      { id: 'seca', type: 'estacion-seca', text: 'Que el agua no llegue a Soportales', station: 'soportales' },
      { id: 'flota', type: 'flota-a-salvo', text: 'Que ningún tren acabe parado en la vía ni en una estación inundada' },
    ],
    zones: [
      { id: 'costa', name: 'Playa Honda', level: 2, exposure: 1 }, { id: 'ensanche', name: 'El Ensanche', level: 0, exposure: 0 }, { id: 'loma', name: 'La Loma', level: 0, exposure: 0 },
    ],
    links: [{ id: 'paso-1', a: 'costa', b: 'ensanche', sill: 2, rate: 2 }],
    sources: [{ id: 'mar', name: 'Mar abierto', zone: 'costa', flow: 1, every: 1 }],
    stations: [
      st('faro-chico', 'Faro Chico', 200, 550, 'costa', 6, 70), st('varadero', 'Varadero', 470, 540, 'costa', 7, 44),
      st('soportales', 'Soportales', 300, 330, 'ensanche', 3, 30), st('reloj', 'Reloj', 540, 320, 'ensanche', 4, 36, { transfer: true, platform: 90 }),
      st('alameda', 'Alameda', 800, 340, 'ensanche', 4, 40),
      st('colegio-mirador', 'Colegio Mirador', 430, 90, 'loma', 12, 0, { platform: 120, refuge: { capacity: 90 } }), st('hospital-alto', 'Hospital Alto', 740, 90, 'loma', 12, 0, { platform: 120, refuge: { capacity: 130 } }),
    ],
    tracks: [
      tk('via-01', 'faro-chico', 'varadero', 1, 'llana', 'costa', 6), tk('via-02', 'varadero', 'reloj', 1, 'tunel', 'costa', 8),
      tk('via-03', 'soportales', 'reloj', 1, 'llana', 'ensanche', 3, { double: true }), tk('via-04', 'reloj', 'alameda', 1, 'llana', 'ensanche', 4),
      tk('via-05', 'soportales', 'colegio-mirador', 2, 'rampa', 'ensanche', 3), tk('via-06', 'reloj', 'hospital-alto', 2, 'rampa', 'loma', 12),
      tk('via-07', 'colegio-mirador', 'hospital-alto', 1, 'llana', 'loma', 12), tk('via-08', 'faro-chico', 'soportales', 2, 'puente', 'costa', 10, { crossings: 4 }),
    ],
    gates: [{ id: 'compuerta-1', name: 'Compuerta de Varadero', track: 'via-02', link: 'paso-1', delay: 0, reversible: false }],
    pumps: [], sectors: [{ id: 'ciudad', name: 'Sector Ciudad', powered: true }, { id: 'costa', name: 'Sector Costa', powered: true }], feeders: [],
    trains: [{ id: 'garza', name: 'Garza', cls: 'metropolitano', at: 'reloj', priority: 1 }, { id: 'lubina', name: 'Lubina', cls: 'ligero', at: 'varadero', priority: 2 }],
    events: [{ id: 'pleamar-1', type: 'caudal', source: 'mar', flow: 2, turn: 4, notice: 4 }], radio: [],
  }
  const b = compile(scenario), runs = [null, 2, 3, 4, 5, 6].map(t => guidedRun(b, { 'compuerta-1': t }, 32))
  const best = runs.reduce((p, q) => (q.people > p.people ? q : p))
  return { scenario, reference: { orders: best.orders, people: best.people } }
}
