import type { Scenario } from '../engine/types.ts'

// Las cuentas que sostienen la misión: cada corredor abierto al mar puede meter 2 niveles por turno en el Foso y la lluvia añade 1.
// La bomba saca 4, así que da abasto con un corredor (3) y pierde con los dos (5). Desde el turno 8 la lluvia mete 3 y ya solo retrasa.
// Lo que no entra por una compuerta cerrada se queda en la bahía: con una, el mar sube 1 por turno; con las dos, 2, y los muelles se pierden antes.
// En los refugios caben 260 personas y en toda la misión hay 282.
export const barreraDeHierro: Scenario = {
  schema: 1,
  id: 'barrera-de-hierro',
  name: 'Barrera de Hierro',
  tagline: 'El sur tiene dos salidas y el Foso solo puede secar una: elige cuál sostienes.',
  briefing: 'Del sur se sube por dos corredores, Poniente y Levante, y el mar entra por los dos: la bomba del Foso solo da abasto con uno. Elige qué compuerta cierras y por qué lado sacas a los 92 vecinos de los muelles y a las 110 personas que desembarcan en Escollera en los turnos 7 y 8. La Puerta de la Traviesa es la única que se puede volver a abrir.',
  clock: '02:08',
  turns: 16,
  interventions: 2,
  seed: 'barrera-0208',
  objective: 205,
  horizon: 3,
  secondary: [
    { id: 'mercado', type: 'estacion-seca', text: 'Mantener operativa la estación Mercado hasta el final', station: 'mercado' },
  ],
  zones: [
    { id: 'ria', name: 'La Ría', level: 10, exposure: 1 },
    { id: 'dique', name: 'Dique Sur', level: 10, exposure: 1 },
    { id: 'lonja', name: 'La Lonja', level: 2, exposure: 0 },
    { id: 'foso', name: 'El Foso', level: 0, exposure: 0 },
    { id: 'tenerias', name: 'Las Tenerías', level: 2, exposure: 0 },
    { id: 'alta', name: 'Ciudad Alta', level: 0, exposure: 0 },
  ],
  links: [
    { id: 'paso-poniente', a: 'ria', b: 'lonja', sill: 3, rate: 2 },
    { id: 'paso-levante', a: 'dique', b: 'tenerias', sill: 3, rate: 2 },
    { id: 'paso-traviesa', a: 'lonja', b: 'foso', sill: 2, rate: 3 },
    { id: 'paso-esclusa', a: 'foso', b: 'tenerias', sill: 2, rate: 3 },
    { id: 'bocana', a: 'ria', b: 'dique', sill: 0, rate: 2 },
  ],
  sources: [
    { id: 'marea', name: 'Marea de la Ría', zone: 'ria', flow: 2, every: 1 },
    { id: 'oleaje', name: 'Oleaje del Dique', zone: 'dique', flow: 2, every: 1 },
    { id: 'colector', name: 'Colector de lluvia', zone: 'foso', flow: 1, every: 1 },
  ],
  stations: [
    { id: 'refugio', name: 'Refugio Alto', x: 230, y: 70, zone: 'alta', cota: 40, platform: 200, long: true, berths: 2, waiting: [], refuge: { capacity: 130 } },
    { id: 'hospital', name: 'Hospital de Campaña', x: 740, y: 75, zone: 'alta', cota: 40, platform: 200, long: true, berths: 2, waiting: [], refuge: { capacity: 130 } },
    { id: 'mercado', name: 'Mercado', x: 230, y: 280, zone: 'lonja', cota: 7, platform: 90, long: true, berths: 2, waiting: [{ n: 28 }], transfer: true },
    { id: 'inter', name: 'Intercambiador', x: 520, y: 260, zone: 'foso', cota: 6, platform: 110, long: true, berths: 2, waiting: [{ n: 14 }], transfer: true },
    { id: 'ensanche', name: 'Ensanche', x: 790, y: 250, zone: 'tenerias', cota: 8, platform: 80, long: true, berths: 2, waiting: [{ n: 20 }] },
    { id: 'tenerias', name: 'Tenerías', x: 920, y: 400, zone: 'tenerias', cota: 7, platform: 60, long: false, berths: 2, waiting: [{ n: 18 }] },
    { id: 'arrabal', name: 'Arrabal', x: 90, y: 440, zone: 'ria', cota: 23, platform: 80, long: false, berths: 2, waiting: [{ n: 36 }] },
    { id: 'escollera', name: 'Escollera', x: 380, y: 570, zone: 'dique', cota: 23, platform: 120, long: true, berths: 2, waiting: [{ n: 12 }] },
    { id: 'fundicion', name: 'Fundición', x: 690, y: 560, zone: 'dique', cota: 23, platform: 120, long: true, berths: 2, waiting: [{ n: 44 }], transfer: true },
  ],
  tracks: [
    { id: 'tunel', a: 'arrabal', b: 'mercado', time: 1, kind: 'tunel', double: false, zone: 'lonja', cota: 6, sector: 'red', classes: ['ligero', 'metropolitano'] },
    { id: 'cuesta', a: 'mercado', b: 'refugio', time: 2, kind: 'rampa', double: false, zone: 'lonja', cota: 7, sector: 'red' },
    { id: 'traviesa', a: 'mercado', b: 'inter', time: 1, kind: 'llana', double: false, zone: 'foso', cota: 5, sector: 'red' },
    { id: 'ronda', a: 'inter', b: 'ensanche', time: 1, kind: 'llana', double: false, zone: 'foso', cota: 5, sector: 'red' },
    { id: 'norte', a: 'ensanche', b: 'hospital', time: 1, kind: 'llana', double: true, zone: 'tenerias', cota: 8, sector: 'red' },
    { id: 'curtidos', a: 'ensanche', b: 'tenerias', time: 1, kind: 'llana', double: true, zone: 'tenerias', cota: 7, sector: 'red' },
    { id: 'viaducto', a: 'tenerias', b: 'fundicion', time: 1, kind: 'llana', double: true, zone: 'tenerias', cota: 6, sector: 'red' },
    { id: 'malecon', a: 'escollera', b: 'fundicion', time: 1, kind: 'llana', double: false, zone: 'dique', cota: 23, sector: 'red' },
    { id: 'espigon', a: 'arrabal', b: 'escollera', time: 1, kind: 'puente', double: false, zone: 'ria', cota: 24, sector: 'red' },
  ],
  gates: [
    { id: 'poniente', name: 'Compuerta de Poniente', track: 'tunel', link: 'paso-poniente', delay: 0, reversible: false },
    { id: 'levante', name: 'Compuerta de Levante', track: 'viaducto', link: 'paso-levante', delay: 1, reversible: false },
    { id: 'traviesa', name: 'Puerta de la Traviesa', track: 'traviesa', link: 'paso-traviesa', delay: 0, reversible: true },
    { id: 'esclusa', name: 'Esclusa del Foso', link: 'paso-esclusa', delay: 0, reversible: false },
  ],
  pumps: [
    { id: 'bfoso', name: 'Bomba del Foso', zone: 'foso', rate: 4, duration: 3, uses: 4 },
    { id: 'blonja', name: 'Bomba de la Lonja', zone: 'lonja', rate: 1, duration: 3, uses: 1 },
  ],
  sectors: [{ id: 'red', name: 'Red de metro', powered: true }],
  feeders: [],
  trains: [
    { id: 'garza', name: 'Garza', cls: 'metropolitano', at: 'mercado', priority: 1 },
    { id: 'ballena', name: 'Ballena', cls: 'evacuacion', at: 'ensanche', priority: 2 },
    { id: 'sardina', name: 'Sardina', cls: 'ligero', at: 'inter', priority: 3 },
  ],
  events: [
    { id: 'barco-1', type: 'personas', station: 'escollera', n: 60, label: 'primer transbordador', turn: 7, notice: 8, text: 'Atraca el primer transbordador: 60 personas en el andén de Escollera.' },
    { id: 'barco-2', type: 'personas', station: 'escollera', n: 50, label: 'segundo transbordador', turn: 8, notice: 8, text: 'Atraca el segundo transbordador: 50 personas más en Escollera.' },
    { id: 'colector-lleno', type: 'caudal', source: 'colector', flow: 3, turn: 7, notice: 3 },
  ],
  radio: [
    { id: 'desague', who: 'nico', turn: 0, text: 'Mi bomba saca 4 niveles por turno del Foso. Cada corredor abierto al mar mete 2 y la lluvia, 1. Con uno puedo. Con los dos, id buscando botas.' },
    { id: 'tunel', who: 'alma', turn: 0, text: 'Ballena no cabe en el túnel de Poniente. Por ese lado solo pasan Garza y Sardina: 84 plazas entre las dos.' },
    { id: 'bahia', who: 'alma', turn: 1, text: 'Con una compuerta del mar cerrada, la bahía sube un nivel por turno. Con las dos, dos. Los muelles se inundan en la cota 23.' },
    { id: 'lluvia', who: 'nico', turn: 4, text: 'Al final del turno 7 el colector rebosa: la lluvia mete 3 en el Foso en vez de 1. Guardadme un arranque para entonces.' },
    { id: 'barcos', who: 'vera', turn: 5, text: 'Los del primer barco llevan horas de pie en cubierta. Bajan al final del turno 7 y suben al tren en el 8. Que haya uno esperándolos.' },
  ],
  hard: { objective: 215, horizon: 2 },
}
