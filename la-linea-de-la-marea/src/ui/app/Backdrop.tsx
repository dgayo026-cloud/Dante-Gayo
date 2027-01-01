import { useEffect, useMemo, useRef, useState } from 'react'
import { compile, initialState, replay, resolveTurn, type Order, type Scenario } from '../../engine/index.ts'
import { CityMap } from '../map/CityMap.tsx'
import { isSoft } from '../map/view3d/support.ts'
import { useApp } from './context.ts'
import { usePlayback, type Turn } from '../playback.ts'

/** Plano de fondo que juega solo, en bucle, una partida ya grabada. Sin movimiento enseña un momento fijo. */
export function LiveMap({ scenario, orders, still: quiet, rain, frozenAt = 5 }: { scenario: Scenario; orders: Order[][]; still: boolean; rain: boolean; frozenAt?: number }) {
  // Sin tarjeta gráfica, un adorno en marcha todo el rato pesa demasiado.
  const { prefs } = useApp(), still = quiet || (!prefs.flatMap && isSoft())
  const board = useMemo(() => compile(scenario), [scenario])
  const states = useMemo(() => replay(board, initialState(board), orders).states, [board, orders])
  const [n, setN] = useState(0)
  const wait = useRef<ReturnType<typeof setTimeout>>(undefined)
  const last = states.length - 1
  const turn = useMemo<Turn | null>(() => {
    if (still || n < 1 || n > last) return null
    const r = resolveTurn(board, states[n - 1]!, orders[n - 1]!)
    return r.ok ? { previous: states[n - 1]!, result: r } : null
  }, [still, n, last, board, states, orders])
  const next = () => { clearTimeout(wait.current); wait.current = setTimeout(() => setN(k => (k >= last ? 0 : k + 1)), n >= last ? 4000 : 900) }
  useEffect(() => { if (!still && n === 0) next(); return () => clearTimeout(wait.current) }, [still, n])
  const playback = usePlayback(turn, states[still ? Math.min(frozenAt, last) : Math.min(n, last)]!, { instant: false, speed: 0.55, onDone: next })
  return <CityMap board={board} state={playback.shown} playback={playback} still={still} rain={rain && !still} backdrop />
}

/** Plano quieto de una misión, tal como empieza. */
export function StillMap({ scenario }: { scenario: Scenario }) {
  const board = useMemo(() => compile(scenario), [scenario]), state = useMemo(() => initialState(board), [board])
  return <CityMap key={scenario.id} board={board} state={state} still rain={false} backdrop />
}
