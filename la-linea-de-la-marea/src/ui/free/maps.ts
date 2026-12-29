// Mapas del turno libre vistos desde la interfaz: de dónde sale la semilla y cómo se generan sin bloquear la pantalla.
import { useEffect, useState } from 'react'
import type { Scenario } from '../../engine/index.ts'
import { sameScenario } from '../../persistence/format.ts'
import { DIFFICULTIES, type Difficulty } from '../../scenarios/difficulty.ts'
import { cleanSeed, configCode, FREE_DIFFICULTIES, FREE_SIZES, generate, parseConfigCode, type FreeConfig, type Generated } from '../../scenarios/generator.ts'
// Dentro del propio programa, para que también funcione en la versión de un solo fichero.
import MapWorker from './worker.ts?worker&inline'

const WORDS = ['faro', 'niebla', 'marea', 'boya', 'galerna', 'ancla', 'espigón', 'salitre', 'gaviota', 'noray', 'bajamar', 'estela', 'caracola', 'varadero', 'timón', 'resaca', 'farola', 'pleamar', 'dársena', 'remo']
/** Semilla nueva, fácil de dictar. Aquí sí vale el azar del sistema: el mapa solo depende del texto que salga. */
export const randomSeed = (): string => `${WORDS[Math.floor(Math.random() * WORDS.length)]} ${Math.floor(100 + Math.random() * 900)}`

/** Igual para dos configuraciones que dan el mismo mapa: las mayúsculas no cuentan. */
export const mapKey = (c: FreeConfig): string => configCode({ ...c, seed: c.seed.toLowerCase() })

/** El escenario con su código en el encargo. Así se puede leer en el menú de la partida y en sus repeticiones, y de ahí
 *  se recupera la semilla de una partida guardada: el escenario por sí solo no la lleva. */
export const signed = (s: Scenario, c: FreeConfig): Scenario => ({ ...s, briefing: `${s.briefing} Código del mapa: ${configCode(c)}` })
export function configOf(s: Scenario): FreeConfig | null {
  const code = /Código del mapa: (\S+)$/.exec(s.briefing), read = code && parseConfigCode(code[1]!)
  return read?.ok ? read.config : null
}

/** Nivel de una partida. En Turno libre es el tamaño y la dificultad del mapa; en lo que no tiene niveles no se dice nada. */
export function levelText(s: Scenario, difficulty: Difficulty): string {
  const c = configOf(s)
  return c ? `${FREE_SIZES[c.size].name}, ${FREE_DIFFICULTIES[c.difficulty].name.toLowerCase()}` : s.hard ? DIFFICULTIES[difficulty].name : ''
}

let worker: Worker | null = null
const stop = () => { worker?.terminate(); worker = null }

/** Genera en otro hilo: un mapa grande tarda cerca de un segundo. Devuelve cómo cancelarlo. */
function generateAside(config: FreeConfig, delay: number, done: (map: Generated | null) => void): () => void {
  let busy = false
  // Sin Workers (o si no se puede cargar el suyo) se genera aquí, aunque la pantalla se pare un momento.
  const here = () => { try { done(generate(config)) } catch { done(null) } }
  const timer = setTimeout(() => {
    try { worker ??= new MapWorker() } catch { here(); return }
    busy = true
    worker.onmessage = (e: MessageEvent<Generated>) => { busy = false; done(e.data) }
    worker.onerror = () => { busy = false; stop(); here() }
    worker.postMessage(config)
  }, delay)
  return () => { clearTimeout(timer); if (busy) stop() }
}

/** Si un escenario es de verdad el que sale de su código. Uno cambiado a mano no puede dejar marca en ese mapa. */
export function isFreeMap(s: Scenario): Promise<boolean> {
  const config = configOf(s)
  return config ? new Promise(done => { generateAside(config, 0, map => done(!!map && sameScenario(signed(map.scenario, config), s))) }) : Promise.resolve(false)
}

export interface FreeMap { key: string; config: FreeConfig; map: Generated | null }
/** El último mapa que se ha visto, para encontrarlo igual al volver de una partida. */
let last: FreeMap | null = null
export const lastConfig = (): FreeConfig | null => last?.config ?? null

/** Mapa de una configuración. Mientras llega el nuevo se devuelve el anterior, con `ready` a falso. */
export function useFreeMap(config: FreeConfig, delay: number): { shown: FreeMap | null; ready: boolean } {
  const key = mapKey(config), [shown, setShown] = useState(last), ready = shown?.key === key
  useEffect(() => {
    if (ready || !cleanSeed(config.seed)) return
    return generateAside(config, delay, map => { last = { key, config, map }; setShown(last) })
  }, [key, ready]) // `delay` y el resto de `config` van con la clave
  return { shown, ready }
}
