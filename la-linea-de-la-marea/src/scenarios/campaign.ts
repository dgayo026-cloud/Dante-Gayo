// Misiones que se pueden jugar, en orden. Una misión entra aquí cuando tiene sus partidas de referencia comprobadas.
import type { Scenario } from '../engine/types.ts'
import { cambioDeAnden } from './cambio-de-anden.ts'
import { hospitalNorte } from './hospital-norte.ts'
import { laLineaDeLaMarea } from './linea-de-la-marea.ts'
import { salinas } from './salinas.ts'
import { cambioDeAndenGames } from './solutions/cambio-de-anden.ts'
import { hospitalNorteGames } from './solutions/hospital-norte.ts'
import { laLineaDeLaMareaGames } from './solutions/linea-de-la-marea.ts'
import { salinasGames } from './solutions/salinas.ts'
import { subestacionDormidaGames } from './solutions/subestacion-dormida.ts'
import type { ReferenceGames } from './solutions/types.ts'
import { subestacionDormida } from './subestacion-dormida.ts'

export interface Mission { scenario: Scenario; games: ReferenceGames }
export const CAMPAIGN: readonly Mission[] = [
  { scenario: salinas, games: salinasGames },
  { scenario: cambioDeAnden, games: cambioDeAndenGames },
  { scenario: hospitalNorte, games: hospitalNorteGames },
  { scenario: subestacionDormida, games: subestacionDormidaGames },
  { scenario: laLineaDeLaMarea, games: laLineaDeLaMareaGames },
]
/** Retos de cinco a ocho turnos, sueltos y abiertos desde el principio. */
export const PUZZLES: readonly Mission[] = []

export const MISSIONS: readonly Scenario[] = CAMPAIGN.map(m => m.scenario)
export const MISSION_IDS: readonly string[] = MISSIONS.map(m => m.id)
/** Todo lo que viene con el juego, para reconocerlo al abrir un fichero. */
export const BUILT_IN: readonly Scenario[] = [...CAMPAIGN, ...PUZZLES].map(m => m.scenario)
