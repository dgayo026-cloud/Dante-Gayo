import type { Scenario } from '../engine/types.ts'

// Las cuentas del reto: en la isla hay 132 personas y con cuatro cruces solo salen todas si Gaviota se lleva 60 y Ballena las otras 72,
// es decir, si Ballena cruza con 24 a bordo como mucho. En Mercado esperan 36: si los lleva encima, quedan 12 en la isla. Con un quinto
// cruce Chispa los sacaría en el turno 7 y no habría reto.
// El andén de Embarcadero empieza desbordado a propósito: Chispa no puede dejar a nadie hasta que Gaviota se lleve a los primeros.
export const retoUltimoCruce: Scenario = {
  schema: 1,
  id: 'reto-ultimo-cruce',
  name: 'El último cruce',
  tagline: 'Al puente le quedan cuatro cruces y, por más cuentas que eches, parece que falta uno.',
  briefing: 'En La Isleta hay 132 personas y al puente, su única salida, le quedan cuatro cruces. Tienes tres trenes y ocho turnos para llevarlas a todas al Refugio Alto, y también a las 36 que esperan en Mercado.',
  clock: '01:52',
  turns: 8,
  interventions: 0,
  seed: 'ultimo-cruce-0152',
  objective: 168,
  horizon: 3,
  secondary: [
    { id: 'flota', type: 'flota-a-salvo', text: 'Que ningún tren acabe parado en la vía ni en una estación inundada' },
  ],
  zones: [
    { id: 'isla', name: 'La Isleta', level: 1, exposure: 1 },
    { id: 'ribera', name: 'La Ribera', level: 0, exposure: 0 },
    { id: 'alta', name: 'Ciudad Alta', level: 0, exposure: 0 },
  ],
  links: [],
  sources: [
    { id: 'mar', name: 'Mar abierto', zone: 'isla', flow: 1, every: 1 },
    { id: 'colector', name: 'Colector de la Ribera', zone: 'ribera', flow: 1, every: 1 },
  ],
  stations: [
    { id: 'atalaya', name: 'La Atalaya', x: 120, y: 190, zone: 'isla', cota: 14, platform: 40, long: false, berths: 1, waiting: [{ n: 12 }] },
    { id: 'embarcadero', name: 'Embarcadero', x: 270, y: 460, zone: 'isla', cota: 6, platform: 90, long: true, berths: 2, waiting: [{ n: 96 }], transfer: true },
    { id: 'aduana', name: 'La Aduana', x: 590, y: 530, zone: 'ribera', cota: 12, platform: 60, long: true, berths: 2, waiting: [], transfer: true },
    { id: 'mercado', name: 'Mercado', x: 880, y: 390, zone: 'ribera', cota: 5, platform: 80, long: true, berths: 2, waiting: [{ n: 36 }] },
    { id: 'refugio', name: 'Refugio Alto', x: 690, y: 110, zone: 'alta', cota: 14, platform: 200, long: true, berths: 3, waiting: [], refuge: { capacity: 200 } },
  ],
  tracks: [
    { id: 'senda', a: 'atalaya', b: 'embarcadero', time: 1, kind: 'llana', double: false, zone: 'isla', cota: 6, sector: 'red', classes: ['ligero'], bend: { x: -24, y: 12 } },
    { id: 'puente', a: 'embarcadero', b: 'aduana', time: 1, kind: 'puente', double: false, zone: 'isla', cota: 14, sector: 'red', crossings: 4 },
    { id: 'cuesta', a: 'aduana', b: 'refugio', time: 2, kind: 'rampa', double: false, zone: 'alta', cota: 14, sector: 'red', bend: { x: -30, y: -8 } },
    { id: 'paseo', a: 'aduana', b: 'mercado', time: 1, kind: 'llana', double: false, zone: 'ribera', cota: 9, sector: 'red', bend: { x: 12, y: 24 } },
    { id: 'ronda', a: 'mercado', b: 'refugio', time: 1, kind: 'llana', double: false, zone: 'alta', cota: 14, sector: 'red', bend: { x: 24, y: -16 } },
  ],
  gates: [],
  pumps: [],
  sectors: [{ id: 'red', name: 'Red de metro', powered: true }],
  feeders: [],
  trains: [
    { id: 'ballena', name: 'Ballena', cls: 'evacuacion', at: 'refugio', priority: 1 },
    { id: 'gaviota', name: 'Gaviota', cls: 'metropolitano', at: 'aduana', priority: 2 },
    { id: 'chispa', name: 'Chispa', cls: 'ligero', at: 'atalaya', priority: 3, onboard: [{ n: 24 }] },
  ],
  events: [],
  radio: [
    { id: 'alma-ballena', who: 'alma', turn: 0, text: 'Pasando por Mercado, Ballena tarda cuatro turnos en llegar a la isla y otros cuatro en volver al refugio. Tenemos ocho.' },
    { id: 'vera-turno5', who: 'vera', turn: 0, text: 'Al acabar el turno 5 el agua cubre los andenes de Mercado y Embarcadero y la vía de La Atalaya. Quien no haya subido ya no podrá.' },
    { id: 'nico-puente', who: 'nico', turn: 1, text: 'Al puente le da igual que el tren pase lleno o vacío: cada paso gasta un cruce. Cuando se acaben, de la isla no sale nadie más.' },
  ],
}
