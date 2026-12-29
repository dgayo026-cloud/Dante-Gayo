// Constructor de escenarios pequeños para las pruebas del motor: solo se escribe lo que importa en cada una.
import {
  balance, canOpenDoors, CLASSES, classAllowed, compile, count, fieldCount, initialState, must, otherEnd, planRoutes, forecast, resolveTurn, Rng, routeOrigin,
  toLegs, validateOrders,
  type Board, type GameEvent, type GameState, type Id, type Leg, type Order, type Scenario, type SecondaryDef, type StationDef, type StopMode, type TrackDef,
  type TrainDef, type TurnResult, type ZoneDef,
} from '../../src/engine/index.ts'

export type Resolved = Extract<TurnResult, { ok: true }>

/** Estación seca, larga, con dos andenes y sin nadie, salvo lo que se diga. */
export const st = (id: Id, extra: Partial<StationDef> = {}): StationDef =>
  ({ id, name: id, x: 0, y: 0, zone: 'seca', cota: 99, platform: 500, long: true, berths: 2, waiting: [], ...extra })
export const refuge = (id: Id, capacity: number, extra: Partial<StationDef> = {}): StationDef => st(id, { refuge: { capacity }, ...extra })
/** Vía sencilla, seca, de un turno y con corriente, salvo lo que se diga. */
export const tk = (id: Id, a: Id, b: Id, extra: Partial<TrackDef> = {}): TrackDef =>
  ({ id, a, b, time: 1, kind: 'llana', double: false, zone: 'seca', cota: 99, sector: 'red', ...extra })
export const tn = (id: Id, at: Id, extra: Partial<TrainDef> = {}): TrainDef => ({ id, name: id, cls: 'metropolitano', at, priority: 1, ...extra })
export const zone = (id: Id, level = 0, exposure = 0): ZoneDef => ({ id, name: id, level, exposure })

/** Si nadie espera ni viaja, añade una estación sin vías con una persona: la misión acaba en cuanto no queda nadie. */
export function scenario(parts: Partial<Scenario> & Pick<Scenario, 'stations' | 'tracks'>): Scenario {
  const { zones = [], sectors = [], ...rest } = parts
  const anyone = parts.stations.some(s => s.waiting.length) || parts.trains?.some(t => t.onboard?.length) || parts.events?.some(e => e.type === 'personas')
  return {
    schema: 1, id: 'prueba', name: 'Prueba', tagline: '', briefing: '', clock: '00:00', turns: 12, interventions: 2, seed: 'prueba',
    objective: 1, secondary: [], horizon: 3, links: [], sources: [], gates: [], pumps: [], feeders: [], trains: [], events: [], radio: [],
    ...rest,
    stations: anyone ? parts.stations : [...parts.stations, st('fuera', { waiting: [{ n: 1 }] })],
    zones: [zone('seca'), ...zones],
    sectors: [{ id: 'red', name: 'red', powered: true }, ...sectors],
  }
}

/** Ruta de un tren por una lista de estaciones contiguas. Cada una puede llevar su parada: «B:pasa». */
export function route(b: Board, s: GameState, train: Id, stops: readonly string[], here: StopMode = 'para'): Order {
  let at = routeOrigin(s.trains[train]!)
  const legs: Leg[] = stops.map(stop => {
    const [to = '', mode = 'para'] = stop.split(':')
    const track = b.at.get(at)?.find(t => otherEnd(t, at) === to)
    if (!track) throw new Error(`No hay vía de ${at} a ${to}`)
    at = to
    return { track: track.id, to, mode: mode as StopMode }
  })
  return { type: 'ruta', train, legs, here }
}
export const close = (gate: Id): Order => ({ type: 'compuerta', gate, action: 'cerrar' })
export const open = (gate: Id): Order => ({ type: 'compuerta', gate, action: 'abrir' })

/** Partida que se lleva a mano: cada `turn` resuelve uno y falla si la cola no vale. */
export class Play {
  readonly b: Board
  state: GameState
  last: Resolved | null = null
  readonly history: Order[][] = []
  constructor(source: Scenario) { this.b = compile(source); this.state = initialState(this.b) }
  /** Un texto como «T A B:pasa» es la ruta del tren T por A y B. */
  turn(...orders: (Order | string)[]): Resolved {
    const queue = orders.map(o => {
      if (typeof o !== 'string') return o
      const [train = '', ...stops] = o.split(' ')
      return route(this.b, this.state, train, stops)
    })
    const r = resolveTurn(this.b, this.state, queue)
    if (!r.ok) throw new Error(`Cola no válida: ${JSON.stringify(r.issues)}`)
    this.history.push(queue)
    this.state = r.state
    this.last = r
    return r
  }
  pass(n = 1): this { for (let i = 0; i < n; i++) this.turn(); return this }
  train(id: Id) { return this.state.trains[id]! }
  /** Estación en la que está, o «vía>destino@avance/total». */
  where(id: Id): string {
    const p = this.train(id).place
    return p.kind === 'station' ? p.station : `${p.track}>${p.to}@${p.progress}/${p.total}`
  }
  aboard(id: Id): number { return count(this.train(id).onboard) }
  waiting(id: Id): number { return count(this.state.waiting[id] ?? []) }
  sheltered(id: Id): number { return count(this.state.sheltered[id] ?? []) }
  events(type: GameEvent['type']): GameEvent[] { return this.last?.events.filter(e => e.type === type) ?? [] }
}

export function deepFreeze<T>(x: T): T {
  if (x && typeof x === 'object' && !Object.isFrozen(x)) { Object.freeze(x); for (const v of Object.values(x)) deepFreeze(v) }
  return x
}

/** El mismo escenario con todas sus listas de elementos en otro orden y las vías y los pasos dados la vuelta.
 *  La gente que espera no se baraja: ahí el orden es el de llegada y sí significa algo. */
export function shuffled(s: Scenario, seed: string): Scenario {
  const rng = new Rng(seed)
  const flip = <T extends { a: Id; b: Id }>(list: readonly T[]): T[] => rng.shuffle(list).map(x => (rng.chance(50) ? { ...x, a: x.b, b: x.a } : x))
  return {
    ...s,
    zones: rng.shuffle(s.zones), links: flip(s.links), sources: rng.shuffle(s.sources), stations: rng.shuffle(s.stations), tracks: flip(s.tracks),
    gates: rng.shuffle(s.gates), pumps: rng.shuffle(s.pumps), sectors: rng.shuffle(s.sectors), feeders: rng.shuffle(s.feeders), trains: rng.shuffle(s.trains),
    events: rng.shuffle(s.events), secondary: rng.shuffle(s.secondary),
  }
}

// ── Partidas pseudoaleatorias ───────────────────────────────────────────────

const MODES: readonly StopMode[] = ['para', 'para', 'para', 'pasa', 'prioritario', 'deja']

function randomMode(b: Board, station: Id, rng: Rng): StopMode {
  const mode = rng.pick(MODES)
  return mode === 'deja' && !must(b.station, station).transfer ? 'para' : mode
}

/** Paseo al azar por vías que la clase admite, sin mirar si están libres, secas o con corriente. */
function wander(b: Board, train: Id, from: Id, rng: Rng): Leg[] {
  const legs: Leg[] = [], cls = must(b.train, train).cls
  let at = from
  for (let n = rng.int(0, 5); n > 0; n--) {
    const exits = (b.at.get(at) ?? []).filter(t => classAllowed(t, cls))
    if (!exits.length) break
    const track = rng.pick(exits)
    at = otherEnd(track, at)
    legs.push({ track: track.id, to: at, mode: randomMode(b, at, rng) })
  }
  return legs
}

/** Una cola válida con trenes y órdenes de campo elegidos al azar. Mitad de rutas, del buscador; la otra mitad, paseos. */
export function randomQueue(b: Board, s: GameState, rng: Rng): Order[] {
  const queue: Order[] = []
  const field: Order[] = [
    ...b.gates.flatMap(g => [close(g.id), open(g.id)]),
    ...b.pumps.map((p): Order => ({ type: 'bomba', pump: p.id })),
    ...b.feeders.map((f): Order => ({ type: 'cesion', feeder: f.id })),
  ]
  for (const o of rng.shuffle(field)) {
    if (!rng.chance(12) || fieldCount(queue) >= b.scenario.interventions) continue
    if (!validateOrders(b, s, [...queue, o]).length) queue.push(o)
  }
  for (const d of b.trains) {
    const t = s.trains[d.id]!, busy = t.route.length > 0
    if (!rng.chance(busy ? 12 : 65)) continue
    const here = randomMode(b, routeOrigin(t), rng)
    if (rng.chance(50)) {
      const plan = planRoutes(b, s, forecast(b, s, queue), d.id, rng.pick(b.stations).id)
      if (plan.ok) { queue.push({ type: 'ruta', train: d.id, legs: toLegs(rng.pick(plan.options).legs), here }); continue }
    }
    queue.push({ type: 'ruta', train: d.id, legs: wander(b, d.id, routeOrigin(t), rng), here })
  }
  return rng.shuffle(queue)
}

/** Lo que tiene que ser cierto al acabar cualquier turno, se haya ordenado lo que se haya ordenado.
 *  Sin `expect`: se llama miles de veces y cada uno cuesta más que resolver el turno. */
export function checkInvariants(b: Board, s: GameState): void {
  const sure = (ok: boolean, what: string) => { if (!ok) throw new Error(`Turno ${s.turn}: ${what}`) }
  const seen = balance(b, s)
  sure(seen.total === seen.initial + seen.entered, `hay ${seen.total} personas y deberían ser ${seen.initial + seen.entered}`)
  for (const id in s.levels) sure(Number.isInteger(s.levels[id]) && s.levels[id]! >= 0, `nivel ${s.levels[id]} en ${id}`)
  for (const list of [...Object.values(s.waiting), ...Object.values(s.sheltered), ...Object.values(s.trains).map(t => t.onboard)]) {
    for (const g of list) sure(g.n > 0, `grupo ${g.id} con ${g.n}`)
    sure(new Set(list.map(g => g.id)).size === list.length, 'grupo repetido en una lista')
  }
  for (const r of b.refuges) sure(count(s.sheltered[r.id]!) <= r.refuge!.capacity, `${r.id} supera su aforo`)

  const slots = new Map<string, Id>(), load = new Map<Id, number>(), inside = new Map<Id, number>(), start = new Map<Id, number>()
  const add = (m: Map<Id, number>, id: Id) => m.set(id, (m.get(id) ?? 0) + 1)
  for (const d of b.trains) {
    const t = s.trains[d.id]!, p = t.place
    sure(count(t.onboard) <= CLASSES[d.cls].capacity, `${d.id} lleva ${count(t.onboard)}`)
    add(start, d.at)
    add(load, p.kind === 'station' ? p.station : p.to)
    if (p.kind === 'station') { add(inside, p.station); continue }
    const def = must(b.track, p.track), key = def.double ? `${p.track}>${p.from}` : p.track
    sure(!slots.has(key), `${d.id} y ${slots.get(key)} comparten ${key}`)
    slots.set(key, d.id)
    sure(classAllowed(def, d.cls), `${d.id} no cabe por ${p.track}`)
    sure(p.progress > 0 && p.progress < p.total, `${d.id} va por ${p.progress} de ${p.total}`)
    for (const g of b.gatesOfTrack.get(p.track) ?? []) sure(s.gates[g.id] === 'abierta', `${g.id} ${s.gates[g.id]} con ${d.id} dentro`)
  }
  // De camino puede haber más que andenes si alguno se quedó parado en la vía. Dentro, nunca.
  for (const [id, n] of inside) sure(n <= Math.max(must(b.station, id).berths, start.get(id) ?? 0), `${n} trenes en ${id}`)
  for (const id in s.tracks) sure((s.tracks[id]!.crossings ?? 0) >= 0 && s.tracks[id]!.blocked >= 0, `contadores de ${id}: ${JSON.stringify(s.tracks[id])}`)
  for (const id in s.pumps) sure(s.pumps[id]!.left >= 0 && s.pumps[id]!.uses >= 0, `contadores de ${id}`)
  for (const id in s.feeders) sure(s.feeders[id]!.left >= 0, `contador de ${id}`)

  for (const e of s.log) {
    if (e.turn !== s.turn) continue
    // Nadie sube o baja donde las puertas no se pueden abrir.
    if (e.type === 'sube' || e.type === 'baja' || e.type === 'transbordo') sure(canOpenDoors(must(b.station, e.station!), must(b.train, e.train!).cls), `${e.train} abre en ${e.station}`)
    if (e.type !== 'espera') continue
    // Nadie espera sin motivo: o su vía la ha usado otro, o su andén está completo.
    const def = must(b.track, e.track!), to = s.trains[e.train!]!.place.kind === 'track' ? e.station! : otherEnd(def, e.station!)
    if (e.reason === 'anden-lleno') sure((load.get(to) ?? 0) >= must(b.station, to).berths, `${e.train} espera un andén libre en ${to}`)
    if (e.reason === 'via-ocupada') sure(s.log.some(x => x.turn === s.turn && x.train === e.other && x.track === def.id) || slots.get(def.double ? `${def.id}>${e.station}` : def.id) === e.other, `${e.train} espera por ${def.id}, que está libre`)
  }
}

// ── Escenarios variados para partidas largas ────────────────────────────────

const flota = (text: string): SecondaryDef => ({ id: 'flota', type: 'flota-a-salvo', text })

/** Anillo de vía sencilla con agua en ciclo, tres compuertas distintas y bombas. */
export const anillo: Scenario = scenario({
  id: 'anillo', turns: 24, interventions: 2, seed: 'anillo', objective: 60, secondary: [flota('')],
  zones: [zone('n', 0, 1), zone('e', 3, 1), zone('s', 1), zone('o', 0), zone('lejos', 2)],
  links: [
    { id: 'ne', a: 'n', b: 'e', sill: 1, rate: 2 }, { id: 'es', a: 'e', b: 's', sill: 1, rate: 1 },
    { id: 'so', a: 's', b: 'o', sill: 2, rate: 2 }, { id: 'on', a: 'o', b: 'n', sill: 2, rate: 1 },
  ],
  sources: [{ id: 'mar', name: 'mar', zone: 'e', flow: 1, every: 1 }, { id: 'rio', name: 'rio', zone: 's', flow: 1, every: 3 }],
  stations: [
    st('A', { zone: 'n', cota: 7, waiting: [{ n: 40 }, { n: 12, kind: 'prioritario' }], berths: 1 }), st('B', { zone: 'e', cota: 9, waiting: [{ n: 70 }] }),
    st('C', { zone: 's', cota: 8, waiting: [{ n: 25 }], berths: 1 }), st('D', { zone: 'o', cota: 6, waiting: [{ n: 9 }], transfer: true, platform: 30 }),
    refuge('R', 90), refuge('Q', 30, { berths: 1 }),
  ],
  tracks: [
    tk('ab', 'A', 'B', { zone: 'n', cota: 4, time: 3 }), tk('bc', 'B', 'C', { zone: 'e', cota: 8 }), tk('cd', 'C', 'D', { zone: 's', cota: 6, time: 2 }),
    tk('da', 'D', 'A', { zone: 'o', cota: 5 }), tk('ar', 'A', 'R', { time: 3, kind: 'rampa' }), tk('dq', 'D', 'Q', { double: true }), tk('qr', 'Q', 'R', { time: 2 }),
  ],
  gates: [
    { id: 'g1', name: 'g1', track: 'ab', link: 'ne', delay: 0, reversible: false }, { id: 'g2', name: 'g2', track: 'cd', link: 'so', delay: 1, reversible: true },
    { id: 'g3', name: 'g3', link: 'es', delay: 1, reversible: false },
  ],
  pumps: [{ id: 'p1', name: 'p1', zone: 'n', rate: 2, duration: 3, uses: 2 }, { id: 'p2', name: 'p2', zone: 's', rate: 1, duration: 2, uses: 3 }],
  trains: [tn('T1', 'A'), tn('T2', 'D', { cls: 'ligero', priority: 2 }), tn('T3', 'R', { priority: 2 }), tn('T4', 'B', { cls: 'evacuacion', priority: 2 })],
  events: [
    { id: 'gente', type: 'personas', station: 'C', n: 33, turn: 5, notice: 2 }, { id: 'ola', type: 'oleada', amount: 1, turn: 9, notice: 1 },
    { id: 'ola2', type: 'oleada', amount: 2, turn: 14, notice: 2, chance: 50 }, { id: 'calma', type: 'caudal', source: 'mar', flow: 0, turn: 16, notice: 0 },
  ],
})

/** Tres sectores con cesiones cruzadas, una subestación que se inunda, cortes y una bomba que depende de la corriente. */
export const cesiones: Scenario = scenario({
  id: 'cesiones', turns: 22, interventions: 2, seed: 'cesiones', objective: 80, secondary: [{ id: 'c', type: 'entrega-en-cesion', n: 20, text: '' }],
  zones: [zone('baja', 1, 1), zone('media')],
  links: [{ id: 'w', a: 'baja', b: 'media', sill: 2, rate: 1 }],
  sources: [{ id: 'mar', name: 'mar', zone: 'baja', flow: 1, every: 2 }],
  sectors: [{ id: 'x', name: 'x', powered: true, substation: { zone: 'baja', cota: 5 } }, { id: 'y', name: 'y', powered: false }, { id: 'z', name: 'z', powered: true }],
  stations: [
    st('A', { waiting: [{ n: 50 }], zone: 'baja', cota: 9 }), st('B', { waiting: [{ n: 30 }, { n: 20, kind: 'prioritario' }], transfer: true, platform: 40 }),
    st('C', { waiting: [{ n: 64 }], long: false }), refuge('R', 120), refuge('Q', 25, { long: false, berths: 1 }),
  ],
  tracks: [
    tk('ab', 'A', 'B', { sector: 'x', time: 3, zone: 'baja', cota: 8 }), tk('bc', 'B', 'C', { sector: 'y', time: 2 }), tk('br', 'B', 'R', { sector: 'z', time: 2, double: true }),
    tk('cq', 'C', 'Q', { sector: 'y' }), tk('cr', 'C', 'R', { sector: 'x', time: 4, classes: ['ligero', 'metropolitano'] }),
  ],
  pumps: [{ id: 'p', name: 'p', zone: 'baja', rate: 2, duration: 4, uses: 2, sector: 'z' }],
  feeders: [{ id: 'zy', name: 'zy', from: 'z', to: 'y', duration: 3 }, { id: 'xy', name: 'xy', from: 'x', to: 'y', duration: 2 }, { id: 'zx', name: 'zx', from: 'z', to: 'x', duration: 3 }],
  trains: [tn('T1', 'B'), tn('T2', 'C', { cls: 'ligero' }), tn('T3', 'R', { cls: 'evacuacion', onboard: [{ n: 11 }] }), tn('T4', 'A', { priority: 3 })],
  events: [
    { id: 'apagon', type: 'corte', sector: 'z', turn: 6, notice: 1 }, { id: 'vuelve', type: 'restablece', sector: 'z', turn: 10, notice: 3 },
    { id: 'luz', type: 'restablece', sector: 'y', turn: 12, notice: 2, chance: 60 }, { id: 'mas', type: 'personas', station: 'A', n: 21, kind: 'prioritario', turn: 4, notice: 0 },
  ],
})

/** Red densa con muchos trenes, andenes de uno, transbordos con andén pequeño y refugios que se llenan. */
export const cruces: Scenario = scenario({
  id: 'cruces', turns: 20, interventions: 1, seed: 'cruces', objective: 100, secondary: [{ id: 'e', type: 'espera-maxima', turns: 4, text: '' }],
  stations: [
    st('A', { waiting: [{ n: 33 }], berths: 1 }), st('B', { waiting: [{ n: 80 }, { n: 5, kind: 'prioritario' }], berths: 1, transfer: true, platform: 90 }),
    st('C', { waiting: [{ n: 17 }], berths: 1 }), st('D', { waiting: [{ n: 44 }], transfer: true, platform: 50 }), refuge('R', 50, { berths: 1 }), refuge('Q', 95),
  ],
  tracks: [
    tk('ab', 'A', 'B', { double: true }), tk('bc', 'B', 'C', { double: true }), tk('ca', 'C', 'A', { double: true }), tk('bd', 'B', 'D', { time: 2 }),
    tk('dr', 'D', 'R'), tk('ar', 'A', 'R', { time: 2 }), tk('dq', 'D', 'Q', { time: 3, double: true }), tk('cq', 'C', 'Q', { time: 2 }), tk('ad', 'A', 'D'),
  ],
  trains: [tn('T1', 'A'), tn('T2', 'B', { cls: 'ligero' }), tn('T3', 'C'), tn('T4', 'D', { cls: 'evacuacion' }), tn('T5', 'Q', { priority: 2 }), tn('T6', 'D', { cls: 'ligero', priority: 0 })],
  events: [{ id: 'llega', type: 'personas', station: 'A', n: 30, turn: 6, notice: 2 }, { id: 'llega2', type: 'personas', station: 'D', n: 30, turn: 6, notice: 2 }],
})

/** Puentes que se agotan, obstáculos, oleadas inciertas, una compuerta ya cerrada y andenes cortos. */
export const puentes: Scenario = scenario({
  id: 'puentes', turns: 22, interventions: 1, seed: 'puentes', objective: 70, secondary: [{ id: 's', type: 'estacion-seca', station: 'B', text: '' }],
  zones: [zone('ria', 2, 2), zone('vega', 0, 1)],
  links: [{ id: 'paso', a: 'ria', b: 'vega', sill: 1, rate: 3 }, { id: 'paso2', a: 'vega', b: 'ria', sill: 3, rate: 1 }],
  sources: [{ id: 'mar', name: 'mar', zone: 'ria', flow: 1, every: 2 }],
  stations: [
    st('A', { waiting: [{ n: 90 }], zone: 'ria', cota: 12 }), st('B', { waiting: [{ n: 28 }], long: false, zone: 'vega', cota: 7 }), st('C', { waiting: [{ n: 41 }], transfer: true }),
    refuge('R', 200), refuge('Q', 20, { berths: 1 }),
  ],
  tracks: [
    tk('p1', 'A', 'B', { kind: 'puente', crossings: 4, time: 2, zone: 'ria', cota: 9 }), tk('p2', 'A', 'C', { kind: 'puente', crossings: 1, time: 3, double: true }),
    tk('p3', 'B', 'C', { kind: 'puente', crossings: 6, zone: 'vega', cota: 6 }), tk('cr', 'C', 'R', { time: 2, double: true }), tk('bq', 'B', 'Q'), tk('bajo', 'B', 'R', { time: 2, kind: 'tunel', zone: 'vega', cota: 5 }),
  ],
  gates: [{ id: 'g', name: 'g', track: 'bajo', link: 'paso', delay: 0, reversible: true, closed: true }, { id: 'h', name: 'h', track: 'p3', delay: 1, reversible: true }],
  trains: [tn('T1', 'A'), tn('T2', 'C', { cls: 'evacuacion', priority: 2 }), tn('T3', 'R', { cls: 'ligero' })],
  events: [
    { id: 'arbol', type: 'obstaculo', track: 'cr', turns: 2, turn: 3, notice: 2 }, { id: 'arbol2', type: 'obstaculo', track: 'p3', turns: 3, turn: 8, notice: 0, chance: 70 },
    { id: 'ola', type: 'oleada', amount: 1, turn: 7, notice: 2, chance: 40 }, { id: 'quiza', type: 'personas', station: 'C', n: 26, turn: 10, notice: 1, chance: 50 },
    { id: 'sube', type: 'caudal', source: 'mar', flow: 2, turn: 11, notice: 1 },
  ],
})

export const VARIED: readonly Scenario[] = [anillo, cesiones, cruces, puentes]
