// Misiones que se pueden jugar, en orden. Una misión entra aquí cuando tiene sus partidas de referencia comprobadas.
import type { Scenario } from '../engine/types.ts'
import { barreraDeHierro } from './barrera-de-hierro.ts'
import { cambioDeAnden } from './cambio-de-anden.ts'
import { hospitalNorte } from './hospital-norte.ts'
import { laLineaDeLaMarea } from './linea-de-la-marea.ts'
import { retoAguaPrestada } from './reto-agua-prestada.ts'
import { retoDosTrenes } from './reto-dos-trenes.ts'
import { retoUltimoCruce } from './reto-ultimo-cruce.ts'
import { salinas } from './salinas.ts'
import { barreraDeHierroGames } from './solutions/barrera-de-hierro.ts'
import { cambioDeAndenGames } from './solutions/cambio-de-anden.ts'
import { hospitalNorteGames } from './solutions/hospital-norte.ts'
import { laLineaDeLaMareaGames } from './solutions/linea-de-la-marea.ts'
import { retoAguaPrestadaGames } from './solutions/reto-agua-prestada.ts'
import { retoDosTrenesGames } from './solutions/reto-dos-trenes.ts'
import { retoUltimoCruceGames } from './solutions/reto-ultimo-cruce.ts'
import { salinasGames } from './solutions/salinas.ts'
import { subestacionDormidaGames } from './solutions/subestacion-dormida.ts'
import type { ReferenceGames } from './solutions/types.ts'
import { subestacionDormida } from './subestacion-dormida.ts'

export interface Mission { scenario: Scenario; games: ReferenceGames }
export const CAMPAIGN: readonly Mission[] = [
  { scenario: salinas, games: salinasGames },
  { scenario: cambioDeAnden, games: cambioDeAndenGames },
  { scenario: hospitalNorte, games: hospitalNorteGames },
  { scenario: barreraDeHierro, games: barreraDeHierroGames },
  { scenario: subestacionDormida, games: subestacionDormidaGames },
  { scenario: laLineaDeLaMarea, games: laLineaDeLaMareaGames },
]
/** Retos de cinco a ocho turnos, sueltos y abiertos desde el principio. */
export const PUZZLES: readonly Mission[] = [
  { scenario: retoUltimoCruce, games: retoUltimoCruceGames },
  { scenario: retoDosTrenes, games: retoDosTrenesGames },
  { scenario: retoAguaPrestada, games: retoAguaPrestadaGames },
]

export const MISSIONS: readonly Scenario[] = CAMPAIGN.map(m => m.scenario)
export const MISSION_IDS: readonly string[] = MISSIONS.map(m => m.id)
/** Todo lo que viene con el juego, para reconocerlo al abrir un fichero. */
export const BUILT_IN: readonly Scenario[] = [...CAMPAIGN, ...PUZZLES].map(m => m.scenario)
