import { describe, expect, it } from 'vitest'
import { fingerprint, resolveTurn, trainStatus, type Order, type Scenario } from '../../src/engine/index.ts'
import { Play, refuge, route, scenario, shuffled, st, tk, tn, zone } from './fixtures.ts'

/** Dos estaciones y una vía entre ellas, con una estación más colgando de cada una. */
const line = (track: Parameters<typeof tk>[3], trains: Scenario['trains'], berths = 2): Scenario => scenario({
  stations: [st('A', { berths }), st('B', { berths })], tracks: [tk('ab', 'A', 'B', track)], trains,
})

describe('ocupación de vías', () => {
  it('en vía sencilla, de dos trenes de frente sale el de más prioridad y el otro espera en origen', () => {
    const source = line({ time: 2 }, [tn('T1', 'A', { priority: 2 }), tn('T2', 'B', { priority: 1 })])
    for (const s of [source, shuffled(source, 'x')]) {
      const p = new Play(s)
      p.turn('T1 B', 'T2 A')
      expect(p.where('T2')).toBe('ab>A@1/2')
      expect(p.where('T1')).toBe('A')
      expect(p.train('T1').hold).toEqual({ reason: 'via-ocupada', track: 'ab', by: 'T2' })
      expect(p.train('T1').waited).toBe(1)
      p.pass()
      expect(p.where('T2')).toBe('A')
      expect(p.where('T1'), 'la vía está ocupada hasta el final del turno de llegada').toBe('A')
      p.pass()
      expect(p.where('T1')).toBe('ab>B@1/2')
      expect(p.train('T1').hold).toBeNull()
    }
  })

  it('en vía sencilla, dos trenes en el mismo sentido salen uno detrás de otro', () => {
    const p = new Play(line({}, [tn('T1', 'A'), tn('T2', 'A')]))
    p.turn('T2 B', 'T1 B')
    expect([p.where('T1'), p.where('T2')], 'con la misma prioridad, por ID').toEqual(['B', 'A'])
    p.pass()
    expect(p.where('T2')).toBe('B')
  })

  it('en vía doble pasan dos de frente, pero no dos en el mismo sentido', () => {
    const p = new Play(line({ double: true, time: 2 }, [tn('T1', 'A'), tn('T2', 'B'), tn('T3', 'A')], 3))
    p.turn('T1 B', 'T2 A', 'T3 B')
    expect([p.where('T1'), p.where('T2'), p.where('T3')]).toEqual(['ab>B@1/2', 'ab>A@1/2', 'A'])
    expect(p.train('T3').hold).toMatchObject({ reason: 'via-ocupada', by: 'T1' })
  })

  it('quien ya va por la vía manda aunque tenga menos prioridad', () => {
    const p = new Play(line({ time: 3 }, [tn('T1', 'A', { priority: 9 }), tn('T2', 'B', { priority: 0 })]))
    p.turn('T1 B')
    p.turn('T2 A')
    expect(p.train('T2').hold).toMatchObject({ reason: 'via-ocupada', by: 'T1' })
    p.pass()
    expect([p.where('T1'), p.where('T2')]).toEqual(['B', 'B'])
    p.pass()
    expect(p.where('T2')).toBe('ab>A@1/3')
  })

  it('a igual prioridad pasa quien lleva más tiempo esperando, y una orden nueva pierde el sitio', () => {
    const source = scenario({
      stations: [st('A', { berths: 4 }), st('B', { berths: 4 }), st('C')], tracks: [tk('ab', 'A', 'B', { time: 2 }), tk('ac', 'A', 'C')],
      trains: [tn('T1', 'C'), tn('T2', 'A'), tn('T3', 'B', { priority: 0 })],
    })
    const wait = new Play(source)
    wait.turn('T3 A', 'T2 B', 'T1 A')
    wait.turn('T1 B')
    wait.pass()
    expect([wait.where('T1'), wait.where('T2')], 'T2 llegó antes a la cola').toEqual(['A', 'ab>B@1/2'])
    const again = new Play(source)
    again.turn('T3 A', 'T2 B', 'T1 A')
    again.turn('T1 B')
    again.turn('T2 B')
    expect([again.where('T1'), again.where('T2')]).toEqual(['ab>B@1/2', 'A'])
  })

  it('el resultado de un conflicto no depende del orden de la cola', () => {
    const p = new Play(line({ time: 2 }, [tn('T1', 'A'), tn('T2', 'B'), tn('T3', 'A')]))
    const queue: Order[] = [route(p.b, p.state, 'T1', ['B']), route(p.b, p.state, 'T2', ['A']), route(p.b, p.state, 'T3', ['B'])]
    const prints = [queue, [...queue].reverse(), [queue[1]!, queue[2]!, queue[0]!]].map(q => {
      const r = resolveTurn(p.b, p.state, q)
      return r.ok ? fingerprint(r.state) : 'no'
    })
    expect(new Set(prints).size).toBe(1)
  })
})

describe('andenes', () => {
  it('un tren no sale si al llegar no tendrá andén, y sale el mismo turno en que se libera', () => {
    const p = new Play(scenario({
      stations: [st('A'), st('B', { berths: 1 }), st('C')], tracks: [tk('ab', 'A', 'B'), tk('bc', 'B', 'C')], trains: [tn('T1', 'A'), tn('T2', 'B')],
    }))
    p.turn('T1 B')
    expect(p.where('T1')).toBe('A')
    expect(p.train('T1').hold).toEqual({ reason: 'anden-lleno', track: 'ab', by: 'T2' })
    p.turn('T2 C')
    expect([p.where('T1'), p.where('T2')]).toEqual(['B', 'C'])
  })

  it('quien va de camino ya tiene reservado el andén', () => {
    const p = new Play(scenario({
      stations: [st('A'), st('B', { berths: 1 }), st('C')], tracks: [tk('ab', 'A', 'B', { time: 4 }), tk('bc', 'B', 'C')],
      trains: [tn('T1', 'A'), tn('T2', 'C', { priority: 0 })],
    }))
    p.turn('T1 B')
    p.turn('T2 B')
    expect(p.train('T2').hold).toMatchObject({ reason: 'anden-lleno', by: 'T1' })
    p.pass(2)
    expect([p.where('T1'), p.where('T2')]).toEqual(['B', 'C'])
  })

  it('dos que llegan a la vez a un andén: entra uno', () => {
    const p = new Play(scenario({
      stations: [st('A'), st('B', { berths: 1 }), st('C')], tracks: [tk('ab', 'A', 'B'), tk('bc', 'B', 'C')], trains: [tn('T1', 'A', { priority: 2 }), tn('T2', 'C')],
    }))
    p.turn('T1 B', 'T2 B')
    expect([p.where('T1'), p.where('T2')]).toEqual(['A', 'B'])
    expect(p.train('T1').hold).toMatchObject({ reason: 'anden-lleno', by: 'T2' })
  })

  it('tres trenes en corro con andenes de uno giran a la vez', () => {
    const p = new Play(scenario({
      stations: ['A', 'B', 'C'].map(id => st(id, { berths: 1 })), tracks: [tk('ab', 'A', 'B'), tk('bc', 'B', 'C'), tk('ca', 'C', 'A')],
      trains: [tn('T1', 'A'), tn('T2', 'B'), tn('T3', 'C')],
    }))
    p.turn('T1 B', 'T2 C', 'T3 A')
    expect(['T1', 'T2', 'T3'].map(id => p.where(id))).toEqual(['B', 'C', 'A'])
  })

  it('dos trenes se cambian el sitio por vía doble; por vía sencilla se bloquean hasta nueva orden', () => {
    const trains = [tn('T1', 'A'), tn('T2', 'B')]
    const double = new Play(line({ double: true }, trains, 1))
    double.turn('T1 B', 'T2 A')
    expect([double.where('T1'), double.where('T2')]).toEqual(['B', 'A'])
    const single = new Play(line({}, trains, 1))
    single.turn('T1 B', 'T2 A').events.forEach(e => expect(e.type).toBe('espera'))
    single.pass(3)
    expect([single.where('T1'), single.where('T2')]).toEqual(['A', 'B'])
    expect(single.train('T1').hold).toMatchObject({ reason: 'anden-lleno', by: 'T2' })
    expect(single.train('T2').hold).toMatchObject({ reason: 'anden-lleno', by: 'T1' })
    expect(single.train('T1').waited).toBe(4)
  })

  // Fallo corregido: T3 se quedaba en tierra por «andén lleno» aunque el andén quedaba vacío ese mismo turno.
  it('si al dejar a uno en tierra se vacía el andén, otro lo aprovecha en el mismo turno', () => {
    // T1 va a X por la única vía por la que T2 puede salir de X. T1 no cabe; T2 sale; T3 llega a X por el otro lado.
    const p = new Play(scenario({
      stations: [st('X', { berths: 1 }), st('Y'), st('W')], tracks: [tk('yx', 'Y', 'X'), tk('wx', 'W', 'X')],
      trains: [tn('T1', 'Y', { priority: 1 }), tn('T2', 'X', { priority: 2 }), tn('T3', 'W', { priority: 3 })],
    }))
    p.turn('T1 X', 'T2 Y', 'T3 X')
    expect(['T1', 'T2', 'T3'].map(id => p.where(id))).toEqual(['Y', 'Y', 'X'])
    expect(p.train('T1').hold, 'lo que frena a T1 es que T2 va por la vía').toMatchObject({ reason: 'via-ocupada', by: 'T2' })
  })

  // Fallo corregido: T1, que nunca podía entrar, impedía para siempre un cambio que sí era posible.
  it('un tercero con más prioridad que no puede entrar no impide que otros dos se cambien el sitio', () => {
    const p = new Play(scenario({
      stations: [st('A', { berths: 1 }), st('B', { berths: 1 }), st('C')], tracks: [tk('ab', 'A', 'B', { double: true }), tk('ca', 'C', 'A')],
      trains: [tn('T1', 'C', { priority: 1 }), tn('T2', 'A', { priority: 2 }), tn('T3', 'B', { priority: 3 })],
    }))
    p.turn('T1 A', 'T2 B', 'T3 A')
    expect(['T1', 'T2', 'T3'].map(id => p.where(id))).toEqual(['C', 'B', 'A'])
    expect(p.train('T1').hold).toMatchObject({ reason: 'anden-lleno', by: 'T3' })
  })

  it('una estación que empieza desbordada se vacía, pero no admite a nadie hasta tener sitio', () => {
    const p = new Play(scenario({
      stations: [st('A', { berths: 1 }), st('B', { berths: 3 })], tracks: [tk('ab', 'A', 'B', { double: true })], trains: [tn('T1', 'A'), tn('T2', 'A'), tn('T3', 'B')],
    }))
    p.turn('T3 A')
    expect(p.train('T3').hold).toMatchObject({ reason: 'anden-lleno' })
    p.turn('T1 B')
    expect([p.where('T1'), p.where('T3')], 'aún queda T2').toEqual(['B', 'B'])
    p.turn('T2 B')
    expect([p.where('T2'), p.where('T3')]).toEqual(['B', 'A'])
  })
})

describe('recorrido', () => {
  it('cada clase tarda lo suyo', () => {
    const go = (cls: 'ligero' | 'metropolitano' | 'evacuacion', kind: 'llana' | 'puente' | 'rampa', time: number) => {
      const p = new Play(line({ kind, time }, [tn('T', 'A', { cls })]))
      p.turn('T B')
      while (p.where('T') !== 'B') p.pass()
      return p.state.turn
    }
    expect([go('ligero', 'llana', 1), go('ligero', 'llana', 3), go('metropolitano', 'puente', 3), go('evacuacion', 'llana', 3), go('evacuacion', 'puente', 3), go('evacuacion', 'rampa', 1)])
      .toEqual([1, 2, 3, 3, 4, 2])
  })

  it('una orden nueva a mitad de tramo no borra lo andado y manda desde la próxima estación', () => {
    const p = new Play(scenario({
      stations: [st('A'), st('B', { waiting: [{ n: 9 }] }), st('C'), st('D')], tracks: [tk('ab', 'A', 'B', { time: 3 }), tk('bc', 'B', 'C'), tk('bd', 'B', 'D')], trains: [tn('T', 'A')],
    }))
    p.turn('T B C')
    p.pass()
    expect(p.where('T')).toBe('ab>B@2/3')
    p.turn(route(p.b, p.state, 'T', ['D'], 'pasa'))
    expect(p.where('T')).toBe('B')
    expect(p.aboard('T'), 'la orden decía pasar de largo').toBe(0)
    p.pass()
    expect(p.where('T')).toBe('D')
  })

  it('una orden que no vale no toca nada, y el tren sigue con la ruta que tenía', () => {
    const p = new Play(scenario({
      stations: ['A', 'B', 'C', 'D'].map(id => st(id)), tracks: [tk('ab', 'A', 'B'), tk('bc', 'B', 'C'), tk('cd', 'C', 'D', { classes: ['ligero'] })], trains: [tn('T', 'A')],
    }))
    p.turn('T B C')
    const before = fingerprint(p.state), kept = structuredClone(p.state)
    const bad = (legs: { track: string; to: string }[]) => {
      const r = resolveTurn(p.b, p.state, [{ type: 'ruta', train: 'T', here: 'para', legs: legs.map(l => ({ ...l, mode: 'para' as const })) }])
      return r.ok ? 'vale' : r.issues[0]!.code
    }
    expect(bad([{ track: 'ab', to: 'C' }])).toBe('ruta-rota')
    expect(bad([{ track: 'bc', to: 'C' }, { track: 'ab', to: 'A' }])).toBe('ruta-rota')
    expect(bad([{ track: 'bc', to: 'C' }, { track: 'cd', to: 'D' }])).toBe('clase')
    expect(bad([{ track: 'zz', to: 'C' }])).toBe('no-existe')
    expect(fingerprint(p.state)).toBe(before)
    expect(p.state).toEqual(kept)
    p.pass()
    expect(p.where('T')).toBe('C')
  })

  it('si el agua corta el siguiente tramo, el tren espera con su ruta intacta y sigue cuando baja', () => {
    const p = new Play(scenario({
      zones: [zone('rio', 1, 0)], sources: [{ id: 'f', name: 'f', zone: 'rio', flow: 2, every: 1 }], pumps: [{ id: 'p', name: 'p', zone: 'rio', rate: 3, duration: 5, uses: 1 }],
      stations: [st('A'), st('B'), st('C')], tracks: [tk('ab', 'A', 'B'), tk('bc', 'B', 'C', { zone: 'rio', cota: 3 })], trains: [tn('T', 'A')],
    }))
    p.turn('T B C')
    p.pass()
    expect(p.train('T').hold).toEqual({ reason: 'agua', track: 'bc' })
    expect(p.train('T').route.map(l => l.to)).toEqual(['C'])
    expect(p.train('T').waited, 'solo cuenta la espera por vía o andén').toBe(0)
    p.turn({ type: 'bomba', pump: 'p' })
    expect(p.state.levels.rio).toBe(4)
    p.pass(2)
    expect(p.state.levels.rio).toBe(2)
    expect(p.where('T')).toBe('B')
    p.pass()
    expect(p.where('T')).toBe('C')
  })
})

describe('puentes y obstáculos', () => {
  it('un puente se agota tras sus cruces y no admite a nadie más', () => {
    const p = new Play(line({ kind: 'puente', crossings: 2 }, [tn('T', 'A')]))
    p.turn('T B A B')
    expect(p.events('puente-agotado')).toHaveLength(0)
    p.pass()
    expect(p.events('puente-agotado')).toHaveLength(1)
    expect(p.where('T'), 'el que gasta el último cruce llega').toBe('A')
    p.pass(2)
    expect(p.train('T').hold).toEqual({ reason: 'aguante', track: 'ab' })
    expect(p.state.tracks.ab!.crossings).toBe(0)
  })

  // Fallo corregido: los dos salían a la vez, el contador quedaba en -1 y el puente volvía a contar como transitable.
  it('en un puente de vía doble con un solo cruce restante no salen dos de frente', () => {
    const p = new Play(line({ kind: 'puente', crossings: 1, double: true }, [tn('T1', 'A'), tn('T2', 'B')]))
    p.turn('T1 B', 'T2 A')
    expect([p.where('T1'), p.where('T2')]).toEqual(['B', 'B'])
    expect(p.state.tracks.ab!.crossings).toBe(0)
    expect(p.train('T2').hold).toMatchObject({ reason: 'aguante' })
  })

  it('un obstáculo cierra la vía los turnos que dice y no afecta a quien ya va dentro', () => {
    const p = new Play({
      ...line({ time: 3 }, [tn('T1', 'A'), tn('T2', 'B')]),
      events: [{ id: 'o', type: 'obstaculo', track: 'ab', turns: 2, turn: 2, notice: 0 }],
    })
    p.turn('T1 B')
    p.pass()
    expect(p.events('obstaculo')).toHaveLength(1)
    p.turn('T2 A')
    expect(p.where('T1')).toBe('B')
    expect(p.train('T2').hold).toMatchObject({ reason: 'obstaculo' })
    p.pass()
    expect(p.events('obstaculo-fin')).toHaveLength(1)
    expect(p.where('T2')).toBe('B')
    p.pass()
    expect(p.where('T2')).toBe('ab>A@1/3')
  })

  it('dos obstáculos que se solapan no se suman ni se acortan', () => {
    const p = new Play({
      ...line({}, [tn('T', 'A')]),
      events: [{ id: 'largo', type: 'obstaculo', track: 'ab', turns: 4, turn: 1, notice: 0 }, { id: 'corto', type: 'obstaculo', track: 'ab', turns: 1, turn: 2, notice: 0 }],
    })
    p.pass(2)
    expect(p.state.tracks.ab!.blocked).toBe(3)
    p.turn('T B')
    p.pass(2)
    expect(p.events('obstaculo-fin')).toHaveLength(1)
    expect(p.where('T')).toBe('A')
    p.pass()
    expect(p.where('T')).toBe('B')
  })
})

describe('trenes parados en la vía', () => {
  // El agua corta la vía larga con T1 dentro, camino de un refugio de un solo andén.
  const net = (level: number[]): Scenario => scenario({
    turns: 20, zones: [zone('baja', 0)], sources: [{ id: 'mar', name: 'mar', zone: 'baja', flow: level[0]!, every: 1 }],
    pumps: [{ id: 'achique', name: 'achique', zone: 'baja', rate: 5, duration: 3, uses: 1 }],
    events: [{ id: 'calma', type: 'caudal', turn: 2, source: 'mar', flow: 0, notice: 0 }],
    stations: [st('A'), st('B'), refuge('R', 200, { berths: 1 })],
    tracks: [tk('larga', 'A', 'R', { time: 3, zone: 'baja', cota: 2 }), tk('corta', 'B', 'R')],
    trains: [tn('T1', 'A', { onboard: [{ n: 30 }] }), tn('T2', 'B', { onboard: [{ n: 20 }] })],
  })

  it('uno varado no guarda sitio en el andén: otro puede entrar a descargar', () => {
    const p = new Play(net([1]))
    p.turn('T1 R')
    p.pass()
    expect(p.train('T1').hold).toMatchObject({ reason: 'agua' })
    p.turn('T2 R')
    expect(p.where('T2')).toBe('R')
    expect(p.sheltered('R')).toBe(20)
  })

  it('al reanudar, si el andén está ocupado espera a la entrada y dice por quién', () => {
    const p = new Play(net([1]))
    p.turn('T1 R')
    p.pass()
    p.turn('T2 R', { type: 'bomba', pump: 'achique' })
    p.pass()
    p.pass()
    expect(p.state.log.find(e => e.type === 'espera' && e.train === 'T1')).toMatchObject({ reason: 'anden-lleno', other: 'T2', station: 'R' })
    expect(trainStatus(p.b, p.state, 'T1')).toMatchObject({ kind: 'espera', reason: 'anden-lleno', by: 'T2' })
    p.turn('T2 B')
    expect(p.where('T1')).toBe('R')
  })
})
