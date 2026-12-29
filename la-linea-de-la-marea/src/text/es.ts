// Todos los textos que salen de datos del motor. La interfaz no escribe frases sobre lo que pasa: las pide aquí.
import {
  CLASSES, countKind, must, originTally,
  type Alternative, type Board, type EventDef, type GameEvent, type GameState, type HoldReason, type Id, type Order, type OrderIssue, type RouteFailure, type SecondaryDef, type StopMode,
  type TrainStatus, type Trouble,
} from '../engine/index.ts'
import type { GameMode } from '../game/session.ts'

export const people = (n: number): string => (n === 1 ? '1 persona' : `${n} personas`)
export const turns = (n: number): string => (n === 1 ? '1 turno' : `${n} turnos`)
const levels = (n: number): string => (n === 1 ? '1 nivel' : `${n} niveles`)

const name = <T extends { name: string }>(m: Map<Id, T>, id: Id | undefined): string => (id ? m.get(id)?.name ?? id : '—')
export const stationName = (b: Board, id?: Id): string => name(b.station, id)
export const trainName = (b: Board, id?: Id): string => name(b.train, id)
export const zoneName = (b: Board, id?: Id): string => name(b.zone, id)
export const sectorName = (b: Board, id?: Id): string => name(b.sector, id)
/** Una vía se nombra por sus extremos: «Salinas–Mercado». */
export function trackName(b: Board, id?: Id): string {
  const t = id ? b.track.get(id) : undefined
  return t ? `${stationName(b, t.a)}–${stationName(b, t.b)}` : '—'
}

/** Hora de ficción tras un número de turnos: "00:17" + 2 turnos = "00:23". */
export function clockAt(start: string, turn: number): string {
  const [h = 0, m = 0] = start.split(':').map(Number)
  const t = (((h * 60 + m + turn * 3) % 1440) + 1440) % 1440
  return `${String(Math.floor(t / 60)).padStart(2, '0')}:${String(t % 60).padStart(2, '0')}`
}

export const TRACK_KIND = { llana: 'Vía llana', puente: 'Puente', tunel: 'Túnel', rampa: 'Rampa' } as const
export const MODE: Record<StopMode, { label: string; refuge: string; help: string }> = {
  para: { label: 'Recoge', refuge: 'Descarga', help: 'Abre puertas: baja a la gente en un refugio y sube a quien espera en el resto.' },
  pasa: { label: 'Pasa de largo', refuge: 'Pasa de largo', help: 'No abre puertas. Reserva las plazas para otra estación.' },
  prioritario: { label: 'Solo prioritarios', refuge: 'Solo prioritarios', help: 'Solo sube o baja al grupo prioritario.' },
  deja: { label: 'Deja en el andén', refuge: 'Descarga', help: 'Baja a la gente en el andén para que la recoja otro tren.' },
}

export const HOLD: Record<HoldReason, string> = {
  'via-ocupada': 'la vía está ocupada',
  'anden-lleno': 'no hay andén libre al llegar',
  agua: 'la vía está inundada',
  compuerta: 'la compuerta está cerrada',
  corriente: 'el sector no tiene corriente',
  aguante: 'el puente no aguanta más cruces',
  obstaculo: 'hay un obstáculo en la vía',
}

export function statusText(b: Board, x: TrainStatus): string {
  switch (x.kind) {
    case 'libre': return 'Sin orden'
    case 'listo': return 'Listo para salir'
    case 'en-marcha': return 'En marcha'
    case 'varado': return x.reason === 'agua' ? 'Varado por el agua' : 'Parado sin corriente'
    case 'espera': return x.by ? `Espera: ${HOLD[x.reason]} (${trainName(b, x.by)})` : `Espera: ${HOLD[x.reason]}`
  }
}

/** Frase de un suceso confirmado o previsto. Con `future`, en futuro. */
export function eventText(b: Board, e: GameEvent, future = false): string {
  const st = stationName(b, e.station), tr = trainName(b, e.train), tk = trackName(b, e.track), n = e.n ?? 0
  const own = e.event ? b.event.get(e.event)?.text : undefined
  if (own && !future) return own
  const v = (past: string, next: string) => (future ? next : past)
  const one = n === 1
  const first = !e.first ? '' : e.first === n ? ', con prioridad' : `, ${e.first} con prioridad`
  switch (e.type) {
    case 'compuerta-orden': return `${name(b.gate, e.gate)}: cerrando. El agua se corta el próximo turno.`
    case 'compuerta-cerrada': return `${name(b.gate, e.gate)} ${v('cerrada', 'se cierra')}.${e.track ? ` ${tk} queda sin paso.` : ''}`
    case 'compuerta-abierta': return `${name(b.gate, e.gate)} ${v('abierta', 'se abre')}.`
    case 'bomba-on': return `${name(b.pump, e.pump)} en marcha en ${zoneName(b, e.zone)} durante ${turns(n)}.`
    case 'bomba-off': return `${name(b.pump, e.pump)} ${v('se ha parado', 'se parará')}: fin de la autonomía.`
    case 'cesion-on': return `${name(b.feeder, e.feeder)}: ${sectorName(b, e.sector)} tiene corriente durante ${turns(n)}.`
    case 'cesion-aviso': return `${name(b.feeder, e.feeder)}: queda un turno de corriente en ${sectorName(b, e.sector)}.`
    case 'cesion-off': return `${name(b.feeder, e.feeder)} ${v('ha terminado', 'terminará')}. ${sectorName(b, e.sector)} ${v('deja', 'dejará')} de recibir corriente cedida.`
    case 'salida': return `${tr} ${v('ha salido', 'sale')} de ${st} hacia ${stationName(b, e.to)}.`
    case 'llegada': return `${tr} ${v('ha llegado', 'llega')} a ${st}.`
    case 'espera': return `${tr} ${v('espera', 'esperará')} en ${st}: ${HOLD[e.reason as HoldReason] ?? ''}${e.other ? ` (pasa antes ${trainName(b, e.other)})` : ''}.`
    case 'parado': return e.reason === 'agua'
      ? `${tr} ${v('se ha quedado varado', 'se quedará varado')} entre ${tk.replace('–', ' y ')}${n ? ` con ${people(n)} a bordo` : ''}.`
      : `${tr} ${v('se ha parado', 'se parará')} sin corriente entre ${tk.replace('–', ' y ')}${n ? ` con ${people(n)} a bordo` : ''}.`
    case 'reanuda': return `${tr} ${v('vuelve', 'volverá')} a moverse.`
    case 'puente-agotado': return `${tk} no ${v('aguanta', 'aguantará')} más cruces.`
    case 'sube': return `${one ? v('Sube', 'Subirá') : v('Suben', 'Subirán')} ${people(n)} a ${tr} en ${st}${first}.${e.left ? ` ${e.left === 1 ? 'Queda' : 'Quedan'} ${e.left} en el andén.` : ''}`
    case 'baja': return `${tr} ${v('ha dejado', 'dejará')} a ${people(n)} a salvo en ${st}${first}.`
    case 'transbordo': return `${tr} ${v('ha dejado', 'dejará')} a ${people(n)} en el andén de ${st}.`
    case 'sin-puertas': return e.reason === 'anden-corto'
      ? `${tr} no ${v('puede', 'podrá')} abrir en ${st}: el andén es corto.`
      : `${tr} no ${v('puede', 'podrá')} abrir en ${st}: el andén está inundado.`
    case 'refugio-lleno': return `${st} ${v('está lleno', 'se llenará')}: ${people(n)} ${one ? v('sigue', 'seguirá') : v('siguen', 'seguirán')} a bordo de ${tr}.`
    case 'agua-sube': return `El agua ${v('sube', 'subirá')} a nivel ${n} en ${zoneName(b, e.zone)}.`
    case 'agua-baja': return `El agua ${v('baja', 'bajará')} a nivel ${n} en ${zoneName(b, e.zone)}.`
    case 'via-cortada': return `${tk} ${v('ha quedado', 'quedará')} bajo el agua.`
    case 'via-libre': return `${tk} ${v('vuelve', 'volverá')} a estar por encima del agua.`
    case 'estacion-inundada': return `${st} ${v('se ha inundado', 'se inundará')}: no se ${v('puede', 'podrá')} subir ni bajar.`
    case 'estacion-seca': return `${st} ${v('vuelve', 'volverá')} a tener el andén seco.`
    case 'subestacion-inundada': return `La subestación de ${sectorName(b, e.sector)} ${v('se ha inundado', 'se inundará')}.`
    case 'subestacion-seca': return `La subestación de ${sectorName(b, e.sector)} ${v('vuelve', 'volverá')} a funcionar.`
    case 'aislada': return `${st} ${v('queda', 'quedará')} aislada con ${people(n)}.`
    case 'atrapado': return `${tr} ${v('se ha quedado', 'se quedará')} sin salida en ${st} con ${people(n)} a bordo: ya no llega a ningún refugio.`
    case 'reconectada': return `${st} ${v('vuelve', 'volverá')} a tener salida: ${people(n)} por recoger.`
    case 'corte': return `${sectorName(b, e.sector)} ${v('se ha quedado', 'se quedará')} sin corriente.`
    case 'restablece': return `${sectorName(b, e.sector)} ${v('recupera', 'recuperará')} la corriente.`
    case 'obstaculo': return `${tk}: obstáculo en la vía durante ${turns(n)}.`
    case 'obstaculo-fin': return `${tk} ${v('está despejada', 'quedará despejada')}.`
    case 'oleada': return `Oleada: el agua ${v('ha subido', 'subirá')} de golpe en las zonas expuestas.`
    case 'caudal': return n === 0 ? `${name(b.source, e.source)}: ${v('deja', 'dejará')} de entrar agua.` : `${name(b.source, e.source)}: ${one ? v('entra', 'entrará') : v('entran', 'entrarán')} ${levels(n)} por turno.`
    case 'personas': return `${one ? v('Llega', 'Llegará') : v('Llegan', 'Llegarán')} ${people(n)} a ${st}.`
    case 'falsa-alarma': return `No se ha confirmado el aviso: ${scheduledText(b, must(b.event, e.event!)).replace(/\.$/, '').toLowerCase()}.`
    case 'objetivo': return `Objetivo cumplido: ${people(n)} a salvo.`
    case 'fin': return e.win ? `Fin del servicio: ${people(n)} a salvo.` : `Fin del servicio con ${people(n)} a salvo. No basta.`
  }
}

/** Frase de un suceso anunciado que aún no ha ocurrido. */
export function scheduledText(b: Board, e: EventDef): string {
  switch (e.type) {
    case 'personas': return `${e.n === 1 ? 'Llegará' : 'Llegarán'} ${people(e.n)}${e.label ? ` (${e.label})` : ''} a ${stationName(b, e.station)}.`
    case 'corte': return `Corte de corriente en ${sectorName(b, e.sector)}.`
    case 'restablece': return `${sectorName(b, e.sector)} recuperará la corriente.`
    case 'oleada': return `Oleada: +${e.amount} por punto de exposición en cada zona.`
    case 'caudal': return e.flow === 0 ? `${name(b.source, e.source)} deja de entrar.` : `${name(b.source, e.source)} pasa a ${levels(e.flow)} por turno.`
    case 'obstaculo': return `Obstáculo en ${trackName(b, e.track)} durante ${turns(e.turns)}.`
  }
}

export function issueText(b: Board, i: OrderIssue): string {
  const r = i.refs
  switch (i.code) {
    case 'presupuesto': return b.scenario.interventions === 1 ? 'Solo hay una intervención de campo por turno.' : `Solo hay ${b.scenario.interventions} intervenciones de campo por turno.`
    case 'repetida': return 'Esa orden ya está en cola.'
    case 'no-existe': return 'La orden se refiere a algo que no está en este mapa.'
    case 'ya-cerrada': return `${name(b.gate, r.gate)} ya está cerrada.`
    case 'ya-abierta': return `${name(b.gate, r.gate)} ya está abierta.`
    case 'no-reversible': return `${name(b.gate, r.gate)} no se puede volver a abrir en esta misión.`
    case 'tren-dentro': return `No se puede cerrar: ${trainName(b, r.train)} está dentro del tramo ${trackName(b, r.track)}.`
    case 'sin-usos': return `${name(b.pump, r.pump)} ya no tiene más arranques.`
    case 'ya-activa': return r.pump ? `${name(b.pump, r.pump)} ya está en marcha.` : `${name(b.feeder, r.feeder)} ya está activa.`
    case 'sin-corriente': return r.pump
      ? `${name(b.pump, r.pump)} no arranca: ${sectorName(b, r.sector)} no tiene corriente.`
      : `${sectorName(b, r.sector)} no tiene suministro que ceder.`
    case 'cesion-cruzada': return `${sectorName(b, r.sector)} ya participa en otra cesión.`
    case 'ruta-rota': return `La ruta de ${trainName(b, r.train)} no es continua en ${trackName(b, r.track)}.`
    case 'clase': return `${trainName(b, r.train)} no puede circular por ${trackName(b, r.track)}.`
    case 'transbordo': return `${stationName(b, r.station)} no permite dejar gente en el andén.`
    case 'objetivo-pendiente': return `Aún faltan personas para cumplir el objetivo de ${b.scenario.objective}.`
    case 'terminada': return 'El turno se está resolviendo o la misión ha terminado.'
  }
}

export function failureText(b: Board, train: Id, f: RouteFailure): string {
  const cls = CLASSES[must(b.train, train).cls].label.toLowerCase()
  if (f.reason === 'sin-conexion') return 'No hay vías que unan esas dos estaciones.'
  const tk = trackName(b, f.track)
  switch (f.reason) {
    case 'clase': return `Sin ruta: ${tk} no admite al ${cls}.`
    case 'tren-parado': return `Sin ruta: hay un tren parado dentro de ${tk}.`
    default: return `Sin ruta por ${tk}: ${HOLD[f.reason]}.`
  }
}

/** Por qué una ruta se queda a medias. `from` es la estación donde espera y `sure`, el último turno del que hay datos. */
export function troubleText(b: Board, x: Trouble, from: Id, sure: number): string {
  if (x.reason === 'plazo') return 'La misión acaba antes de que llegue.'
  const why = `${HOLD[x.reason]}${x.by ? ` (antes tiene que salir ${trainName(b, x.by)})` : ''}`
  const guess = x.turn > sure && x.reason !== 'via-ocupada' && x.reason !== 'anden-lleno'
  return `${guess ? 'Si todo sigue al ritmo de ahora, se' : 'Se'} queda en ${stationName(b, from)} desde el turno ${x.turn}: ${why}.`
}

export function orderText(b: Board, o: Order): string {
  switch (o.type) {
    case 'ruta': {
      const last = o.legs.at(-1)
      if (!last) return o.here === 'pasa' ? `${trainName(b, o.train)} espera sin recoger` : o.here === 'deja' ? `${trainName(b, o.train)} deja a la gente en el andén` : `${trainName(b, o.train)} se queda y recoge`
      return `${trainName(b, o.train)} va a ${stationName(b, last.to)}`
    }
    case 'compuerta': return `${o.action === 'cerrar' ? 'Cerrar' : 'Abrir'} ${name(b.gate, o.gate)}`
    case 'bomba': return `Arrancar ${name(b.pump, o.pump)}`
    case 'cesion': return `Ceder: ${name(b.feeder, o.feeder)}`
    case 'fin': return 'Cerrar el servicio al acabar el turno'
  }
}

export function alternativeText(b: Board, a: Alternative): string {
  const more = `se ${a.gain === 1 ? 'habría' : 'habrían'} salvado ${people(a.gain)} más`
  switch (a.type) {
    case 'compuerta-otro-turno': return `${name(b.gate, a.gate)}: cerrándola en el turno ${a.to} en vez del ${a.from}, ${more}.`
    case 'compuerta-sin-cerrar': return `${name(b.gate, a.gate)}: sin cerrarla, ${more}.`
    case 'compuerta-cerrar': return `${name(b.gate, a.gate)}: cerrándola en el turno ${a.to}, ${more}.`
    case 'bomba': return `${name(b.pump, a.pump)}: con un arranque en el turno ${a.to}, ${more}.`
    case 'cesion': return `${name(b.feeder, a.feeder)}: cediendo la corriente en el turno ${a.to}${a.from ? ` en vez del ${a.from}` : ''}, ${more}.`
    case 'salida-despues': return `Si ${trainName(b, a.train)} hubiera esperado un turno más en ${stationName(b, a.station)} antes de salir en el turno ${a.turn}, ${more}.`
    case 'sin-cerrar': return `Sin cerrar el servicio en el turno ${a.turn}, con las rutas que ya estaban dadas ${more}.`
    case 'parada': return `Con la ruta del turno ${a.turn}, si ${trainName(b, a.train)} ${{ para: 'hubiera recogido', pasa: 'hubiera pasado de largo', prioritario: 'hubiera subido solo al grupo prioritario', deja: 'hubiera dejado a su gente' }[a.mode]} en ${stationName(b, a.station)}, ${more}.`
  }
}
/** Supuesto con el que se calculó la alternativa. */
export const alternativeNote = (a: Alternative): string =>
  a.dropped ? `Supone repetir el resto de tus órdenes; ${a.dropped === 1 ? 'una ya no habría sido posible y se ha omitido' : `${a.dropped} ya no habrían sido posibles y se han omitido`}.`
    : 'Supone repetir exactamente el resto de tus órdenes.'

/** Cómo va un objetivo extra que aún se puede cumplir. */
export function progressText(b: Board, s: GameState, o: SecondaryDef): string {
  switch (o.type) {
    case 'evacuar-origen': { const { here, safe } = originTally(b, s, o.station); return `${safe} de ${here}` }
    case 'grupo-en-refugio': return `${countKind(s.sheltered[o.refuge] ?? [], 'prioritario')} de ${o.n}`
    case 'entrega-en-cesion': return `la mejor, ${s.stats.bestCessionDelivery} de ${o.n}`
    case 'pocas-intervenciones': return `${s.stats.fieldOrders} de ${o.n}`
    case 'estacion-seca': case 'espera-maxima': return 'de momento, bien'
    case 'trenes-fuera': case 'flota-a-salvo': return 'se mira al acabar'
  }
}

export const GAME_MODE: Record<GameMode, string> = { campana: 'Campaña', reto: 'Reto', libre: 'Turno libre', practica: 'Práctica', editor: 'Prueba del editor' }

const DATE = new Intl.DateTimeFormat('es-ES', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })
/** Fecha guardada en un fichero, en hora local. */
export function dateText(iso: string): string {
  const t = Date.parse(iso)
  return Number.isFinite(t) ? DATE.format(t) : 'sin fecha'
}
