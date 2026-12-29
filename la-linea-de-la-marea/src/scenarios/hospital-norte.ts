import type { Scenario } from '../engine/types.ts'

// Las cuentas que sostienen la misión: fuera del hospital hay 208 personas y el objetivo es 210, así que hay que entrar.
// Por el hospital pasan 84 (40 de público, 24 pacientes y 20 más que bajan en el turno 5): las plazas de Garza más las de Grillo.
// El Hospital de Campaña tiene 44 plazas, las mismas que pacientes. Todo público que baje allí deja a un paciente sin la suya.
export const hospitalNorte: Scenario = {
  schema: 1,
  id: 'hospital-norte',
  name: 'Hospital Norte',
  tagline: 'Recoge por el camino y llega sin plazas, o pasa de largo y guárdalas para el hospital.',
  briefing: 'La ría rodea el Hospital Norte: en su andén esperan 40 personas y, detrás en la cola, 24 pacientes. El Hospital de Campaña solo tiene 44 plazas y cualquiera que baje allí ocupa una. Decide qué tren llega vacío al hospital y cuál recoge a los que esperan por el camino.',
  clock: '01:23',
  turns: 13,
  interventions: 1,
  seed: 'hospital-norte-0123',
  objective: 210,
  horizon: 3,
  secondary: [
    { id: 'pacientes', type: 'grupo-en-refugio', text: 'Llevar al menos 40 pacientes al Hospital de Campaña', refuge: 'campana', n: 40 },
    { id: 'planta-vacia', type: 'evacuar-origen', text: 'Que las 84 personas del Hospital Norte lleguen a un refugio', station: 'hospital' },
  ],
  zones: [
    { id: 'estero', name: 'El Estero', level: 1, exposure: 1 },
    { id: 'ribera', name: 'Ribera Sur', level: 3, exposure: 1 },
    { id: 'vaguada', name: 'Paseo Bajo', level: 0, exposure: 0 },
    { id: 'centro', name: 'Centro', level: 0, exposure: 0 },
    { id: 'alta', name: 'Ciudad Alta', level: 0, exposure: 0 },
  ],
  links: [{ id: 'aliviadero', a: 'estero', b: 'vaguada', sill: 8, rate: 1 }],
  sources: [
    { id: 'ria', name: 'La ría', zone: 'estero', flow: 1, every: 1 },
    { id: 'mar', name: 'Mar abierto', zone: 'ribera', flow: 1, every: 1 },
  ],
  stations: [
    { id: 'hospital', name: 'Hospital Norte', x: 930, y: 130, zone: 'estero', cota: 12, platform: 90, long: false, berths: 2, waiting: [{ n: 40 }, { n: 24, kind: 'prioritario', label: 'pacientes' }] },
    { id: 'rambla', name: 'Rambla', x: 740, y: 210, zone: 'vaguada', cota: 3, platform: 80, long: true, berths: 2, waiting: [{ n: 38 }] },
    { id: 'jardines', name: 'Jardines', x: 570, y: 230, zone: 'centro', cota: 9, platform: 90, long: true, berths: 2, waiting: [{ n: 46 }] },
    { id: 'campana', name: 'Hospital de Campaña', x: 570, y: 75, zone: 'alta', cota: 14, platform: 60, long: false, berths: 1, waiting: [], refuge: { capacity: 44 } },
    { id: 'inter', name: 'Intercambiador', x: 390, y: 260, zone: 'centro', cota: 9, platform: 110, long: true, berths: 2, waiting: [{ n: 14 }], transfer: true },
    { id: 'refugio', name: 'Refugio Alto', x: 230, y: 100, zone: 'alta', cota: 14, platform: 200, long: true, berths: 2, waiting: [], refuge: { capacity: 90 } },
    { id: 'mercado', name: 'Mercado', x: 340, y: 430, zone: 'centro', cota: 9, platform: 100, long: true, berths: 2, waiting: [{ n: 52 }] },
    { id: 'estadio', name: 'Estadio', x: 90, y: 400, zone: 'alta', cota: 14, platform: 200, long: true, berths: 2, waiting: [], refuge: { capacity: 150 } },
    { id: 'lonja', name: 'La Lonja', x: 580, y: 560, zone: 'ribera', cota: 11, platform: 60, long: false, berths: 1, waiting: [{ n: 34 }] },
    { id: 'faro', name: 'Faro Chico', x: 850, y: 470, zone: 'ribera', cota: 9, platform: 40, long: false, berths: 1, waiting: [{ n: 24 }] },
  ],
  tracks: [
    { id: 'cornisa', a: 'rambla', b: 'hospital', time: 2, kind: 'llana', double: false, zone: 'estero', cota: 8, sector: 'red', bend: { x: -14, y: -34 } },
    { id: 'paseo', a: 'jardines', b: 'rambla', time: 1, kind: 'llana', double: false, zone: 'vaguada', cota: 3, sector: 'red' },
    { id: 'carpas', a: 'jardines', b: 'campana', time: 1, kind: 'llana', double: false, zone: 'alta', cota: 14, sector: 'red' },
    { id: 'eje', a: 'inter', b: 'jardines', time: 1, kind: 'llana', double: true, zone: 'centro', cota: 9, sector: 'red' },
    { id: 'cuesta', a: 'inter', b: 'refugio', time: 1, kind: 'rampa', double: false, zone: 'alta', cota: 14, sector: 'red' },
    { id: 'ronda', a: 'inter', b: 'mercado', time: 1, kind: 'llana', double: true, zone: 'centro', cota: 9, sector: 'red' },
    { id: 'fondo', a: 'mercado', b: 'estadio', time: 2, kind: 'llana', double: false, zone: 'alta', cota: 14, sector: 'red', bend: { x: 0, y: 26 } },
    { id: 'muelles', a: 'mercado', b: 'lonja', time: 1, kind: 'llana', double: false, zone: 'ribera', cota: 11, sector: 'red', bend: { x: -20, y: 26 } },
    { id: 'espigon', a: 'lonja', b: 'faro', time: 2, kind: 'llana', double: false, zone: 'ribera', cota: 9, sector: 'red', bend: { x: 14, y: 30 } },
    { id: 'viaducto', a: 'faro', b: 'hospital', time: 2, kind: 'puente', double: false, zone: 'estero', cota: 10, sector: 'red' },
  ],
  gates: [],
  pumps: [{ id: 'bomba', name: 'Bomba del Estero', zone: 'estero', rate: 1, duration: 4, uses: 1 }],
  sectors: [{ id: 'red', name: 'Red de metro', powered: true }],
  feeders: [],
  trains: [
    { id: 'garza', name: 'Garza', cls: 'metropolitano', at: 'inter', priority: 2 },
    { id: 'grillo', name: 'Grillo', cls: 'ligero', at: 'faro', priority: 1 },
    { id: 'ballena', name: 'Ballena', cls: 'evacuacion', at: 'estadio', priority: 3 },
  ],
  events: [
    { id: 'crecida', type: 'caudal', source: 'ria', flow: 2, turn: 4, notice: 3 },
    { id: 'quirofanos', type: 'personas', station: 'hospital', n: 20, kind: 'prioritario', label: 'pacientes de quirófano', turn: 5, notice: 3, text: 'Bajan 20 pacientes de los quirófanos al andén del Hospital Norte.' },
  ],
  radio: [
    { id: 'cola', who: 'vera', turn: 0, text: 'Los 24 pacientes van al final de la cola, detrás de 40 personas. Un tren que llegue lleno no me sirve de nada.' },
    { id: 'andenes', who: 'alma', turn: 0, text: 'Ballena solo abre en andenes largos: ni en los dos hospitales, ni en La Lonja, ni en Faro Chico. En Jardines y Rambla, sí.' },
    { id: 'bomba', who: 'nico', turn: 1, text: 'Mi bomba es más vieja que yo: arranca una sola vez. Si es antes del turno 5, la vía del hospital aguanta hasta el 8. Sin bomba, hasta el 6.' },
    { id: 'quirofanos', who: 'vera', turn: 2, text: 'En el turno 5 bajan otros 20 pacientes de quirófano. En total somos 84: justo las plazas de Garza más las de Grillo.' },
    { id: 'lleno', who: 'alma', on: { type: 'refugio-lleno', ref: 'refugio' }, text: 'Refugio Alto está completo. Queda Estadio: desde el Intercambiador, tres turnos para Garza y Ballena, dos para Grillo.' },
  ],
  hard: { objective: 230, horizon: 2 },
}
