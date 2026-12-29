import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import {
  CLASSES, count, fieldCount, forecast, isField, orderKey, planRoutes, planVia, rescued, routeOrigin, toLegs, trainStatus,
  type GameEvent, type Id, type Order,
} from '../../engine/index.ts'
import type { Session } from '../../game/session.ts'
import { clockAt, eventText, failureText, issueText, orderText, scheduledText, stationName, statusText, turns } from '../../text/es.ts'
import { Button, cx, Meter } from '../common.tsx'
import { Icon } from '../icons.tsx'
import { CityMap, type Selection } from '../map/CityMap.tsx'
import { usePlayback, type Turn } from '../playback.ts'
import { focusOf, mainRisk, overlays, worthTelling } from '../reading.ts'
import { sound } from '../sound.ts'
import { Inspector } from './Inspector.tsx'
import { RadioBox, useRadio } from './Radio.tsx'
import { TutorialBox, useTutorial } from './Tutorial.tsx'

export interface DeskPrefs { still: boolean; rain: boolean; instant: boolean; sound: boolean }
export interface DeskProps {
  session: Session
  prefs: DeskPrefs
  tutorial: boolean
  onTutorialEnd: () => void
  onMenu: () => void
  onFinished: () => void
  onToggleSound: () => void
  /** Aviso ajeno a la partida, por ejemplo que el guardado ha fallado. */
  notice?: string | null
}

type Tab = 'detalle' | 'prevision' | 'parte'

/** Milisegundos tras un turno en los que avanzar no hace nada. Menos de lo que se tarda en decidir algo. */
const REST = 400

export function Desk({ session, prefs, tutorial, onTutorialEnd, onMenu, onFinished, onToggleSound, notice }: DeskProps) {
  useSyncExternalStore(session.subscribe, session.getVersion)
  const b = session.board, sc = session.scenario
  const [selection, setSelection] = useState<Selection | null>(null)
  const [adding, setAdding] = useState(false)
  const [tab, setTab] = useState<Tab>('prevision')
  const [legend, setLegend] = useState(false)
  const [toast, setToast] = useState<{ text: string; id: number } | null>(null)
  const say = useCallback((text: string) => setToast({ text, id: Date.now() }), [])
  useEffect(() => { if (!toast) return; const t = setTimeout(() => setToast(null), 6000); return () => clearTimeout(t) }, [toast])

  const turn = useMemo<Turn | null>(() => (session.resolving ? { previous: session.previous, result: session.resolving } : null), [session, session.resolving])
  // Un clic de más, o pulsar «Saltar» justo cuando la animación acaba, no puede gastar el turno siguiente: tras cada turno
  // el botón deja pasar un instante. El ref vale desde ya; el estado solo lo cuenta en la página.
  const ready = useRef(0), [resting, setResting] = useState(false)
  const settle = useCallback(() => { ready.current = performance.now() + REST; setResting(true); session.settle() }, [session])
  useEffect(() => { if (!resting) return; const t = setTimeout(() => setResting(false), REST); return () => clearTimeout(t) }, [resting, session.state])
  const playback = usePlayback(turn, session.state, { instant: prefs.instant, speed: 1, onDone: settle })
  const s = playback.shown, planning = session.planning, f = session.forecast
  const radio = useRadio(session)
  const guide = useTutorial(session, tutorial, selection, onTutorialEnd)

  // Sonido de cada fase.
  useEffect(() => {
    if (!turn) return
    const ev = turn.result.events, has = (...k: GameEvent['type'][]) => ev.some(e => k.includes(e.type))
    if (playback.stage === 'ordenes' && has('compuerta-cerrada', 'compuerta-abierta')) sound.gate()
    if (playback.stage === 'marcha' && turn.result.moves.some(m => m.p1 > m.p0)) sound.rails()
    if (playback.stage === 'gente') { if (has('baja')) sound.safe(); else if (has('sube', 'transbordo')) sound.board() }
    if (playback.stage === 'agua') { sound.tide(); if (has('aislada', 'parado', 'estacion-inundada')) sound.alarm() }
  }, [playback.stage, turn])

  useEffect(() => { if (session.state.phase === 'terminada' && !session.resolving) onFinished() }, [session, session.state, session.resolving, onFinished])
  useEffect(() => { setAdding(false) }, [selection, session.state.turn])
  // En el móvil la radio quita sitio a la ficha: al tocar algo se recoge. El mensaje sigue en el parte.
  const spoken = radio.current?.id
  useEffect(() => { if (selection && spoken && matchMedia('(max-width: 900px)').matches) radio.close(spoken) }, [selection])

  const order = useCallback((o: Order): boolean => {
    const issues = session.put(o)
    if (issues.length) { sound.refuse(); say(issueText(b, issues[0]!)); return false }
    sound.order()
    return true
  }, [session, b, say])

  const dispatch = useCallback((train: Id, station: Id, extend = false) => {
    if (!session.planning) return
    const t = session.state.trains[train]!, queued = session.queue.find((o): o is Extract<Order, { type: 'ruta' }> => o.type === 'ruta' && o.train === train)
    const base = forecast(b, session.state, session.queue.filter(o => orderKey(o) !== `ruta:${train}`))
    const before = queued?.legs ?? t.route, here = queued?.here ?? t.mode
    const chained = extend && before.length > 0
    const plan = chained ? planVia(b, session.state, base, train, [...before.map(l => l.to), station]) : planRoutes(b, session.state, base, train, station)
    if (!plan.ok) { sound.refuse(); say(failureText(b, train, plan.failure)); return }
    const legs = toLegs(b, session.state, plan.options[0]!.legs)
    if (chained) before.forEach((l, i) => { if (legs[i]?.track === l.track) legs[i] = l })
    if (order({ type: 'ruta', train, legs, here: here === 'deja' && !b.station.get(routeOrigin(t))?.transfer ? 'para' : here })) {
      setSelection({ kind: 'tren', id: train })
      setTab(x => (x === 'parte' ? 'detalle' : x))
      setAdding(false)
    }
  }, [session, b, order, say])

  const select = useCallback((sel: Selection | null, extend = false) => {
    const train = selection?.kind === 'tren' ? selection.id : null
    if (sel?.kind === 'estacion' && train && session.planning) {
      const t = session.state.trains[train]!
      if (routeOrigin(t) !== sel.id || extend || adding) { dispatch(train, sel.id, extend || adding); return }
    }
    if (sel) { sound.select(); setTab('detalle') }
    setSelection(sel)
  }, [selection, session, dispatch, adding])

  const advance = useCallback(() => {
    if (session.resolving) { settle(); return }
    if (!session.planning || performance.now() < ready.current) return
    if (!session.advance()) { sound.refuse(); say('Hay una orden que no se puede aplicar. Revísala antes de avanzar.') }
  }, [session, say, settle])

  // Atajos. Nunca con repetición automática ni mientras se escribe.
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement
      if (document.querySelector('dialog[open]') || el.closest('input,textarea,select')) return
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z' && !e.shiftKey) { e.preventDefault(); if (session.undo()) sound.undo(); return }
      if (e.ctrlKey || e.metaKey || e.altKey) return
      // Sin preventDefault, el mismo Escape que abre el menú se lo cierra el navegador.
      if (e.key === 'Escape') { e.preventDefault(); if (adding) setAdding(false); else if (selection) setSelection(null); else onMenu(); return }
      if (e.repeat) return
      if (e.key.toLowerCase() === 'a') { e.preventDefault(); advance(); return }
      const n = Number(e.key)
      if (n >= 1 && n <= b.trains.length) { sound.select(); setSelection({ kind: 'tren', id: b.trains[n - 1]!.id }); setTab('detalle') }
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  }, [session, b, selection, adding, advance, onMenu])

  const picked = selection?.kind === 'tren' ? selection.id : null
  // Con muchos trenes la tira se desplaza: el elegido por teclado o en el plano tiene que quedar a la vista.
  useEffect(() => { if (picked) document.querySelector('.tren.elegido')?.scrollIntoView({ block: 'nearest', inline: 'nearest' }) }, [picked])
  const routes = useMemo(() => (planning ? overlays(b, s, session.queue, f, picked) : []), [planning, b, s, session, f, picked])
  const etas = useMemo(() => {
    const out: Record<Id, string> = {}
    if (!planning || !picked) return out
    const last = routes.find(r => r.train === picked)?.legs.length
    if (!last) return out
    const stops = f.steps.flatMap(x => x.moves.filter(m => m.train === picked && m.arrived).map(m => ({ to: m.to, turn: x.turn })))
    const end = stops.at(-1)
    if (end) out[end.to] = `T${end.turn} · ${clockAt(sc.clock, end.turn)}`
    return out
  }, [planning, picked, routes, f, sc])
  const risk = planning ? mainRisk(b, s, f) : null
  const saved = rescued(s), aboard = b.trains.reduce((n, d) => n + count(s.trains[d.id]!.onboard), 0)
  const used = fieldCount(session.queue), canEnd = planning && saved >= sc.objective
  const ending = session.queue.some(o => o.type === 'fin')

  return (
    <div className="mesa">
      <header className="banda">
        <button className="icono" onClick={onMenu} aria-label="Menú" title="Menú (Esc)"><Icon name="menu" size={20} /></button>
        <div className="reloj"><b>{clockAt(sc.clock, s.turn)}</b><span>{sc.name}{session.mode === 'practica' ? ' · Práctica' : ''}</span></div>
        <TurnTrack session={session} turn={s.turn} />
        <div className="meta" title={`${saved} a salvo, ${aboard} a bordo`}>
          <span><b className={cx('cifra', saved >= sc.objective && 'cumplido')}>{saved}</b> de {sc.objective} a salvo</span>
          <Meter value={saved} max={sc.objective} ghost={aboard} label={`${saved} de ${sc.objective} personas a salvo; ${aboard} a bordo`} />
        </div>
        <button className="icono" onClick={onToggleSound} aria-label={prefs.sound ? 'Silenciar' : 'Activar el sonido'} title={prefs.sound ? 'Silenciar' : 'Activar el sonido'}><Icon name={prefs.sound ? 'sonido' : 'silencio'} size={18} /></button>
      </header>

      <main className="plano">
        <CityMap board={b} state={s} forecast={planning ? f : null} playback={playback} selection={selection} dispatching={planning ? picked : null} routes={routes} etas={etas}
          highlight={guide.step?.point ?? null} onSelect={select} still={prefs.still} rain={prefs.rain}>
          <div className="avisos">
            {risk && <button className={cx('riesgo-principal', risk.sev)} onClick={() => { if (risk.focus) { setSelection(risk.focus); setTab('detalle') } }}><Icon name="aviso" size={15} />{risk.text}</button>}
            {planning && picked && !routes.some(r => r.train === picked) && !adding && s.trains[picked]!.place.kind === 'station' && <p className="indicacion"><Icon name="bandera" size={14} />Elige el destino de {b.train.get(picked)!.name}</p>}
            {adding && <p className="indicacion"><Icon name="mas" size={14} />Elige la siguiente parada</p>}
          </div>
          <Leyenda open={legend} onToggle={() => setLegend(!legend)} />
        </CityMap>
      </main>
      <div className="comunicados">
        <TutorialBox guide={guide} />
        {!guide.step && <RadioBox radio={radio} />}
      </div>

      <aside className="lateral" data-tab={tab}>
        <div className="fichas-tab" role="tablist" aria-label="Panel">
          {(['detalle', 'prevision', 'parte'] as Tab[]).map(k => (
            <button key={k} role="tab" id={`tab-${k}`} aria-selected={tab === k} aria-controls={`panel-${k}`} className={k} onClick={() => setTab(k)}>{k === 'detalle' ? 'Detalle' : k === 'prevision' ? 'Previsión' : 'Parte'}</button>
          ))}
          <button className="icono solo-movil" aria-expanded={legend} aria-label="Leyenda" title="Leyenda" onClick={() => setLegend(!legend)}><Icon name="ayuda" /></button>
        </div>
        <div className="panel detalle" id="panel-detalle" role="tabpanel" aria-labelledby="tab-detalle">
          <Inspector session={session} state={s} selection={selection} onSelect={x => { setSelection(x); if (x) setTab('detalle') }} onOrder={order} onDispatch={dispatch} adding={adding} onAdding={setAdding} />
        </div>
        <div className="panel prevision" id="panel-prevision" role="tabpanel" aria-labelledby="tab-prevision"><ForecastPanel session={session} onSelect={select} /></div>
        <div className="panel parte" id="panel-parte" role="tabpanel" aria-labelledby="tab-parte"><LogPanel session={session} upTo={s.turn} radio={radio.heard} onSelect={select} /></div>
      </aside>

      <footer className="consola">
        <div className="trenes" role="group" aria-label="Trenes">
          {b.trains.map((d, i) => {
            const t = s.trains[d.id]!, n = count(t.onboard), cap = CLASSES[d.cls].capacity, x = trainStatus(b, s, d.id)
            const q = session.queue.find((o): o is Extract<Order, { type: 'ruta' }> => o.type === 'ruta' && o.train === d.id)
            const legs = q ? q.legs : t.route, goal = legs.at(-1)?.to
            const eta = goal && planning ? f.steps.flatMap(y => y.moves.filter(m => m.train === d.id && m.arrived).map(m => ({ to: m.to, turn: y.turn }))).at(-1) : null
            return (
              <button key={d.id} className={cx('tren', picked === d.id && 'elegido', x.kind)} aria-pressed={picked === d.id} title={`Seleccionar ${d.name} (${i + 1})`}
                onClick={() => { sound.select(); setSelection(picked === d.id ? null : { kind: 'tren', id: d.id }); setTab('detalle') }}>
                <span className="tren-nombre"><Icon name={d.cls} size={20} />{d.name}<kbd>{i + 1}</kbd></span>
                <Meter value={n} max={cap} label={`${n} de ${cap} plazas`} /><span className="cifra">{n}/{cap}</span>
                <span className="tren-estado">{goal ? <><Icon name="flecha" size={12} />{stationName(b, goal)}{eta?.to === goal && <em>T{eta.turn}</em>}{x.kind === 'espera' && <em className="ambar">espera</em>}{x.kind === 'varado' && <em className="grave">{x.reason === 'agua' ? 'varado' : 'sin corriente'}</em>}</>
                  : t.place.kind === 'station' ? `${stationName(b, t.place.station)} · ${statusText(b, x)}` : statusText(b, x)}</span>
              </button>
            )
          })}
        </div>
        <div className="cola">
          <div className="cola-cabeza">
            {sc.interventions === 0 ? <span className="fichas-campo">Órdenes de este turno</span> : <span className="fichas-campo" title="Intervenciones de campo por turno: compuertas, bombas y cesiones. Mover trenes no gasta.">
              Intervenciones {Array.from({ length: sc.interventions }, (_, i) => <i key={i} className={cx(i < used && 'gastada')} />)}<span className="vh">{used} de {sc.interventions} usadas</span>
            </span>}
          </div>
          <ul>
            {session.queue.map(o => (
              <li key={orderKey(o)} className={cx(isField(o) && 'campo')}><span>{orderText(b, o)}</span><button className="icono" disabled={!planning} onClick={() => { session.remove(orderKey(o)); sound.undo() }} aria-label={`Quitar: ${orderText(b, o)}`}><Icon name="cerrar" size={12} /></button></li>
            ))}
            {!session.queue.length && <li className="vacia">{planning ? 'Sin órdenes nuevas este turno' : ' '}</li>}
          </ul>
        </div>
        <div className="mandos">
          {risk && <button className={cx('riesgo-movil', risk.sev)} onClick={() => { if (risk.focus) { setSelection(risk.focus); setTab('detalle') } }}>{risk.text}</button>}
          {canEnd && <Button kind="suave" icon="hecho" aria-pressed={ending} className={cx(ending && 'activo')} onClick={() => (ending ? session.remove('fin') : order({ type: 'fin' }))}>{ending ? 'Acaba este turno' : 'Cerrar servicio'}</Button>}
          <Button icon="deshacer" disabled={!session.canUndo} onClick={() => { if (session.undo()) sound.undo() }} title="Deshacer la última orden (Ctrl+Z)" aria-label="Deshacer la última orden"><span className="solo-ancho">Deshacer</span></Button>
          <button type="button" className={cx('avanzar', !planning && 'saltando')} onClick={advance} aria-disabled={(planning && resting) || undefined} disabled={s.phase === 'terminada' && !session.resolving} title={planning ? 'Avanzar turno (A)' : 'Saltar la animación (A)'}>
            <Icon name={planning ? 'avanzar' : 'saltar'} size={20} /><span>{planning ? 'Avanzar turno' : 'Saltar'}<small>{planning ? `${s.turn + 1} de ${sc.turns}` : 'animación'}</small></span>
          </button>
        </div>
      </footer>
      <div className="tostada" role="status" aria-live="polite">{(toast?.text ?? notice) && <p key={toast?.id}>{toast?.text ?? notice}</p>}</div>
    </div>
  )
}

/** Banda de turnos: dónde estamos, qué se ha anunciado y qué se corta según la previsión. */
function TurnTrack({ session, turn }: { session: Session; turn: number }) {
  const b = session.board, n = b.scenario.turns, f = session.forecast
  return (
    <ol className="turnos" aria-label={`Turno ${Math.min(turn + 1, n)} de ${n}`}>
      {Array.from({ length: n }, (_, i) => {
        const k = i + 1, known = f.known.filter(e => e.turn === k && k > turn), maybe = f.uncertain.filter(e => e.turn === k && k > turn)
        const cuts = Object.values(f.cutAt).filter(x => x === k).length
        const notes = [...known.map(e => scheduledText(b, e)), ...maybe.map(e => `Posible: ${scheduledText(b, e)}`), cuts && k > turn ? `Se corta${cuts > 1 ? 'n' : ''} ${cuts} vía${cuts > 1 ? 's' : ''}` : ''].filter(Boolean)
        return (
          <li key={k} className={cx(k <= turn && 'hecho', k === turn + 1 && 'actual', k > turn + f.horizon && 'lejano')} title={`Turno ${k} · ${clockAt(b.scenario.clock, k)}${notes.length ? `\n${notes.join('\n')}` : ''}`}>
            <span className="muesca">{k}</span>
            <span className="senales">{known.some(e => e.type === 'caudal' || e.type === 'oleada') && <Icon name="ola" size={12} />}{known.some(e => e.type === 'personas') && <Icon name="persona" size={11} />}{known.some(e => e.type === 'corte' || e.type === 'restablece') && <Icon name="rayo" size={11} />}{known.some(e => e.type === 'obstaculo') && <Icon name="aviso" size={11} />}{maybe.length > 0 && <em>?</em>}{cuts > 0 && k > turn && <i className="corte" />}</span>
          </li>
        )
      })}
    </ol>
  )
}

function EventLine({ e, text, onSelect, when }: { e: GameEvent; text: string; onSelect: (s: Selection | null) => void; when?: string }) {
  const focus = focusOf(e)
  const body = <>{when && <em>{when}</em>}{text}</>
  return <li className={e.sev}>{focus ? <button onClick={() => onSelect(focus)}>{body}</button> : <span>{body}</span>}</li>
}

function ForecastPanel({ session, onSelect }: { session: Session; onSelect: (s: Selection | null) => void }) {
  const b = session.board, f = session.forecast, s = session.state, clock = b.scenario.clock
  if (!session.planning) return <p className="consejo">Resolviendo el turno…</p>
  const steps = f.steps.slice(0, f.horizon)
  const later = f.known.filter(e => e.turn > s.turn + f.horizon)
  return (
    <div className="sucesos">
      <p className="aclaracion">Con las órdenes en cola y si nada más cambia.</p>
      {steps.map((x, i) => {
        const list = worthTelling(x.events)
        return (
          <section key={x.turn}>
            <h3>{i === 0 ? 'Este turno' : `Turno ${x.turn}`}<span>{clockAt(clock, x.turn)}</span></h3>
            <ul className="previstos">{list.map((e, k) => <EventLine key={k} e={e} text={eventText(b, e, true)} onSelect={onSelect} />)}{!list.length && <li className="nada">Sin novedades.</li>}</ul>
          </section>
        )
      })}
      {(later.length > 0 || f.uncertain.length > 0) && <section><h3>Anunciado</h3><ul className="previstos">
        {later.map(e => <li key={e.id} className="confirmado"><span><em>T{e.turn}</em>{scheduledText(b, e)}</span></li>)}
        {f.uncertain.map(e => <li key={e.id} className="incierto"><span><em>T{e.turn}</em>Sin confirmar ({e.chance}%): {scheduledText(b, e)}</span></li>)}</ul></section>}
      {s.turn + f.horizon < b.scenario.turns && <p className="aclaracion">Más allá del turno {s.turn + f.horizon} no hay datos del agua.</p>}
    </div>
  )
}

function LogPanel({ session, upTo, radio, onSelect }: { session: Session; upTo: number; radio: { turn: number; who: string; text: string }[]; onSelect: (s: Selection | null) => void }) {
  const b = session.board, clock = b.scenario.clock
  const byTurn = useMemo(() => {
    const m = new Map<number, GameEvent[]>()
    for (const e of session.state.log) m.set(e.turn, [...(m.get(e.turn) ?? []), e])
    return [...m].filter(([t]) => t <= upTo).reverse()
  }, [session, session.state, upTo])
  return (
    <div className="sucesos">
      <p className="aclaracion">Lo que ya ha ocurrido, lo más reciente primero.</p>
      {byTurn.map(([t, list]) => (
        <section key={t}>
          <h3>Turno {t}<span>{clockAt(clock, t)}</span></h3>
          <ul>{radio.filter(r => r.turn === t).map(r => <li key={r.text} className="radio"><span><em>{r.who}</em>{r.text}</span></li>)}
            {worthTelling(list, true).map((e, i) => <EventLine key={i} e={e} text={eventText(b, e)} onSelect={onSelect} />)}
            {list.some(e => e.type === 'agua-sube') && <li className="info agua"><span>Agua: {list.filter(e => e.type === 'agua-sube' || e.type === 'agua-baja').map(e => `${b.zone.get(e.zone!)?.name} ${e.n}`).join(', ')}.</span></li>}</ul>
        </section>
      ))}
      <section><h3>Al empezar<span>{clock}</span></h3><ul>{radio.filter(r => r.turn === 0).map(r => <li key={r.text} className="radio"><span><em>{r.who}</em>{r.text}</span></li>)}<li className="info"><span>{b.scenario.briefing}</span></li></ul></section>
    </div>
  )
}

function Leyenda({ open, onToggle }: { open: boolean; onToggle: () => void }) {
  return (
    <div className={cx('leyenda', open && 'abierta')}>
      <button className="boton suave" aria-expanded={open} aria-label="Leyenda" onClick={onToggle}><Icon name="ayuda" /><span className="solo-escritorio">Leyenda</span></button>
      {open && (
        <ul>
          <li><i className="l costa" />Línea de la marea ahora</li>
          <li><i className="l espera" />Hasta dónde llegará al acabar el turno</li>
          <li><i className="l via" />Vía segura. Cada muesca separa un turno de viaje</li>
          <li><i className="l riesgo" />En riesgo: se corta en {turns(2)} o menos</li>
          <li><i className="l corte" />Cortada por el agua</li>
          <li><i className="l puente" />Puente: cruza el mar. ×3 son los cruces que aguanta</li>
          <li><i className="l tunel" />Túnel</li>
          <li><i className="l ruta" />Ruta del tren elegido</li>
        </ul>
      )}
    </div>
  )
}
