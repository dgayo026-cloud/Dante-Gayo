import { describe, expect, it } from 'vitest'
import type { Scenario } from '../src/engine/index.ts'
import { LIMITS, checkScenario, parseScenario, readDraft } from '../src/scenarios/validate.ts'

// Copia fija de una primera Salinas: así recalibrar la misión no cambia lo que comprueban estas pruebas.
const base: Scenario = {
  schema: 1,
  id: 'salinas',
  name: 'Salinas, 00:17',
  tagline: 'Aprovecha el ramal antes de cortarlo, o ciérralo ya y conserva los refugios.',
  briefing: 'La marea entra por la Dársena. En Astilleros esperan 82 personas al final de un ramal que se inunda. La compuerta de Salinas puede frenar el agua antes de que llegue al centro, pero también corta la vía.',
  clock: '00:17',
  turns: 12,
  interventions: 2,
  seed: 'salinas-0017',
  objective: 120,
  horizon: 3,
  secondary: [
    { id: 'ramal', type: 'trenes-fuera', text: 'Retirar los dos trenes del ramal', stations: ['astilleros', 'salinas'], tracks: ['ramal', 'canal', 'puente'] },
    { id: 'mercado', type: 'estacion-seca', text: 'Que el agua no llegue a Mercado', station: 'mercado' },
  ],
  zones: [
    { id: 'darsena', name: 'La Dársena', level: 2, exposure: 1 },
    { id: 'centro', name: 'Centro', level: 0, exposure: 0 },
    { id: 'este', name: 'Ribera Este', level: 0, exposure: 0 },
    { id: 'alta', name: 'Ciudad Alta', level: 0, exposure: 0 },
  ],
  links: [
    { id: 'canal-agua', a: 'darsena', b: 'centro', sill: 2, rate: 2 },
    { id: 'ribera-agua', a: 'centro', b: 'este', sill: 2, rate: 1 },
  ],
  sources: [{ id: 'mar', name: 'Mar abierto', zone: 'darsena', flow: 1, every: 1 }],
  stations: [
    { id: 'refugio', name: 'Refugio Alto', x: 470, y: 70, zone: 'alta', cota: 12, platform: 200, long: true, berths: 2, waiting: [], refuge: { capacity: 110 } },
    { id: 'hospital', name: 'Hospital Norte', x: 760, y: 110, zone: 'alta', cota: 12, platform: 120, long: true, berths: 2, waiting: [], refuge: { capacity: 80 } },
    { id: 'inter', name: 'Intercambiador', x: 590, y: 250, zone: 'centro', cota: 6, platform: 90, long: true, berths: 2, waiting: [{ n: 12 }], transfer: true },
    { id: 'mercado', name: 'Mercado', x: 390, y: 300, zone: 'centro', cota: 5, platform: 80, long: true, berths: 2, waiting: [{ n: 26 }] },
    { id: 'muelle', name: 'Muelle Viejo', x: 190, y: 240, zone: 'centro', cota: 4, platform: 40, long: false, berths: 1, waiting: [{ n: 18 }] },
    { id: 'salinas', name: 'Salinas', x: 330, y: 450, zone: 'darsena', cota: 8, platform: 60, long: true, berths: 2, waiting: [{ n: 34 }] },
    { id: 'astilleros', name: 'Astilleros', x: 540, y: 550, zone: 'darsena', cota: 9, platform: 100, long: true, berths: 2, waiting: [{ n: 82 }] },
    { id: 'parque', name: 'Parque de Bombas', x: 790, y: 370, zone: 'este', cota: 7, platform: 60, long: false, berths: 2, waiting: [{ n: 10 }], transfer: true },
  ],
  tracks: [
    { id: 'ramal', a: 'salinas', b: 'astilleros', time: 1, kind: 'llana', double: false, zone: 'darsena', cota: 8, sector: 'sur' },
    { id: 'canal', a: 'mercado', b: 'salinas', time: 1, kind: 'tunel', double: false, zone: 'darsena', cota: 9, sector: 'sur' },
    { id: 'puente', a: 'astilleros', b: 'parque', time: 2, kind: 'puente', double: false, zone: 'darsena', cota: 11, sector: 'sur', classes: ['ligero'], crossings: 5 },
    { id: 'ribera', a: 'parque', b: 'inter', time: 2, kind: 'llana', double: false, zone: 'este', cota: 5, sector: 'norte' },
    { id: 'eje', a: 'mercado', b: 'inter', time: 1, kind: 'llana', double: true, zone: 'centro', cota: 5, sector: 'norte' },
    { id: 'muelles', a: 'muelle', b: 'mercado', time: 1, kind: 'llana', double: false, zone: 'centro', cota: 4, sector: 'norte' },
    { id: 'cuesta', a: 'mercado', b: 'refugio', time: 2, kind: 'rampa', double: false, zone: 'centro', cota: 5, sector: 'norte' },
    { id: 'alto', a: 'inter', b: 'refugio', time: 1, kind: 'rampa', double: false, zone: 'alta', cota: 12, sector: 'norte' },
    { id: 'norte', a: 'inter', b: 'hospital', time: 2, kind: 'llana', double: false, zone: 'alta', cota: 12, sector: 'norte' },
  ],
  gates: [{ id: 'compuerta', name: 'Compuerta de Salinas', track: 'canal', link: 'canal-agua', delay: 0, reversible: false }],
  pumps: [],
  sectors: [{ id: 'norte', name: 'Sector Norte', powered: true }, { id: 'sur', name: 'Sector Sur', powered: true }],
  feeders: [],
  trains: [
    { id: 'gaviota', name: 'Gaviota', cls: 'metropolitano', at: 'inter', priority: 1 },
    { id: 'sardina', name: 'Sardina', cls: 'ligero', at: 'astilleros', priority: 2 },
  ],
  events: [
    { id: 'pleamar', type: 'caudal', source: 'mar', flow: 2, turn: 4, notice: 3 },
  ],
  radio: [],
  hard: { objective: 130, horizon: 2 },
}

/** El mapa de prueba con un cambio. `any` a propósito: estas pruebas meten datos que el tipo no admitiría. */
const altered = (change: (s: any) => void): Scenario => { const s = structuredClone(base); change(s); return s }
const codes = (s: unknown, level?: 'error' | 'aviso') => readDraft(s).issues.filter(i => !level || i.level === level).map(i => i.code)
const find = (s: unknown, code: string) => readDraft(s).issues.find(i => i.code === code)

describe('escenarios del juego', () => {
  const files = import.meta.glob('../src/scenarios/*.ts')
  it.each(Object.keys(files))('%s se lee sin errores y sin perder ningún campo', async path => {
    for (const x of Object.values(await files[path]!() as Record<string, unknown>)) {
      if (!Array.isArray((x as Scenario | null)?.stations)) continue
      const r = parseScenario(JSON.parse(JSON.stringify(x)))
      expect(r.issues.filter(i => i.level === 'error' || i.code === 'campo-ignorado')).toEqual([])
      expect(r.ok && r.scenario).toEqual(x)
    }
  })
  it('un mapa sano no da ni avisos', () => expect(checkScenario(base)).toEqual([]))
})

describe('estructura', () => {
  it('copia: lo devuelto no comparte nada con lo recibido', () => {
    const input = structuredClone(base), r = parseScenario(input)
    input.stations[0]!.name = 'Otra'
    input.stations[2]!.waiting[0]!.n = 999
    expect(r.ok && r.scenario).toEqual(base)
  })
  it('descarta los campos que no conoce y lo dice', () => {
    const r = parseScenario(altered(s => { s.stations[0].onclick = 'alert(1)'; s.extra = { a: 1 } }))
    expect(r.ok && r.scenario).toEqual(base)
    expect(r.issues.map(i => i.code)).toEqual(['campo-ignorado', 'campo-ignorado'])
  })
  it.each<[string, (s: any) => void, string, string]>([
    ['una lista que falta', s => { delete s.zones }, 'tipo', 'zones'],
    ['una lista que es un texto', s => { s.trains = 'gaviota' }, 'tipo', 'trains'],
    ['una estación que es un número', s => { s.stations[2] = 7 }, 'tipo', 'stations'],
    ['una cota de texto', s => { s.stations[2].cota = '6' }, 'tipo', 'cota'],
    ['un nivel con decimales', s => { s.zones[0].level = 1.5 }, 'rango', 'level'],
    ['un caudal infinito', s => { s.sources[0].flow = Infinity }, 'rango', 'flow'],
    ['una duración NaN', s => { s.tracks[0].time = NaN }, 'rango', 'time'],
    ['un tramo que se cruza en cero turnos', s => { s.tracks[0].time = 0 }, 'rango', 'time'],
    ['gente negativa', s => { s.stations[6].waiting[0].n = -4 }, 'rango', 'waiting'],
    ['un aforo negativo', s => { s.stations[0].refuge.capacity = -1 }, 'rango', 'refuge'],
    ['demasiados turnos', s => { s.turns = 1e6 }, 'rango', 'turns'],
    ['una clase inventada', s => { s.trains[0].cls = 'toString' }, 'tipo', 'cls'],
    ['una clase inventada en un tramo', s => { s.tracks[2].classes = ['ligero', 'cohete'] }, 'tipo', 'classes'],
    ['un suceso inventado', s => { s.events[0].type = 'meteorito' }, 'tipo', 'type'],
    ['un secundario con objetos por identificador', s => { s.secondary[0].stations = [{ toString: 1, valueOf: 1 }] }, 'tipo', 'stations'],
    ['una hora imposible', s => { s.clock = '25:00' }, 'hora', 'clock'],
    ['un nombre en blanco', s => { s.stations[2].name = '   ' }, 'texto-vacio', 'name'],
    ['un parte interminable', s => { s.briefing = 'a'.repeat(LIMITS.briefing + 1) }, 'texto-largo', 'briefing'],
    ['una lista enorme', s => { s.stations = Array.from({ length: 5000 }, () => s.stations[0]) }, 'lista-larga', 'stations'],
    ['un id con mayúsculas', s => { s.zones[3].id = 'Alta' }, 'id', 'id'],
    ['un id que ya existe en cualquier objeto', s => { s.zones[3].id = 'constructor' }, 'id', 'id'],
    ['un formato futuro', s => { s.schema = 2 }, 'version', 'schema'],
  ])('rechaza %s', (_, change, code, field) => {
    const r = parseScenario(altered(change))
    expect(r.ok).toBe(false)
    expect(r.issues).toContainEqual(expect.objectContaining({ level: 'error', code, ref: expect.objectContaining({ field }) }))
  })
  it.each([null, undefined, 3, 'texto', [], {}, [base]])('rechaza %j sin lanzar', x => { expect(parseScenario(x).ok).toBe(false) })
  it('rechaza __proto__ y no toca el prototipo de los objetos', () => {
    const evil = JSON.parse(JSON.stringify(base).replace('{"schema"', '{"__proto__":{"roto":true},"schema"'))
    expect(codes(evil)).toEqual(['estructura'])
    expect(({} as Record<string, unknown>).roto).toBeUndefined()
  })
  it('no lee campos heredados', () => { expect(parseScenario(Object.create(base)).ok).toBe(false) })
  it('corta el anidamiento sin agotar la pila', () => {
    let deep: unknown = 0
    for (let i = 0; i < 50_000; i++) deep = [deep]
    expect(codes(altered(s => { s.radio = deep }))).toEqual(['estructura'])
  })
  it('un borrador con un número sin escribir se puede reabrir después de guardarlo', () => {
    const draft = readDraft(JSON.parse(JSON.stringify(altered(s => { s.stations[2].cota = NaN }))))
    expect(draft.scenario?.stations[2]?.cota).toBeNaN()
    expect(draft.issues.map(i => i.code)).toEqual(['rango'])
  })
})

describe('errores de coherencia', () => {
  it.each<[string, (s: any) => void, string, object]>([
    ['zona inexistente en una estación', s => { s.stations[2].zone = 'luna' }, 'referencia', { kind: 'estacion', id: 'inter', field: 'zone' }],
    ['estación inexistente en un tramo', s => { s.tracks[4].b = 'luna' }, 'referencia', { kind: 'tramo', id: 'eje', field: 'b' }],
    ['sector inexistente en un tramo', s => { s.tracks[4].sector = 'luna' }, 'referencia', { kind: 'tramo', id: 'eje', field: 'sector' }],
    ['tren en una estación que no existe', s => { s.trains[0].at = 'luna' }, 'referencia', { kind: 'tren', id: 'gaviota', field: 'at' }],
    ['suceso sobre una fuente que no existe', s => { s.events[0].source = 'luna' }, 'referencia', { kind: 'suceso', id: 'pleamar', field: 'source' }],
    ['secundario sobre una estación que no existe', s => { s.secondary[1].station = 'luna' }, 'referencia', { kind: 'objetivo', id: 'mercado', field: 'station' }],
    ['radio sobre algo que no existe', s => { s.radio = [{ id: 'r', who: 'alma', text: 'Hola', on: { type: 'aislada', ref: 'luna' } }] }, 'referencia', { kind: 'general', id: 'r' }],
    ['tutorial sobre un tren que no existe', s => { s.tutorial = [{ id: 't', title: 'Uno', text: 'Dos', done: { type: 'tren-elegido', train: 'luna' } }] }, 'referencia', { kind: 'general', id: 't' }],
    ['id repetido', s => { s.stations[3].id = 'inter' }, 'id-repetido', { kind: 'estacion', id: 'inter' }],
    ['tramo de una estación a sí misma', s => { s.tracks[4].b = 'mercado' }, 'tramo-bucle', { kind: 'tramo', id: 'eje' }],
    ['compuerta que no corta nada', s => { delete s.gates[0].track; delete s.gates[0].link }, 'compuerta-suelta', { kind: 'compuerta', id: 'compuerta' }],
    ['refugio con gente esperando', s => { s.stations[0].waiting = [{ n: 3 }] }, 'refugio-con-espera', { kind: 'estacion', id: 'refugio' }],
    ['tren que no cabe donde empieza', s => { s.stations[2].berths = 1; s.trains[1].at = 'inter' }, 'anden-lleno', { kind: 'tren', id: 'sardina' }],
    ['tren de evacuación en un andén corto', s => { s.trains[0].cls = 'evacuacion'; s.trains[0].at = 'muelle' }, 'anden-tren', { kind: 'tren', id: 'gaviota' }],
    ['tren con más gente que plazas', s => { s.trains[1].onboard = [{ n: 25 }] }, 'tren-lleno', { kind: 'tren', id: 'sardina' }],
    ['suceso después del final', s => { s.events[0].turn = 13 }, 'suceso-fuera', { kind: 'suceso', id: 'pleamar', field: 'turn' }],
    ['dos cortes del mismo sector a la vez', s => { s.events.push({ id: 'c1', type: 'corte', sector: 'sur', turn: 5, notice: 1 }, { id: 'c2', type: 'corte', sector: 'sur', turn: 5, notice: 1 }) }, 'sucesos-contradictorios', { kind: 'suceso', id: 'c2' }],
    ['corte y restablecimiento a la vez', s => { s.events.push({ id: 'c1', type: 'corte', sector: 'sur', turn: 5, notice: 1 }, { id: 'c2', type: 'restablece', sector: 'sur', turn: 5, notice: 1 }) }, 'sucesos-contradictorios', { kind: 'suceso', id: 'c2' }],
    ['gente que llega a un refugio', s => { s.events.push({ id: 'p', type: 'personas', station: 'hospital', n: 5, turn: 3, notice: 1 }) }, 'llegada-a-refugio', { kind: 'suceso', id: 'p' }],
    ['cesión de un sector a sí mismo', s => { s.feeders = [{ id: 'f', name: 'Cesión', from: 'sur', to: 'sur', duration: 3 }] }, 'cesion-propia', { kind: 'cesion', id: 'f' }],
    ['objetivo mayor que la población', s => { s.objective = 183 }, 'objetivo-poblacion', { kind: 'objetivo', field: 'objective' }],
    ['objetivo mayor que el aforo', s => { s.stations[0].refuge.capacity = 30 }, 'objetivo-aforo', { kind: 'objetivo', field: 'objective' }],
    ['objetivo difícil mayor que el aforo', s => { s.stations[0].refuge.capacity = 45 }, 'objetivo-aforo', { kind: 'objetivo', field: 'objective' }],
    ['ningún refugio', s => { delete s.stations[0].refuge; delete s.stations[1].refuge }, 'sin-refugio', { kind: 'general' }],
    ['ningún tren', s => { s.trains = [] }, 'sin-trenes', { kind: 'general' }],
    ['secundario sobre un refugio que no lo es', s => { s.secondary = [{ id: 'g', type: 'grupo-en-refugio', text: 'Grupo', refuge: 'inter', n: 1 }] }, 'secundario-imposible', { kind: 'objetivo', id: 'g' }],
    ['más prioritarios de los que hay', s => { s.secondary = [{ id: 'g', type: 'grupo-en-refugio', text: 'Grupo', refuge: 'hospital', n: 5 }] }, 'secundario-imposible', { kind: 'objetivo', id: 'g' }],
    ['estación seca que nace inundada', s => { s.stations[3].cota = 0 }, 'secundario-imposible', { kind: 'objetivo', id: 'mercado' }],
    ['entrega en cesión sin cesiones', s => { s.secondary = [{ id: 'e', type: 'entrega-en-cesion', text: 'Entrega', n: 20 }] }, 'secundario-imposible', { kind: 'objetivo', id: 'e' }],
    ['evacuar una estación vacía', s => { s.stations[7].waiting = []; s.secondary = [{ id: 'v', type: 'evacuar-origen', text: 'Vaciar', station: 'parque' }] }, 'secundario-imposible', { kind: 'objetivo', id: 'v' }],
    ['sacar los trenes de todas partes', s => { s.secondary = [{ id: 'x', type: 'trenes-fuera', text: 'Fuera', stations: s.stations.map((q: any) => q.id), tracks: s.tracks.map((q: any) => q.id) }] }, 'secundario-imposible', { kind: 'objetivo', id: 'x' }],
  ])('%s', (_, change, code, ref) => {
    const s = altered(change)
    expect(checkScenario(s)).toContainEqual(expect.objectContaining({ level: 'error', code, ref: expect.objectContaining(ref) }))
    expect(parseScenario(s).ok).toBe(false)
  })
  it('nombra el elemento en el mensaje', () => {
    expect(find(altered(s => { s.stations[2].zone = 'luna' }), 'referencia')?.message).toBe('Intercambiador usa una zona que no existe: «luna».')
    expect(find(altered(s => { s.tracks[4].time = 0 }), 'rango')?.message).toBe('Tramo «Mercado–Intercambiador»: la duración tiene que ser un número entero entre 1 y 20.')
    expect(find(altered(s => { s.stations[0].refuge.capacity = 45 }), 'objetivo-aforo')?.message).toBe('En Temporal, el objetivo pide salvar a 130 y entre todos los refugios caben 125.')
  })
})

describe('avisos', () => {
  it.each<[string, (s: any) => void, string, object]>([
    ['estación sin vías', s => { s.tracks = s.tracks.filter((t: any) => t.id !== 'muelles') }, 'estacion-inalcanzable', { kind: 'estacion', id: 'muelle' }],
    ['estación detrás de una compuerta cerrada para siempre', s => { s.gates[0].track = 'muelles'; s.gates[0].closed = true }, 'estacion-inalcanzable', { kind: 'estacion', id: 'muelle' }],
    ['estación en un sector que nunca tendrá corriente', s => { s.sectors.push({ id: 'oeste', name: 'Oeste', powered: false }); s.tracks[5].sector = 'oeste' }, 'estacion-inalcanzable', { kind: 'estacion', id: 'muelle' }],
    ['refugio sin vías', s => { s.tracks = s.tracks.filter((t: any) => t.id !== 'norte') }, 'refugio-inalcanzable', { kind: 'estacion', id: 'hospital' }],
    ['objetivo que no da tiempo a cumplir', s => { s.turns = 3; s.events = [] }, 'objetivo-tiempo', { kind: 'objetivo' }],
    ['gente que llega demasiado tarde', s => { s.events.push({ id: 'p', type: 'personas', station: 'inter', n: 5, turn: 12, notice: 1 }) }, 'fuera-de-plazo', { kind: 'suceso', id: 'p' }],
    ['mapa que nace inundado', s => { s.zones[0].level = 8 }, 'nace-inundado', { kind: 'estacion', id: 'salinas' }],
    ['andén corto donde solo llega el tren de evacuación', s => { s.trains = [{ id: 'g', name: 'Gaviota', cls: 'evacuacion', at: 'inter', priority: 1 }] }, 'anden-corto', { kind: 'estacion', id: 'muelle' }],
    ['tren sin salida', s => { s.tracks[4].classes = s.tracks[7].classes = s.tracks[8].classes = s.tracks[3].classes = ['ligero'] }, 'tren-encerrado', { kind: 'tren', id: 'gaviota' }],
    ['vías que se cruzan sin estación', s => { s.tracks.push({ ...s.tracks[8], id: 'nueva', a: 'refugio', b: 'parque' }) }, 'cruce', { kind: 'tramo' }],
    ['dos vías iguales', s => { s.tracks.push({ ...s.tracks[4], id: 'eje-2' }) }, 'vias-superpuestas', { kind: 'tramo', id: 'eje-2' }],
    ['corte de lo que ya está cortado', s => { s.events.push({ id: 'c1', type: 'corte', sector: 'sur', turn: 5, notice: 1 }, { id: 'c2', type: 'corte', sector: 'sur', turn: 6, notice: 1 }) }, 'suceso-sin-efecto', { kind: 'suceso', id: 'c2' }],
    ['suceso que Temporal no llega a ver', s => { s.hard.turns = 10; s.events[0].turn = 11 }, 'suceso-fuera-temporal', { kind: 'suceso', id: 'pleamar' }],
  ])('%s', (_, change, code, ref) => {
    const s = altered(change), r = parseScenario(s)
    expect(r.issues).toContainEqual(expect.objectContaining({ level: 'aviso', code, ref: expect.objectContaining(ref) }))
    expect(r.ok).toBe(true)
  })

  /** Dos orillas unidas por una sola vía, con el tren y el refugio al otro lado. */
  const line = (change: (s: any) => void = () => {}) => altered(s => {
    const keep = ['refugio', 'inter', 'mercado', 'muelle']
    s.stations = s.stations.filter((x: any) => keep.includes(x.id))
    s.stations[1].waiting = []
    s.tracks = s.tracks.filter((t: any) => ['alto', 'eje', 'muelles'].includes(t.id))
    Object.assign(s, { trains: [s.trains[0]], gates: [], secondary: [], objective: 20, hard: undefined })
    change(s)
  })
  it('dice de qué tramo depende todo', () => {
    const alone = checkScenario(line()).filter(i => i.code === 'sin-alternativa')
    expect(alone.map(i => i.ref?.id)).toEqual(['alto', 'eje'])
    expect(alone[1]?.message).toContain('Mercado–Intercambiador')
  })
  it('deja de decirlo si hay un desvío o una compuerta en ese tramo', () => {
    const detour = line(s => { s.tracks.push({ ...s.tracks[0], id: 'cuesta', a: 'mercado', b: 'refugio' }) })
    expect(codes(detour)).not.toContain('sin-alternativa')
    const gated = line(s => { s.gates = ['alto', 'eje'].map(track => ({ id: track, name: track, track, delay: 0, reversible: false })) })
    expect(codes(gated)).not.toContain('sin-alternativa')
  })
  it('cuenta con los transbordos: nadie queda sin salida si otro tren puede acabar el viaje', () => {
    const relay = (transfer: boolean) => line(s => {
      s.stations[1].transfer = transfer
      s.tracks[0].kind = s.tracks[1].kind = s.tracks[2].kind = 'llana'
      s.tracks.find((t: any) => t.id === 'eje').classes = ['ligero']
      s.tracks.find((t: any) => t.id === 'alto').classes = ['metropolitano']
      s.trains.push({ id: 'sardina', name: 'Sardina', cls: 'ligero', at: 'mercado', priority: 2 })
    })
    expect(codes(relay(false))).toContain('sin-salida')
    expect(codes(relay(true)).filter(c => c !== 'sin-alternativa')).toEqual([])
  })
  it('un borrador cambiado sobre sí mismo se vuelve a mirar entero', () => {
    const s = structuredClone(base)
    expect(checkScenario(s)).toEqual([])
    s.zones[0]!.level = 8
    expect(checkScenario(s).map(i => i.code)).toContain('nace-inundado')
  })
})
