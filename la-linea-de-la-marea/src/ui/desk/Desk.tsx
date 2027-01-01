import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import {
  CLASSES, count, fieldCount, isField, orderKey, rescued, routeOrigin, trainStatus,
  type GameEvent, type Id, type Order,
} from '../../engine/index.ts'
import type { Session } from '../../game/session.ts'
import { clockAt, eventText, failureText, issueText, orderText, scheduledText, stationName, statusText, turns } from '../../text/es.ts'
import { Button, cx, Meter } from '../common.tsx'
import { Icon } from '../icons.tsx'
import { CityMap, type Selection } from '../map/CityMap.tsx'
import { choices, keepModes, stopsBefore } from '../planning.ts'
import { usePlayback, type Turn } from '../playback.ts'
import { focusOf, mainRisk, missed, overlays, worthTelling } from '../reading.ts'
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

type Tab = 'detalle' | 'prevision' | 'ordenes' | 'parte'
const TABS: Record<Tab, string> = { detalle: 'Detalle', prevision: 'Previsión', ordenes: 'Órdenes', parte: 'Parte' }

/** Milisegundos tras un turno en los que avanzar no hace nada. Menos de lo que se tarda en decidir algo. */
const REST = 400
/** Pantallas donde el panel lateral solo enseña una pestaña a la vez. Igual que en styles.css. */
const SMALL = '(max-width: 900px), (max-height: 560px)'

export function Desk({ session, prefs, tutorial, onTutorialEnd, onMenu, onFinished, onToggleSound, notice }: DeskProps) {
  useSyncExternalStore(session.subscribe, session.getVersion)
  const b = session.board, sc = session.scenario
  const [selection, setSelection] = useState<Selection | null>(null)
  const [adding, setAdding] = useState(false)
  const [tab, setTab] = useState<Tab>('prevision')
  // En pantallas grandes la ficha está siempre a la vista y elegir algo no cierra el parte.
  const showSheet = useCallback(() => { if (matchMedia(SMALL).matches) setTab('detalle') }, [])
  const [legend, setLegend] = useState(false)
  const [toast, setToast] = useState<{ text: string; id: number } | null>(null)
  const say = useCallback((text: string) => setToast({ text, id: Date.now() }), [])
  useEffect(() => { if (!toast) return; const t = setTimeout(() => setToast(null), 6000); return () => clearTimeout(t) }, [toast])

  const turn = useMemo<Turn | null>(() => (session.resolving ? { previous: session.previous, result: session.resolving } : null), [session, session.resolving])
  // Un clic de más, o pulsar «Saltar» justo cuando la animación acaba, no puede gastar el turno siguiente: tras cada turno
  // el botón deja pasar un instante. El ref vale desde ya; el estado solo lo cuenta en la página.
  const ready = useRef(0), [resting, setResting] = useState(false)
  const settle = useCallback(() => { ready.current = performance.now() + REST; setResting(true); session.settle() }, [session])
  // El descanso cuenta desde que el resultado se ve, no desde que se calcula: dos fotogramas después ya está dibujado.
  useEffect(() => {
    if (!resting) return
    let timer = 0, frame = requestAnimationFrame(() => { frame = requestAnimationFrame(() => { ready.current = performance.now() + REST; timer = window.setTimeout(() => setResting(false), REST) }) })
    ready.current = Infinity
    return () => { cancelAnimationFrame(frame); clearTimeout(timer) }
  }, [resting, session.state])
  const playback = usePlayback(turn, session.state, { instant: prefs.instant, speed: 1, onDone: settle })
  const s = playback.shown, planning = session.planning, f = session.forecast
  const guide = useTutorial(session, tutorial, selection, onTutorialEnd)
  const radio = useRadio(session, !!guide.step)
  // Paradas pedidas por el jugador para cada tren: las alternativas de ruta tienen que respetarlas.
  const [asked, setAsked] = useState<Readonly<Record<Id, readonly Id[]>>>({})

  // Sonido de cada fase.
  useEffect(() => {
    if (!turn) return
    const ev = turn.result.events, has = (...k: GameEvent['type'][]) => ev.some(e => k.includes(e.type))
    if (playback.stage === 'ordenes' && has('compuerta-cerrada', 'compuerta-abierta')) sound.gate()
    if (playback.stage === 'marcha' && turn.result.moves.some(m => m.p1 > m.p0)) sound.rails()
    if (playback.stage === 'gente') { if (has('baja')) sound.safe(); else if (has('sube', 'transbordo')) sound.board() }
    if (playback.stage === 'agua') { sound.tide(); if (has('aislada', 'atrapado', 'parado', 'estacion-inundada')) sound.alarm() }
  }, [playback.stage, turn])

  useEffect(() => { if (session.state.phase === 'terminada' && !session.resolving) onFinished() }, [session, session.state, session.resolving, onFinished])
  useEffect(() => { setAdding(false) }, [selection, session.state.turn])
  // En el móvil la radio quita sitio a la ficha: al tocar algo se recoge. El mensaje sigue en el parte.
  useEffect(() => { if (selection && radio.current && matchMedia(SMALL).matches) radio.fold() }, [selection])
  // Una ficha nueva empieza por arriba: en el móvil, si no, se abre a media altura y tapa su propio aviso.
  const sheet = useRef<HTMLDivElement>(null), picks = `${selection?.kind}:${selection?.id}`
  useLayoutEffect(() => { if (sheet.current) sheet.current.scrollTop = 0 }, [picks])

  const order = useCallback((o: Order): boolean => {
    const issues = session.put(o)
    if (issues.length) { sound.refuse(); say(issueText(b, issues[0]!)); return false }
    sound.order()
    return true
  }, [session, b, say])

  const dispatch = useCallback((train: Id, station: Id, extend = false) => {
    if (!session.planning) return
    const t = session.state.trains[train]!, queued = session.queue.find((o): o is Extract<Order, { type: 'ruta' }> => o.type === 'ruta' && o.train === train)
    const before = extend ? queued?.legs ?? t.route : [], mode = queued?.here ?? t.mode
    const here = mode === 'deja' && !b.station.get(routeOrigin(t))?.transfer ? 'para' : mode
    const plan = choices(session, train, station, before.map(l => l.to), here)
    if (!plan.ok) { sound.refuse(); say(failureText(b, train, plan.failure)); return }
    if (order({ type: 'ruta', train, legs: keepModes(plan.options[0]!, before), here })) {
      const stops = before.length ? [...stopsBefore(session, before, asked[train]), before.at(-1)!.to] : []
      setAsked(a => ({ ...a, [train]: [...stops, station] }))
      setSelection({ kind: 'tren', id: train })
      showSheet()
      setAdding(false)
    }
  }, [session, b, order, say, asked])

  const select = useCallback((sel: Selection | null, extend = false) => {
    const train = selection?.kind === 'tren' ? selection.id : null
    if (sel?.kind === 'estacion' && train && session.planning) {
      const t = session.state.trains[train]!
      if (routeOrigin(t) !== sel.id || extend || adding) { dispatch(train, sel.id, extend || adding); return }
    }
    if (sel) { sound.select(); showSheet() }
    setSelection(sel)
  }, [selection, session, dispatch, adding])

  // Vale la hora de la pulsación: en un equipo lento, las que se quedaron en cola son de antes del resultado.
  const advance = useCallback((pressed: number) => {
    if (session.resolving) { settle(); return }
    if (!session.planning || pressed < ready.current) return
    if (!session.advance()) { sound.refuse(); say('Hay una orden que no se puede aplicar. Revísala antes de avanzar.') }
  }, [session, say, settle])

  // Atajos. Nunca con repetición automática ni mientras se escribe.
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement
      // En una opción marcada no se escribe: los atajos siguen valiendo. Las letras de una lista son suyas.
      if (document.querySelector('dialog[open]') || el.closest('textarea,input:not([type=radio],[type=checkbox],[type=range])')) return
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z' && !e.shiftKey) { e.preventDefault(); if (session.undo()) sound.undo(); return }
      if (e.ctrlKey || e.metaKey || e.altKey || (e.key !== 'Escape' && el.closest('select'))) return
      // Sin preventDefault, el mismo Escape que abre el menú se lo cierra el navegador.
      if (e.key === 'Escape') { e.preventDefault(); if (adding) setAdding(false); else if (selection) setSelection(null); else onMenu(); return }
      if (e.repeat) return
      if (e.key.toLowerCase() === 'a') { e.preventDefault(); advance(e.timeStamp); return }
      const n = Number(e.key)
      if (n >= 1 && n <= b.trains.length) { sound.select(); setSelection({ kind: 'tren', id: b.trains[n - 1]!.id }); showSheet() }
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
  // Para quien no ve el plano: qué ha pasado al acabar el turno y qué es lo más urgente. Solo cambia con el turno.
  const gates = useMemo(() => new Set(session.queue.flatMap(o => (o.type === 'compuerta' ? [o.gate] : []))), [session, session.version])
  const [told, setTold] = useState('')
  useEffect(() => {
    if (!planning || !session.history.length) return
    const events = worthTelling(session.state.log.filter(e => e.turn === session.state.turn), true).map(e => eventText(b, e))
    setTold([`Turno ${session.state.turn} resuelto, ${clockAt(sc.clock, session.state.turn)}. ${saved} de ${sc.objective} a salvo.`, ...events, risk ? `Atención: ${risk.text}` : ''].filter(Boolean).join(' '))
  }, [planning, session.state])
  // Lo que se pulsa puede desaparecer al pulsarlo: si el teclado se queda sin sitio, sigue en la ficha.
  useEffect(() => {
    if (selection && document.activeElement === document.body) sheet.current?.querySelector<HTMLElement>('h2')?.focus({ preventScroll: true })
  }, [picks, session.version])
  const root = useRef<HTMLDivElement>(null)
  useEffect(() => { root.current?.focus({ preventScroll: true }) }, [])

  const cola = (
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
  )

  return (
    <div className="mesa" ref={root} tabIndex={-1} aria-label={`${sc.name}, mesa de control`} role="group">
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
          highlight={guide.step?.point ?? null} pending={gates} onSelect={select} still={prefs.still} rain={prefs.rain}>
          <div className="avisos">
            {risk && <button className={cx('riesgo-principal', risk.sev)} onClick={() => { if (risk.focus) { setSelection(risk.focus); showSheet() } }}><Icon name="aviso" size={15} />{risk.text}</button>}
            {planning && picked && !routes.some(r => r.train === picked) && !adding && s.trains[picked]!.place.kind === 'station' && <p className="indicacion"><Icon name="bandera" size={14} />Elige el destino de {b.train.get(picked)!.name}</p>}
            {adding && <p className="indicacion"><Icon name="mas" size={14} />Elige la siguiente parada</p>}
          </div>
          <Leyenda open={legend} power={b.sectors.length > 1} onToggle={() => setLegend(!legend)} />
        </CityMap>
      </main>
      <div className="comunicados">
        <TutorialBox guide={guide} />
        {!guide.step && <RadioBox radio={radio} />}
        <p className="vh" role="status">{told}</p>
      </div>

      <aside className="lateral" data-tab={tab}>
        <div className="fichas-tab" role="tablist" aria-label="Panel">
          {(Object.keys(TABS) as Tab[]).map(k => (
            <button key={k} role="tab" id={`tab-${k}`} aria-selected={tab === k} aria-controls={`panel-${k}`} className={k} onClick={() => setTab(k)}>{TABS[k]}{k === 'ordenes' && session.queue.length > 0 && <i className={cx('cuenta', used > 0 && 'campo')}>{session.queue.length}</i>}</button>
          ))}
          <button className="icono solo-movil" aria-expanded={legend} aria-label="Leyenda" title="Leyenda" onClick={() => setLegend(!legend)}><Icon name="ayuda" /></button>
        </div>
        <div className="panel detalle" id="panel-detalle" role="tabpanel" aria-labelledby="tab-detalle" ref={sheet}>
          <Inspector session={session} state={s} selection={selection} onSelect={x => { setSelection(x); if (x) showSheet() }} onOrder={order} onDispatch={dispatch} adding={adding} onAdding={setAdding} asked={asked} />
        </div>
        <div className="panel prevision" id="panel-prevision" role="tabpanel" aria-labelledby="tab-prevision"><ForecastPanel session={session} onSelect={select} /></div>
        <div className="panel ordenes" id="panel-ordenes" role="tabpanel" aria-labelledby="tab-ordenes">{cola}</div>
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
                onClick={() => { sound.select(); setSelection(picked === d.id ? null : { kind: 'tren', id: d.id }); showSheet() }}>
                <span className="tren-nombre"><Icon name={d.cls} size={20} />{d.name}<kbd>{i + 1}</kbd></span>
                <Meter value={n} max={cap} label={`${n} de ${cap} plazas`} /><span className="cifra">{n}/{cap}</span>
                <span className="tren-estado">{goal ? <><Icon name="flecha" size={12} />{stationName(b, goal)}{eta?.to === goal && <em>T{eta.turn}</em>}{x.kind === 'espera' && <em className="ambar">espera</em>}{x.kind === 'varado' && <em className="grave">{x.reason === 'agua' ? 'varado' : 'sin corriente'}</em>}</>
                  : t.place.kind === 'station' ? `${stationName(b, t.place.station)} · ${statusText(b, x)}` : statusText(b, x)}</span>
              </button>
            )
          })}
        </div>
        {cola}
        <div className="mandos">
          {risk && <button className={cx('riesgo-movil', risk.sev)} onClick={() => { if (risk.focus) { setSelection(risk.focus); showSheet() } }}>{risk.text}</button>}
          {canEnd && <Button kind="suave" icon="hecho" aria-pressed={ending} className={cx(ending && 'activo')} onClick={() => (ending ? session.remove('fin') : order({ type: 'fin' }))}>{ending ? 'Acaba este turno' : 'Cerrar servicio'}</Button>}
          <Button icon="deshacer" disabled={!session.canUndo} onClick={() => { if (session.undo()) sound.undo() }} title="Deshacer la última orden (Ctrl+Z)" aria-label="Deshacer la última orden"><span className="solo-ancho">Deshacer</span></Button>
          <button type="button" className={cx('avanzar', !planning && 'saltando')} onClick={e => advance(e.nativeEvent.timeStamp)} onKeyDown={e => { if (e.repeat) e.preventDefault() }} aria-disabled={(planning && resting) || undefined} disabled={s.phase === 'terminada' && !session.resolving} title={planning ? 'Avanzar turno (A)' : 'Saltar la animación (A)'}>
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
        const list = worthTelling(x.events), left = missed(b, f, i)
        return (
          <section key={x.turn}>
            <h3>{i === 0 ? 'Este turno' : `Turno ${x.turn}`}<span>{clockAt(clock, x.turn)}</span></h3>
            <ul className="previstos">{list.map((e, k) => <EventLine key={k} e={e} text={eventText(b, e, true)} onSelect={onSelect} />)}
              {left.map(m => <li key={`${m.train}${m.station}`} className={m.sev}><button onClick={() => onSelect({ kind: 'estacion', id: m.station })}>{m.text}</button></li>)}
              {!list.length && !left.length && <li className="nada">Sin novedades.</li>}</ul>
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

function Leyenda({ open, power, onToggle }: { open: boolean; power: boolean; onToggle: () => void }) {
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
          {power && <li><i className="l apagada" />Sin corriente: ningún tren entra ni sigue</li>}
          <li><i className="l ruta" />Ruta del tren elegido</li>
        </ul>
      )}
    </div>
  )
}
