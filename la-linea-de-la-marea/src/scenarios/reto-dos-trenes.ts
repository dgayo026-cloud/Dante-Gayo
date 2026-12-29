import type { Scenario } from '../engine/types.ts'

// Las cuentas van juntas; mover una sola cambia el reto:
// - En Atarazanas, Las Moreras y Cocheras esperan 72 personas. A Ballena le sobran 24 plazas, justo un viaje de Chispa.
// - Pescadería tiene 34 personas y andén corto. A Chispa le hacen falta dos viajes, y a La Ermita solo le da tiempo a hacer uno.
// - Sin transbordo se salvan como mucho 96, pase primero quien pase. Con él, 102 o las 106. El objetivo, 100, queda en medio.
// - La prioridad es de Chispa. Así, si Ballena recibe la orden un turno antes de tiempo, espera y se pierde el secundario.
export const retoDosTrenes: Scenario = {
  schema: 1,
  id: 'reto-dos-trenes',
  name: 'Dos trenes y un túnel',
  tagline: 'Una sola vía y dos trenes: pase quien pase primero, te faltan cuatro personas.',
  briefing: 'Un túnel de vía única separa a Ballena, de 96 plazas, de Chispa, de 24, y se queda sin corriente al acabar el turno 5. Pon a salvo a 100 de las 106 personas en siete turnos.',
  clock: '03:06',
  turns: 7,
  interventions: 0,
  seed: 'reto-dos-trenes',
  objective: 100,
  horizon: 7,
  secondary: [
    { id: 'pescaderia', type: 'evacuar-origen', text: 'Poner a salvo a las 34 personas de Pescadería', station: 'pescaderia' },
    { id: 'sin-esperas', type: 'espera-maxima', text: 'Que ningún tren pierda un turno esperando vía o andén', turns: 1 },
  ],
  zones: [
    { id: 'vaguada', name: 'La Vaguada', level: 2, exposure: 1 },
    { id: 'alta', name: 'Ciudad Alta', level: 0, exposure: 0 },
  ],
  links: [],
  sources: [{ id: 'ria', name: 'Marea de la ría', zone: 'vaguada', flow: 1, every: 1 }],
  stations: [
    { id: 'instituto', name: 'Instituto del Cerro', x: 125, y: 110, zone: 'alta', cota: 12, platform: 200, long: true, berths: 2, waiting: [], refuge: { capacity: 160 } },
    { id: 'cocheras', name: 'Cocheras', x: 300, y: 265, zone: 'alta', cota: 12, platform: 60, long: true, berths: 2, waiting: [{ n: 10 }] },
    { id: 'moreras', name: 'Las Moreras', x: 585, y: 330, zone: 'vaguada', cota: 11, platform: 60, long: true, berths: 1, waiting: [{ n: 18 }], transfer: true },
    { id: 'atarazanas', name: 'Atarazanas', x: 420, y: 545, zone: 'vaguada', cota: 11, platform: 90, long: true, berths: 1, waiting: [{ n: 44 }] },
    { id: 'pescaderia', name: 'Pescadería', x: 830, y: 470, zone: 'vaguada', cota: 9, platform: 40, long: false, berths: 1, waiting: [{ n: 34 }] },
    { id: 'ermita', name: 'La Ermita', x: 880, y: 135, zone: 'alta', cota: 12, platform: 60, long: false, berths: 1, waiting: [], refuge: { capacity: 60 } },
  ],
  tracks: [
    { id: 'cerro', a: 'instituto', b: 'cocheras', time: 1, kind: 'llana', double: false, zone: 'alta', cota: 12, sector: 'general' },
    { id: 'tunel', a: 'cocheras', b: 'moreras', time: 1, kind: 'tunel', double: false, zone: 'vaguada', cota: 12, sector: 'tunel' },
    { id: 'arsenal', a: 'atarazanas', b: 'moreras', time: 1, kind: 'llana', double: false, zone: 'vaguada', cota: 11, sector: 'general', bend: { x: 14, y: 10 } },
    { id: 'lonja', a: 'moreras', b: 'pescaderia', time: 1, kind: 'llana', double: false, zone: 'vaguada', cota: 11, sector: 'general' },
    { id: 'cornisa', a: 'pescaderia', b: 'ermita', time: 3, kind: 'llana', double: false, zone: 'alta', cota: 12, sector: 'general', bend: { x: 26, y: 0 } },
  ],
  gates: [],
  pumps: [],
  sectors: [
    { id: 'general', name: 'Red general', powered: true },
    { id: 'tunel', name: 'El Túnel', powered: true, substation: { zone: 'vaguada', cota: 7 } },
  ],
  feeders: [],
  trains: [
    { id: 'ballena', name: 'Ballena', cls: 'evacuacion', at: 'atarazanas', priority: 2 },
    { id: 'chispa', name: 'Chispa', cls: 'ligero', at: 'cocheras', priority: 1 },
  ],
  events: [],
  radio: [
    { id: 'alma-tunel', who: 'alma', turn: 0, text: 'El agua ahoga la subestación del túnel al acabar el turno 5. El tren que entre en el 5 sale por el otro lado. En el 6 ya no entra nadie.' },
    { id: 'vera-pescaderia', who: 'vera', turn: 0, text: 'En Pescadería somos 34 y el andén es corto: Ballena no puede abrir aquí. Chispa sí, pero de cada viaje solo se lleva a 24.' },
    { id: 'nico-moreras', who: 'nico', turn: 1, text: 'En Las Moreras cabe un tren, no dos. Si Ballena se queda parada allí, Chispa no entra ni sale. En Cocheras sí caben los dos.' },
  ],
}
