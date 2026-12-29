import { createContext, useContext } from 'react'
import type { Session } from '../../game/session.ts'
import type { Library, Preferences } from '../../persistence/library.ts'
import type { ReplayFile } from '../../persistence/format.ts'
import type { Id, Scenario } from '../../engine/index.ts'

export type Place =
  | { at: 'portada' }
  | { at: 'campana'; mission?: Id; puzzles?: boolean }
  | { at: 'mesa' }
  | { at: 'resultado'; n: number }
  | { at: 'libre'; code?: string }
  | { at: 'archivo' }
  | { at: 'repeticion' }
  | { at: 'editor'; draft?: string }

/** Lo que cualquier pantalla puede pedirle a la aplicación. */
export interface App {
  lib: Library
  prefs: Preferences
  setPrefs: (change: Partial<Preferences>) => void
  /** Sin animaciones, por preferencia propia o del sistema. */
  still: boolean
  go: (place: Place) => void
  /** Abre la mesa de control con esta partida. */
  play: (session: Session) => void
  /** Abre una repetición, opcionalmente en un turno concreto. */
  watch: (file: ReplayFile, turn?: number) => void
  /** Prueba un escenario del editor. Al terminar se vuelve al borrador. */
  test: (scenario: Scenario, draft: string) => void
  /** Aviso breve en pantalla. */
  say: (text: string) => void
  openSettings: () => void
  openHelp: () => void
}

export const AppContext = createContext<App | null>(null)
export function useApp(): App {
  const app = useContext(AppContext)
  if (!app) throw new Error('Falta AppContext')
  return app
}
