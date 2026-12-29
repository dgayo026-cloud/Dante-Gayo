import type { Scenario } from '../engine/types.ts'

// El reto cuadra por los pelos, así que cambiar un nivel, una cota o un aforo obliga a buscar otra vez sus soluciones:
// - El Canal acaba el turno 6 a nivel 10 y la vía de la Escuela se corta a 11. El segundo viaje llega en el turno 7.
// - Solo se consigue abriendo la Huerta en el turno 3, cuando sale el último viajero, y bajando la del Túnel en el 4.
//   Un turno antes, la Garza se queda encerrada en La Acequia. Uno después, se corta la vía o se inunda Plaza del Reloj.
// - Sin la Huerta se salvan 154 como mucho; abriéndola sin bajar luego la del Túnel, 156.
export const retoAguaPrestada: Scenario = {
  schema: 1,
  id: 'reto-agua-prestada',
  name: 'Agua prestada',
  tagline: 'El agua siempre acaba en algún sitio: esta noche eliges tú en cuál.',
  briefing: 'En Muelle Largo esperan 82 personas, dos viajes de tren, y al paso que sube El Canal la vía de la Escuela de Vela se cortará antes de que acabe el segundo. Hay dos compuertas y una sola cuadrilla: puedes mover una por turno.',
  clock: '02:36',
  turns: 7,
  interventions: 1,
  seed: 'agua-prestada-0236',
  objective: 160,
  horizon: 4,
  secondary: [
    { id: 'palomar', type: 'evacuar-origen', text: 'Poner también a salvo a las 14 personas de El Palomar', station: 'palomar' },
    { id: 'maniobras', type: 'pocas-intervenciones', text: 'Mover las compuertas dos veces como mucho', n: 2 },
  ],
  zones: [
    { id: 'canal', name: 'El Canal', level: 1, exposure: 0 },
    { id: 'huerta', name: 'La Huerta', level: 0, exposure: 0 },
    { id: 'centro', name: 'Centro', level: 0, exposure: 0 },
    { id: 'alta', name: 'Ciudad Alta', level: 0, exposure: 0 },
  ],
  links: [
    { id: 'aliviadero', a: 'canal', b: 'huerta', sill: 0, rate: 2 },
    { id: 'boca-tunel', a: 'canal', b: 'centro', sill: 4, rate: 2 },
  ],
  sources: [{ id: 'mar', name: 'Mar abierto', zone: 'canal', flow: 3, every: 1 }],
  stations: [
    { id: 'conservatorio', name: 'Conservatorio', x: 120, y: 130, zone: 'alta', cota: 12, platform: 200, long: true, berths: 2, waiting: [], refuge: { capacity: 100 } },
    { id: 'palomar', name: 'El Palomar', x: 440, y: 80, zone: 'alta', cota: 12, platform: 40, long: true, berths: 1, waiting: [{ n: 14 }] },
    { id: 'reloj', name: 'Plaza del Reloj', x: 380, y: 280, zone: 'centro', cota: 3, platform: 60, long: true, berths: 2, waiting: [{ n: 20 }] },
    { id: 'acequia', name: 'La Acequia', x: 180, y: 480, zone: 'huerta', cota: 3, platform: 80, long: true, berths: 1, waiting: [{ n: 58 }] },
    { id: 'muelle', name: 'Muelle Largo', x: 650, y: 470, zone: 'canal', cota: 11, platform: 120, long: true, berths: 1, waiting: [{ n: 82 }] },
    { id: 'escuela', name: 'Escuela de Vela', x: 880, y: 170, zone: 'alta', cota: 12, platform: 120, long: true, berths: 1, waiting: [], refuge: { capacity: 90 } },
  ],
  tracks: [
    { id: 'cuesta', a: 'conservatorio', b: 'reloj', time: 1, kind: 'llana', double: false, zone: 'centro', cota: 3, sector: 'red' },
    { id: 'cornisa', a: 'conservatorio', b: 'palomar', time: 1, kind: 'llana', double: false, zone: 'alta', cota: 12, sector: 'red', bend: { x: 0, y: -18 } },
    { id: 'peldanos', a: 'palomar', b: 'reloj', time: 1, kind: 'llana', double: false, zone: 'centro', cota: 4, sector: 'red' },
    { id: 'huertas', a: 'reloj', b: 'acequia', time: 1, kind: 'llana', double: false, zone: 'huerta', cota: 2, sector: 'red' },
    { id: 'vereda', a: 'acequia', b: 'muelle', time: 1, kind: 'llana', double: false, zone: 'huerta', cota: 2, sector: 'red', bend: { x: 0, y: 72 } },
    { id: 'tunel', a: 'reloj', b: 'muelle', time: 1, kind: 'tunel', double: false, zone: 'canal', cota: 9, sector: 'red' },
    { id: 'malecon', a: 'muelle', b: 'escuela', time: 2, kind: 'llana', double: false, zone: 'canal', cota: 11, sector: 'red', bend: { x: 30, y: 16 } },
  ],
  gates: [
    { id: 'compuerta-huerta', name: 'Compuerta de la Huerta', link: 'aliviadero', delay: 0, reversible: true, closed: true },
    { id: 'compuerta-tunel', name: 'Compuerta del Túnel', track: 'tunel', link: 'boca-tunel', delay: 0, reversible: false },
  ],
  pumps: [],
  sectors: [{ id: 'red', name: 'Red de metro', powered: true }],
  feeders: [],
  trains: [
    { id: 'garza', name: 'Garza', cls: 'metropolitano', at: 'conservatorio', priority: 1 },
    { id: 'gaviota', name: 'Gaviota', cls: 'metropolitano', at: 'reloj', priority: 2 },
  ],
  events: [],
  radio: [
    { id: 'nico-huerta', who: 'nico', turn: 0, text: 'La Huerta está seca porque bajé su compuerta a las doce. Esa sube y baja; la del Túnel, si cae, no se levanta. Por cada una pasan hasta dos niveles por turno.' },
    { id: 'alma-reparto', who: 'alma', turn: 0, text: 'El mar mete tres niveles por turno en El Canal y ninguna compuerta los quita. Lo que no pase al Centro se queda en El Canal, que subirá más deprisa.' },
    { id: 'vera-escuela', who: 'vera', turn: 1, text: 'En la Escuela de Vela tengo 90 camas y hasta aquí no llega el agua. La gente de Muelle Largo no necesita cruzar al Conservatorio.' },
  ],
}
