import type { TrackDef, TrainClass } from './types.ts'

/** Cambia cuando una partida guardada con otra versión podría resolverse de otra manera. */
export const ENGINE_VERSION = 1

export interface ClassSpec { capacity: number; label: string; short: string }
export const CLASSES: Record<TrainClass, ClassSpec> = {
  ligero: { capacity: 24, label: 'Tren ligero', short: 'Ligero' },
  metropolitano: { capacity: 60, label: 'Metropolitano', short: 'Metro' },
  evacuacion: { capacity: 96, label: 'Tren de evacuación', short: 'Evacuación' },
}

export const MINUTES_PER_TURN = 3
/** Puntuación: la gente manda; lo demás desempata. */
export const SCORE = { person: 10, secondary: 150, turnLeft: 5 }

/** Turnos que tarda una clase en un tramo. El ligero gana uno en los tramos largos;
 *  el de evacuación pierde uno en puentes y rampas. */
export function travelTime(track: Pick<TrackDef, 'time' | 'kind'>, cls: TrainClass): number {
  if (cls === 'ligero') return Math.max(1, track.time - 1)
  if (cls === 'evacuacion' && (track.kind === 'puente' || track.kind === 'rampa')) return track.time + 1
  return track.time
}
