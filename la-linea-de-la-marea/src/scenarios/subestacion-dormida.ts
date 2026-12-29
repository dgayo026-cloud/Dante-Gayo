import type { Scenario } from '../engine/types.ts'

// Dos medidas sostienen la misión y conviene no tocarlas por separado:
// - Ballena tarda tres turnos de Faro Chico al Hospital de Campaña, justo lo que dura una cesión.
// - La cuesta de Telares al refugio y las vías del centro son de la Red Alta. Ceder mientras Garza va por ellas no le cuesta nada;
//   ceder con un tren entre Telares y Almadraba lo deja parado hasta que vuelve la corriente, y en el sur el agua llega antes.
export const subestacionDormida: Scenario = {
  schema: 1,
  id: 'subestacion-dormida',
  name: 'La subestación dormida',
  tagline: 'Una sola corriente para dos sectores: decide a quién se la das y en qué turno.',
  briefing: 'Ballena, el tren de 96 plazas, está en Faro Chico, en Levante, el sector sin corriente. Poniente puede cederle la suya a Levante durante tres turnos, pero mientras tanto los trenes de Poniente no se mueven. Decide cuándo cedes y si sacas a Ballena por el este o por el oeste antes de que el mar corte Faro Chico.',
  clock: '02:53',
  turns: 16,
  interventions: 1,
  seed: 'subestacion-0253',
  objective: 240,
  horizon: 3,
  secondary: [
    { id: 'lleno', type: 'entrega-en-cesion', text: 'Entregar a Ballena llena (96 personas) antes de que expire una cesión', n: 96 },
    { id: 'playa', type: 'evacuar-origen', text: 'Poner a salvo a las 38 personas de Playa Honda', station: 'playa-honda' },
  ],
  zones: [
    { id: 'litoral', name: 'El Litoral', level: 1, exposure: 1 },
    { id: 'vega', name: 'La Vega', level: 0, exposure: 0 },
    { id: 'tejar', name: 'El Tejar', level: 0, exposure: 0 },
    { id: 'alta', name: 'Ciudad Alta', level: 0, exposure: 0 },
  ],
  links: [
    { id: 'acequia', a: 'litoral', b: 'vega', sill: 3, rate: 1 },
    { id: 'rambla', a: 'litoral', b: 'tejar', sill: 8, rate: 1 },
  ],
  sources: [{ id: 'mar', name: 'Mar abierto', zone: 'litoral', flow: 2, every: 1 }],
  stations: [
    { id: 'refugio', name: 'Refugio Alto', x: 165, y: 85, zone: 'alta', cota: 12, platform: 200, long: true, berths: 2, waiting: [], refuge: { capacity: 210 } },
    { id: 'inter', name: 'Intercambiador', x: 520, y: 130, zone: 'alta', cota: 12, platform: 90, long: true, berths: 2, waiting: [{ n: 14 }], transfer: true },
    { id: 'hospital', name: 'Hospital de Campaña', x: 880, y: 85, zone: 'alta', cota: 12, platform: 200, long: true, berths: 2, waiting: [], refuge: { capacity: 180 } },
    { id: 'telares', name: 'Telares', x: 270, y: 265, zone: 'vega', cota: 13, platform: 60, long: true, berths: 2, waiting: [{ n: 22 }] },
    { id: 'noria', name: 'La Noria', x: 90, y: 395, zone: 'vega', cota: 11, platform: 90, long: true, berths: 1, waiting: [{ n: 28 }] },
    { id: 'playa-honda', name: 'Playa Honda', x: 260, y: 550, zone: 'litoral', cota: 9, platform: 70, long: true, berths: 1, waiting: [{ n: 38 }] },
    { id: 'almadraba', name: 'Almadraba', x: 560, y: 570, zone: 'litoral', cota: 11, platform: 80, long: true, berths: 2, waiting: [{ n: 38 }] },
    { id: 'mercado', name: 'Mercado', x: 510, y: 335, zone: 'tejar', cota: 8, platform: 60, long: true, berths: 2, waiting: [{ n: 24 }], transfer: true },
    { id: 'faro', name: 'Faro Chico', x: 900, y: 515, zone: 'litoral', cota: 13, platform: 60, long: true, berths: 1, waiting: [{ n: 58 }] },
    { id: 'cristal', name: 'Cristalería', x: 790, y: 285, zone: 'tejar', cota: 9, platform: 60, long: true, berths: 2, waiting: [{ n: 20 }] },
  ],
  tracks: [
    { id: 'cornisa', a: 'refugio', b: 'inter', time: 2, kind: 'llana', double: false, zone: 'alta', cota: 12, sector: 'alto' },
    { id: 'norte', a: 'inter', b: 'hospital', time: 2, kind: 'llana', double: false, zone: 'alta', cota: 12, sector: 'alto' },
    { id: 'eje', a: 'inter', b: 'mercado', time: 1, kind: 'llana', double: true, zone: 'tejar', cota: 9, sector: 'alto' },
    { id: 'cuesta', a: 'refugio', b: 'telares', time: 2, kind: 'llana', double: false, zone: 'vega', cota: 13, sector: 'alto' },
    { id: 'batanes', a: 'telares', b: 'noria', time: 1, kind: 'llana', double: false, zone: 'vega', cota: 12, sector: 'poniente', bend: { x: -12, y: -16 } },
    { id: 'marisma', a: 'noria', b: 'playa-honda', time: 1, kind: 'llana', double: false, zone: 'litoral', cota: 10, sector: 'poniente', bend: { x: -18, y: 18 } },
    { id: 'paseo', a: 'playa-honda', b: 'almadraba', time: 1, kind: 'llana', double: false, zone: 'litoral', cota: 9, sector: 'poniente', bend: { x: 0, y: 20 } },
    { id: 'bajada', a: 'mercado', b: 'almadraba', time: 2, kind: 'tunel', double: false, zone: 'litoral', cota: 11, sector: 'levante', classes: ['ligero', 'metropolitano'] },
    { id: 'espigon', a: 'almadraba', b: 'faro', time: 1, kind: 'llana', double: false, zone: 'litoral', cota: 11, sector: 'levante', bend: { x: 0, y: 18 } },
    { id: 'hornos', a: 'faro', b: 'cristal', time: 2, kind: 'llana', double: false, zone: 'litoral', cota: 13, sector: 'levante', bend: { x: 22, y: 0 } },
    { id: 'ladera', a: 'cristal', b: 'hospital', time: 1, kind: 'llana', double: false, zone: 'alta', cota: 12, sector: 'levante' },
  ],
  gates: [],
  pumps: [],
  sectors: [
    { id: 'alto', name: 'Red Alta', powered: true },
    { id: 'poniente', name: 'Poniente', powered: true, substation: { zone: 'vega', cota: 7 } },
    { id: 'levante', name: 'Levante', powered: false },
  ],
  feeders: [
    { id: 'a-levante', name: 'Suministro a Levante', from: 'poniente', to: 'levante', duration: 3 },
    { id: 'a-poniente', name: 'Suministro a Poniente', from: 'levante', to: 'poniente', duration: 3 },
  ],
  trains: [
    { id: 'ballena', name: 'Ballena', cls: 'evacuacion', at: 'faro', priority: 1 },
    { id: 'garza', name: 'Garza', cls: 'metropolitano', at: 'refugio', priority: 2 },
    { id: 'chispa', name: 'Chispa', cls: 'ligero', at: 'inter', priority: 3 },
  ],
  events: [
    { id: 'temporal', type: 'caudal', source: 'mar', flow: 3, turn: 4, notice: 3 },
    { id: 'tarde-noria', type: 'personas', station: 'noria', n: 54, turn: 8, notice: 3, label: 'vecinos de La Vega' },
    { id: 'tarde-cristal', type: 'personas', station: 'cristal', n: 16, turn: 9, notice: 3, label: 'turno de noche de los hornos' },
    { id: 'despierta', type: 'restablece', sector: 'levante', turn: 10, notice: 10, text: 'Arranca la subestación de Levante. El sector ya tiene corriente propia.' },
  ],
  radio: [
    { id: 'nico-dormida', who: 'nico', turn: 0, text: 'La subestación de Levante lleva nueve años dormida y hoy madruga: arranca al acabar el turno 10. Hasta entonces, solo tiene la corriente que ceda Poniente.' },
    { id: 'alma-tres', who: 'alma', turn: 0, text: 'De Faro Chico al Hospital de Campaña, Ballena tarda tres turnos. Una cesión dura tres. Si sale un turno tarde, se queda parada en Cristalería.' },
    { id: 'alma-cuesta', who: 'alma', turn: 1, text: 'La vía de Telares al Refugio Alto es de la Red Alta: ninguna cesión la apaga. Ida y vuelta son cuatro turnos. Cede entonces y no pararás a Garza.' },
    { id: 'vera-noria', who: 'vera', turn: 5, text: 'Van 54 personas andando hacia La Noria, con niños y abuelos. Llegan en el turno 8, y allí solo se entra por vías de Poniente.' },
    { id: 'nico-vuelta', who: 'nico', on: { type: 'subestacion-inundada', ref: 'poniente' }, text: 'Se me ha ahogado la de Poniente. Desde el turno 11 manda la dormida: si queda gente en La Noria, cede de Levante a Poniente.' },
  ],
  hard: { objective: 260, horizon: 2 },
}
