// Operaciones del editor sobre un borrador. Todas son puras: reciben un escenario y devuelven otro.
//
// Un borrador puede estar a medias, con referencias rotas, campos vacíos (NaN) o identificadores repetidos, y ninguna
// operación da por hecho que valga. De decir qué le falta se encarga `checkScenario`.
import {
  compile, initialState, resolveTurn,
  type EventDef, type EventType, type FeederDef, type GateDef, type GroupDef, type GroupKind, type Id, type PumpDef, type RadioDef, type Scenario,
  type SecondaryDef, type SectorDef, type SourceDef, type StationDef, type TrackDef, type TrainDef, type TutorialStepDef, type WaterLinkDef, type ZoneDef,
} from '../engine/index.ts'
import { scheduledText } from '../text/es.ts'
import { distanceToSegment, PLAN, trackEnds, trackPolyline, type Point } from './geometry.ts'
import { LIMITS } from './validate.ts'

export interface Items {
  estacion: StationDef; tramo: TrackDef; tren: TrainDef; zona: ZoneDef; paso: WaterLinkDef; fuente: SourceDef; compuerta: GateDef
  bomba: PumpDef; sector: SectorDef; cesion: FeederDef; suceso: EventDef; objetivo: SecondaryDef; radio: RadioDef
}
export type Kind = keyof Items
const LIST = {
  estacion: 'stations', tramo: 'tracks', tren: 'trains', zona: 'zones', paso: 'links', fuente: 'sources', compuerta: 'gates',
  bomba: 'pumps', sector: 'sectors', cesion: 'feeders', suceso: 'events', objetivo: 'secondary', radio: 'radio',
} as const satisfies Record<Kind, keyof Scenario & keyof typeof LIMITS>
export const KINDS = Object.keys(LIST) as Kind[]

export const items = <K extends Kind>(s: Scenario, kind: K): readonly Items[K][] => s[LIST[kind]] as unknown as readonly Items[K][]
export const find = <K extends Kind>(s: Scenario, kind: K, id: Id): Items[K] | undefined => items(s, kind).find(x => x.id === id)
const withItems = <K extends Kind>(s: Scenario, kind: K, list: readonly Items[K][]): Scenario => ({ ...s, [LIST[kind]]: list })
/** No cabe ninguno más de esa clase. */
export const isFull = (s: Scenario, kind: Kind): boolean => items(s, kind).length >= LIMITS[LIST[kind]]

/** Copia sin los campos que valen undefined: en un escenario, un campo opcional está o no está. */
function tidy<T extends object>(o: T): T {
  const out = { ...o }
  for (const k of Object.keys(out) as (keyof T)[]) if (out[k] === undefined) delete out[k]
  return out
}

export type Change<T> = T extends unknown ? Partial<Omit<T, 'id'>> : never
/** Cambia campos de un elemento. El identificador no se toca nunca, así que las referencias siguen valiendo. */
export function patch<K extends Kind>(s: Scenario, kind: K, id: Id, change: Change<Items[K]>): Scenario {
  const list = items(s, kind), at = list.findIndex(x => x.id === id)
  return at < 0 ? s : withItems(s, kind, list.map((x, i) => (i === at ? tidy({ ...x, ...change }) : x)))
}

// ── Identificadores y nombres ───────────────────────────────────────────────

/** Identificador que no usa nadie en el borrador, sea de la clase que sea: `estacion-1`, `estacion-2`… */
export function freshId(s: Scenario, stem: string): Id {
  const own = new RegExp(`^${stem}-(\\d{1,6})$`)
  const last = Math.max(0, ...KINDS.flatMap(k => items(s, k).map(x => Number(own.exec(x.id)?.[1] ?? 0))))
  return `${stem}-${last + 1}`
}
function freshName(taken: readonly { name: string }[], stem: string): string {
  let n = taken.length + 1
  while (taken.some(x => x.name === `${stem} ${n}`)) n++
  return `${stem} ${n}`
}
/** Da otro identificador al último que lo tenga. Lo que apuntaba al antiguo sigue apuntando ahí. */
export function renewId(s: Scenario, kind: Kind, id: Id): Scenario {
  const list = items(s, kind), at = list.findLastIndex(x => x.id === id)
  return at < 0 ? s : withItems(s, kind, list.map((x, i) => (i === at ? { ...x, id: freshId(s, kind) } : x)))
}

const COPY = / \(copia(?: \d+)?\)$/
/** Copia con otro identificador y otro nombre. El tutorial no se copia: sus pasos hablan de nombres y cifras de la misión. */
export function duplicate(source: Scenario, taken: readonly Pick<Scenario, 'id' | 'name'>[]): Scenario {
  const { tutorial: _, ...rest } = structuredClone(source)
  const id = source.id.replace(/-copia(-\d+)?$/, '').slice(0, 28), name = source.name.replace(COPY, '').slice(0, LIMITS.name - 14)
  for (let n = 1; ; n++) {
    const out = { ...rest, id: n > 1 ? `${id}-copia-${n}` : `${id}-copia`, name: n > 1 ? `${name} (copia ${n})` : `${name} (copia)` }
    if (![source, ...taken].some(x => x.id === out.id || x.name === out.name)) return out
  }
}

const stationName = (s: Scenario, id: Id): string => find(s, 'estacion', id)?.name || id || '?'
const zoneName = (s: Scenario, id: Id): string => find(s, 'zona', id)?.name || id || '?'
/** Cómo se llama un elemento en las listas y los avisos del editor. */
export function nameOf<K extends Kind>(s: Scenario, kind: K, item: Items[K]): string {
  const x = item as Items[Kind]
  if (kind === 'tramo') { const t = x as TrackDef; return `${stationName(s, t.a)}–${stationName(s, t.b)}` }
  if (kind === 'paso') { const k = x as WaterLinkDef; return `${zoneName(s, k.a)}–${zoneName(s, k.b)}` }
  if (kind === 'suceso') { const e = x as EventDef; return `Turno ${Number.isFinite(e.turn) ? e.turn : '?'}: ${scheduledText(compile(s), e).replace(/\.$/, '')}` }
  if (kind === 'objetivo' || kind === 'radio') { const { text } = x as RadioDef; return text.length > 70 ? `${text.slice(0, 70)}…` : text || x.id }
  return (x as ZoneDef).name || x.id
}

const NOUN: Partial<Record<Kind, string>> = { estacion: 'Estación', tramo: 'Vía', tren: 'Tren', zona: 'Zona', paso: 'Paso de agua', suceso: 'Suceso', objetivo: 'Objetivo', radio: 'Mensaje de radio' }
/** Igual, diciendo además qué es. Compuertas, bombas y sectores ya suelen llevarlo en el nombre. */
export function titleOf<K extends Kind>(s: Scenario, kind: K, item: Items[K]): string {
  const name = nameOf(s, kind, item), noun = NOUN[kind]
  return !noun ? name : kind === 'suceso' || kind === 'objetivo' || kind === 'radio' ? `${noun} «${name}»` : `${noun} ${name}`
}
/** Para meterlo en una frase: «la estación Salinas», «el tren Gaviota». */
export function phraseOf<K extends Kind>(s: Scenario, kind: K, item: Items[K]): string {
  const title = titleOf(s, kind, item)
  return NOUN[kind] ? `${kind === 'estacion' || kind === 'tramo' || kind === 'zona' ? 'la' : 'el'} ${title[0]!.toLowerCase()}${title.slice(1)}` : `«${title}»`
}

// ── Colocar en el plano ─────────────────────────────────────────────────────

export const GRID = 20
const EDGE = 40
/** Lleva un punto a la rejilla, si está puesta, y lo mantiene dentro del plano. */
export function snap(p: Point, grid: boolean): Point {
  const to = (v: number, size: number) => Math.max(EDGE, Math.min(size - EDGE, grid ? Math.round(v / GRID) * GRID : Math.round(v)))
  return { x: to(p.x, PLAN.width), y: to(p.y, PLAN.height) }
}
export const moveStation = (s: Scenario, id: Id, to: Point, grid: boolean): Scenario => patch(s, 'estacion', id, snap(to, grid))
/** Un paso con las flechas: una casilla con rejilla, cinco puntos sin ella. */
export function nudgeStation(s: Scenario, id: Id, dx: number, dy: number, grid: boolean): Scenario {
  const st = find(s, 'estacion', id), step = grid ? GRID : 5
  return st ? moveStation(s, id, { x: (Number.isFinite(st.x) ? st.x : PLAN.width / 2) + dx * step, y: (Number.isFinite(st.y) ? st.y : PLAN.height / 2) + dy * step }, grid) : s
}
/** Curva la vía para que pase por un punto. Cerca de la recta, la endereza. */
export function bendTrack(s: Scenario, id: Id, through: Point): Scenario {
  const t = find(s, 'tramo', id), a = t && find(s, 'estacion', t.a), b = t && find(s, 'estacion', t.b)
  if (!a || !b) return s
  const x = Math.round(through.x - (a.x + b.x) / 2), y = Math.round(through.y - (a.y + b.y) / 2)
  return patch(s, 'tramo', id, { bend: Math.hypot(x, y) < 8 ? undefined : { x, y } })
}
/** Un hueco del plano lejos de estaciones y vías, para añadir una estación sin ratón. */
export function freeSpot(s: Scenario): Point {
  const stations = new Map(s.stations.map(x => [x.id, x])), lines = s.tracks.flatMap(t => { const e = trackEnds(stations, t); return e ? [trackPolyline(e, t.bend)] : [] })
  let best: Point = { x: PLAN.width / 2, y: PLAN.height / 2 }, top = -Infinity
  for (let y = 80; y <= PLAN.height - 80; y += GRID) for (let x = 100; x <= PLAN.width - 100; x += GRID) {
    const gap = Math.min(...s.stations.map(st => Math.hypot(st.x - x, st.y - y)).filter(Number.isFinite), 1e4)
    const clear = Math.min(...lines.flatMap(l => l.slice(1).map((q, i) => distanceToSegment({ x, y }, l[i]!, q))).filter(Number.isFinite), 1e4)
    const value = Math.min(gap, 170, clear * 2.5) - Math.hypot(x - PLAN.width / 2, y - PLAN.height / 2) * 0.05
    if (value > top) { top = value; best = { x, y } }
  }
  return best
}

// ── Añadir ──────────────────────────────────────────────────────────────────

export interface Added { scenario: Scenario; id: Id }
const append = <K extends Kind>(s: Scenario, kind: K, item: Items[K]): Added => ({ scenario: withItems(s, kind, [...items(s, kind), item]), id: item.id })

/** El borrador con al menos una zona y un sector, que toda estación y toda vía necesitan. */
function grounded(s: Scenario): Scenario {
  const zoned = s.zones.length ? s : append(s, 'zona', newZone(s)).scenario
  return zoned.sectors.length ? zoned : append(zoned, 'sector', newSector(zoned)).scenario
}
const newZone = (s: Scenario): ZoneDef => ({ id: freshId(s, 'zona'), name: freshName(s.zones, 'Zona'), level: 0, exposure: 0 })
const newSector = (s: Scenario): SectorDef => ({ id: freshId(s, 'sector'), name: freshName(s.sectors, 'Sector'), powered: true })

/** Estación vacía. La zona y la cota son las de la más cercana, que es lo que se espera del terreno. */
export function addStation(draft: Scenario, at: Point, grid: boolean): Added {
  const s = grounded(draft), p = snap(at, grid), far = (x: StationDef) => Math.hypot(x.x - p.x, x.y - p.y)
  const near = s.stations.reduce<StationDef | undefined>((m, x) => (!m || far(x) < far(m) ? x : m), undefined)
  return append(s, 'estacion', {
    id: freshId(s, 'estacion'), name: freshName(s.stations, 'Estación'), ...p, zone: near?.zone ?? s.zones[0]!.id, cota: near?.cota ?? 5,
    platform: 60, long: true, berths: 2, waiting: [],
  })
}
/** Une dos estaciones. La vía sigue el terreno de la más baja y toma la corriente de las vías que ya tocan allí. */
export function connect(draft: Scenario, a: Id, b: Id): Added | null {
  const s = grounded(draft), p = find(s, 'estacion', a), q = find(s, 'estacion', b)
  if (!p || !q || a === b) return null
  const low = q.cota < p.cota ? q : p, long = Math.hypot(p.x - q.x, p.y - q.y) || 1
  const around = s.tracks.find(t => [t.a, t.b].some(x => x === a || x === b))
  const twins = s.tracks.filter(t => (t.a === a && t.b === b) || (t.a === b && t.b === a)).length
  return append(s, 'tramo', tidy({
    id: freshId(s, 'via'), a, b, time: Math.max(1, Math.round(long / 200)), kind: 'llana' as const, double: false, zone: low.zone, cota: low.cota,
    sector: around?.sector ?? s.sectors[0]!.id,
    // Una segunda vía entre las mismas estaciones se aparta para que no tape a la primera.
    bend: twins ? { x: Math.round(((p.y - q.y) / long) * 34 * twins), y: Math.round(((q.x - p.x) / long) * 34 * twins) } : undefined,
  }))
}

const TRAIN_NAMES = ['Gaviota', 'Sardina', 'Ballena', 'Garza', 'Chorlito', 'Cachalote', 'Grillo', 'Nécora', 'Cormorán', 'Lubina', 'Marsopa', 'Pardela']
/** Añade un elemento con valores de partida. Devuelve null si le falta algo a lo que agarrarse, como una segunda zona para un paso. */
export function add(s: Scenario, kind: Exclude<Kind, 'estacion' | 'tramo'>, where?: Id): Added | null {
  const id = freshId(s, kind), zone = s.zones[0]?.id
  switch (kind) {
    case 'tren': {
      const room = (st: StationDef) => s.trains.filter(t => t.at === st.id).length < st.berths
      const at = where ?? (s.stations.find(st => !st.refuge && room(st)) ?? s.stations.find(room) ?? s.stations[0])?.id
      const name = TRAIN_NAMES.find(n => !s.trains.some(t => t.name === n)) ?? freshName(s.trains, 'Tren')
      return at === undefined ? null : append(s, kind, { id, name, cls: 'ligero', at, priority: Math.max(0, ...s.trains.map(t => t.priority).filter(Number.isFinite)) + 1 })
    }
    case 'zona': return append(s, kind, newZone(s))
    case 'sector': return append(s, kind, newSector(s))
    case 'paso': return s.zones[1] ? append(s, kind, { id, a: s.zones[0]!.id, b: s.zones[1].id, sill: 2, rate: 1 }) : null
    case 'fuente': return zone === undefined ? null : append(s, kind, { id, name: freshName(s.sources, 'Fuente'), zone, flow: 1, every: 1 })
    case 'bomba': return zone === undefined ? null : append(s, kind, { id, name: freshName(s.pumps, 'Bomba'), zone, rate: 1, duration: 3, uses: 1 })
    case 'cesion': return s.sectors[1] ? append(s, kind, { id, name: freshName(s.feeders, 'Cesión'), from: s.sectors[0]!.id, to: s.sectors[1].id, duration: 3 }) : null
    case 'compuerta': {
      const track = s.tracks.find(t => t.id === where)
      if (track) return append(s, kind, { id, name: `Compuerta de ${stationName(s, track.b)}`.slice(0, LIMITS.name), track: track.id, delay: 0, reversible: false })
      const link = s.links.find(k => !s.gates.some(g => g.link === k.id)) ?? s.links[0]
      return link ? append(s, kind, { id, name: freshName(s.gates, 'Compuerta'), link: link.id, delay: 0, reversible: false }) : null
    }
    case 'suceso': return append(s, kind, eventOf(s, { id, turn: 1, notice: 1 }, 'personas'))
    case 'objetivo': return append(s, kind, objectiveOf(s, id, 'flota-a-salvo'))
    case 'radio': return append(s, kind, { id, who: 'control', turn: 0, text: 'Escribe aquí el mensaje.' })
  }
}

/** Suceso de otro tipo, con el mismo turno y el mismo aviso. */
export function eventOf(s: Scenario, base: Pick<EventDef, 'id' | 'turn' | 'notice' | 'chance' | 'text'>, type: EventType): EventDef {
  const { id, turn, notice, chance, text } = base, common = tidy({ id, turn, notice, chance, text })
  switch (type) {
    case 'personas': return { ...common, type, station: s.stations.find(x => !x.refuge)?.id ?? '', n: 20 }
    case 'corte': case 'restablece': return { ...common, type, sector: s.sectors[0]?.id ?? '' }
    case 'oleada': return { ...common, type, amount: 1 }
    case 'caudal': return { ...common, type, source: s.sources[0]?.id ?? '', flow: (s.sources[0]?.flow ?? 0) + 1 }
    case 'obstaculo': return { ...common, type, track: s.tracks[0]?.id ?? '', turns: 2 }
  }
}
/** Objetivo secundario de otro tipo, con una frase que lo explica. */
export function objectiveOf(s: Scenario, id: Id, type: SecondaryDef['type']): SecondaryDef {
  const crowd = (s.stations.find(x => groupSize(x.waiting) > 0) ?? s.stations.find(x => !x.refuge))?.id ?? '', refuge = s.stations.find(x => x.refuge)?.id ?? ''
  switch (type) {
    case 'trenes-fuera': return { id, type, text: `Sacar todos los trenes de ${stationName(s, crowd)}`, stations: crowd ? [crowd] : [], tracks: [] }
    case 'espera-maxima': return { id, type, text: 'Que ningún tren pierda dos turnos esperando', turns: 2 }
    case 'grupo-en-refugio': return { id, type, text: `Llevar al grupo prioritario a ${stationName(s, refuge)}`, refuge, n: 10 }
    case 'estacion-seca': return { id, type, text: `Que el agua no llegue a ${stationName(s, crowd)}`, station: crowd }
    case 'entrega-en-cesion': return { id, type, text: 'Bajar a 20 personas de una vez mientras dura una cesión', n: 20 }
    case 'flota-a-salvo': return { id, type, text: 'Que ningún tren acabe parado en la vía ni en una estación inundada' }
    case 'evacuar-origen': return { id, type, text: `Poner a salvo a todas las personas de ${stationName(s, crowd)}`, station: crowd }
    case 'pocas-intervenciones': return { id, type, text: 'Usar como mucho dos intervenciones', n: 2 }
  }
}

// ── Personas ────────────────────────────────────────────────────────────────

const isKind = (kind: GroupKind) => (g: GroupDef) => (g.kind ?? 'general') === kind
export const groupSize = (groups: readonly GroupDef[], kind?: GroupKind): number => groups.reduce((n, g) => n + (!kind || isKind(kind)(g) ? g.n : 0), 0)
/** Los mismos grupos con `n` personas de una clase. Con 0, el grupo desaparece. */
export function resize(groups: readonly GroupDef[], kind: GroupKind, n: number): GroupDef[] {
  const at = groups.findIndex(isKind(kind)), rest = groups.filter((g, i) => i === at || !isKind(kind)(g))
  if (n === 0) return rest.filter(g => !isKind(kind)(g))
  return at < 0 ? [...rest, kind === 'general' ? { n } : { n, kind }] : rest.map(g => (isKind(kind)(g) ? { ...g, n } : g))
}
/** En un refugio no espera nadie: al convertir una estación en refugio, su andén se vacía. */
export const setRefuge = (s: Scenario, id: Id, on: boolean): Scenario => patch(s, 'estacion', id, on ? { refuge: { capacity: 60 }, waiting: [] } : { refuge: undefined })

// ── Borrar ──────────────────────────────────────────────────────────────────

export interface Removal {
  scenario: Scenario
  /** Lo que desaparece con el elemento, sin contarlo a él. */
  lost: string[]
  /** Lo que se queda, pero cambia. */
  changed: string[]
}
/** Una zona y un sector tienen que quedar siempre: estaciones y vías no pueden existir sin ellos. */
export const canRemove = (s: Scenario, kind: Kind): boolean => (kind !== 'zona' && kind !== 'sector') || items(s, kind).length > 1

/** Borra un elemento y arregla las referencias. Lo que solo tenía sentido con él se va con él; estaciones y vías nunca
 *  desaparecen por borrar una zona o un sector: pasan al primero que quede. */
export function removal(draft: Scenario, kind: Kind, id: Id): Removal {
  let s = draft
  const lost: string[] = [], changed: string[] = []
  const take = <K extends Kind>(k: K, goes: (x: Items[K]) => boolean): void => {
    for (const x of items(s, k).filter(goes)) { lost.push(titleOf(draft, k, x)); drop(k, x.id) }
  }
  const drop = (k: Kind, gone: Id): void => {
    const list: readonly { id: Id }[] = items(s, k), at = list.findIndex(x => x.id === gone)
    if (at < 0) return
    s = withItems(s, k, list.filter((_, i) => i !== at) as unknown as Items[typeof k][])
    // Con el identificador repetido, las referencias valen para el que queda.
    if (!find(s, k, gone)) cascade(k, gone)
  }
  const outOf = (field: 'stations' | 'tracks', gone: Id): void => {
    for (const o of s.secondary) if (o.type === 'trenes-fuera' && o[field].includes(gone)) {
      const next = { ...o, [field]: o[field].filter(x => x !== gone) }
      if (next.stations.length + next.tracks.length) s = patch(s, 'objetivo', o.id, next)
      else take('objetivo', x => x.id === o.id)
    }
  }
  const cascade = (k: Kind, gone: Id): void => {
    switch (k) {
      case 'estacion':
        take('tramo', t => t.a === gone || t.b === gone)
        take('tren', t => t.at === gone)
        take('suceso', e => e.type === 'personas' && e.station === gone)
        take('objetivo', o => ((o.type === 'estacion-seca' || o.type === 'evacuar-origen') && o.station === gone) || (o.type === 'grupo-en-refugio' && o.refuge === gone))
        outOf('stations', gone)
        break
      case 'tramo':
        take('compuerta', g => g.track === gone)
        take('suceso', e => e.type === 'obstaculo' && e.track === gone)
        outOf('tracks', gone)
        break
      case 'zona': {
        const next = s.zones[0]?.id
        take('paso', l => l.a === gone || l.b === gone)
        take('fuente', f => f.zone === gone)
        take('bomba', p => p.zone === gone)
        if (next === undefined) break
        const here = s.stations.filter(x => x.zone === gone).length + s.tracks.filter(x => x.zone === gone).length + s.sectors.filter(x => x.substation?.zone === gone).length
        if (here) changed.push(`${here === 1 ? '1 elemento del mapa pasa' : `${here} elementos del mapa pasan`} a la zona ${zoneName(s, next)}`)
        const move = <T extends { zone: Id }>(x: T): T => (x.zone === gone ? { ...x, zone: next } : x)
        s = { ...s, stations: s.stations.map(move), tracks: s.tracks.map(move), sectors: s.sectors.map(x => (x.substation ? { ...x, substation: move(x.substation) } : x)) }
        break
      }
      case 'paso':
        take('compuerta', g => g.link === gone && g.track === undefined)
        for (const g of s.gates) if (g.link === gone) { changed.push(`${g.name} deja de frenar el agua`); s = patch(s, 'compuerta', g.id, { link: undefined }) }
        break
      case 'fuente': take('suceso', e => e.type === 'caudal' && e.source === gone); break
      case 'sector': {
        const next = s.sectors[0]?.id
        take('cesion', f => f.from === gone || f.to === gone)
        take('suceso', e => (e.type === 'corte' || e.type === 'restablece') && e.sector === gone)
        if (next === undefined) break
        const here = s.tracks.filter(t => t.sector === gone).length + s.pumps.filter(p => p.sector === gone).length
        if (here) changed.push(`${here === 1 ? '1 vía o bomba pasa' : `${here} vías y bombas pasan`} al sector ${s.sectors[0]!.name}`)
        s = { ...s, tracks: s.tracks.map(t => (t.sector === gone ? { ...t, sector: next } : t)), pumps: s.pumps.map(p => (p.sector === gone ? { ...p, sector: next } : p)) }
        break
      }
      default:
    }
    take('radio', r => r.on?.ref === gone)
    const steps = s.tutorial?.filter(t => !refersTo(t, gone))
    if (steps && steps.length < s.tutorial!.length) {
      for (const t of s.tutorial!) if (refersTo(t, gone)) lost.push(`Paso del tutorial «${t.title}»`)
      s = tidy({ ...s, tutorial: steps.length ? steps : undefined })
    }
  }
  drop(kind, id)
  return { scenario: s, lost, changed }
}
const refersTo = ({ done: d, point }: TutorialStepDef, id: Id): boolean =>
  point === id || ('train' in d && d.train === id) || ('to' in d && d.to === id) || ('ref' in d && d.ref === id)

// ── Dibujar un borrador a medias ────────────────────────────────────────────

/** Versión del borrador que el motor y el plano pueden montar aunque esté a medias: sin lo que no tiene dónde apoyarse. */
export function drawable(s: Scenario): Scenario {
  const unique = <T extends { id: Id }>(list: readonly T[]): T[] => { const seen = new Set<Id>(); return list.filter(x => !seen.has(x.id) && seen.add(x.id)) }
  const int = (n: number, fallback: number) => (Number.isFinite(n) ? Math.max(0, Math.round(n)) : fallback)
  const crowd = (g: readonly GroupDef[]) => g.map(x => ({ ...x, n: int(x.n, 0) }))
  const zones = unique(s.zones).map(z => ({ ...z, level: int(z.level, 0) }))
  if (!zones.length) zones.push({ id: 'zona', name: 'Sin zona', level: 0, exposure: 0 })
  const has = (list: readonly { id: Id }[], id: Id | undefined) => list.some(x => x.id === id)
  const zone = (id: Id) => (has(zones, id) ? id : zones[0]!.id)
  const stations = unique(s.stations).filter(x => Number.isFinite(x.x) && Number.isFinite(x.y))
    .map(x => ({ ...x, zone: zone(x.zone), cota: int(x.cota, 1), waiting: x.refuge ? [] : crowd(x.waiting), ...(x.refuge && { refuge: { capacity: int(x.refuge.capacity, 0) } }) }))
  const tracks = unique(s.tracks).filter(t => t.a !== t.b && has(stations, t.a) && has(stations, t.b))
    .map(t => ({ ...t, zone: zone(t.zone), cota: int(t.cota, 1), time: Math.max(1, Math.min(LIMITS.time, int(t.time, 1))), bend: t.bend && Number.isFinite(t.bend.x + t.bend.y) ? t.bend : undefined }))
  const links = unique(s.links).filter(k => k.a !== k.b && has(zones, k.a) && has(zones, k.b))
  const gates = unique(s.gates).map(g => ({ ...g, track: has(tracks, g.track) ? g.track : undefined, link: has(links, g.link) ? g.link : undefined })).filter(g => g.track ?? g.link)
  const sectors = unique(s.sectors).map(x => (x.substation && !has(zones, x.substation.zone) ? { ...x, substation: undefined } : x))
  return {
    ...s, zones, stations, tracks, links, gates, sectors, sources: unique(s.sources).filter(f => has(zones, f.zone)), pumps: [], feeders: [],
    trains: unique(s.trains).filter(t => has(stations, t.at)).map(t => ({ ...t, onboard: crowd(t.onboard ?? []) })),
    events: [], secondary: [], radio: [], tutorial: undefined,
  }
}

// ── El agua si no se toca nada ──────────────────────────────────────────────

/** Nivel más alto que ha tenido cada zona al acabar cada turno, sin una sola orden. El primero es el de partida.
 *  Los sucesos que pueden no ocurrir no cuentan. Solo para borradores sin errores. */
export function untouchedWater(s: Scenario): Record<Id, number>[] {
  const b = compile(s), events = b.events.filter(e => e.chance === undefined || e.chance >= 100)
  let now = initialState(b)
  const out = [now.levels]
  while (now.phase === 'jugando') {
    const r = resolveTurn(b, now, [], { events })
    if (!r.ok) break
    now = r.state
    const top = out.at(-1)!
    out.push(Object.fromEntries(Object.entries(now.levels).map(([z, n]) => [z, Math.max(n, top[z] ?? 0)])))
  }
  return out
}
/** Turno al final del cual el agua llega a una cota: 0 si ya estaba, null si no llega. */
export function floodTurn(water: readonly Record<Id, number>[], x: { zone: Id; cota: number }): number | null {
  const at = water.findIndex(levels => (levels[x.zone] ?? 0) >= x.cota)
  return at < 0 ? null : at
}

/** Todas las personas de la misión: en los andenes, a bordo y por llegar. Lo que está sin rellenar no suma. */
export const population = (s: Scenario): number =>
  [...s.stations.flatMap(x => (x.refuge ? [] : x.waiting)), ...s.trains.flatMap(t => t.onboard ?? []), ...s.events.filter(e => e.type === 'personas')]
    .reduce((n, g) => n + (Number.isFinite(g.n) ? g.n : 0), 0)
export const shelter = (s: Scenario): number => s.stations.reduce((n, x) => n + (x.refuge && Number.isFinite(x.refuge.capacity) ? x.refuge.capacity : 0), 0)

// ── Historial ───────────────────────────────────────────────────────────────

export interface History { past: readonly Scenario[]; now: Scenario; future: readonly Scenario[]; tag: string | null; at: number }
export const begin = (now: Scenario): History => ({ past: [], now, future: [], tag: null, at: 0 })
const KEEP = 200, PAUSE = 1200
/** Apunta un cambio. Los seguidos sobre lo mismo, como teclear un nombre, se deshacen de una vez. */
export function record(h: History, next: Scenario, tag: string | null, at: number): History {
  if (next === h.now) return h
  const same = tag !== null && tag === h.tag && at - h.at < PAUSE
  return { past: same ? h.past : [...h.past, h.now].slice(-KEEP), now: next, future: [], tag, at }
}
export const undo = (h: History): History => (h.past.length ? { past: h.past.slice(0, -1), now: h.past.at(-1)!, future: [h.now, ...h.future], tag: null, at: 0 } : h)
export const redo = (h: History): History => (h.future.length ? { past: [...h.past, h.now], now: h.future[0]!, future: h.future.slice(1), tag: null, at: 0 } : h)
