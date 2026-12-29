// Una partida en curso. Guarda la cola del turno, permite deshacer y no deja resolver dos veces el mismo turno.
// No depende de React ni del navegador.
import {
  compile, forecast, initialState, orderKey, replay, resolveTurn, routeOrigin, validateOrders,
  type Board, type Forecast, type GameState, type Order, type OrderIssue, type Scenario, type TurnResult,
} from '../engine/index.ts'
import { withDifficulty, type Difficulty } from '../scenarios/difficulty.ts'

export type GameMode = 'campana' | 'reto' | 'libre' | 'editor' | 'practica'
export type ResolvedTurn = Extract<TurnResult, { ok: true }>

export interface SessionInit {
  /** Escenario original, sin aplicar la dificultad. */
  scenario: Scenario
  mode: GameMode
  difficulty: Difficulty
  history?: Order[][]
}

export class Session {
  readonly source: Scenario
  readonly scenario: Scenario
  readonly mode: GameMode
  readonly difficulty: Difficulty
  readonly board: Board
  readonly start: GameState
  state: GameState
  /** Estado antes del último turno, para animarlo. */
  previous: GameState
  history: Order[][] = []
  queue: Order[] = []
  /** Turno que se está presentando. Mientras exista, no se planifica ni se avanza. */
  resolving: ResolvedTurn | null = null
  version = 0
  private past: Order[][] = []
  private listeners = new Set<() => void>()
  private cached: { version: number; value: Forecast } | null = null

  constructor(init: SessionInit) {
    this.source = init.scenario
    this.mode = init.mode
    this.difficulty = init.difficulty
    this.scenario = withDifficulty(init.scenario, init.difficulty)
    this.board = compile(this.scenario)
    this.start = initialState(this.board)
    this.state = this.previous = this.start
    if (init.history?.length) {
      const r = replay(this.board, this.start, init.history)
      if (!r.ok) throw new Error(`La partida no se puede reproducir a partir del turno ${r.at + 1}`)
      this.state = r.state
      this.previous = r.states.at(-2) ?? this.start
      this.history = init.history.map(q => [...q])
    }
  }

  subscribe = (fn: () => void): (() => void) => { this.listeners.add(fn); return () => { this.listeners.delete(fn) } }
  getVersion = (): number => this.version
  private changed(): void { this.version++; for (const fn of [...this.listeners]) fn() }

  get planning(): boolean { return !this.resolving && this.state.phase === 'jugando' }
  get canUndo(): boolean { return this.planning && this.past.length > 0 }

  /** Previsión con la cola actual. Se recalcula solo cuando cambia algo. */
  get forecast(): Forecast {
    if (this.cached?.version !== this.version) this.cached = { version: this.version, value: forecast(this.board, this.state, this.queue) }
    return this.cached!.value
  }

  /** Comprueba cómo quedaría la cola con una orden más, sin ponerla. */
  check(order: Order): OrderIssue[] {
    const next = this.merged(order)
    const index = next.indexOf(order)
    return validateOrders(this.board, this.state, next).filter(i => i.index === index || i.index === -1)
  }

  /** Pone una orden en cola; sustituye a la anterior del mismo elemento. Si no vale, la cola queda como estaba. */
  put(order: Order): OrderIssue[] {
    if (!this.planning) return [{ index: -1, code: 'terminada', refs: {} }]
    const issues = this.check(order)
    if (issues.length) return issues
    this.commit(this.isIdle(order) ? this.queue.filter(o => orderKey(o) !== orderKey(order)) : this.merged(order))
    return []
  }
  remove(key: string): void { if (this.planning && this.queue.some(o => orderKey(o) === key)) this.commit(this.queue.filter(o => orderKey(o) !== key)) }
  clear(): void { if (this.planning && this.queue.length) this.commit([]) }
  undo(): boolean {
    if (!this.canUndo) return false
    this.queue = this.past.pop()!
    this.changed()
    return true
  }

  private merged(order: Order): Order[] {
    const key = orderKey(order), at = this.queue.findIndex(o => orderKey(o) === key)
    return at < 0 ? [...this.queue, order] : this.queue.map((o, i) => (i === at ? order : o))
  }
  /** Una orden de quedarse que no cambia nada. */
  private isIdle(o: Order): boolean {
    if (o.type !== 'ruta' || o.legs.length) return false
    const t = this.state.trains[o.train]
    return !!t && t.route.length === 0 && t.mode === o.here && !!routeOrigin(t)
  }
  private commit(queue: Order[]): void { this.past.push(this.queue); this.queue = queue; this.changed() }

  /** Resuelve el turno una sola vez. Devuelve null si ya hay uno resolviéndose, si la misión acabó o si la cola no vale. */
  advance(): ResolvedTurn | null {
    if (!this.planning) return null
    const r = resolveTurn(this.board, this.state, this.queue)
    if (!r.ok) return null
    this.previous = this.state
    this.state = r.state
    this.history.push(this.queue)
    this.queue = []
    this.past = []
    this.resolving = r
    this.changed()
    return r
  }
  /** La presentación del turno ha terminado o se ha saltado. */
  settle(): void { if (this.resolving) { this.resolving = null; this.changed() } }
}
