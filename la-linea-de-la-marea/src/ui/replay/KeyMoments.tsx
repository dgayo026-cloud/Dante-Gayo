import { useMemo, useState } from 'react'
import { resolveTurn, turningPoint, type GameEvent, type GameState } from '../../engine/index.ts'
import { playback, type ReplayFile } from '../../persistence/format.ts'
import { eventText } from '../../text/es.ts'
import { useApp } from '../app/context.ts'
import { Button, cx } from '../common.tsx'
import { CityMap } from '../map/CityMap.tsx'
import { usePlayback, type Turn } from '../playback.ts'
import './replay.css'

export interface Moment { turn: number; name: string; events: GameEvent[] }

/** Los dos momentos que más pesaron en el recuento: el turno en que más gente llegó a un refugio y el turno en que más
 *  gente se quedó sin salida, en una estación aislada o en un tren parado. Si dos turnos empatan, vale el primero.
 *  Si nadie se quedó sin salida, el segundo es el cierre de una compuerta o, si no lo hubo, lo que señale turningPoint. */
export function keyMoments(end: GameState): Moment[] {
  const peak = (hit: (e: GameEvent) => boolean, name: (n: number) => string): Moment | null => {
    const sums = new Map<number, number>()
    for (const e of end.log) if (hit(e) && e.n) sums.set(e.turn, (sums.get(e.turn) ?? 0) + e.n)
    let best: number | null = null
    for (const [turn, n] of sums) if (best === null || n > sums.get(best)!) best = turn
    return best === null ? null : { turn: best, name: name(sums.get(best)!), events: end.log.filter(e => e.turn === best && hit(e) && e.n) }
  }
  const alone = (e: GameEvent | null | undefined, name: string): Moment | null => (e ? { turn: e.turn, name, events: [e] } : null)
  const saved = peak(e => e.type === 'baja', n => `${n} a salvo`)
  const other = peak(e => e.type === 'aislada' || e.type === 'atrapado' || e.type === 'parado', n => `${n} sin salida`)
    ?? alone(end.log.find(e => e.type === 'compuerta-cerrada'), 'La compuerta') ?? alone(turningPoint(end), 'El primer corte')
  if (saved && other?.turn === saved.turn) return [{ ...saved, events: [...saved.events, ...other.events] }]
  return [saved, other].filter(m => m !== null).sort((p, q) => p.turn - q.turn)
}

/** Uno o dos momentos de la partida, en pequeño y de uno en uno. `onOpen` recibe el turno en el que abrir la repetición. */
export function KeyMoments({ file, onOpen }: { file: ReplayFile; onOpen: (turn: number) => void }) {
  const { still } = useApp(), { board: b, states } = useMemo(() => playback(file), [file])
  const moments = useMemo(() => keyMoments(states.at(-1)!), [states])
  const [chosen, setChosen] = useState(0)
  /** antes: el plano justo antes de ese turno. ahora: se está viendo. visto: cómo quedó. */
  const [stage, setStage] = useState<'antes' | 'ahora' | 'visto'>('antes')
  const m = moments[chosen]
  const turn = useMemo<Turn | null>(() => {
    if (stage !== 'ahora' || !m) return null
    const previous = states[m.turn - 1]!, result = resolveTurn(b, previous, file.turns[m.turn - 1]!)
    return result.ok ? { previous, result } : null
  }, [stage, m, b, states, file])
  const show = usePlayback(turn, states[m ? (stage === 'visto' ? m.turn : m.turn - 1) : 0]!, { instant: false, speed: 0.8, onDone: () => setStage('visto') })
  if (!m) return null
  const press = () => setStage(stage === 'ahora' ? 'visto' : still && stage === 'visto' ? 'antes' : still ? 'visto' : 'ahora')
  const label = stage === 'ahora' ? 'Saltar' : still ? (stage === 'visto' ? 'Ver cómo estaba antes' : 'Ver cómo quedó') : stage === 'visto' ? 'Verlo otra vez' : 'Reproducir'
  return (
    <section className="momentos">
      <h2>{moments.length > 1 ? 'Dos momentos decisivos' : 'El momento decisivo'}</h2>
      {moments.length > 1 && (
        <fieldset className="segmento"><legend className="vh">Momento</legend>
          {moments.map((x, i) => <label key={x.turn} className={cx(i === chosen && 'elegida')}><input type="radio" className="vh" name="momento" checked={i === chosen} onChange={() => { setChosen(i); setStage('antes') }} />Turno {x.turn}: {x.name}</label>)}
        </fieldset>
      )}
      <div className="momento-plano">
        <p role="status">{stage === 'antes' ? `Justo antes del turno ${m.turn}` : stage === 'ahora' ? `Durante el turno ${m.turn}` : `Al acabar el turno ${m.turn}`}</p>
        <div><CityMap board={b} state={show.shown} playback={show} still={still} rain={false} backdrop /></div>
      </div>
      <p>{m.events.map(e => eventText(b, e)).join(' ')}</p>
      <div className="fila">
        <Button icon={stage === 'ahora' ? 'saltar' : stage === 'visto' ? 'deshacer' : 'jugar'} onClick={press}>{label}</Button>
        <Button kind="suave" onClick={() => onOpen(m.turn)}>Abrir la repetición en el turno {m.turn}</Button>
      </div>
    </section>
  )
}
