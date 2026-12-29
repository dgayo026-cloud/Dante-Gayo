import { useEffect, useMemo, useState } from 'react'
import {
  balance, count, outstanding, rescued, score, searchAlternative, secondaryStatus, stationFlooded, trainStatus, turningPoint, type Alternative, type GameEvent,
} from '../../engine/index.ts'
import { Session } from '../../game/session.ts'
import { makeReplay } from '../../persistence/format.ts'
import type { RecordOutcome } from '../../persistence/library.ts'
import { MISSIONS, PUZZLES } from '../../scenarios/campaign.ts'
import { alternativeNote, alternativeText, clockAt, eventText, people, stationName, statusText } from '../../text/es.ts'
import { Button, cx, Meter } from '../common.tsx'
import { levelText } from '../free/maps.ts'
import { Icon } from '../icons.tsx'
import { CityMap, type Selection } from '../map/CityMap.tsx'
import { focusOf, worthTelling } from '../reading.ts'
import { KeyMoments } from '../replay/KeyMoments.tsx'
import { useApp } from './context.ts'
import { downloadFile } from './files.ts'
import { Signals } from './Signals.tsx'

export interface Finished { session: Session; record: RecordOutcome | null; draft?: string }

export function Result({ finished }: { finished: Finished }) {
  const { session, record, draft } = finished, app = useApp()
  const b = session.board, s = session.state, sc = session.scenario, win = !!s.outcome?.win
  const [selection, setSelection] = useState<Selection | null>(null)
  const all = balance(b, s), points = score(b, s), safe = rescued(s), missing = sc.objective - safe
  const point = useMemo(() => turningPoint(s), [s])
  // Se busca a ratos, con el informe ya en pantalla: en un mapa enorme del editor hay miles de partidas que probar.
  const [alternative, setAlternative] = useState<Alternative | null | undefined>(undefined)
  useEffect(() => {
    const search = searchAlternative(b, session.history)
    let timer = 0
    const work = () => {
      const end = performance.now() + 12
      do { const x = search.next(); if (x.done) { setAlternative(x.value); return } } while (performance.now() < end)
      timer = window.setTimeout(work, 4)
    }
    timer = window.setTimeout(work, 60)
    return () => clearTimeout(timer)
  }, [b, session])
  const stalled = b.trains.filter(t => trainStatus(b, s, t.id).kind === 'varado')
  const drowned = b.trains.filter(t => { const p = s.trains[t.id]!.place; return p.kind === 'station' && stationFlooded(b, s, p.station) })
  const left = all.total - all.sheltered
  const puzzles = session.mode === 'reto', series = puzzles ? PUZZLES.map(x => x.scenario) : session.mode === 'campana' ? MISSIONS : []
  const at = series.findIndex(x => x.id === session.source.id), next = win && at >= 0 ? series[at + 1] : undefined
  const file = useMemo(() => makeReplay(session, `${sc.name}, ${safe} a salvo`), [session, sc, safe])
  const again = () => draft !== undefined ? app.test(session.source, draft) : app.play(new Session({ scenario: session.source, mode: session.mode, difficulty: session.difficulty }))
  const turns = useMemo(() => {
    const m = new Map<number, GameEvent[]>()
    for (const e of worthTelling(s.log, true)) if (e.type !== 'llegada' && e.type !== 'fin' && e.type !== 'espera') m.set(e.turn, [...(m.get(e.turn) ?? []), e])
    return [...m]
  }, [s])
  const focus = (e: GameEvent) => { const f = focusOf(e); if (f) setSelection(f) }

  return (
    <div className="resultado">
      <div className="plano"><CityMap board={b} state={s} selection={selection} onSelect={x => setSelection(x)} highlight={selection?.id ?? null} still={app.still} rain={false} /></div>
      <main className="informe">
        <header>
          <p className={cx('veredicto', win ? 'bien' : 'mal')}><Icon name={win ? 'hecho' : 'aviso'} size={18} />{win ? 'Objetivo cumplido' : missing === 1 ? 'Ha faltado 1 persona' : `Han faltado ${missing} personas`}</p>
          <h1><span className="cifra">{safe}</span> a salvo <small>de {all.total}</small></h1>
          <div className="fila"><Signals n={points.signals} size="grande" /><span className="menor">{[sc.name, levelText(session.source, session.difficulty)].filter(Boolean).join(' · ')}{s.outcome?.early ? ` · cerrada en el turno ${s.turn}` : ''}</span></div>
          {win && points.signals < 3 && <p className="menor">{points.signals === 2 ? 'La tercera señal pide' : 'Las otras dos señales piden'} {[safe < outstanding(b, s) && `${outstanding(b, s)} personas a salvo`, points.secondary.some(x => !x.done) && 'todos los objetivos extra'].filter(Boolean).join(' y ')}.</p>}
          {record?.improved && record.previous && <p className="mejora"><Icon name="bandera" size={14} />Mejor marca. La anterior era de {record.previous.people} a salvo y {record.previous.score} puntos.</p>}
          {record && !record.stored.ok && <p className="alerta"><Icon name="aviso" />{record.stored.message}</p>}
        </header>

        <div className="fila acciones">
          {next && <Button kind="principal" icon="flecha" onClick={() => app.go({ at: 'campana', mission: next.id, puzzles })}>Siguiente: {next.name}</Button>}
          {draft !== undefined && <Button kind="principal" icon="atras" onClick={() => app.go({ at: 'editor', draft })}>Volver al editor</Button>}
          <Button kind={next || draft !== undefined ? 'normal' : 'principal'} icon="deshacer" onClick={again}>Repetir con la misma semilla</Button>
          <Button icon="rama" onClick={() => app.watch(file)}>Probar otra decisión</Button>
          <Button kind="suave" icon="exportar" onClick={() => downloadFile(`${sc.name}-${safe}-a-salvo`, file)}>Exportar repetición</Button>
          <Button kind="suave" onClick={() => app.go(session.mode === 'libre' ? { at: 'libre' } : at >= 0 ? { at: 'campana', mission: session.source.id, puzzles } : { at: 'portada' })}>Salir</Button>
        </div>

        <section>
          <h2>Qué decidió la noche</h2>
          {point ? <p className="clave"><em>T{point.turn} · {clockAt(sc.clock, point.turn)}</em><button className="enlace" onClick={() => focus(point)}>{eventText(b, point)}</button></p>
            : <p>Nadie se quedó aislado, ningún tren se paró y el agua no cortó nada.</p>}
          {alternative === undefined ? <p className="menor">Probando qué habría pasado con otra decisión…</p> : alternative ? <><p>{alternativeText(b, alternative)}</p><p className="menor">{alternativeNote(alternative)}</p></>
            : left > 0 && <p className="menor">Se ha probado a cambiar una sola {b.gates.length || b.pumps.length || b.feeders.length ? 'parada, salida u orden de campo' : 'parada o salida'} y nadie más se salva. Para mejorar hace falta otro plan de rutas.</p>}
        </section>

        <KeyMoments file={file} onOpen={turn => app.watch(file, turn)} />

        <section>
          <h2>Dónde está cada persona</h2>
          <ul className="reparto">
            {b.refuges.map(r => { const n = count(s.sheltered[r.id]!); return <li key={r.id}><span>{r.name}</span><Meter value={n} max={r.refuge!.capacity} label={`${n} de ${r.refuge!.capacity} plazas`} /><span className="cifra">{n}/{r.refuge!.capacity}</span></li> })}
          </ul>
          {left > 0 ? (
            <ul className="lista">
              {s.isolated.filter(id => count(s.waiting[id]!)).map(id => <li key={id}><button className="enlace" onClick={() => setSelection({ kind: 'estacion', id })}>{stationName(b, id)}</button><span>aislada con {people(count(s.waiting[id]!))}</span></li>)}
              {b.stations.filter(x => !s.isolated.includes(x.id) && count(s.waiting[x.id] ?? [])).map(x => <li key={x.id}><button className="enlace" onClick={() => setSelection({ kind: 'estacion', id: x.id })}>{x.name}</button><span>{people(count(s.waiting[x.id]!))} en el andén</span></li>)}
              {b.trains.filter(t => count(s.trains[t.id]!.onboard)).map(t => <li key={t.id}><button className="enlace" onClick={() => setSelection({ kind: 'tren', id: t.id })}>{t.name}</button><span>{people(count(s.trains[t.id]!.onboard))} a bordo{s.trapped.includes(t.id) && ', sin salida'}</span></li>)}
            </ul>
          ) : <p>No queda nadie en la red.</p>}
          {stalled.length > 0 && <p className="menor">Trenes detenidos: {stalled.map(t => `${t.name} (${statusText(b, trainStatus(b, s, t.id)).toLowerCase()})`).join(', ')}.</p>}
          {drowned.length > 0 && <p className="menor">Trenes en una estación inundada: {drowned.map(t => t.name).join(', ')}.</p>}
        </section>

        <section>
          <h2>Puntuación</h2>
          <table className="tabla cuenta"><tbody>
            <tr><th scope="row">{people(safe)} a salvo</th><td>{points.people}</td></tr>
            {points.secondary.map(x => { const def = sc.secondary.find(d => d.id === x.id)!; return <tr key={x.id} className={cx(!x.done && 'perdido')}><th scope="row"><Icon name={x.done ? 'hecho' : 'cerrar'} size={12} /> {def.text}{!x.done && <span className="vh"> ({secondaryStatus(b, s, def)})</span>}</th><td>{x.points}</td></tr> })}
            {points.turnsLeft > 0 && <tr><th scope="row">Servicio cerrado antes de plazo</th><td>{points.turnsLeft}</td></tr>}
          </tbody><tfoot><tr><th scope="row">Total</th><td>{points.total}</td></tr></tfoot></table>
        </section>

        <section>
          <h2>Cronología</h2>
          <ol className="sucesos">{turns.map(([t, list]) => <li key={t}><h3>Turno {t}<span>{clockAt(sc.clock, t)}</span></h3><ul>{list.map((e, i) => <li key={i} className={cx(e.sev, e === point && 'punto-clave')}>{focusOf(e) ? <button onClick={() => focus(e)}>{eventText(b, e)}</button> : <span>{eventText(b, e)}</span>}</li>)}</ul></li>)}</ol>
        </section>
      </main>
    </div>
  )
}
