import { readdirSync, readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { compile, initialState, type Scenario } from '../src/engine/index.ts'
import { fileText, makeScenarioFile, parseFile } from '../src/persistence/format.ts'
import {
  add, addStation, begin, bendTrack, canRemove, connect, drawable, duplicate, eventOf, find, floodTurn, freeSpot, freshId, groupSize, items, KINDS, moveStation, nameOf, nudgeStation, phraseOf,
  objectiveOf, patch, population, record, redo, removal, renewId, resize, setRefuge, shelter, snap, undo, untouchedWater, type Kind,
} from '../src/scenarios/draft.ts'
import { distanceToSegment } from '../src/scenarios/geometry.ts'
import { salinas } from '../src/scenarios/salinas.ts'
import { checkScenario, hasErrors, type ValidationIssue } from '../src/scenarios/validate.ts'

const errors = (s: Scenario): ValidationIssue[] => checkScenario(s).filter(i => i.level === 'error')
/** Congela el escenario entero: si una operación lo modifica, la prueba falla. */
function frozen<T>(x: T): T {
  if (typeof x === 'object' && x !== null) { Object.freeze(x); for (const v of Object.values(x)) frozen(v) }
  return x
}
const base = frozen(duplicate(salinas, []))
/** Una red con un poco de todo, para probar los borrados. */
const full: Scenario = frozen({
  ...base,
  zones: [...base.zones, { id: 'foso', name: 'El Foso', level: 0, exposure: 0 }],
  pumps: [{ id: 'bomba', name: 'Bomba del Foso', zone: 'foso', rate: 1, duration: 2, uses: 1, sector: 'sur' }],
  feeders: [{ id: 'cede', name: 'Cesión al sur', from: 'norte', to: 'sur', duration: 3 }],
  events: [
    ...base.events,
    { id: 'llegan', type: 'personas', station: 'salinas', n: 9, turn: 2, notice: 1 },
    { id: 'apagon', type: 'corte', sector: 'sur', turn: 5, notice: 1 },
    { id: 'tronco', type: 'obstaculo', track: 'canal', turns: 1, turn: 3, notice: 1 },
  ],
  tutorial: [{ id: 'uno', title: 'Mira la vía', text: 'Pulsa el túnel.', done: { type: 'inspeccion', ref: 'canal' } }, { id: 'dos', title: 'Lee', text: 'Sigue.', done: { type: 'leido' } }],
})

describe('duplicar una misión', () => {
  it('cambia el identificador y el nombre, y deja la misión como estaba', () => {
    const before = JSON.stringify(salinas), copy = duplicate(salinas, [])
    expect([copy.id, copy.name]).toEqual(['salinas-copia', 'Salinas, 00:17 (copia)'])
    copy.stations[0]!.name = 'Otro'
    expect(JSON.stringify(salinas)).toBe(before)
  })
  it('no repite nombre ni identificador con lo que ya hay, ni acumula «copia de copia»', () => {
    const one = duplicate(salinas, []), two = duplicate(one, [one]), three = duplicate(salinas, [one, two])
    expect([two.id, two.name]).toEqual(['salinas-copia-2', 'Salinas, 00:17 (copia 2)'])
    expect(three.id).toBe('salinas-copia-3')
  })
  it('sale lista para jugar y sin tutorial', () => {
    expect(errors(base)).toEqual([])
    expect(base.tutorial).toBeUndefined()
  })
})

describe('identificadores', () => {
  it('no se repiten aunque se borre algo de en medio, y no chocan con otra clase', () => {
    let s = base
    const ids: string[] = []
    for (let i = 0; i < 3; i++) { const r = addStation(s, { x: 100 + i * 100, y: 600 }, true); s = r.scenario; ids.push(r.id) }
    expect(ids).toEqual(['estacion-1', 'estacion-2', 'estacion-3'])
    s = removal(s, 'estacion', 'estacion-2').scenario
    expect(addStation(s, { x: 0, y: 0 }, true).id).toBe('estacion-4')
    expect(freshId({ ...base, radio: [{ id: 'tren-7', who: 'alma', text: 'x' }] }, 'tren')).toBe('tren-8')
  })
  it('cambiar el nombre no cambia el identificador ni rompe las referencias', () => {
    const s = patch(base, 'estacion', 'mercado', { name: 'Plaza Mayor' })
    expect(find(s, 'estacion', 'mercado')?.name).toBe('Plaza Mayor')
    expect(errors(s)).toEqual([])
    expect(nameOf(s, 'tramo', find(s, 'tramo', 'eje')!)).toBe('Plaza Mayor–Intercambiador')
  })
  it('da otro identificador al repetido y el error desaparece', () => {
    const twice = { ...base, stations: [...base.stations, { ...find(base, 'estacion', 'muelle')!, x: 80, y: 560, waiting: [] }] }
    expect(errors(twice).map(i => i.code)).toContain('id-repetido')
    const s = renewId(twice, 'estacion', 'muelle')
    expect(errors(s)).toEqual([])
    expect(s.stations.map(x => x.id).slice(-1)).toEqual(['estacion-1'])
  })
})

describe('estaciones y vías', () => {
  it('ajusta a la rejilla y no deja salir del plano', () => {
    expect(snap({ x: 333, y: 247 }, true)).toEqual({ x: 340, y: 240 })
    expect(snap({ x: 333.4, y: 247 }, false)).toEqual({ x: 333, y: 247 })
    expect(snap({ x: -50, y: 9999 }, true)).toEqual({ x: 40, y: 600 })
    expect(find(moveStation(base, 'mercado', { x: 401, y: 309 }, true), 'estacion', 'mercado')).toMatchObject({ x: 400, y: 300 })
  })
  it('las flechas mueven una casilla', () => {
    const spot = freeSpot(base), ends = (id: string) => find(base, 'estacion', id)!
    expect(Math.min(...base.stations.map(x => Math.hypot(x.x - spot.x, x.y - spot.y)))).toBeGreaterThan(95)
    expect(Math.min(...base.tracks.map(t => distanceToSegment(spot, ends(t.a), ends(t.b))))).toBeGreaterThan(40)
    expect(find(nudgeStation(base, 'mercado', 1, 0, true), 'estacion', 'mercado')).toMatchObject({ x: 420, y: 300 })
    expect(find(nudgeStation(base, 'mercado', 0, -1, false), 'estacion', 'mercado')).toMatchObject({ x: 390, y: 295 })
  })
  it('una estación nueva toma la zona y la cota de la más cercana, y unida se puede usar', () => {
    const { scenario, id } = addStation(base, { x: 700, y: 580 }, true)
    expect(find(scenario, 'estacion', id)).toMatchObject({ zone: 'darsena', cota: 9, x: 700, y: 580, waiting: [] })
    const joined = connect(scenario, 'astilleros', id)!
    expect(find(joined.scenario, 'tramo', joined.id)).toMatchObject({ a: 'astilleros', b: id, time: 1, zone: 'darsena', cota: 9, sector: 'sur' })
    expect(errors(joined.scenario)).toEqual([])
    expect(checkScenario(joined.scenario).filter(i => i.ref?.id === id && i.code.includes('inalcanzable'))).toEqual([])
  })
  it('no une una estación consigo misma ni con otra que no existe', () => {
    expect(connect(base, 'mercado', 'mercado')).toBeNull()
    expect(connect(base, 'mercado', 'nada')).toBeNull()
  })
  it('una segunda vía entre las mismas estaciones se dibuja aparte', () => {
    const r = connect(base, 'inter', 'mercado')!
    expect(checkScenario(r.scenario).map(i => i.code)).not.toContain('vias-superpuestas')
  })
  it('curva una vía por donde se le dice y la endereza al volver a la recta', () => {
    const s = bendTrack(base, 'eje', { x: 490, y: 215 })
    expect(find(s, 'tramo', 'eje')?.bend).toEqual({ x: 0, y: -60 })
    expect(find(bendTrack(s, 'eje', { x: 492, y: 276 }), 'tramo', 'eje')).not.toHaveProperty('bend')
  })
  it('convertir en refugio vacía el andén; quitarlo devuelve una estación normal', () => {
    const s = setRefuge(base, 'mercado', true)
    expect(find(s, 'estacion', 'mercado')).toMatchObject({ waiting: [], refuge: { capacity: 60 } })
    expect(find(setRefuge(s, 'mercado', false), 'estacion', 'mercado')).not.toHaveProperty('refuge')
  })
  it('cambia la gente que espera sin perder el nombre del grupo', () => {
    const groups = [{ n: 40 }, { n: 24, kind: 'prioritario' as const, label: 'pacientes' }]
    expect(resize(groups, 'prioritario', 30)).toEqual([{ n: 40 }, { n: 30, kind: 'prioritario', label: 'pacientes' }])
    expect(resize(groups, 'general', 0)).toEqual([{ n: 24, kind: 'prioritario', label: 'pacientes' }])
    expect(resize([], 'prioritario', 5)).toEqual([{ n: 5, kind: 'prioritario' }])
    expect(resize([{ n: 3 }, { n: 4 }], 'general', 9)).toEqual([{ n: 9 }])
    expect([groupSize(groups), groupSize(groups, 'prioritario')]).toEqual([64, 24])
  })
})

describe('añadir lo demás', () => {
  it('todo lo que se añade a Salinas vale sin tocar nada más', () => {
    for (const kind of KINDS) {
      if (kind === 'estacion' || kind === 'tramo') continue
      const r = add(base, kind)
      expect(r, kind).not.toBeNull()
      expect(errors(r!.scenario), kind).toEqual([])
      expect(items(r!.scenario, kind).at(-1)!.id).toBe(r!.id)
    }
  })
  it('avisa de lo que no se puede añadir por falta de otra pieza', () => {
    const bare = { ...base, zones: base.zones.slice(0, 1), sectors: base.sectors.slice(0, 1), links: [], stations: [] }
    expect([add(bare, 'paso'), add(bare, 'cesion'), add(bare, 'compuerta'), add(bare, 'tren')]).toEqual([null, null, null, null])
  })
  it('un tren nuevo empieza donde cabe y con nombre libre', () => {
    const r = add(base, 'tren')!
    expect(find(r.scenario, 'tren', r.id)).toMatchObject({ name: 'Ballena', at: 'inter', priority: 3 })
  })
  it('cambiar el tipo de un suceso o de un objetivo no deja campos del anterior', () => {
    const e = eventOf(base, { ...base.events[0]!, chance: 40 }, 'personas')
    expect(e).toEqual({ id: 'pleamar', type: 'personas', turn: 4, notice: 3, chance: 40, station: 'inter', n: 20 })
    for (const type of ['corte', 'restablece', 'oleada', 'caudal', 'obstaculo'] as const) expect(errors({ ...base, events: [eventOf(base, base.events[0]!, type)] }), type).toEqual([])
    for (const type of ['trenes-fuera', 'espera-maxima', 'estacion-seca', 'flota-a-salvo', 'evacuar-origen', 'pocas-intervenciones'] as const)
      expect(errors({ ...base, secondary: [objectiveOf(base, 'o', type)] }), type).toEqual([])
  })
})

describe('borrar', () => {
  /** Ninguna referencia rota: quien borra no deja nada apuntando a lo que ya no está. */
  const loose = (s: Scenario) => errors(s).filter(i => i.code === 'referencia')

  it('una estación se lleva sus vías, su compuerta y lo que colgaba de ellas', () => {
    const r = removal(full, 'estacion', 'salinas')
    expect(r.scenario.tracks.map(t => t.id)).not.toContain('canal')
    expect(r.scenario.gates).toEqual([])
    expect(r.lost).toEqual(expect.arrayContaining(['Vía Mercado–Salinas', 'Vía Salinas–Astilleros', 'Compuerta de Salinas', 'Suceso «Turno 2: Llegarán 9 personas a Salinas»', 'Paso del tutorial «Mira la vía»']))
    expect([phraseOf(full, 'estacion', find(full, 'estacion', 'salinas')!), phraseOf(full, 'compuerta', find(full, 'compuerta', 'compuerta')!)]).toEqual(['la estación Salinas', '«Compuerta de Salinas»'])
    expect(find(r.scenario, 'objetivo', 'ramal')).toMatchObject({ stations: ['astilleros'], tracks: ['puente'] })
    expect(loose(r.scenario)).toEqual([])
  })
  it('un objetivo que se queda sin nada que vigilar también se va', () => {
    const s = { ...base, secondary: [{ id: 'solo', type: 'trenes-fuera' as const, text: 'Fuera de Muelle', stations: ['muelle'], tracks: [] }] }
    const r = removal(s, 'estacion', 'muelle')
    expect(r.scenario.secondary).toEqual([])
    expect(r.lost).toContain('Objetivo «Fuera de Muelle»')
  })
  it('borrar una zona no borra estaciones ni vías: pasan a otra, y se dice', () => {
    const r = removal(full, 'zona', 'darsena')
    expect(r.scenario.stations).toHaveLength(full.stations.length)
    expect(find(r.scenario, 'estacion', 'salinas')?.zone).toBe('centro')
    expect(r.lost).toEqual(expect.arrayContaining(['Paso de agua La Dársena–Centro', 'Mar abierto']))
    expect(r.changed).toEqual(expect.arrayContaining(['5 elementos del mapa pasan a la zona Centro', 'Compuerta de Salinas deja de frenar el agua']))
    expect(loose(r.scenario)).toEqual([])
  })
  it('una compuerta que solo cortaba el agua se va con su paso', () => {
    const s = { ...base, gates: [{ id: 'presa', name: 'Presa', link: 'ribera-agua', delay: 0 as const, reversible: false }] }
    expect(removal(s, 'paso', 'ribera-agua')).toMatchObject({ lost: ['Presa'], scenario: { gates: [] } })
  })
  it('borrar cualquier cosa de una red completa no deja referencias rotas', () => {
    for (const kind of KINDS) for (const x of items(full, kind)) {
      const r = removal(full, kind, x.id)
      expect(loose(r.scenario), `${kind} ${x.id}`).toEqual([])
      expect(items(r.scenario, kind).some(y => y.id === x.id), `${kind} ${x.id}`).toBe(false)
    }
  })
  it('con el identificador repetido solo se borra uno y las referencias aguantan', () => {
    const twice = { ...base, stations: [...base.stations, find(base, 'estacion', 'mercado')!] }
    const r = removal(twice, 'estacion', 'mercado')
    expect(r.lost).toEqual([])
    expect(r.scenario.tracks).toHaveLength(base.tracks.length)
  })
  it('no deja quitar la última zona ni el último sector', () => {
    const one = { ...base, zones: base.zones.slice(0, 1), sectors: base.sectors.slice(0, 1) }
    expect([canRemove(one, 'zona'), canRemove(one, 'sector'), canRemove(base, 'zona'), canRemove(one, 'tren')]).toEqual([false, false, true, true])
  })
})

describe('dibujar un borrador a medias', () => {
  it('monta un tablero con cualquier referencia rota, campo vacío o identificador repetido', () => {
    const mess: Scenario = {
      ...full,
      zones: [...full.zones, full.zones[0]!, { id: 'x', name: 'X', level: NaN, exposure: 0 }],
      stations: [...full.stations, full.stations[0]!, { ...full.stations[1]!, id: 'sin-sitio', x: NaN }, { ...full.stations[2]!, id: 'sin-zona', zone: 'nada', cota: NaN, waiting: [{ n: NaN }] }],
      tracks: [...full.tracks, { ...full.tracks[0]!, id: 'suelta', b: 'nada' }, { ...full.tracks[0]!, id: 'bucle', b: full.tracks[0]!.a }, { ...full.tracks[0]!, id: 'oscura', sector: 'nada', time: NaN }],
      gates: [...full.gates, { id: 'g', name: 'G', track: 'nada', link: 'nada', delay: 0, reversible: false }],
      trains: [...full.trains, { id: 't', name: 'T', cls: 'ligero', at: 'nada', priority: 1 }],
      sources: [...full.sources, { id: 'f', name: 'F', zone: 'nada', flow: NaN, every: 0 }],
    }
    const clean = drawable(mess), s = initialState(compile(clean))
    expect(clean.stations.map(x => x.id)).not.toContain('sin-sitio')
    expect(clean.tracks.map(x => x.id)).toEqual([...full.tracks.map(x => x.id), 'oscura'])
    expect(Object.keys(s.trains)).toEqual(['gaviota', 'sardina'])
    expect(() => initialState(compile(drawable({ ...full, zones: [], stations: [], sectors: [] })))).not.toThrow()
  })
  it('un número vacío sobrevive a guardar y volver a abrir, y se señala su campo', () => {
    const s = patch(base, 'estacion', 'mercado', { cota: NaN }), r = parseFile(fileText(makeScenarioFile(s)))
    expect(r.ok).toBe(false)
    if (r.ok || !r.draft) throw new Error('debería devolver el borrador')
    expect(find(r.draft, 'estacion', 'mercado')?.cota).toBeNaN()
    expect(errors(r.draft)[0]?.ref).toEqual({ kind: 'estacion', id: 'mercado', field: 'cota' })
  })
})

describe('el agua si no se toca nada', () => {
  it('dice en qué turno se inunda cada sitio', () => {
    const water = untouchedWater(base), at = (kind: 'estacion' | 'tramo', id: string) => floodTurn(water, find(base, kind, id)!)
    expect(water).toHaveLength(base.turns + 1)
    expect(water[0]).toEqual({ darsena: 2, centro: 0, este: 0, alta: 0 })
    expect(at('estacion', 'refugio')).toBeNull()
    expect(at('estacion', 'mercado')).toBeLessThan(at('estacion', 'inter')!)
    expect(floodTurn(water, { zone: 'darsena', cota: 2 })).toBe(0)
  })
  it('cuenta la población y las plazas', () => { expect([population(full), shelter(full)]).toEqual([191, 190]) })
})

describe('historial', () => {
  const name = (s: Scenario, n: string) => patch(s, 'estacion', 'mercado', { name: n })
  it('deshace, rehace y olvida lo deshecho al cambiar otra cosa', () => {
    let h = begin(base)
    h = record(h, name(h.now, 'A'), null, 0)
    h = record(h, name(h.now, 'B'), null, 1)
    const b = h.now
    h = undo(h)
    expect(find(h.now, 'estacion', 'mercado')?.name).toBe('A')
    expect(redo(h).now).toBe(b)
    h = record(h, name(h.now, 'C'), null, 2)
    expect(h.future).toEqual([])
    h = undo(undo(undo(h)))
    expect(h.now).toBe(base)
  })
  it('teclear un nombre seguido cuenta como un solo cambio; tras una pausa, no', () => {
    let h = begin(base)
    for (const [i, n] of ['P', 'Pl', 'Pla'].entries()) h = record(h, name(h.now, n), 'nombre', i * 100)
    expect(h.past).toHaveLength(1)
    h = record(h, name(h.now, 'Plaza'), 'nombre', 5000)
    expect(h.past).toHaveLength(2)
    expect(find(undo(h).now, 'estacion', 'mercado')?.name).toBe('Pla')
  })
})

describe('ejemplos', () => {
  const dir = new URL('../ejemplos/', import.meta.url), files = readdirSync(dir).filter(f => f.endsWith('.json'))
  it('hay alguno', () => { expect(files.length).toBeGreaterThan(0) })
  it.each(files)('%s se importa sin errores y no es una misión de la campaña', f => {
    const r = parseFile(readFileSync(new URL(f, dir), 'utf8'))
    if (!r.ok || r.file.kind !== 'marea-escenario') throw new Error(r.ok ? 'no es un escenario' : [r.message, ...r.details].join(' '))
    expect(hasErrors(r.issues)).toBe(false)
    expect(r.file.scenario.id).not.toBe(salinas.id)
    // Lo que sale del editor vuelve a salir igual.
    const again = parseFile(fileText(makeScenarioFile(r.file.scenario)))
    expect(again.ok && again.file.kind === 'marea-escenario' && again.file.scenario).toEqual(r.file.scenario)
  })
})

it('todas las clases de elemento tienen su lista', () => { for (const k of KINDS satisfies Kind[]) expect(Array.isArray(items(base, k))).toBe(true) })
