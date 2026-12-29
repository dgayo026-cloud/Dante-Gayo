// Contrato del motor. Todo son datos planos serializables: ni funciones, ni clases, ni fechas.
//
// Unidades: el tiempo va en turnos enteros (un turno = 3 minutos de ficción) y el agua en niveles enteros.
// Una vía o una estación queda cortada cuando el nivel de su zona alcanza su `cota`.

export type Id = string

export type TrainClass = 'ligero' | 'metropolitano' | 'evacuacion'
export type TrackKind = 'llana' | 'puente' | 'tunel' | 'rampa'
export type GroupKind = 'general' | 'prioritario'

/** Qué hace un tren al quedarse en una estación al final del turno.
 *  para: baja a la gente en un refugio, o sube a quien espera en el resto.
 *  pasa: no abre puertas.
 *  prioritario: solo sube (o baja) al grupo prioritario.
 *  deja: baja a la gente en el andén de una estación de transbordo, para que la recoja otro tren. */
export type StopMode = 'para' | 'pasa' | 'prioritario' | 'deja'

// ── Escenario (no cambia durante la partida) ────────────────────────────────

export interface GroupDef { n: number; kind?: GroupKind; label?: string }

export interface ZoneDef {
  id: Id
  name: string
  level: number
  /** Cuántos niveles sube por cada punto de una oleada (0 = a cubierto). */
  exposure: number
}

export interface WaterLinkDef {
  id: Id
  a: Id
  b: Id
  /** El agua solo pasa si la zona más alta supera este umbral. */
  sill: number
  /** Máximo de niveles que pasan por turno. */
  rate: number
}

/** Entrada de agua desde fuera. Suma `flow` a su zona cada `every` turnos. */
export interface SourceDef { id: Id; name: string; zone: Id; flow: number; every: number }

export interface StationDef {
  id: Id
  name: string
  x: number
  y: number
  zone: Id
  cota: number
  /** Personas que caben en el andén. Limita los transbordos; si llega gente de la calle puede desbordarse. */
  platform: number
  /** Andén largo: el tren de evacuación solo abre puertas aquí. */
  long: boolean
  /** Trenes que caben a la vez. */
  berths: number
  waiting: GroupDef[]
  refuge?: { capacity: number }
  /** Permite dejar gente en el andén para que la recoja otro tren. */
  transfer?: boolean
}

export interface TrackDef {
  id: Id
  a: Id
  b: Id
  /** Turnos que tarda el metropolitano. */
  time: number
  kind: TrackKind
  /** Vía doble: un tren por sentido. Sencilla: un tren en total. */
  double: boolean
  zone: Id
  cota: number
  sector: Id
  /** Cruces que aguanta antes de cerrarse. Sin valor, no tiene límite. */
  crossings?: number
  /** Clases admitidas. Sin valor, todas. */
  classes?: TrainClass[]
  /** Desvío del trazado en el plano, respecto al punto medio. Solo afecta al dibujo. */
  bend?: { x: number; y: number }
}

export interface GateDef {
  id: Id
  name: string
  /** Tramo que corta al cerrarse. */
  track?: Id
  /** Paso de agua que corta al cerrarse. */
  link?: Id
  /** 0: cierra en el turno de la orden. 1: ese turno solo impide entrar; el agua se corta al siguiente. */
  delay: 0 | 1
  reversible: boolean
  closed?: boolean
}

export interface PumpDef { id: Id; name: string; zone: Id; rate: number; duration: number; uses: number; sector?: Id }

export interface SectorDef {
  id: Id
  name: string
  powered: boolean
  /** Si el agua alcanza la cota de la subestación, el sector se queda sin suministro propio. */
  substation?: { zone: Id; cota: number }
}

/** Cesión de suministro: durante `duration` turnos `from` se apaga y `to` tiene corriente. */
export interface FeederDef { id: Id; name: string; from: Id; to: Id; duration: number }

export interface TrainDef {
  id: Id
  name: string
  cls: TrainClass
  at: Id
  /** Menor pasa antes cuando dos trenes piden la misma vía. */
  priority: number
  onboard?: GroupDef[]
}

interface EventBase {
  id: Id
  /** Se aplica al final de este turno. */
  turn: number
  /** Turnos de aviso. 1 = se sabe al planificar ese mismo turno. 0 = sorpresa. */
  notice: number
  /** Probabilidad en tanto por ciento. Sin valor, es seguro. */
  chance?: number
  /** Texto del parte cuando ocurre, si se quiere uno propio. */
  text?: string
}
export type EventDef = EventBase & (
  | { type: 'personas'; station: Id; n: number; kind?: GroupKind; label?: string }
  | { type: 'corte'; sector: Id }
  | { type: 'restablece'; sector: Id }
  | { type: 'oleada'; amount: number }
  | { type: 'caudal'; source: Id; flow: number }
  | { type: 'obstaculo'; track: Id; turns: number }
)
export type EventType = EventDef['type']

export type SecondaryDef = { id: Id; text: string } & (
  /** Al final ningún tren está en esas estaciones ni en esos tramos. */
  | { type: 'trenes-fuera'; stations: Id[]; tracks: Id[] }
  /** Ningún tren acumula `turns` turnos o más esperando vía o andén. */
  | { type: 'espera-maxima'; turns: number }
  /** Al menos `n` personas del grupo prioritario en ese refugio. */
  | { type: 'grupo-en-refugio'; refuge: Id; n: number }
  /** La estación no se inunda en ningún momento. */
  | { type: 'estacion-seca'; station: Id }
  /** Un tren baja al menos `n` personas de una vez en un refugio mientras dura una cesión. */
  | { type: 'entrega-en-cesion'; n: number }
  /** Al final ningún tren está varado, sin corriente ni en una estación inundada. */
  | { type: 'flota-a-salvo' }
  /** Todas las personas que empezaron o llegaron a esa estación acaban en un refugio. */
  | { type: 'evacuar-origen'; station: Id }
  /** Como mucho `n` intervenciones de campo en toda la misión. */
  | { type: 'pocas-intervenciones'; n: number }
)

export type Speaker = 'alma' | 'vera' | 'nico' | 'control'
export interface RadioDef {
  id: Id
  who: Speaker
  text: string
  /** Suena al empezar a planificar tras ese número de turnos resueltos (0 = al abrir la misión)… */
  turn?: number
  /** …o la primera vez que ocurre un suceso de este tipo, con esas referencias si se indican. */
  on?: { type: GameEventType; ref?: Id }
}

export interface TutorialStepDef {
  id: Id
  title: string
  text: string
  /** El paso se cumple solo cuando esto es cierto. */
  done:
    | { type: 'tren-elegido'; train?: Id }
    | { type: 'ruta-en-cola'; train?: Id; to?: Id }
    | { type: 'turno'; n: number }
    | { type: 'suceso'; event: GameEventType; ref?: Id }
    | { type: 'orden'; order: Order['type'] }
    | { type: 'inspeccion'; ref: Id }
    | { type: 'leido' }
  /** Elemento que se resalta en el mapa o la interfaz. */
  point?: Id
}

export interface HardVariant { turns?: number; objective?: number; interventions?: number; horizon?: number }

export interface Scenario {
  schema: 1
  id: Id
  name: string
  /** Una frase con la decisión que domina la misión. */
  tagline: string
  briefing: string
  /** Hora de ficción al empezar, "HH:MM". */
  clock: string
  turns: number
  /** Intervenciones de campo por turno. */
  interventions: number
  seed: string
  /** Personas que hay que poner a salvo. */
  objective: number
  secondary: SecondaryDef[]
  /** Turnos que alcanza la previsión en pantalla. */
  horizon: number
  zones: ZoneDef[]
  links: WaterLinkDef[]
  sources: SourceDef[]
  stations: StationDef[]
  tracks: TrackDef[]
  gates: GateDef[]
  pumps: PumpDef[]
  sectors: SectorDef[]
  feeders: FeederDef[]
  trains: TrainDef[]
  events: EventDef[]
  radio: RadioDef[]
  tutorial?: TutorialStepDef[]
  hard?: HardVariant
}

// ── Órdenes ─────────────────────────────────────────────────────────────────

export interface Leg { track: Id; to: Id; mode: StopMode }

export type Order =
  /** Ruta completa de un tren. `here` es lo que hace donde está (o en la próxima estación, si va por una vía)
   *  mientras no salga de ella. Con `legs` vacío, el tren se queda. */
  | { type: 'ruta'; train: Id; legs: Leg[]; here: StopMode }
  | { type: 'compuerta'; gate: Id; action: 'cerrar' | 'abrir' }
  | { type: 'bomba'; pump: Id }
  | { type: 'cesion'; feeder: Id }
  /** Da por terminado el servicio al final de este turno. Solo con el objetivo cumplido. */
  | { type: 'fin' }

export interface OrderIssue {
  /** Posición en la cola, o -1 si afecta a toda ella. */
  index: number
  code:
    | 'presupuesto' | 'repetida' | 'no-existe' | 'ya-cerrada' | 'ya-abierta' | 'no-reversible' | 'tren-dentro'
    | 'sin-usos' | 'ya-activa' | 'sin-corriente' | 'cesion-cruzada' | 'ruta-rota' | 'clase' | 'objetivo-pendiente' | 'terminada'
    | 'transbordo'
  refs: { train?: Id; track?: Id; gate?: Id; pump?: Id; feeder?: Id; sector?: Id; station?: Id }
}

// ── Estado ──────────────────────────────────────────────────────────────────

/** Un grupo conserva su origen durante toda la partida; así el recuento siempre se puede reconstruir. */
export interface Group { id: Id; origin: Id; kind: GroupKind; n: number }

export type TrainPlace =
  | { kind: 'station'; station: Id }
  | { kind: 'track'; track: Id; from: Id; to: Id; progress: number; total: number }

export type HoldReason = 'via-ocupada' | 'anden-lleno' | 'agua' | 'compuerta' | 'corriente' | 'aguante' | 'obstaculo'

export interface TrainState {
  id: Id
  place: TrainPlace
  route: Leg[]
  /** Lo que hace en la estación en la que está o a la que llega. */
  mode: StopMode
  onboard: Group[]
  /** Por qué no pudo salir en el último turno. */
  hold: { reason: HoldReason; track: Id; by?: Id } | null
  /** Turno desde el que espera para salir. */
  since: number | null
  /** Turnos perdidos en total esperando vía o andén. */
  waited: number
}

export type GateState = 'abierta' | 'cerrando' | 'cerrada'

export interface GameState {
  /** Turnos ya resueltos. */
  turn: number
  phase: 'jugando' | 'terminada'
  rng: number
  levels: Record<Id, number>
  flows: Record<Id, number>
  gates: Record<Id, GateState>
  pumps: Record<Id, { left: number; uses: number }>
  sectors: Record<Id, { base: boolean }>
  feeders: Record<Id, { left: number }>
  tracks: Record<Id, { crossings: number | null; blocked: number }>
  waiting: Record<Id, Group[]>
  sheltered: Record<Id, Group[]>
  trains: Record<Id, TrainState>
  /** Personas que han entrado por sucesos programados. */
  entered: number
  /** Estaciones con gente a las que ningún tren puede ya llegar y volver a un refugio. */
  isolated: Id[]
  /** Trenes con gente a bordo que ya no pueden llegar a ningún refugio. */
  trapped: Id[]
  stats: { fieldOrders: number; bestCessionDelivery: number; everFlooded: Id[] }
  log: GameEvent[]
  outcome: Outcome | null
}

export interface Outcome { win: boolean; turn: number; early: boolean }

export type GameEventType =
  | 'compuerta-orden' | 'compuerta-cerrada' | 'compuerta-abierta'
  | 'bomba-on' | 'bomba-off'
  | 'cesion-on' | 'cesion-aviso' | 'cesion-off'
  | 'salida' | 'llegada' | 'espera' | 'parado' | 'reanuda' | 'puente-agotado'
  | 'sube' | 'baja' | 'transbordo' | 'sin-puertas' | 'refugio-lleno'
  | 'agua-sube' | 'agua-baja' | 'via-cortada' | 'via-libre' | 'estacion-inundada' | 'estacion-seca'
  | 'subestacion-inundada' | 'subestacion-seca'
  | 'aislada' | 'reconectada' | 'atrapado'
  | 'corte' | 'restablece' | 'obstaculo' | 'obstaculo-fin' | 'oleada' | 'caudal' | 'personas' | 'falsa-alarma'
  | 'objetivo' | 'fin'

export type Severity = 'info' | 'bueno' | 'aviso' | 'grave'

/** Suceso confirmado. El texto lo pone la presentación (src/text) a partir de estos datos. */
export interface GameEvent {
  turn: number
  type: GameEventType
  sev: Severity
  train?: Id
  other?: Id
  station?: Id
  to?: Id
  track?: Id
  gate?: Id
  pump?: Id
  sector?: Id
  feeder?: Id
  zone?: Id
  source?: Id
  /** Suceso programado del escenario que lo ha producido. */
  event?: Id
  n?: number
  /** De esas personas, cuántas son del grupo prioritario. */
  first?: number
  left?: number
  reason?: HoldReason | 'anden-corto' | 'inundada'
  win?: boolean
}

/** Desplazamiento de un tren durante el turno, para animarlo. */
export interface TrainMove { train: Id; track: Id; from: Id; to: Id; p0: number; p1: number; arrived: boolean }

export type TurnResult =
  | { ok: true; state: GameState; events: GameEvent[]; moves: TrainMove[]; flows: WaterFlow[] }
  | { ok: false; issues: OrderIssue[] }

export interface WaterFlow { link: Id; from: Id; to: Id; n: number }
