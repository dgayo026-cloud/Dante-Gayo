import type { Scenario } from '../engine/types.ts'

// La vía de Arenal se corta al acabar el turno 6 y la de La Lonja al acabar el 7. Con esos plazos, el segundo viaje
// del Cachalote a La Lonja y la recogida de la Garza en Arenal piden el andén de Cuatro Agujas en los mismos turnos.
export const cambioDeAnden: Scenario = {
  schema: 1,
  id: 'cambio-de-anden',
  name: 'Último cambio de andén',
  tagline: 'Tres trenes y un solo andén en el cruce: decide quién pasa primero.',
  briefing: 'Casi todo el puerto sale por Cuatro Agujas, un cruce con un solo andén. El Cachalote lo necesita para vaciar La Lonja, la Garza para llegar a Arenal, y ahora mismo lo ocupa el Chorlito. Esas dos vías se inundan pronto: decide a quién das paso y a quién haces esperar.',
  clock: '00:41',
  turns: 14,
  interventions: 0,
  seed: 'cuatro-agujas-0041',
  objective: 260,
  horizon: 3,
  secondary: [
    { id: 'cruce', type: 'espera-maxima', text: 'Resolver el cruce sin que ningún tren pierda dos turnos', turns: 2 },
    { id: 'arenal', type: 'evacuar-origen', text: 'Llevar a un refugio a todas las personas de Arenal', station: 'arenal' },
  ],
  zones: [
    { id: 'puerto', name: 'El Puerto', level: 3, exposure: 1 },
    { id: 'centro', name: 'Centro', level: 0, exposure: 0 },
    { id: 'alta', name: 'Ciudad Alta', level: 0, exposure: 0 },
  ],
  links: [],
  sources: [
    { id: 'mar', name: 'Mar abierto', zone: 'puerto', flow: 1, every: 1 },
    { id: 'colector', name: 'Colector del Centro', zone: 'centro', flow: 1, every: 2 },
  ],
  stations: [
    { id: 'refugio', name: 'Refugio Alto', x: 300, y: 80, zone: 'alta', cota: 12, platform: 200, long: true, berths: 2, waiting: [], refuge: { capacity: 240 } },
    { id: 'hospital', name: 'Hospital Norte', x: 740, y: 80, zone: 'alta', cota: 12, platform: 120, long: true, berths: 2, waiting: [], refuge: { capacity: 120 } },
    { id: 'mirador', name: 'Mirador', x: 900, y: 200, zone: 'alta', cota: 12, platform: 40, long: true, berths: 1, waiting: [{ n: 18 }] },
    { id: 'agujas', name: 'Cuatro Agujas', x: 460, y: 320, zone: 'centro', cota: 6, platform: 60, long: true, berths: 1, waiting: [{ n: 16 }] },
    { id: 'tilos', name: 'Los Tilos', x: 680, y: 320, zone: 'centro', cota: 8, platform: 80, long: true, berths: 2, waiting: [{ n: 20 }], transfer: true },
    { id: 'arenal', name: 'Arenal', x: 90, y: 390, zone: 'puerto', cota: 10, platform: 60, long: false, berths: 1, waiting: [{ n: 54 }] },
    { id: 'lonja', name: 'La Lonja', x: 370, y: 550, zone: 'puerto', cota: 12, platform: 120, long: true, berths: 1, waiting: [{ n: 96 }] },
    { id: 'bateria', name: 'La Batería', x: 760, y: 540, zone: 'puerto', cota: 17, platform: 70, long: false, berths: 1, waiting: [{ n: 34 }] },
  ],
  tracks: [
    { id: 'tunel', a: 'agujas', b: 'refugio', time: 2, kind: 'tunel', double: false, zone: 'alta', cota: 12, sector: 'red', bend: { x: 14, y: -10 } },
    { id: 'este', a: 'agujas', b: 'tilos', time: 1, kind: 'llana', double: false, zone: 'centro', cota: 7, sector: 'red' },
    { id: 'cornisa', a: 'tilos', b: 'mirador', time: 2, kind: 'rampa', double: false, zone: 'alta', cota: 12, sector: 'red', bend: { x: 18, y: 14 } },
    { id: 'alto', a: 'mirador', b: 'hospital', time: 1, kind: 'llana', double: false, zone: 'alta', cota: 12, sector: 'red', bend: { x: 14, y: -14 } },
    { id: 'oeste', a: 'agujas', b: 'arenal', time: 2, kind: 'llana', double: false, zone: 'puerto', cota: 9, sector: 'red', bend: { x: 0, y: 24 } },
    { id: 'sur', a: 'agujas', b: 'lonja', time: 1, kind: 'llana', double: false, zone: 'puerto', cota: 10, sector: 'red', bend: { x: 12, y: 6 } },
    { id: 'costera', a: 'lonja', b: 'bateria', time: 2, kind: 'llana', double: false, zone: 'puerto', cota: 7, sector: 'red', bend: { x: 0, y: 22 } },
    { id: 'muelle', a: 'bateria', b: 'tilos', time: 1, kind: 'llana', double: false, zone: 'puerto', cota: 17, sector: 'red', bend: { x: 14, y: 0 } },
  ],
  gates: [],
  pumps: [],
  sectors: [{ id: 'red', name: 'Red de metro', powered: true }],
  feeders: [],
  trains: [
    { id: 'cachalote', name: 'Cachalote', cls: 'evacuacion', at: 'lonja', priority: 3, onboard: [{ n: 60 }] },
    { id: 'garza', name: 'Garza', cls: 'metropolitano', at: 'tilos', priority: 2 },
    { id: 'chorlito', name: 'Chorlito', cls: 'ligero', at: 'agujas', priority: 1, onboard: [{ n: 14 }] },
  ],
  events: [
    { id: 'a-pie', type: 'personas', station: 'agujas', n: 44, label: 'vecinos del puerto, a pie', turn: 6, notice: 3 },
    { id: 'muelles', type: 'personas', station: 'bateria', n: 30, label: 'gente de los muelles', turn: 7, notice: 3 },
    { id: 'pleamar', type: 'caudal', source: 'mar', flow: 2, turn: 8, notice: 3 },
    { id: 'vagoneta', type: 'obstaculo', track: 'tunel', turns: 2, turn: 8, notice: 3, text: 'La vagoneta de la bomba ocupa el túnel de Refugio Alto durante 2 turnos.' },
  ],
  radio: [
    { id: 'norma', who: 'alma', turn: 0, text: 'En Cuatro Agujas cabe un tren. Por norma pasa el Chorlito, luego la Garza y el último el Cachalote. Si quieres otro orden, retén a los demás.' },
    { id: 'plazos', who: 'nico', turn: 0, text: 'A la vía de Arenal le quedan seis turnos y a la de La Lonja, siete. Aquí mis bombas no pintan nada: esto lo sacáis con trenes.' },
    { id: 'reserva', who: 'alma', turn: 2, text: 'El tren que va hacia Cuatro Agujas se queda el andén desde que sale, y desde Arenal son dos turnos. Para cruzar trenes, en Los Tilos caben dos.' },
    { id: 'a-pie', who: 'vera', turn: 3, text: 'Suben 44 personas andando desde el puerto. Llegan a Cuatro Agujas en tres turnos, caladas y con críos. Que alguien pase a por ellas.' },
    { id: 'vagoneta', who: 'nico', turn: 5, text: 'Meto la vagoneta de la bomba en el túnel: en los turnos 9 y 10 no entra nadie. El que ya vaya dentro sale sin problema, que voy despacio.' },
  ],
  hard: { objective: 290, horizon: 2 },
}
