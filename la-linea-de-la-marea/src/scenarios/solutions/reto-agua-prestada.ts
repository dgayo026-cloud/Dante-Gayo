import type { ReferenceGames } from './types.ts'

export const retoAguaPrestadaGames: ReferenceGames = {
  win: {
    people: 174,
    note: 'Vacía La Acequia antes que nada y, en cuanto sale la Garza, abre la compuerta y deja que La Huerta se inunde. El turno siguiente cierra la del Túnel con la Gaviota al otro lado, que ya tiene allí la Escuela de Vela.',
    orders: [
      [{ type: 'ruta', train: 'garza', legs: [{ track: 'cuesta', to: 'reloj', mode: 'pasa' }], here: 'para' }, { type: 'ruta', train: 'gaviota', legs: [{ track: 'tunel', to: 'muelle', mode: 'para' }], here: 'para' }],
      [{ type: 'ruta', train: 'garza', legs: [{ track: 'huertas', to: 'acequia', mode: 'para' }], here: 'pasa' }, { type: 'ruta', train: 'gaviota', legs: [{ track: 'malecon', to: 'escuela', mode: 'para' }], here: 'para' }],
      [{ type: 'compuerta', gate: 'compuerta-huerta', action: 'abrir' }, { type: 'ruta', train: 'garza', legs: [{ track: 'huertas', to: 'reloj', mode: 'para' }], here: 'para' }],
      [{ type: 'compuerta', gate: 'compuerta-tunel', action: 'cerrar' }, { type: 'ruta', train: 'garza', legs: [{ track: 'cuesta', to: 'conservatorio', mode: 'para' }], here: 'para' }, { type: 'ruta', train: 'gaviota', legs: [{ track: 'malecon', to: 'muelle', mode: 'para' }], here: 'para' }],
      [{ type: 'ruta', train: 'garza', legs: [{ track: 'cornisa', to: 'palomar', mode: 'para' }], here: 'para' }],
      [{ type: 'ruta', train: 'garza', legs: [{ track: 'peldanos', to: 'reloj', mode: 'para' }], here: 'para' }, { type: 'ruta', train: 'gaviota', legs: [{ track: 'malecon', to: 'escuela', mode: 'para' }], here: 'para' }],
      [{ type: 'ruta', train: 'garza', legs: [{ track: 'cuesta', to: 'conservatorio', mode: 'para' }], here: 'para' }],
    ],
  },
  loss: {
    people: 152,
    note: 'Cierra la del Túnel en cuanto pasa la Gaviota y deja La Huerta seca hasta el final. Todo ese agua se queda en El Canal, que corta la vía en el turno 4 con 22 personas aún en Muelle Largo.',
    orders: [
      [{ type: 'ruta', train: 'garza', legs: [{ track: 'cuesta', to: 'reloj', mode: 'pasa' }], here: 'para' }, { type: 'ruta', train: 'gaviota', legs: [{ track: 'tunel', to: 'muelle', mode: 'para' }], here: 'para' }],
      [{ type: 'compuerta', gate: 'compuerta-tunel', action: 'cerrar' }, { type: 'ruta', train: 'garza', legs: [{ track: 'huertas', to: 'acequia', mode: 'para' }], here: 'pasa' }, { type: 'ruta', train: 'gaviota', legs: [{ track: 'malecon', to: 'escuela', mode: 'para' }], here: 'para' }],
      [{ type: 'ruta', train: 'garza', legs: [{ track: 'huertas', to: 'reloj', mode: 'para' }], here: 'para' }],
      [{ type: 'ruta', train: 'garza', legs: [{ track: 'cuesta', to: 'conservatorio', mode: 'para' }], here: 'para' }],
      [{ type: 'ruta', train: 'garza', legs: [{ track: 'cornisa', to: 'palomar', mode: 'para' }], here: 'para' }],
      [{ type: 'ruta', train: 'garza', legs: [{ track: 'peldanos', to: 'reloj', mode: 'para' }], here: 'para' }],
      [{ type: 'ruta', train: 'garza', legs: [{ track: 'cuesta', to: 'conservatorio', mode: 'para' }], here: 'para' }],
    ],
  },
}
