import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import { balance, resolveTurn, type Balance, type GameState } from '../../engine/index.ts'
import { playback, resultOf, type ReplayFile } from '../../persistence/format.ts'
import { DIFFICULTIES } from '../../scenarios/difficulty.ts'
import { clockAt, dateText, eventText, GAME_MODE, orderText, people, zoneName } from '../../text/es.ts'
import { useApp } from '../app/context.ts'
import { Button, cx } from '../common.tsx'
import { Icon } from '../icons.tsx'
import { CityMap, type Selection } from '../map/CityMap.tsx'
import { usePlayback, type Turn } from '../playback.ts'
import { focusOf, worthTelling } from '../reading.ts'
import { BranchDialog } from './BranchDialog.tsx'
import { Look } from './Look.tsx'
import './replay.css'

const SPEEDS = [1, 2, 4] as const
const nothing = () => {}

/** Reproductor de una repetición, desde el turno indicado. */
export function ReplayScreen({ file, turn: first, onTurn }: { file: ReplayFile; turn: number; onTurn: (turn: number) => void }) {
  const { still } = useApp()
  const run = useMemo(() => playback(file), [file]), { board: b, states } = run, last = states.length - 1, sc = b.scenario
  /** Turno que se enseña. Con `moving` se llega a él animando lo que pasó desde el anterior. */
  const [at, setAt] = useState(() => ({ n: Math.max(0, Math.min(first, last)), moving: false }))
  const [playing, setPlaying] = useState(false)
  const [speed, setSpeed] = useState<(typeof SPEEDS)[number]>(1)
  const [selection, setSelection] = useState<Selection | null>(null)
  const [branching, setBranching] = useState(false)
  // A 4× la animación ya no se sigue con la vista: se pasa de turno en turno, como con el movimiento apagado.
  const animated = !still && speed < 4

  const turn = useMemo<Turn | null>(() => {
    if (!at.moving) return null
    const previous = states[at.n - 1]!, result = resolveTurn(b, previous, file.turns[at.n - 1]!)
    return result.ok ? { previous, result } : null
  }, [at, b, states, file])
  const show = usePlayback(turn, states[at.n]!, { instant: false, speed, onDone: nothing })
  const s = show.shown

  const jump = useCallback((n: number) => { setPlaying(false); setAt({ n: Math.max(0, Math.min(n, last)), moving: false }) }, [last])
  const next = useCallback(() => setAt(p => (p.n < last ? { n: p.n + 1, moving: animated } : p)), [last, animated])
  const step = useCallback(() => { setPlaying(false); next() }, [next])
  const toggle = useCallback(() => {
    if (playing) { setPlaying(false); return }
    if (at.n < last) next(); else setAt({ n: 0, moving: false })
    setPlaying(true)
  }, [playing, at, last, next])

  // Entre turno y turno se deja un momento para leer. Al pausar, el turno en marcha acaba de verse.
  useEffect(() => {
    if (!playing || show.stage !== 'fin') return
    if (at.n >= last) { setPlaying(false); return }
    const t = setTimeout(next, (animated ? 900 : 2400) / speed)
    return () => clearTimeout(t)
  }, [playing, show.stage, at, last, next, animated, speed])

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      // El plano ya ha usado las flechas para moverse entre estaciones si llega aquí con el gesto cancelado.
      if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey || document.querySelector('dialog[open]')) return
      const el = e.target as HTMLElement, field = el.closest<HTMLInputElement>('input, textarea, select')
      if (field && !(field.type === 'range' && e.key === ' ')) return
      if (e.key === ' ' && el.closest('button, a')) return
      const act = { ' ': toggle, ArrowRight: step, ArrowLeft: () => jump(at.n - 1), Home: () => jump(0), End: () => jump(last), Escape: selection ? () => setSelection(null) : undefined }[e.key]
      if (!act) return
      e.preventDefault()
      if (!e.repeat) act()
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  }, [toggle, step, jump, at, last, selection])

  const panel = useRef<HTMLDivElement>(null)
  useEffect(() => { panel.current!.scrollTop = 0; onTurn(at.n) }, [at.n, onTurn])

  const log = states[last]!.log
  const serious = useMemo(() => new Set(log.filter(e => e.sev === 'grave' && e.type !== 'fin').map(e => e.turn)), [log])
  const happened = log.filter(e => e.turn === at.n), told = worthTelling(happened, true), water = happened.filter(e => e.type === 'agua-sube' || e.type === 'agua-baja')
  const orders = at.n ? file.turns[at.n - 1]! : []
  const playable = states.flatMap((x, k) => (x.phase === 'jugando' ? [k + 1] : [])), from = Math.min(at.n + 1, playable.at(-1)!)

  return (
    <div className="repeticion">
      <header className="rep-cabeza">
        <Button kind="suave" icon="atras" onClick={() => history.back()}>Volver</Button>
        <div>
          <h1>{file.title}</h1>
          <p className="menor">{[!file.title.startsWith(sc.name) && sc.name, GAME_MODE[file.mode], DIFFICULTIES[file.difficulty].name, dateText(file.savedAt)].filter(Boolean).join(' · ')}</p>
        </div>
      </header>

      <main className="plano">
        <CityMap board={b} state={s} playback={show} selection={selection} onSelect={x => setSelection(x)} still={still} rain={false}>
          {selection && <Look board={b} state={s} selection={selection} onClose={() => setSelection(null)} />}
        </CityMap>
      </main>

      <aside className="rep-lado">
        <Tally all={balance(b, s)} />
        <div className="rep-turno sucesos" ref={panel}>
          <header><h2 aria-live={playing ? 'off' : 'polite'}>{at.n ? <>Turno {at.n} <small>de {sc.turns}</small></> : 'Al empezar'}</h2><span className="cifra">{clockAt(sc.clock, at.n)}</span></header>
          {at.n === last && <Ending file={file} run={run} />}
          {at.n === 0 ? <>
            <p>{sc.briefing}</p>
            <p className="aclaracion">Reprodúcela entera o salta a cualquier turno en la barra. {serious.size > 0 && <>El rombo <i className="rombo" /> señala los turnos con algún suceso grave.</>}</p>
          </> : <>
            <section><h3>Órdenes</h3>
              <ul className="rep-ordenes">{orders.map((o, i) => <li key={i}>{orderText(b, o)}</li>)}{!orders.length && <li className="nada">Ninguna nueva. Los trenes siguieron con lo que tenían.</li>}</ul></section>
            <section><h3>Qué pasó</h3>
              <ul>
                {told.map((e, i) => { const f = focusOf(e); return <li key={i} className={e.sev}>{f ? <button onClick={() => setSelection(f)}>{eventText(b, e)}</button> : <span>{eventText(b, e)}</span>}</li> })}
                {water.length > 0 && <li className="agua"><span>Nivel del agua: {water.map(e => `${zoneName(b, e.zone)} ${e.n}`).join(', ')}.</span></li>}
                {!told.length && !water.length && <li className="nada">Sin novedades.</li>}
              </ul></section>
          </>}
        </div>
      </aside>

      <footer className="rep-mandos">
        <div className="rep-botones" role="group" aria-label="Reproducción">
          <button className="icono" disabled={at.n === 0} onClick={() => jump(0)} aria-label="Ir al principio" title="Ir al principio (tecla Inicio)"><Icon name="principio" size={18} /></button>
          <button className="icono" disabled={at.n === 0} onClick={() => jump(at.n - 1)} aria-label="Turno anterior" title="Turno anterior (flecha izquierda)"><Icon name="atras" size={18} /></button>
          <button className="icono rep-jugar" onClick={toggle} aria-label={playing ? 'Pausar' : 'Reproducir'} title={`${playing ? 'Pausar' : 'Reproducir'} (barra espaciadora)`}><Icon name={playing ? 'pausa' : 'jugar'} size={20} /></button>
          <button className="icono" disabled={at.n === last} onClick={step} aria-label="Turno siguiente" title="Turno siguiente (flecha derecha)"><Icon name="avanzar" size={18} /></button>
          <button className="icono" disabled={at.n === last} onClick={() => jump(last)} aria-label="Ir al final" title="Ir al final (tecla Fin)"><Icon name="final" size={18} /></button>
        </div>
        <TurnBar states={states} n={at.n} serious={serious} clock={sc.clock} onJump={jump} />
        <fieldset className="segmento rep-velocidad"><legend className="vh">Velocidad</legend>
          {SPEEDS.map(v => <label key={v} className={cx(v === speed && 'elegida')}><input type="radio" className="vh" name="velocidad" checked={v === speed} onChange={() => { setSpeed(v); setAt(p => ({ ...p, moving: false })) }} />{v}×</label>)}
        </fieldset>
        <Button icon="rama" className="rep-rama" onClick={() => { setPlaying(false); setBranching(true) }}><span>Probar otra decisión <small>en el turno {from}</small></span></Button>
      </footer>
      {branching && <BranchDialog file={file} board={b} playable={playable} initial={from} onClose={() => setBranching(false)} />}
    </div>
  )
}

/** Barra de turnos. Por debajo es un control deslizante nativo: se arrastra con el dedo y se maneja con las flechas. */
function TurnBar({ states, n, serious, clock, onJump }: { states: GameState[]; n: number; serious: ReadonlySet<number>; clock: string; onJump: (n: number) => void }) {
  const last = states.length - 1, every = last > 40 ? 10 : last > 20 ? 5 : 1
  // En una partida larga no caben todos los números: van de 5 en 5 o de 10 en 10, y el del turno que se ve aparta a sus vecinos.
  const numbered = (k: number) => k === n || (k % every === 0 && 2 * Math.abs(k - n) >= every)
  return (
    <div className={cx('rep-barra', every > 1 && 'apretada')} style={{ '--n': last + 1 } as CSSProperties}>
      <ol aria-hidden="true">{states.map((_, k) => <li key={k} className={cx(k < n && 'hecho', k === n && 'actual')}>{numbered(k) && k}{serious.has(k) && <i className="rombo" />}</li>)}</ol>
      <input type="range" min={0} max={last} value={n} onChange={e => onJump(Number(e.target.value))} aria-label="Turno"
        aria-valuetext={`${n ? `Turno ${n} de ${last}` : 'Al empezar'}, ${clockAt(clock, n)}${serious.has(n) ? ', con sucesos graves' : ''}`} />
    </div>
  )
}

/** Dónde está cada persona en el momento que se ve en el plano. */
function Tally({ all }: { all: Balance }) {
  const parts = [
    { key: 'salvo', label: 'A salvo', n: all.sheltered }, { key: 'bordo', label: 'A bordo', n: all.aboard + all.aboardStalled },
    { key: 'anden', label: 'En andenes', n: all.waiting }, { key: 'aisladas', label: 'Aisladas', n: all.isolated },
  ]
  return (
    <div className="rep-recuento">
      <div className="rep-reparto" aria-hidden="true">{parts.map(p => p.n > 0 && <i key={p.key} className={p.key} style={{ flexGrow: p.n }} />)}</div>
      <dl>{parts.map(p => <div key={p.key}><dt><i className={p.key} />{p.label}</dt><dd className="cifra">{p.n}</dd></div>)}</dl>
      {(all.aboardStalled > 0 || all.pending > 0) && <p className="menor">{[all.aboardStalled > 0 && `${people(all.aboardStalled)} en trenes parados`, all.pending > 0 && `${people(all.pending)} por llegar`].filter(Boolean).join(' · ')}</p>}
    </div>
  )
}

/** Comprueba a la vista que repetir las órdenes da lo mismo que se guardó. */
function Ending({ file, run }: { file: ReplayFile; run: ReturnType<typeof playback> }) {
  const end = run.states.at(-1)!, now = resultOf(run.board, end), then = file.result
  const same = run.ok && now.win === then.win && now.people === then.people && now.score === then.score && now.turn === then.turn
  return (
    <section className={cx('rep-final', same ? 'bien' : 'mal')}>
      <h3><Icon name={same ? 'hecho' : 'aviso'} />{end.phase !== 'terminada' ? 'La partida se quedó aquí' : now.win ? 'Objetivo cumplido' : 'Objetivo no cumplido'}</h3>
      <p>{same ? <>{people(now.people)} a salvo y {now.score} puntos, igual que en la partida guardada.</>
        : <>Al repetirla salen {people(now.people)} a salvo y {now.score} puntos. La partida guardada dice {then.people} y {then.score}.</>}</p>
    </section>
  )
}
