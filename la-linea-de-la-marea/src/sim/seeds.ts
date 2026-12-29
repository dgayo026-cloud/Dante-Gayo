// Semillas de Turno libre que ya han dado problemas o que cubren algo poco frecuente. Las pruebas las vuelven a generar
// y a jugar enteras. Si cambia GENERATOR_VERSION, los motivos dejan de valer y hay que buscar otras.
import type { FreeConfig } from '../scenarios/generator.ts'

export interface RegressionSeed { config: FreeConfig; why: string }

const seed = (text: string, size: FreeConfig['size'], difficulty: FreeConfig['difficulty'], why: string): RegressionSeed => ({ config: { seed: text, size, difficulty }, why })

export const REGRESSION_SEEDS: readonly RegressionSeed[] = [
  // Situaciones que el generador tiene que resolver.
  seed('p1', 'grande', 'dura', 'gasta el tope de partidas simuladas y acaba en el mapa de respaldo'),
  seed('p4', 'pequeno', 'tranquila', 'descarta 17 candidatos antes de dar con uno bueno'),
  seed('p11', 'mediano', 'temible', 'al reducir la gente se quedaba en 69 personas para 11 estaciones'),
  seed('lote 8', 'mediano', 'temible', 'el primer candidato se podía jugar igual de bien sin tocar la compuerta'),
  seed('lote 12', 'grande', 'tranquila', 'con dos compuertas, lo mejor era cerrar las dos en el primer turno'),
  // Combinaciones poco frecuentes.
  seed('p7', 'grande', 'tranquila', 'dos puentes con cruces contados, dos compuertas reversibles, cuatro trenes y tren de evacuación'),
  seed('p7', 'grande', 'temible', 'tres entradas de agua, compuertas con retardo y dos puentes'),
  seed('p10', 'mediano', 'temible', 'corte de corriente, cesión, bomba, tren de evacuación y obstáculo incierto en el mismo mapa'),
  seed('p10', 'grande', 'dura', 'nueve sucesos anunciados'),
]

/** Mapas donde reservar plazas para la estación más amenazada sale mucho peor o mucho mejor que ir a lo más cercano.
 *  Qué se aprendió de ellos está en docs/RESERVA.md. */
export const RESERVE_SEEDS: readonly { config: FreeConfig; better: boolean }[] = [
  { config: { seed: 'lote 7', size: 'mediano', difficulty: 'temible' }, better: false },
  { config: { seed: 'control 80', size: 'mediano', difficulty: 'temible' }, better: false },
  { config: { seed: 'control 63', size: 'grande', difficulty: 'temible' }, better: false },
  { config: { seed: 'control 7', size: 'pequeno', difficulty: 'temible' }, better: true },
]
