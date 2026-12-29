// Partida corta pensada para que falle si se rompe la ocupación de vías y andenes. La repiten las pruebas y `npm run catalogo`.
//
//   Lonja ──2── Puente Viejo ──1── Mercado ──1── Refugio     Todo vía sencilla; en Puente Viejo cabe un solo tren.
//                    │1
//                  Muelle
import type { HoldReason, Id, Order, Scenario, StationDef, TrackDef } from '../src/engine/types.ts'

const station = (id: Id, name: string, x: number, y: number, extra: Partial<StationDef>): StationDef =>
  ({ id, name, x, y, zone: 'alta', cota: 20, platform: 200, long: true, berths: 2, waiting: [], ...extra })
const track = (id: Id, a: Id, b: Id, time: number): TrackDef => ({ id, a, b, time, kind: 'llana', double: false, zone: 'alta', cota: 20, sector: 'red' })

export const cruces: Scenario = {
  schema: 1, id: 'prueba-cruces', name: 'Cruces en vía única', tagline: 'Tres trenes y un solo andén en medio.', briefing: 'Escenario de comprobación.',
  clock: '00:00', turns: 11, interventions: 1, seed: 'cruces', objective: 80, horizon: 3, secondary: [],
  zones: [{ id: 'alta', name: 'Alta', level: 0, exposure: 0 }], links: [], sources: [],
  stations: [
    station('lonja', 'Lonja', 110, 260, { waiting: [{ n: 40 }] }),
    station('puente', 'Puente Viejo', 420, 260, { berths: 1, waiting: [{ n: 10 }] }),
    station('muelle', 'Muelle', 420, 500, { waiting: [{ n: 24 }] }),
    station('mercado', 'Mercado', 650, 260, { waiting: [{ n: 30 }] }),
    station('refugio', 'Refugio', 880, 260, { refuge: { capacity: 200 } }),
  ],
  tracks: [track('oeste', 'lonja', 'puente', 2), track('ramal', 'muelle', 'puente', 1), track('centro', 'puente', 'mercado', 1), track('alto', 'mercado', 'refugio', 1)],
  gates: [{ id: 'reja', name: 'Reja del Centro', track: 'centro', delay: 0, reversible: false }],
  pumps: [], sectors: [{ id: 'red', name: 'Red', powered: true }], feeders: [],
  trains: [
    { id: 'mero', name: 'Mero', cls: 'metropolitano', at: 'lonja', priority: 2 },
    { id: 'chicharro', name: 'Chicharro', cls: 'ligero', at: 'muelle', priority: 3 },
    { id: 'atun', name: 'Atún', cls: 'metropolitano', at: 'mercado', priority: 1 },
  ],
  events: [], radio: [],
}
const go = (train: Id, ...stops: [track: Id, to: Id][]): Order => ({ type: 'ruta', train, here: 'para', legs: stops.map(([t, to]) => ({ track: t, to, mode: 'para' })) })
export const ordenes: Order[][] = [
  // Los tres quieren el andén de Puente Viejo a la vez.
  [
    go('chicharro', ['ramal', 'puente'], ['centro', 'mercado'], ['alto', 'refugio']),
    go('mero', ['oeste', 'puente'], ['centro', 'mercado'], ['alto', 'refugio']),
    go('atun', ['centro', 'puente'], ['oeste', 'lonja']),
  ],
  [], [],
  // Atún vuelve detrás de Mero, por la misma vía y hacia el mismo andén.
  [go('atun', ['oeste', 'puente'], ['centro', 'mercado'], ['alto', 'refugio'])],
  // Chicharro sale del refugio y se encuentra a los otros dos de frente.
  [go('chicharro', ['alto', 'mercado'], ['centro', 'puente'], ['ramal', 'muelle'])],
  [], [], [], [], [], [],
]
/** Quién espera en cada turno, por qué y a quién. */
export const esperas: [turn: number, train: Id, reason: HoldReason, other: Id][] = [
  [1, 'chicharro', 'anden-lleno', 'atun'], [1, 'mero', 'anden-lleno', 'atun'],
  [2, 'mero', 'via-ocupada', 'atun'], [3, 'mero', 'via-ocupada', 'atun'], [4, 'mero', 'via-ocupada', 'atun'], [5, 'mero', 'via-ocupada', 'atun'],
  [6, 'chicharro', 'via-ocupada', 'atun'], [7, 'chicharro', 'anden-lleno', 'mero'], [8, 'chicharro', 'via-ocupada', 'mero'],
]
/** Mapa de Turno libre con varios trenes por las mismas vías; su partida de referencia es la que más esperas junta. */
export const semilla = ''
