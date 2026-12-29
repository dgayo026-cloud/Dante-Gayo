import { describe, expect, it } from 'vitest'
import {
  arrivals, compile, forecast, initialState, planRoutes, resolveTurn, Rng, toLegs, tripTrouble, lastWayBack,
  type Board, type Forecast, type GameState, type Id, type Order, type RouteOption, type Scenario,
} from '../../src/engine/index.ts'
import { salinas } from '../../src/scenarios/salinas.ts'
import { close, Play, randomQueue, refuge, route, scenario, shuffled, st, tk, tn, VARIED, zone } from './fixtures.ts'

/** Plan de un tren con el resto de la cola ya puesta, y la previsión que resulta de encolar cada opción. */
function plan(p: Play, train: Id, to: Id, others: Order[] = []) {
  const r = planRoutes(p.b, p.state, forecast(p.b, p.state, others), train, to)
  if (!r.ok) return { failure: r.failure, options: [], real: () => null }
  return { failure: null, options: r.options, real: (o: RouteOption) => landing(p.b, p.state, others, train, o)?.at(-1) ?? null }
}
/** Turnos de llegada reales a cada estación de una ruta puesta en cola. */
function landing(b: Board, s: GameState, others: Order[], train: Id, o: RouteOption): number[] {
  const f = forecast(b, s, [...others, { type: 'ruta', train, legs: toLegs(o.legs), here: 'para' }])
  expect(f.issues).toEqual([])
  return arrivals(f, train).slice(s.trains[train]!.place.kind === 'track' ? 1 : 0).map(a => a.turn).slice(0, o.legs.length)
}
const brief = (options: RouteOption[]) => options.map(o => `${o.kind} ${o.legs.map(l => l.track).join('/')} T${o.arrive}${o.safe ? '' : ' !'}`)

describe('elección de ruta', () => {
  const net = (parts: Partial<Scenario> = {}): Scenario => scenario({
    stations: ['A', 'B', 'C', 'D'].map(id => st(id)),
    tracks: [tk('ab', 'A', 'B', { time: 2 }), tk('bd', 'B', 'D', { time: 2 }), tk('ac', 'A', 'C'), tk('cd', 'C', 'D', { time: 3 }), tk('ad', 'A', 'D', { time: 5 })],
    trains: [tn('T', 'A'), tn('U', 'B')], ...parts,
  })

  it('a igual llegada, menos tramos; si persiste, el orden de los IDs, se den como se den los datos', () => {
    for (const s of [net(), shuffled(net(), 'a'), shuffled(net(), 'b')]) {
      const p = new Play(s)
      expect(brief(plan(p, 'T', 'D').options)).toEqual(['rapida ab/bd T4', 'alternativa ac/cd T4'])
    }
    const p = new Play(net({ tracks: [tk('ab', 'A', 'B', { time: 2 }), tk('bd', 'B', 'D', { time: 2 }), tk('zz', 'A', 'D', { time: 4 })] }))
    expect(brief(plan(p, 'T', 'D').options)[0]).toBe('rapida zz T4')
  })

  it('cuenta la clase: el ligero gana en vías largas y el de evacuación pierde en puentes', () => {
    const p = new Play(net({
      tracks: [tk('ab', 'A', 'B', { time: 3 }), tk('ac', 'A', 'C', { kind: 'puente' }), tk('cb', 'C', 'B', { kind: 'puente' })],
      trains: [tn('L', 'A', { cls: 'ligero' }), tn('M', 'A'), tn('E', 'A', { cls: 'evacuacion' })], stations: ['A', 'B', 'C', 'D'].map(id => st(id, { berths: 3 })),
    }))
    expect([plan(p, 'L', 'B'), plan(p, 'M', 'B'), plan(p, 'E', 'B')].map(x => brief(x.options)[0])).toEqual(['rapida ab T2', 'rapida ac/cb T2', 'rapida ab T3'])
  })

  it('desde una vía, empieza en la próxima estación y al llegar', () => {
    const p = new Play(net())
    p.turn('T B')
    const { options, real } = plan(p, 'T', 'D')
    expect(options[0]).toMatchObject({ arrive: 4, turns: 3, legs: [{ track: 'bd', enter: 3, arrive: 4, wait: 0 }] })
    expect(real(options[0]!)).toBe(4)
    expect(plan(p, 'T', 'B').options[0]).toMatchObject({ legs: [], arrive: 2, turns: 1 })
  })

  it('ruta por varios puntos: encadena tramos y llegadas', () => {
    const p = new Play(net())
    const r = planRoutes(p.b, p.state, forecast(p.b, p.state, []), 'T', 'B', ['C', 'C', 'D'])
    if (!r.ok) throw new Error('sin ruta')
    const o = r.options[0]!
    expect(o.legs.map(l => [l.track, l.enter, l.arrive])).toEqual([['ac', 1, 1], ['cd', 2, 4], ['bd', 5, 6]])
    expect(landing(p.b, p.state, [], 'T', o)).toEqual([1, 4, 6])
    expect(planRoutes(p.b, p.state, forecast(p.b, p.state, []), 'T', 'A', [])).toMatchObject({ ok: true, options: [{ legs: [], arrive: 0 }] })
  })
})

describe('esperas conocidas', () => {
  const pair = (parts: Partial<Scenario> = {}, berths = 2): Scenario => scenario({
    stations: [st('A', { berths }), st('B', { berths }), st('C')], tracks: [tk('ab', 'A', 'B', { time: 3 }), tk('bc', 'B', 'C')], trains: [tn('T', 'A'), tn('U', 'B')], ...parts,
  })

  it('espera a que salga el tren que ya va por la vía', () => {
    const p = new Play(pair())
    p.turn('U A')
    const { options, real } = plan(p, 'T', 'B')
    expect(options[0]).toMatchObject({ arrive: 6, legs: [{ enter: 4, wait: 2 }] })
    expect(real(options[0]!)).toBe(6)
  })

  it('si los dos salen a la vez, espera quien tiene menos prioridad y solo él', () => {
    for (const [mine, arrive] of [[0, 3], [5, 6]] as const) {
      const p = new Play(pair({ trains: [tn('T', 'A', { priority: mine }), tn('U', 'B')] }))
      const { options, real } = plan(p, 'T', 'B', [route(p.b, p.state, 'U', ['A'])])
      expect(options[0]!.arrive).toBe(arrive)
      expect(real(options[0]!)).toBe(arrive)
    }
  })

  it('cuenta con su sitio en la cola: a igual prioridad pasa antes que quien se ponga a esperar después', () => {
    const p = new Play(pair({ trains: [tn('S', 'C'), tn('T', 'A'), tn('U', 'B', { priority: 0 })], tracks: [tk('ab', 'A', 'B', { time: 3 }), tk('ca', 'C', 'A')] }, 4))
    const { options, real } = plan(p, 'T', 'B', [route(p.b, p.state, 'U', ['A']), route(p.b, p.state, 'S', ['A', 'B'])])
    expect(options[0]).toMatchObject({ arrive: 6, legs: [{ enter: 4, wait: 3 }] })
    expect(real(options[0]!)).toBe(6)
  })

  // Fallo corregido: se reservaba la vía entera y se anunciaba una espera que el motor no hace.
  it('no espera por un tren que entraría después de él', () => {
    const p = new Play(pair({ trains: [tn('T', 'A'), tn('U', 'C')] }))
    const { options, real } = plan(p, 'T', 'B', [route(p.b, p.state, 'U', ['B', 'A'])])
    expect(options[0]).toMatchObject({ arrive: 3, legs: [{ wait: 0 }] })
    expect(real(options[0]!)).toBe(3)
  })

  // Fallo corregido: los andenes no se miraban y la llegada anunciada no se cumplía nunca.
  it('espera el andén que se va a liberar y avisa si no se libera', () => {
    const p = new Play(pair({ tracks: [tk('ab', 'A', 'B'), tk('bc', 'B', 'C')], trains: [tn('T', 'A'), tn('U', 'B', { priority: 2 }), tn('V', 'C', { priority: 0 })] }, 1))
    const parked = plan(p, 'T', 'B')
    expect(parked.options).toHaveLength(1)
    expect(parked.options[0]!.safe, 'U no tiene orden de irse').toBe(false)
    expect(parked.options[0]!.legs[0]!.risk).toBeNull()
    expect(parked.real(parked.options[0]!)).toBeNull()
    // V entra y sale de C hacia B; U no puede cruzarse con él hasta que haya pasado.
    const leaves = plan(p, 'T', 'B', [route(p.b, p.state, 'U', ['C'])])
    expect(leaves.options[0]).toMatchObject({ safe: true, arrive: 1 })
    expect(leaves.real(leaves.options[0]!)).toBe(1)
  })

  it('por delante de un andén lleno prefiere otro camino', () => {
    const p = new Play(scenario({
      stations: [st('A'), st('B', { berths: 1 }), st('C'), st('D')], tracks: [tk('ab', 'A', 'B'), tk('bd', 'B', 'D'), tk('ac', 'A', 'C', { time: 2 }), tk('cd', 'C', 'D', { time: 2 })],
      trains: [tn('T', 'A'), tn('U', 'B')],
    }))
    expect(brief(plan(p, 'T', 'D').options)).toEqual(['segura ac/cd T4', 'rapida ab/bd T2 !'])
  })

  it('dos que se van a cambiar el sitio por vía doble no se esperan', () => {
    const p = new Play(pair({ tracks: [tk('ab', 'A', 'B', { double: true })] }, 1))
    const { options, real } = plan(p, 'T', 'B', [route(p.b, p.state, 'U', ['A'])])
    expect(options[0]).toMatchObject({ safe: true, arrive: 1 })
    expect(real(options[0]!)).toBe(1)
  })

  // Fallo corregido: el obstáculo anunciado se daba por retirado antes de caer.
  it('cuenta con un obstáculo presente y con uno anunciado', () => {
    const far = pair({ tracks: [tk('ab', 'A', 'B'), tk('bc', 'B', 'C')], trains: [tn('T', 'A')], events: [{ id: 'o', type: 'obstaculo', track: 'bc', turns: 2, turn: 1, notice: 1 }] })
    const p = new Play({ ...far, stations: [...far.stations.filter(x => x.id !== 'fuera'), st('fuera', { waiting: [{ n: 1 }] })] })
    const ahead = plan(p, 'T', 'C')
    expect(ahead.options[0]).toMatchObject({ arrive: 4, legs: [{ arrive: 1 }, { enter: 4, wait: 2 }] })
    expect(ahead.real(ahead.options[0]!)).toBe(4)
    p.pass()
    const now = plan(p, 'T', 'C')
    expect(now.options[0]!.arrive).toBe(4)
    expect(now.real(now.options[0]!)).toBe(4)
  })
})

describe('riesgos', () => {
  const tide = (parts: Partial<Scenario> = {}): Scenario => scenario({
    turns: 14, zones: [zone('mar', 1)], sources: [{ id: 'f', name: 'f', zone: 'mar', flow: 1, every: 1 }], stations: [st('A'), refuge('R', 50), st('C')],
    tracks: [tk('ar', 'A', 'R', { time: 3, zone: 'mar', cota: 3 }), tk('ac', 'A', 'C', { time: 3 }), tk('cr', 'C', 'R', { time: 3 })], trains: [tn('T', 'A', { onboard: [{ n: 9 }] })], ...parts,
  })

  it('recomienda la que llega antes de la rápida que se corta por el camino', () => {
    const p = new Play(tide())
    const { options, real } = plan(p, 'T', 'R')
    expect(brief(options)).toEqual(['segura ac/cr T6', 'rapida ar T3 !'])
    expect(options[1]!.legs[0]!.risk).toBe('agua')
    expect(real(options[0]!)).toBe(6)
    expect(real(options[1]!)).toBeNull()
  })

  // Fallo corregido: proponía como «segura» esperar en el andén, pero un tren con ruta no espera: entra y se queda dentro.
  it('no da por segura una ruta que exigiría esperar por gusto', () => {
    const p = new Play(tide({
      tracks: [tk('ar', 'A', 'R', { time: 2, sector: 'x' })], sectors: [{ id: 'x', name: 'x', powered: true }],
      events: [{ id: 'c', type: 'corte', sector: 'x', turn: 1, notice: 2 }, { id: 'v', type: 'restablece', sector: 'x', turn: 3, notice: 4 }],
    }))
    const { options, real } = plan(p, 'T', 'R')
    expect(brief(options)).toEqual(['rapida ar T2 !'])
    expect(options[0]!.legs[0]!.risk).toBe('corriente')
    expect(real(options[0]!), 'pasa dos turnos parado dentro').toBe(4)
  })

  it('si la vía está cortada ahora y se sabe cuándo vuelve, se puede encolar y espera lo justo', () => {
    const p = new Play(tide({
      tracks: [tk('ar', 'A', 'R', { time: 2, sector: 'x' })], sectors: [{ id: 'x', name: 'x', powered: false }], events: [{ id: 'v', type: 'restablece', sector: 'x', turn: 2, notice: 4 }],
    }))
    const { options, real } = plan(p, 'T', 'R')
    expect(brief(options)).toEqual(['segura ar T4'])
    expect(real(options[0]!)).toBe(4)
  })

  it('un tren parado dentro de una vía cuenta con lo que tardará en poder seguir', () => {
    const cut = (back: number) => tide({
      horizon: 5, tracks: [tk('ac', 'A', 'C', { time: 2, sector: 'x' }), tk('cr', 'C', 'R')], sectors: [{ id: 'x', name: 'x', powered: true }],
      events: [{ id: 'c', type: 'corte', sector: 'x', turn: 1, notice: 0 }, { id: 'v', type: 'restablece', sector: 'x', turn: back, notice: 6 }],
    })
    const p = new Play(cut(4))
    p.turn('T C')
    const { options, real } = plan(p, 'T', 'R')
    expect(options[0]).toMatchObject({ arrive: 6, legs: [{ enter: 6 }] })
    expect(real(options[0]!)).toBe(6)
    const never = new Play(cut(13))
    never.turn('T C')
    expect(plan(never, 'T', 'R').failure).toEqual({ reason: 'corriente', track: 'ac' })
  })
})

describe('sin ruta, con su motivo', () => {
  const only = (parts: Partial<Scenario> = {}): Scenario => scenario({
    turns: 12, stations: [st('A'), st('B'), st('Z')], tracks: [tk('ab', 'A', 'B', { time: 2 })], trains: [tn('T', 'A'), tn('U', 'B')], interventions: 2, ...parts,
  })
  const why = (p: Play, train = 'T', to = 'B', others: Order[] = []) => plan(p, train, to, others).failure

  it('dice cuál es el impedimento y dónde', () => {
    expect(why(new Play(only()), 'T', 'Z')).toEqual({ reason: 'sin-conexion' })
    expect(why(new Play(only({ tracks: [tk('ab', 'A', 'B', { classes: ['ligero'] })] })))).toEqual({ reason: 'clase', track: 'ab' })
    expect(why(new Play(only({ zones: [zone('z', 3)], tracks: [tk('ab', 'A', 'B', { zone: 'z', cota: 3 })] })))).toEqual({ reason: 'agua', track: 'ab' })
    expect(why(new Play(only({ sectors: [{ id: 'x', name: 'x', powered: false }], tracks: [tk('ab', 'A', 'B', { sector: 'x' })] })))).toEqual({ reason: 'corriente', track: 'ab' })
    const gate = new Play(only({ gates: [{ id: 'g', name: 'g', track: 'ab', delay: 1, reversible: false }] }))
    expect(why(gate, 'T', 'B', [close('g')]), 'la orden de cerrar ya está en la cola').toEqual({ reason: 'compuerta', track: 'ab' })
  })

  it('un tren parado dentro de la única vía la deja sin paso', () => {
    const p = new Play(only({ sectors: [{ id: 'x', name: 'x', powered: true }], tracks: [tk('ab', 'A', 'B', { time: 2, sector: 'x' })], events: [{ id: 'c', type: 'corte', sector: 'x', turn: 1, notice: 0 }] }))
    p.turn('U A')
    expect(why(p)).toEqual({ reason: 'tren-parado', track: 'ab' })
  })

  // Fallo corregido: el último cruce lo gastaba otra ruta en cola y aun así se recomendaba como segura.
  it('un puente que agotará otro tren antes de llegar no es una ruta', () => {
    const p = new Play(only({ stations: [st('A'), st('B', { berths: 3 }), st('C')], tracks: [tk('ab', 'A', 'B', { kind: 'puente', crossings: 1 }), tk('ca', 'C', 'A', { time: 2 })], trains: [tn('T', 'C'), tn('U', 'A')] }))
    expect(plan(p, 'T', 'B').options[0]!.arrive).toBe(3)
    expect(why(p, 'T', 'B', [route(p.b, p.state, 'U', ['B'])])).toEqual({ reason: 'aguante', track: 'ab' })
  })

  // Fallo corregido: en vía doble se daba por cortado también el otro sentido, y desde el primer turno.
  it('un tren que se parará más tarde no cierra la vía desde ahora', () => {
    const p = new Play(only({
      sectors: [{ id: 'x', name: 'x', powered: true }], stations: [st('A'), st('B'), st('C')], tracks: [tk('ab', 'A', 'B', { time: 2, sector: 'x', double: true }), tk('cb', 'C', 'B', { time: 2 })],
      trains: [tn('T', 'A'), tn('U', 'C')], events: [{ id: 'c', type: 'corte', sector: 'x', turn: 3, notice: 9 }],
    }))
    const { options, real } = plan(p, 'T', 'B', [route(p.b, p.state, 'U', ['B', 'A'])])
    expect(options[0]).toMatchObject({ arrive: 2, safe: true })
    expect(real(options[0]!)).toBe(2)
  })

  // Fallo corregido: a falta de pocos turnos decía que no había vías entre dos estaciones que sí están unidas.
  it('una ruta que no da tiempo a terminar sigue siendo una ruta', () => {
    const p = new Play(scenario({
      turns: 3, stations: ['A', 'B', 'C', 'D'].map(id => st(id)), tracks: [tk('ab', 'A', 'B', { time: 6 }), tk('bc', 'B', 'C', { time: 6 }), tk('cd', 'C', 'D', { time: 6 })], trains: [tn('T', 'A')],
    }))
    expect(plan(p, 'T', 'D').options[0]!.arrive).toBe(18)
  })

  it('un tren que seguirá en marcha al acabar el plazo no cierra la vía para siempre ni se da por parado', () => {
    const p = new Play(only({ turns: 4, zones: [zone('z', 3)], tracks: [tk('ab', 'A', 'B', { time: 6 }), tk('bz', 'B', 'Z', { zone: 'z', cota: 3 })] }))
    p.turn('U A')
    expect(plan(p, 'T', 'B').options[0]).toMatchObject({ legs: [{ track: 'ab', enter: 5 }], arrive: 10 })
    expect(why(p, 'T', 'Z'), 'lo que falla es lo de más allá').toEqual({ reason: 'agua', track: 'bz' })
  })

  it('con la vía sin corriente hasta una fecha y el andén ocupado, ofrece la ruta con aviso en vez de negarla', () => {
    const p = new Play(only({
      stations: [st('A'), st('B', { berths: 1 })], sectors: [{ id: 'x', name: 'x', powered: false }], tracks: [tk('ab', 'A', 'B', { sector: 'x' })],
      events: [{ id: 'v', type: 'restablece', sector: 'x', turn: 2, notice: 4 }],
    }))
    expect(plan(p, 'T', 'B').options).toMatchObject([{ safe: false, arrive: 3, legs: [{ risk: null }] }])
  })
})

describe('la llegada estimada es la que sale en la previsión', () => {
  const others = (f: Forecast, train: Id) => JSON.stringify(f.steps.map(x => x.moves.filter(m => m.train !== train)))
  const sources: readonly Scenario[] = [salinas, ...VARIED]

  // Con todo anunciado y a la vista, cualquier diferencia es un error del buscador.
  it.each(sources.map(s => [s.id, s] as const))('en %s, con cualquier tráfico', (id, source) => {
    const b = compile({ ...source, horizon: 99, events: source.events.map(e => ({ ...e, notice: 99 })) })
    let same = 0, waits = 0
    const start = performance.now()
    for (let k = 0; k < 14; k++) {
      const rng = new Rng(`${id}-ruta-${k}`)
      for (let s = initialState(b); s.phase === 'jugando';) {
        const queue = randomQueue(b, s, rng), train = rng.pick(b.trains).id, to = rng.pick(b.stations).id
        const rest = queue.filter(o => o.type !== 'ruta' || o.train !== train)
        const f = forecast(b, s, rest), r = planRoutes(b, s, f, train, to)
        for (const o of r.ok ? r.options : []) {
          if (!o.legs.length || !o.safe || o.arrive > b.scenario.turns) continue
          const after = forecast(b, s, [...rest, { type: 'ruta', train, legs: toLegs(o.legs), here: 'para' }])
          if (others(f, train) !== others(after, train)) continue // conflicto nuevo: esta ruta cambia el viaje de otro
          expect(landing(b, s, rest, train, o), `${id} ${k} T${s.turn} ${train} ${brief([o])}`).toEqual(o.legs.map(l => l.arrive))
          same++
          if (o.legs.some(l => l.wait)) waits++
        }
        const next = resolveTurn(b, s, queue)
        if (!next.ok) throw new Error(JSON.stringify(next.issues))
        s = next.state
      }
    }
    expect(same).toBeGreaterThan(20)
    if (source.trains.length > 2) expect(waits, 'tiene que haber probado rutas con esperas').toBeGreaterThan(0)
    expect(performance.now() - start).toBeLessThan(15_000)
  })

  it('termina siempre, también en redes grandes sin salida y con vías atascadas', () => {
    const n = 40, ids = Array.from({ length: n }, (_, i) => `s${String(i).padStart(2, '0')}`)
    const p = new Play(scenario({
      turns: 40, sectors: [{ id: 'x', name: 'x', powered: true }], stations: [...ids.map(id => st(id, { berths: 1 })), st('isla')],
      tracks: ids.flatMap((id, i) => [1, 2, 7].map(k => tk(`${id}-${k}`, id, ids[(i + k) % n]!, { time: 1 + (i % 4), sector: i % 5 ? 'red' : 'x', double: i % 3 === 0 }))),
      trains: ids.slice(0, 6).map((id, i) => tn(`T${i}`, id)), events: [{ id: 'c', type: 'corte', sector: 'x', turn: 2, notice: 9 }, { id: 'g', type: 'personas', station: 's09', n: 5, turn: 39, notice: 0 }],
    }))
    const start = performance.now()
    p.turn('T0 s07 s14', 'T3 s10 s11')
    p.pass()
    const f = forecast(p.b, p.state, [])
    for (const t of p.b.trains) for (const to of ['s20', 's33', 'isla']) expect(planRoutes(p.b, p.state, f, t.id, to).ok).toBe(to !== 'isla')
    expect(performance.now() - start).toBeLessThan(5_000)
  })
})

describe('rutas con parada intermedia y su motivo', () => {
  it('no cuenta dos veces con el último cruce de un puente', () => {
    const p = new Play(scenario({ stations: [st('A'), st('B'), st('C')], tracks: [tk('ab', 'A', 'B', { crossings: 1 }), tk('ac', 'A', 'C')], trains: [tn('T', 'A')] }))
    const f = forecast(p.b, p.state, [])
    expect(planRoutes(p.b, p.state, f, 'T', 'C')).toMatchObject({ ok: true })
    expect(planRoutes(p.b, p.state, f, 'T', 'C', ['B']).ok, 'el puente ya no aguanta la vuelta').toBe(false)
  })
  it('llegar a una estación inundada no se da por bueno', () => {
    const p = new Play(scenario({
      zones: [zone('baja', 0)], sources: [{ id: 'm', name: 'm', zone: 'baja', flow: 1, every: 1 }],
      stations: [st('A'), st('B', { zone: 'baja', cota: 2 })], tracks: [tk('ab', 'A', 'B', { time: 3 })], trains: [tn('T', 'A')],
    }))
    const r = planRoutes(p.b, p.state, forecast(p.b, p.state, []), 'T', 'B')
    expect(r).toMatchObject({ ok: true, options: [{ safe: false, trouble: 'inundada' }] })
  })
  it('si una ruta no se cumple, dice en qué tramo y por qué', () => {
    const p = new Play(scenario({
      zones: [zone('baja', 0)], sources: [{ id: 'm', name: 'm', zone: 'baja', flow: 1, every: 1 }],
      stations: [st('A'), st('B'), st('C')], tracks: [tk('ab', 'A', 'B', { time: 2 }), tk('bc', 'B', 'C', { zone: 'baja', cota: 2 })], trains: [tn('T', 'A')],
    }))
    const queue = [route(p.b, p.state, 'T', ['B', 'C'])]
    expect(tripTrouble(forecast(p.b, p.state, queue), 'T')).toMatchObject({ leg: 1, reason: 'agua' })
    expect(tripTrouble(forecast(p.b, p.state, [route(p.b, p.state, 'T', ['B'])]), 'T')).toBeNull()
  })

  it('dos trenes que se bloquean de frente: el motivo es el otro tren, no el agua que llega después', () => {
    const p = new Play(scenario({
      zones: [zone('baja', 0)], sources: [{ id: 'm', name: 'm', zone: 'baja', flow: 1, every: 1 }],
      stations: [st('A', { berths: 1 }), st('B', { berths: 1 })], tracks: [tk('ab', 'A', 'B', { zone: 'baja', cota: 4 })], trains: [tn('T', 'A'), tn('U', 'B')],
    }))
    const f = forecast(p.b, p.state, [route(p.b, p.state, 'T', ['B']), { type: 'ruta', train: 'U', legs: [], here: 'para' }])
    expect(tripTrouble(f, 'T')).toMatchObject({ leg: 0, turn: 1, reason: 'anden-lleno', by: 'U' })
  })
})

describe('volver a un refugio', () => {
  // El agua corta la única vía de vuelta al acabar el turno 6.
  const net = (time = 1): Scenario => scenario({
    turns: 12, zones: [zone('baja', 0)], sources: [{ id: 'm', name: 'm', zone: 'baja', flow: 1, every: 1 }],
    stations: [refuge('R', 50), st('A'), st('B', { waiting: [{ n: 9 }] })], tracks: [tk('ra', 'R', 'A', { zone: 'baja', cota: 6, time }), tk('ab', 'A', 'B')], trains: [tn('T', 'R')],
  })
  it('dice el último turno en el que se puede salir', () => {
    const p = new Play(net()), f = forecast(p.b, p.state, [route(p.b, p.state, 'T', ['A', 'B'])])
    // Saliendo de B en el 5 entra en la última vía en el 6, antes de que suba el agua.
    expect(lastWayBack(p.b, f, 'metropolitano', 'B', 2)).toBe(5)
    expect(lastWayBack(p.b, f, 'metropolitano', 'B', 2, 3)).toBe(3)
    expect(lastWayBack(p.b, f, 'metropolitano', 'B', 5)).toBeNull()
  })
  it('y el motor le da la razón: un turno más tarde se queda', () => {
    for (const [wait, saved] of [[2, 9], [3, 0]] as const) {
      const p = new Play(net())
      p.turn('T A B')
      p.pass(1 + wait)
      p.turn('T A R')
      while (p.state.phase === 'jugando') p.pass()
      expect(p.sheltered('R'), `espera ${wait}`).toBe(saved)
    }
  })
  it('cuenta los turnos que se pasan dentro de una vía larga', () => {
    const p = new Play(net(3)), f = forecast(p.b, p.state, [route(p.b, p.state, 'T', ['A', 'B'])])
    expect(lastWayBack(p.b, f, 'metropolitano', 'B', 1)).toBe(3)
  })
})
