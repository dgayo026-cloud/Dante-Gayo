import type { ReferenceGames } from './types.ts'

export const retoUltimoCruceGames: ReferenceGames = {
  win: {
    people: 168,
    note: 'Ballena pasa de largo por Mercado y cruza vacía. Chispa no sale de la isla: hace dos viajes al andén de Embarcadero para que Ballena se lleve a todos los que quedan.',
    orders: [
      [{ type: 'ruta', train: 'ballena', legs: [{ track: 'ronda', to: 'mercado', mode: 'pasa' }], here: 'para' }, { type: 'ruta', train: 'gaviota', legs: [{ track: 'puente', to: 'embarcadero', mode: 'para' }], here: 'para' }, { type: 'ruta', train: 'chispa', legs: [{ track: 'senda', to: 'embarcadero', mode: 'deja' }], here: 'para' }],
      [{ type: 'ruta', train: 'ballena', legs: [{ track: 'paseo', to: 'aduana', mode: 'para' }], here: 'para' }, { type: 'ruta', train: 'gaviota', legs: [{ track: 'puente', to: 'aduana', mode: 'para' }], here: 'para' }],
      [{ type: 'ruta', train: 'ballena', legs: [{ track: 'puente', to: 'embarcadero', mode: 'para' }], here: 'para' }, { type: 'ruta', train: 'gaviota', legs: [{ track: 'paseo', to: 'mercado', mode: 'pasa' }, { track: 'ronda', to: 'refugio', mode: 'para' }], here: 'para' }, { type: 'ruta', train: 'chispa', legs: [{ track: 'senda', to: 'atalaya', mode: 'para' }], here: 'para' }],
      [{ type: 'ruta', train: 'chispa', legs: [{ track: 'senda', to: 'embarcadero', mode: 'deja' }], here: 'para' }],
      [{ type: 'ruta', train: 'ballena', legs: [{ track: 'puente', to: 'aduana', mode: 'para' }, { track: 'paseo', to: 'mercado', mode: 'pasa' }, { track: 'ronda', to: 'refugio', mode: 'para' }], here: 'para' }, { type: 'ruta', train: 'gaviota', legs: [{ track: 'ronda', to: 'mercado', mode: 'para' }], here: 'para' }, { type: 'ruta', train: 'chispa', legs: [{ track: 'senda', to: 'atalaya', mode: 'para' }], here: 'para' }],
      [{ type: 'ruta', train: 'gaviota', legs: [{ track: 'ronda', to: 'refugio', mode: 'para' }], here: 'para' }],
      [],
      [],
    ],
  },
  loss: {
    people: 156,
    note: 'Ballena recoge a los 36 de Mercado de camino a la isla. Los dos trenes grandes vuelven llenos y Chispa se queda dentro con los últimos 12, sin cruce para salir.',
    orders: [
      [{ type: 'ruta', train: 'ballena', legs: [{ track: 'ronda', to: 'mercado', mode: 'para' }], here: 'para' }, { type: 'ruta', train: 'gaviota', legs: [{ track: 'puente', to: 'embarcadero', mode: 'para' }], here: 'para' }, { type: 'ruta', train: 'chispa', legs: [{ track: 'senda', to: 'embarcadero', mode: 'deja' }], here: 'para' }],
      [{ type: 'ruta', train: 'ballena', legs: [{ track: 'paseo', to: 'aduana', mode: 'para' }], here: 'para' }, { type: 'ruta', train: 'gaviota', legs: [{ track: 'puente', to: 'aduana', mode: 'para' }], here: 'para' }],
      [{ type: 'ruta', train: 'ballena', legs: [{ track: 'puente', to: 'embarcadero', mode: 'para' }], here: 'para' }, { type: 'ruta', train: 'gaviota', legs: [{ track: 'cuesta', to: 'refugio', mode: 'para' }], here: 'para' }, { type: 'ruta', train: 'chispa', legs: [{ track: 'senda', to: 'atalaya', mode: 'para' }], here: 'para' }],
      [{ type: 'ruta', train: 'chispa', legs: [{ track: 'senda', to: 'embarcadero', mode: 'pasa' }], here: 'para' }],
      [{ type: 'ruta', train: 'ballena', legs: [{ track: 'puente', to: 'aduana', mode: 'para' }, { track: 'paseo', to: 'mercado', mode: 'pasa' }, { track: 'ronda', to: 'refugio', mode: 'para' }], here: 'para' }, { type: 'ruta', train: 'chispa', legs: [{ track: 'senda', to: 'atalaya', mode: 'para' }], here: 'para' }],
      [],
      [],
      [],
    ],
  },
  other: {
    people: 168,
    note: 'Ballena recoge Mercado, pero deja a los 36 en La Aduana antes de cruzar. Los sube Gaviota cuando vuelve del refugio.',
    orders: [
      [{ type: 'ruta', train: 'ballena', legs: [{ track: 'ronda', to: 'mercado', mode: 'para' }], here: 'para' }, { type: 'ruta', train: 'gaviota', legs: [{ track: 'puente', to: 'embarcadero', mode: 'para' }], here: 'para' }],
      [{ type: 'ruta', train: 'ballena', legs: [{ track: 'paseo', to: 'aduana', mode: 'deja' }], here: 'para' }, { type: 'ruta', train: 'gaviota', legs: [{ track: 'puente', to: 'aduana', mode: 'para' }], here: 'para' }, { type: 'ruta', train: 'chispa', legs: [{ track: 'senda', to: 'embarcadero', mode: 'deja' }], here: 'para' }],
      [{ type: 'ruta', train: 'ballena', legs: [{ track: 'puente', to: 'embarcadero', mode: 'para' }], here: 'para' }, { type: 'ruta', train: 'gaviota', legs: [{ track: 'cuesta', to: 'refugio', mode: 'para' }], here: 'para' }, { type: 'ruta', train: 'chispa', legs: [{ track: 'senda', to: 'atalaya', mode: 'para' }], here: 'para' }],
      [{ type: 'ruta', train: 'chispa', legs: [{ track: 'senda', to: 'embarcadero', mode: 'deja' }], here: 'para' }],
      [{ type: 'ruta', train: 'ballena', legs: [{ track: 'puente', to: 'aduana', mode: 'pasa' }, { track: 'paseo', to: 'mercado', mode: 'pasa' }, { track: 'ronda', to: 'refugio', mode: 'para' }], here: 'para' }, { type: 'ruta', train: 'gaviota', legs: [{ track: 'cuesta', to: 'aduana', mode: 'para' }], here: 'para' }, { type: 'ruta', train: 'chispa', legs: [{ track: 'senda', to: 'atalaya', mode: 'para' }], here: 'para' }],
      [],
      [{ type: 'ruta', train: 'gaviota', legs: [{ track: 'cuesta', to: 'refugio', mode: 'para' }], here: 'para' }],
      [],
    ],
  },
}
