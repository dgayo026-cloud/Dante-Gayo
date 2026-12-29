import type { ReferenceGames } from './types.ts'

export const retoDosTrenesGames: ReferenceGames = {
  win: {
    people: 106,
    note: 'Chispa deja su primer viaje en Las Moreras y vuelve atrás. Ballena espera en Atarazanas, lo recoge y entra en el túnel en el último turno con corriente.',
    orders: [
      [{ type: 'ruta', train: 'chispa', legs: [{ track: 'tunel', to: 'moreras', mode: 'pasa' }], here: 'para' }],
      [{ type: 'ruta', train: 'chispa', legs: [{ track: 'lonja', to: 'pescaderia', mode: 'para' }], here: 'para' }],
      [{ type: 'ruta', train: 'chispa', legs: [{ track: 'lonja', to: 'moreras', mode: 'deja' }], here: 'para' }],
      [{ type: 'ruta', train: 'chispa', legs: [{ track: 'lonja', to: 'pescaderia', mode: 'para' }], here: 'para' }, { type: 'ruta', train: 'ballena', legs: [{ track: 'arsenal', to: 'moreras', mode: 'para' }], here: 'para' }],
      [{ type: 'ruta', train: 'chispa', legs: [{ track: 'cornisa', to: 'ermita', mode: 'para' }], here: 'para' }, { type: 'ruta', train: 'ballena', legs: [{ track: 'tunel', to: 'cocheras', mode: 'para' }], here: 'para' }],
      [{ type: 'ruta', train: 'ballena', legs: [{ track: 'cerro', to: 'instituto', mode: 'para' }], here: 'para' }],
    ],
  },
  loss: {
    people: 96,
    note: 'Pasa primero Chispa y nadie espera a nadie. Ballena llega al refugio con 24 plazas vacías y las últimas 10 de Pescadería se quedan a bordo de Chispa, a un turno de La Ermita.',
    orders: [
      [{ type: 'ruta', train: 'chispa', legs: [{ track: 'tunel', to: 'moreras', mode: 'pasa' }], here: 'para' }],
      [{ type: 'ruta', train: 'chispa', legs: [{ track: 'lonja', to: 'pescaderia', mode: 'para' }], here: 'para' }, { type: 'ruta', train: 'ballena', legs: [{ track: 'arsenal', to: 'moreras', mode: 'para' }], here: 'para' }],
      [{ type: 'ruta', train: 'chispa', legs: [{ track: 'cornisa', to: 'ermita', mode: 'para' }], here: 'para' }, { type: 'ruta', train: 'ballena', legs: [{ track: 'tunel', to: 'cocheras', mode: 'para' }], here: 'para' }],
      [{ type: 'ruta', train: 'ballena', legs: [{ track: 'cerro', to: 'instituto', mode: 'para' }], here: 'para' }],
      [{ type: 'ruta', train: 'chispa', legs: [{ track: 'cornisa', to: 'pescaderia', mode: 'para' }], here: 'para' }],
      [],
      [{ type: 'ruta', train: 'chispa', legs: [{ track: 'cornisa', to: 'ermita', mode: 'para' }], here: 'para' }],
    ],
  },
  other: {
    people: 106,
    note: 'Ballena no espera en Atarazanas: cruza el túnel, deja libre Las Moreras y vuelve a por la gente que ha dejado Chispa.',
    orders: [
      [{ type: 'ruta', train: 'chispa', legs: [{ track: 'tunel', to: 'moreras', mode: 'pasa' }], here: 'para' }],
      [{ type: 'ruta', train: 'chispa', legs: [{ track: 'lonja', to: 'pescaderia', mode: 'para' }], here: 'para' }, { type: 'ruta', train: 'ballena', legs: [{ track: 'arsenal', to: 'moreras', mode: 'para' }], here: 'para' }],
      [{ type: 'ruta', train: 'chispa', legs: [{ track: 'lonja', to: 'moreras', mode: 'deja' }], here: 'para' }, { type: 'ruta', train: 'ballena', legs: [{ track: 'tunel', to: 'cocheras', mode: 'para' }], here: 'para' }],
      [{ type: 'ruta', train: 'chispa', legs: [{ track: 'lonja', to: 'pescaderia', mode: 'para' }], here: 'para' }, { type: 'ruta', train: 'ballena', legs: [{ track: 'tunel', to: 'moreras', mode: 'para' }], here: 'para' }],
      [{ type: 'ruta', train: 'chispa', legs: [{ track: 'cornisa', to: 'ermita', mode: 'para' }], here: 'para' }, { type: 'ruta', train: 'ballena', legs: [{ track: 'tunel', to: 'cocheras', mode: 'para' }], here: 'para' }],
      [{ type: 'ruta', train: 'ballena', legs: [{ track: 'cerro', to: 'instituto', mode: 'para' }], here: 'para' }],
    ],
  },
}
