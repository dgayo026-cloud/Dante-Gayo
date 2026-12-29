// Presentación de un turno ya resuelto. El motor ha terminado antes de que empiece: aquí solo se decide qué se enseña y cuándo.
import { useEffect, useMemo, useRef, useState } from 'react'
import type { GameState, TurnResult } from '../engine/index.ts'

export type Stage = 'ordenes' | 'marcha' | 'gente' | 'agua' | 'fin'
type Resolved = Extract<TurnResult, { ok: true }>
export interface Turn { previous: GameState; result: Resolved }
export interface Playback {
  stage: Stage
  /** Estado que deben enseñar mapa y paneles en este momento. */
  shown: GameState
  /** Avance continuo de cada fase, de 0 a 1. Lo lee el dibujo en cada fotograma. */
  clock: { move: number; water: number }
  turn: Turn | null
}

const PLAN: [Stage, number][] = [['ordenes', 280], ['marcha', 1050], ['gente', 620], ['agua', 820]]

function shownState(t: Turn, stage: Stage): GameState {
  const { previous: a, result: { state: b } } = t
  if (stage === 'fin') return b
  if (stage === 'agua') return { ...b, phase: 'jugando' }
  const peopleDone = stage === 'gente'
  const trains = Object.fromEntries(Object.keys(b.trains).map(id => {
    const p = a.trains[id]!, q = b.trains[id]!
    return [id, peopleDone ? { ...q, hold: q.hold?.reason === 'agua' ? p.hold : q.hold } : { ...p, route: q.route }]
  }))
  return {
    ...a, gates: b.gates, pumps: b.pumps, feeders: b.feeders, trains,
    ...(peopleDone ? { waiting: b.waiting, sheltered: b.sheltered } : {}),
  }
}

export function usePlayback(turn: Turn | null, settled: GameState, options: { instant: boolean; speed: number; onDone: () => void }): Playback {
  const [stage, setStage] = useState<Stage>('fin')
  const clock = useRef({ move: 1, water: 1 }).current
  const done = useRef(options.onDone)
  done.current = options.onDone
  const { instant, speed } = options
  const shownTurn = useRef<Turn | null>(null)

  useEffect(() => {
    if (!turn) { clock.move = 1; clock.water = 1; setStage('fin'); return }
    if (instant) { clock.move = 1; clock.water = 1; setStage('fin'); done.current(); return }
    let raf = 0, current: Stage = 'ordenes'
    const start = performance.now()
    clock.move = 0; clock.water = 0
    setStage('ordenes')
    const idle = turn.result.moves.length === 0
    const plan = PLAN.map(([s, ms]) => [s, (idle && (s === 'marcha' || s === 'gente') ? 60 : ms) / speed] as [Stage, number])
    const ease = (t: number) => t * t * (3 - 2 * t)
    const tick = (now: number) => {
      let t = now - start, at: Stage = 'fin', part = 1
      for (const [s, ms] of plan) { if (t < ms) { at = s; part = Math.max(0, t / ms); break } t -= ms }
      clock.move = at === 'ordenes' ? 0 : at === 'marcha' ? ease(part) : 1
      clock.water = at === 'agua' ? ease(part) : at === 'fin' ? 1 : 0
      if (at !== current) { current = at; setStage(at) }
      if (at === 'fin') { done.current(); return }
      raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [turn, instant, speed, clock])

  // En el fotograma en que llega un turno nuevo, `stage` aún vale «fin» del anterior: se enseña el principio.
  const fresh = !!turn && shownTurn.current !== turn
  useEffect(() => { shownTurn.current = turn }, [turn])
  const effective: Stage = !turn ? 'fin' : instant ? 'fin' : fresh ? 'ordenes' : stage
  if (fresh && !instant) { clock.move = 0; clock.water = 0 }
  const shown = useMemo(() => (turn ? shownState(turn, effective) : settled), [turn, effective, settled])
  return { stage: effective, shown, clock, turn }
}
