import { useMemo } from 'react'
import {
  announced, canOpenDoors, CLASSES, classAllowed, comparePriority, count, countKind, lastWayBack, linkOpen, orderKey, otherEnd, pumpRunning, routeOrigin, sectorAlive,
  sectorPowered, secondaryStatus, sourceInflow, stationFlooded, substationFlooded, trackBlock, trainsOn, trainStatus, travelTime, tripTrouble,
  type Board, type GameEvent, type GameState, type Id, type Leg, type Order, type StopMode, type TrainState,
} from '../../engine/index.ts'
import type { Session } from '../../game/session.ts'
import { clockAt, eventText, failureText, HOLD, issueText, MODE, people, progressText, sectorName, stationName, statusText, trackName, TRACK_KIND, trainName, troubleText, turns, zoneName } from '../../text/es.ts'
import { Button, cx, Meter } from '../common.tsx'
import { Icon } from '../icons.tsx'
import type { Selection } from '../map/CityMap.tsx'
import { choices, headOf, keepModes, routeKey, stopsBefore, type Choice } from '../planning.ts'
import { gateEffects, legConditions, missed } from '../reading.ts'

export interface InspectorProps {
  session: Session
  state: GameState
  selection: Selection | null
  onSelect: (s: Selection | null) => void
  /** Intenta poner una orden; el escritorio se ocupa de avisar si no vale. */
  onOrder: (o: Order) => boolean
  onDispatch: (train: Id, station: Id, extend?: boolean) => void
  adding: boolean
  onAdding: (on: boolean) => void
  /** Paradas que ha pedido el jugador para cada tren, en orden. */
  asked: Readonly<Record<Id, readonly Id[]>>
}

export function Inspector(p: InspectorProps) {
  const { selection: sel } = p
  if (!sel) return <Mission {...p} />
  switch (sel.kind) {
    case 'tren': return <TrainPanel key={sel.id} {...p} id={sel.id} />
    case 'estacion': return <StationPanel key={sel.id} {...p} id={sel.id} />
    case 'tramo': return <TrackPanel key={sel.id} {...p} id={sel.id} />
    case 'compuerta': return <GatePanel key={sel.id} {...p} id={sel.id} />
    case 'zona': return <ZonePanel key={sel.id} {...p} id={sel.id} />
  }
}

function Head({ icon, title, note, onClose }: { icon: string; title: string; note: string; onClose: () => void }) {
  return <header className="ficha-cabeza"><Icon name={icon} size={20} /><div><h2 tabIndex={-1}>{title}</h2><p>{note}</p></div><button className="icono" onClick={onClose} aria-label="Cerrar la ficha" title="Cerrar (Esc)"><Icon name="cerrar" /></button></header>
}

/** Nivel del agua frente a la cota, en casillas. */
export function Gauge({ level, cota, next }: { level: number; cota: number; next?: number }) {
  const top = Math.min(14, Math.max(cota, 4)), shown = Math.min(level, top), then = Math.min(next ?? level, top)
  return (
    <span className="cota" role="img" aria-label={`Agua a nivel ${level}; se corta a nivel ${cota}${next !== undefined && next !== level ? `; próximo turno, nivel ${next}` : ''}`}>
      {Array.from({ length: top }, (_, i) => <i key={i} className={cx(i < shown ? 'agua' : i < then ? 'viene' : '', i === cota - 1 && 'tope')} />)}
      <em>{level}/{cota}</em>
    </span>
  )
}

const queuedRoute = (s: Session, train: Id) => s.queue.find((o): o is Extract<Order, { type: 'ruta' }> => o.type === 'ruta' && o.train === train)

function TrainPanel({ session, state: s, id, onSelect, onOrder, onDispatch, adding, onAdding, asked }: InspectorProps & { id: Id }) {
  const b = session.board, def = b.train.get(id)!, t = s.trains[id]!, spec = CLASSES[def.cls]
  const order = queuedRoute(session, id), planning = session.planning
  const legs = order ? order.legs : t.route, here = order ? order.here : t.mode
  const origin = routeOrigin(t), n = count(t.onboard), first = countKind(t.onboard, 'prioritario')
  const f = session.forecast, dest = legs.at(-1)?.to, key = routeKey(legs)
  // Las alternativas cambian solo el último trecho: lo que ya se ha pedido antes se respeta.
  const head = headOf(legs, stopsBefore(session, legs, asked[id]))
  const options = useMemo(() => {
    if (!planning || !dest) return []
    const r = choices(session, id, dest, head, here)
    return r.ok ? r.options : []
  }, [planning, session, session.version, id])
  const stops = f.steps.flatMap(x => x.moves.filter(m => m.train === id && m.arrived).map(m => ({ station: m.to, turn: x.turn })))
  const offset = t.place.kind === 'track' ? 1 : 0
  const setLegs = (next: Leg[]) => onOrder({ type: 'ruta', train: id, legs: next, here })
  const setHere = (mode: StopMode) => onOrder({ type: 'ruta', train: id, legs, here: mode })
  /** Primera espera en cada tramo, según la previsión: el turno de llegada solo no explica por qué tarda. */
  const waits = new Map<number, GameEvent>()
  if (planning) for (const e of f.steps.slice(0, f.horizon).flatMap(x => x.events)) if (e.type === 'espera' && e.train === id) {
    const leg = stops.filter(x => x.turn < e.turn).length - offset
    if (!waits.has(leg)) waits.set(leg, e)
  }
  const stuck = f.steps.slice(0, f.horizon + 1).flatMap(x => x.events).find(e => e.type === 'parado' && e.train === id)
  const trouble = planning && legs.length > 0 && !stuck ? tripTrouble(f, id) : null, fails = Math.max(0, trouble?.leg ?? 0)
  // Llegar a tiempo no basta: hay que poder volver con la gente.
  const end = stops.at(-1), goes = planning && !!dest && end?.station === dest && !stuck && !trouble && !b.station.get(dest)!.refuge && n + count(s.waiting[dest] ?? []) > 0
  const back = useMemo(() => (goes ? lastWayBack(b, f, def.cls, dest, end!.turn) : undefined), [f, goes, dest])
  const leaving = planning && t.place.kind === 'station' && legs.length > 0 && !!f.steps[0]?.moves.some(m => m.train === id && m.p0 === 0 && m.p1 > 0)
  const behind = leaving ? missed(b, f, 0).find(x => x.train === id && x.station === origin) : undefined

  return (
    <section className="ficha">
      <Head icon={def.cls} title={def.name} note={`${spec.label} · ${spec.capacity} plazas`} onClose={() => onSelect(null)} />
      <div className="linea"><Meter value={n} max={spec.capacity} label={`${n} de ${spec.capacity} plazas`} /><b className="cifra">{n}/{spec.capacity}</b></div>
      {first > 0 && <p className="menor"><Icon name="prioritario" size={11} /> {first} del grupo prioritario</p>}
      <p className={cx('estado-tren', trainStatus(b, s, id).kind)}>
        {t.place.kind === 'station' ? `En ${stationName(b, origin)}` : `Entre ${stationName(b, t.place.from)} y ${stationName(b, t.place.to)}, ${t.place.progress} de ${turns(t.place.total)}`}{!(order && t.place.kind === 'station' && trainStatus(b, s, id).kind === 'libre') && ` · ${statusText(b, trainStatus(b, s, id))}`}
      </p>

      {behind && <div className="alerta ambar"><Icon name="persona" size={14} /><div>Sale ya y deja a {people(behind.n)} en {stationName(b, origin)}. Para recoger hay que pasar un turno en el andén.
        <Button onClick={() => { if (onOrder({ type: 'ruta', train: id, legs: [], here: 'para' })) onAdding(false) }}>Quedarse este turno y recoger</Button></div></div>}
      {planning && !leaving && (
        <label className="campo"><span>{t.place.kind === 'station' ? `Mientras está en ${stationName(b, origin)}` : `Al llegar a ${stationName(b, origin)}`}</span>
          <ModeSelect b={b} s={s} t={t} station={origin} value={here} onChange={setHere} /></label>
      )}

      {legs.length > 0 ? (
        <>
          <h3>Ruta{order ? '' : ' en curso'}</h3>
          <ol className="tramos">
            {legs.map((l, i) => {
              const stop = stops[i + offset], bad = !stop || stop.station !== l.to
              return (
                <li key={`${l.track}${i}`} className={cx(bad && 'dudoso')}>
                  <span className="turno">{bad ? '—' : `T${stop.turn}`}<small>{bad ? 'no llega' : clockAt(b.scenario.clock, stop.turn)}</small></span>
                  <button className="enlace" onClick={() => onSelect({ kind: 'estacion', id: l.to })}>{stationName(b, l.to)}</button>
                  <ModeSelect b={b} s={s} t={t} station={l.to} value={l.mode} disabled={!planning} onChange={m => setLegs(legs.map((x, k) => (k === i ? { ...x, mode: m } : x)))} />
                  {planning && i > 0 ? <button className="icono" onClick={() => setLegs(legs.slice(0, i))} aria-label={`Quitar ${stationName(b, l.to)} y lo que sigue`} title="Quitar de aquí en adelante"><Icon name="cerrar" size={12} /></button> : <span />}
                  {waits.has(i) && !(trouble && i === fails) && <small className="condicion info">{eventText(b, waits.get(i)!, true)}</small>}
                  {trouble && i === fails && <small className="condicion grave">{troubleText(b, trouble, i ? legs[i - 1]!.to : origin, s.turn + f.horizon)}</small>}
                  {legConditions(b, s, f, l.track, l.to, bad ? null : stop.turn).map(c => <small key={c.text} className={`condicion ${c.sev}`}>{c.text}</small>)}
                </li>
              )
            })}
          </ol>
          {stuck && <p className="alerta grave"><Icon name="aviso" size={14} />Con esta ruta se queda {stuck.reason === 'agua' ? 'varado en el agua' : 'parado sin corriente'} entre {trackName(b, stuck.track).replace('–', ' y ')} en el turno {stuck.turn}.</p>}
          {back === null ? <p className="alerta ambar"><Icon name="aviso" size={14} />Al ritmo de ahora, desde {stationName(b, dest)} ya no dará tiempo a volver a un refugio.</p>
            : back !== undefined && back <= end!.turn + 2 && <p className="menor vuelta"><Icon name="reloj" size={12} />Para volver a un refugio tiene que salir de {stationName(b, dest)} como muy tarde en el turno {back}.</p>}
          {planning && options.length > 1 && (
            <fieldset className="opciones"><legend>Otras formas de llegar</legend>
              {options.map(o => <RouteChoice key={o.key} b={b} option={o} skip={head.length} chosen={o.key === key} name={`ruta-${id}`} onPick={() => setLegs(keepModes(o, legs))} />)}
            </fieldset>
          )}
          {planning && (
            <div className="fila">
              <Button icon="mas" aria-pressed={adding} className={cx(adding && 'activo')} onClick={() => onAdding(!adding)}>{adding ? 'Elige la siguiente estación' : 'Añadir parada'}</Button>
              <Button icon="cerrar" kind="suave" onClick={() => onOrder({ type: 'ruta', train: id, legs: [], here: 'para' })}>{order && !t.route.length ? 'Quitar ruta' : t.place.kind === 'station' ? 'Quedarse aquí' : 'Detener en la próxima'}</Button>
            </div>
          )}
        </>
      ) : planning && <p className="consejo">{order && t.place.kind === 'station' ? 'Este turno se queda aquí. Si le das un destino, saldrá ya.' : 'Elige un destino en el plano o en esta lista.'}</p>}

      {planning && (legs.length === 0 || adding) && <Destinations {...{ b, s, id, session, here, via: adding ? legs.map(l => l.to) : [], from: adding ? dest ?? origin : origin, onPick: st => onDispatch(id, st, adding) }} />}
    </section>
  )
}

/** Una forma de llegar. `skip` son los tramos comunes a todas, que no hace falta repetir. */
function RouteChoice({ b, option: o, skip, chosen, name, onPick }: { b: Board; option: Choice; skip: number; chosen: boolean; name: string; onPick: () => void }) {
  const wait = o.legs.reduce((n, l) => n + l.wait, 0), through = o.legs.slice(skip, -1).map(l => stationName(b, l.to))
  return (
    <label className={cx('opcion', chosen && 'elegida')}>
      <input type="radio" name={name} checked={chosen} onChange={onPick} />
      <span><b>{turns(o.turns)}</b> por {through.join(', ') || 'vía directa'}
        <small className={cx(!o.fine && 'grave')}>{o.note ? <><Icon name="aviso" size={11} /> {o.note}</> : `${wait ? `Espera ${turns(wait)} a tener paso. ` : ''}Llega en T${o.arrive} · ${clockAt(b.scenario.clock, o.arrive)}`}</small></span>
    </label>
  )
}

/** Lo que tarda un destino y, si no va a salir bien, por qué: nunca solo con el color. */
function Eta({ o, late }: { o: Choice; late: boolean }) {
  return <b className={cx(!o.fine && 'grave')}>{!o.fine && <Icon name="aviso" size={12} />}{late ? `T${o.arrive}` : turns(o.turns)}</b>
}

function Destinations({ b, s, id, session, here, via, from, onPick }: { b: Board; s: GameState; id: Id; session: Session; here: StopMode; via: readonly Id[]; from: Id; onPick: (station: Id) => void }) {
  const rows = useMemo(() => b.stations.filter(st => st.id !== from).map(st => ({ st, plan: choices(session, id, st.id, via, here) }))
    .sort((p, q) => (p.plan.ok ? p.plan.options[0]!.turns : 99) - (q.plan.ok ? q.plan.options[0]!.turns : 99)), [b, session, session.version, id, from])
  return (
    <ul className="destinos" aria-label={via.length ? 'Siguiente parada, con el turno de llegada' : 'Destinos'}>
      {rows.map(({ st, plan }) => {
        const o = plan.ok ? plan.options[0]! : null, n = count(s.waiting[st.id] ?? [])
        const doors = canOpenDoors(st, b.train.get(id)!.cls)
        return (
          <li key={st.id}>
            <button disabled={!o} onClick={() => onPick(st.id)} title={plan.ok ? undefined : failureText(b, id, plan.failure)}>
              <span>{st.name}<small>{!plan.ok ? failureText(b, id, plan.failure) : st.refuge ? `Refugio, ${st.refuge.capacity - count(s.sheltered[st.id]!)} plazas libres` : n ? `Esperan ${n}` : 'Nadie esperando'}{!doors ? ' · andén corto' : stationFlooded(b, s, st.id) && ' · andén inundado'}</small>
                {o?.note ? <small className="grave">{o.note}</small> : o?.oneWay && <small className="ambar">Al ritmo de ahora, sin tiempo para volver a un refugio</small>}</span>
              {o && <Eta o={o} late={via.length > 0} />}
            </button>
          </li>
        )
      })}
    </ul>
  )
}

function ModeSelect({ b, s, t, station, value, onChange, disabled }: { b: Board; s: GameState; t: TrainState; station: Id; value: StopMode; onChange: (m: StopMode) => void; disabled?: boolean }) {
  const st = b.station.get(station)!
  const priority = countKind(t.onboard, 'prioritario') > 0 || countKind(s.waiting[station] ?? [], 'prioritario') > 0 || b.stations.some(x => x.waiting.some(g => g.kind === 'prioritario'))
  const modes: StopMode[] = ['para', 'pasa', ...(priority ? ['prioritario' as const] : []), ...(st.transfer ? ['deja' as const] : [])]
  if (!canOpenDoors(st, b.train.get(t.id)!.cls)) return <span className="menor">Andén corto: no abre</span>
  return (
    <select value={value} disabled={disabled} aria-label={`Qué hace en ${st.name}`} title={MODE[value].help} onChange={e => onChange(e.target.value as StopMode)}>
      {modes.map(m => <option key={m} value={m}>{st.refuge ? MODE[m].refuge : MODE[m].label}</option>)}
    </select>
  )
}

function StationPanel({ session, state: s, id, onSelect, onDispatch }: InspectorProps & { id: Id }) {
  const b = session.board, st = b.station.get(id)!, waiting = s.waiting[id] ?? [], n = count(waiting), first = countKind(waiting, 'prioritario')
  const f = session.forecast, flood = f.floodAt[id], level = s.levels[st.zone] ?? 0, inside = count(s.sheltered[id] ?? [])
  const coming = announced(b, s).filter(e => e.type === 'personas' && e.station === id)
  const here = b.trains.filter(d => { const p = s.trains[d.id]!.place; return p.kind === 'station' && p.station === id })
  const rows = useMemo(() => !session.planning ? [] : b.trains.map(d => ({ d, at: routeOrigin(session.state.trains[d.id]!) === id, plan: choices(session, d.id, id) })),
    [b, session, session.version, session.planning, id])
  return (
    <section className="ficha">
      <Head icon={st.refuge ? 'refugio' : 'persona'} title={st.name} note={[st.refuge ? 'Refugio' : 'Estación', zoneName(b, st.zone), st.long ? 'andén largo' : 'andén corto', st.transfer && 'transbordo'].filter(Boolean).join(' · ')} onClose={() => onSelect(null)} />
      {st.refuge
        ? <div className="linea"><Meter value={inside} max={st.refuge.capacity} label={`${inside} de ${st.refuge.capacity} plazas ocupadas`} /><b className="cifra">{inside}/{st.refuge.capacity}</b></div>
        : <p className="grande">{n ? <><b>{n}</b> esperando{first > 0 && <>, <Icon name="prioritario" size={12} /> {first} con prioridad</>}</> : 'Nadie esperando'}</p>}
      {n > st.platform && !st.refuge && <p className="menor">Andén desbordado: caben {st.platform}.</p>}
      {s.isolated.includes(id) && <p className="alerta grave"><Icon name="candado" size={14} />Aislada: ningún tren puede llegar aquí y volver a un refugio.</p>}
      {coming.map(e => <p key={e.id} className="menor ambar">Llegarán {e.type === 'personas' ? e.n : 0} más al acabar el turno {e.turn}.</p>)}
      <div className="campo"><span>Agua</span><Gauge level={level} cota={st.cota} next={f.steps[0]?.state.levels[st.zone]} /></div>
      {flood !== undefined && level < st.cota && <p className="menor ambar">Se inunda al acabar el turno {flood}.</p>}
      {st.berths < b.trains.length && <p className="menor">{st.berths === 1 ? 'Solo cabe un tren a la vez.' : `Caben ${st.berths} trenes a la vez.`}{here.length ? ` Ahora: ${here.map(d => d.name).join(', ')}.` : ''}</p>}
      {rows.length > 0 && <>
        <h3>Enviar un tren</h3>
        <ul className="destinos">
          {rows.map(({ d, at, plan }) => {
            const o = plan.ok ? plan.options[0]! : null, room = CLASSES[d.cls].capacity - count(s.trains[d.id]!.onboard)
            return <li key={d.id}><button disabled={at || !o} onClick={() => onDispatch(d.id, id)}>
              <span>{d.name}<small>{at ? 'Ya está aquí o llegando' : !plan.ok ? failureText(b, d.id, plan.failure) : st.refuge ? `Lleva ${count(s.trains[d.id]!.onboard)}` : `${room} plazas libres`}{!canOpenDoors(st, d.cls) && ' · andén corto'}</small>{o?.note && !at && <small className="grave">{o.note}</small>}</span>
              {o && !at && <Eta o={o} late={false} />}</button></li>
          })}
        </ul></>}
      <h3>Vías</h3>
      <ul className="destinos vias">{(b.at.get(id) ?? []).map(t => <li key={t.id}><button onClick={() => onSelect({ kind: 'tramo', id: t.id })}><span>{stationName(b, otherEnd(t, id))}<small>{TRACK_KIND[t.kind]}{t.double ? ' doble' : ''}</small></span><b>{turns(t.time)}</b></button></li>)}</ul>
    </section>
  )
}

function TrackPanel({ session, state: s, id, onSelect, onOrder }: InspectorProps & { id: Id }) {
  const b = session.board, t = b.track.get(id)!, f = session.forecast, cut = f.cutAt[id], level = s.levels[t.zone] ?? 0
  const block = trackBlock(b, s, id), inside = trainsOn(s, id), st = s.tracks[id]!
  const wanting = b.trains.map(d => s.trains[d.id]!).filter(x => x.place.kind === 'station' && x.route[0]?.track === id).sort((p, q) => comparePriority(b, p, q))
  const queue = wanting.length > 1 || (inside.length > 0 && wanting.length > 0)
  return (
    <section className="ficha">
      <Head icon="flecha" title={trackName(b, id)} note={`${TRACK_KIND[t.kind]} ${t.double ? 'doble, un tren por sentido' : 'sencilla, un solo tren'} · ${zoneName(b, t.zone)}`} onClose={() => onSelect(null)} />
      {block && <p className="alerta grave"><Icon name="aviso" size={14} />Cerrada al paso: {HOLD[block]}.</p>}
      <div className="campo"><span>Agua</span><Gauge level={level} cota={t.cota} next={f.steps[0]?.state.levels[t.zone]} /></div>
      {cut !== undefined && level < t.cota && <p className="menor ambar">Faltan {turns(cut - s.turn)} para que se corte.</p>}
      <table className="tabla"><thead><tr><th>Tren</th><th>Tarda</th></tr></thead><tbody>
        {b.trains.map(d => <tr key={d.id}><td>{d.name}</td><td>{classAllowed(t, d.cls) ? turns(travelTime(t, d.cls)) : 'no puede pasar'}</td></tr>)}</tbody></table>
      {st.crossings !== null && <p className="menor">{st.crossings > 0 ? `Aguanta ${st.crossings === 1 ? 'un cruce más' : `${st.crossings} cruces más`}.` : 'Ya no aguanta más cruces.'}</p>}
      {b.sectors.length > 1 && <p className="menor"><Icon name="rayo" size={12} /> {sectorName(b, t.sector)}: {sectorPowered(b, s, t.sector) ? 'con corriente' : 'sin corriente'}</p>}
      {inside.length > 0 && <p className="menor">Dentro: {inside.map(x => trainName(b, x.id)).join(', ')}.</p>}
      {queue && <p className="menor">Orden de paso: {[...inside.map(x => `${trainName(b, x.id)} (ya está en la vía)`), ...wanting.map(x => `${trainName(b, x.id)} (${x.since !== null ? `espera desde el turno ${x.since}` : `prioridad ${b.train.get(x.id)!.priority}`})`)].join(', ')}.</p>}
      {(b.gatesOfTrack.get(id) ?? []).map(g => <Button key={g.id} icon="compuerta" onClick={() => onSelect({ kind: 'compuerta', id: g.id })}>Ver {g.name}</Button>)}
      {b.feeders.filter(x => x.to === t.sector || x.from === t.sector).map(x => <FeederRow key={x.id} {...{ session, state: s, onOrder, id: x.id }} />)}
    </section>
  )
}

/** Botón de una orden de campo, con su motivo si no se puede dar. */
function FieldButton({ session, order, label, onOrder }: { session: Session; order: Order; label: string; onOrder: (o: Order) => boolean }) {
  const queued = session.queue.some(o => orderKey(o) === orderKey(order))
  const why = queued || !session.planning ? null : session.check(order)[0]
  return <>
    <Button icon={queued ? 'hecho' : undefined} className={cx(queued && 'activo')} disabled={!session.planning || !!why} aria-pressed={queued}
      onClick={() => { if (queued) session.remove(orderKey(order)); else onOrder(order) }}>{queued ? 'En cola: quitar' : label}</Button>
    {why && <small className="motivo">{issueText(session.board, why)}</small>}
  </>
}

function GatePanel({ session, state: s, id, onSelect, onOrder }: InspectorProps & { id: Id }) {
  const b = session.board, g = b.gate.get(id)!, st = s.gates[id]!, span = b.scenario.horizon + 3
  const link = b.links.find(l => l.id === g.link)
  const movable = st === 'abierta' || (st === 'cerrada' && g.reversible)
  const fx = useMemo(() => (movable && session.planning ? gateEffects(b, session.state, session.queue, id, span) : null), [b, session, session.version, movable, id, span, session.planning])
  const say = (n: number | null) => (n === null ? 'aguanta' : n === 0 ? 'ya inundado' : `T${n}`)
  const does = [g.track && `corta la vía ${trackName(b, g.track)}`, link && `frena el agua entre ${zoneName(b, link.a)} y ${zoneName(b, link.b)}`].filter(Boolean).join(' y ')
  const names = [...(fx?.stranded.stations ?? []).map(x => stationName(b, x)), ...(fx?.stranded.trains ?? []).map(x => trainName(b, x))]
  return (
    <section className="ficha">
      <Head icon="compuerta" title={g.name} note={`${st === 'abierta' ? 'Abierta' : st === 'cerrada' ? 'Cerrada' : 'Cerrándose'}${g.reversible ? ' · sube y baja' : ' · el cierre es definitivo'}`} onClose={() => onSelect(null)} />
      <p>Cerrada, {does}.{link && ` Abierta, pasan hasta ${link.rate} ${link.rate === 1 ? 'nivel' : 'niveles'} por turno.`}</p>
      {g.delay === 1 && <p className="menor">Tarda un turno: este turno ya no deja entrar trenes y el agua se corta al siguiente.</p>}
      {names.length > 0 && <p className="alerta grave"><Icon name="candado" size={14} />Si {st === 'abierta' ? 'cierras' : 'abres'} ahora, {names.join(' y ')} {names.length === 1 ? 'se queda' : 'se quedan'} sin salida con {people(fx!.stranded.people)}.</p>}
      {st === 'abierta' && <FieldButton session={session} order={{ type: 'compuerta', gate: id, action: 'cerrar' }} label="Cerrar la compuerta" onOrder={onOrder} />}
      {st !== 'abierta' && g.reversible && <FieldButton session={session} order={{ type: 'compuerta', gate: id, action: 'abrir' }} label="Abrir la compuerta" onOrder={onOrder} />}
      {fx && (
        <table className="tabla compara"><caption>Próximos {turns(span)} si no cambia nada más</caption>
          <thead><tr><th>Se inunda</th><th>Abierta</th><th>Cerrada</th></tr></thead>
          <tbody>{fx.effects.slice(0, 8).map(e => <tr key={e.station ?? e.track}><td>{e.station ? stationName(b, e.station) : trackName(b, e.track)}</td><td className={cx(e.open !== null && 'grave')}>{say(e.open)}</td><td className={cx(e.closed !== null && 'grave')}>{say(e.closed)}</td></tr>)}
            {!fx.effects.length && <tr><td colSpan={3}>En ese plazo no cambia ninguna estación ni vía.</td></tr>}</tbody></table>
      )}
    </section>
  )
}

function PumpRow({ session, state: s, id, onOrder }: { session: Session; state: GameState; id: Id; onOrder: (o: Order) => boolean }) {
  const b = session.board, p = b.pump.get(id)!, st = s.pumps[id]!
  return <div className="orden-campo"><Icon name="bomba" size={18} /><div><b>{p.name}</b>
    <small>{zoneName(b, p.zone)}: saca {p.rate} por turno durante {turns(p.duration)}. {st.left > 0 ? (pumpRunning(b, s, id) ? `En marcha, ${st.left === 1 ? 'queda' : 'quedan'} ${turns(st.left)}.` : 'Parada: sin corriente.') : st.uses ? `${st.uses === 1 ? 'Queda un arranque' : `Quedan ${st.uses} arranques`}.` : 'Ya no se puede volver a arrancar.'}</small></div>
    {st.left === 0 && st.uses > 0 && <FieldButton session={session} order={{ type: 'bomba', pump: id }} label="Arrancar" onOrder={onOrder} />}</div>
}
function FeederRow({ session, state: s, id, onOrder }: { session: Session; state: GameState; id: Id; onOrder: (o: Order) => boolean }) {
  const b = session.board, x = b.feeder.get(id)!, left = s.feeders[id]!.left
  return <div className="orden-campo"><Icon name="rayo" size={18} /><div><b>{x.name}</b>
    <small>{left > 0 ? `Activa, ${left === 1 ? 'queda' : 'quedan'} ${turns(left)}. Después, ${sectorName(b, x.to)} ${sectorAlive(b, s, x.to) ? 'vuelve a su suministro' : 'se queda sin corriente'}.` : `${sectorName(b, x.to)} tendrá corriente ${turns(x.duration)}. Mientras, ${sectorName(b, x.from)} se queda sin corriente y sus trenes se paran.`}</small></div>
    {left === 0 && <FieldButton session={session} order={{ type: 'cesion', feeder: id }} label="Ceder" onOrder={onOrder} />}</div>
}

function ZonePanel({ session, state: s, id, onSelect, onOrder }: InspectorProps & { id: Id }) {
  const b = session.board, z = b.zone.get(id)!, level = s.levels[id] ?? 0, next = session.forecast.steps[0]?.state.levels[id] ?? level
  const places = [...b.stations.filter(x => x.zone === id).map(x => ({ key: x.id, name: x.name, cota: x.cota, sel: { kind: 'estacion', id: x.id } as Selection })),
    ...b.tracks.filter(x => x.zone === id).map(x => ({ key: x.id, name: trackName(b, x.id), cota: x.cota, sel: { kind: 'tramo', id: x.id } as Selection }))].sort((p, q) => p.cota - q.cota)
  return (
    <section className="ficha">
      <Head icon="ola" title={z.name} note={`Nivel ${level}${next !== level ? ` · próximo turno, ${next}` : ''}`} onClose={() => onSelect(null)} />
      {b.sources.filter(x => x.zone === id).map(x => <p key={x.id} className="menor">{x.name}: entran {s.flows[x.id]} {x.every > 1 ? `cada ${turns(x.every)}` : 'por turno'}{sourceInflow(b, s, x.id, s.turn + 1) === 0 && x.every > 1 ? ' (este turno no)' : ''}.</p>)}
      {b.links.filter(l => l.a === id || l.b === id).map(l => { const o = l.a === id ? l.b : l.a; return <p key={l.id} className="menor">{linkOpen(b, s, l.id) ? `Comunica con ${zoneName(b, o)}: pasan hasta ${l.rate} por turno si una zona supera a la otra en 2 y pasa del nivel ${l.sill}.` : `Cerrada hacia ${zoneName(b, o)}. Abierta pasarían hasta ${l.rate} por turno.`}</p> })}
      {z.exposure > 0 && <p className="menor">Exposición {z.exposure}: una oleada sube aquí {z.exposure} por cada punto de fuerza.</p>}
      {b.pumps.filter(p => p.zone === id).map(p => <PumpRow key={p.id} {...{ session, state: s, id: p.id, onOrder }} />)}
      <h3>Lo que se inunda antes</h3>
      <ul className="destinos vias">{places.map(x => <li key={x.key}><button onClick={() => onSelect(x.sel)}><span>{x.name}</span><Gauge level={level} cota={x.cota} next={next} /></button></li>)}</ul>
    </section>
  )
}

function Mission({ session, state: s, onSelect, onOrder }: InspectorProps) {
  const b = session.board
  const fields = b.gates.length + b.pumps.length + b.feeders.length
  return (
    <section className="ficha">
      <header className="ficha-cabeza"><Icon name="objetivo" size={20} /><div><h2>{b.scenario.name}</h2>{s.turn === 0 && <p>{b.scenario.tagline}</p>}</div></header>
      <ul className="objetivos">
        <li><Icon name="objetivo" size={14} />Pon a salvo a {b.scenario.objective} personas antes de que acabe el turno {b.scenario.turns}.</li>
        {b.scenario.secondary.map(o => { const st = secondaryStatus(b, s, o); return <li key={o.id} className={st}><Icon name={st === 'cumplido' ? 'hecho' : st === 'perdido' ? 'cerrar' : 'mas'} size={14} />{o.text}<small>{st === 'cumplido' ? 'cumplido' : st === 'perdido' ? 'ya no es posible' : progressText(b, s, o)}</small></li> })}
      </ul>
      {fields > 0 && <>
        <h3>Órdenes de campo</h3>
        {b.gates.map(g => <div key={g.id} className="orden-campo"><Icon name="compuerta" size={18} /><div><b>{g.name}</b><small>{s.gates[g.id] === 'abierta' ? 'Abierta' : s.gates[g.id] === 'cerrada' ? 'Cerrada' : 'Cerrándose'}</small></div><Button onClick={() => onSelect({ kind: 'compuerta', id: g.id })}>Ver efecto</Button></div>)}
        {b.pumps.map(p => <PumpRow key={p.id} {...{ session, state: s, id: p.id, onOrder }} />)}
        {b.feeders.map(x => <FeederRow key={x.id} {...{ session, state: s, id: x.id, onOrder }} />)}
        {b.sectors.length > 1 && b.feeders.length > 0 && <ul className="sectores">{b.sectors.map(x => <li key={x.id} className={cx(!sectorPowered(b, s, x.id) && 'apagado')}><Icon name="rayo" size={12} />{x.name}<small>{sectorPowered(b, s, x.id) ? (sectorAlive(b, s, x.id) ? 'suministro propio' : 'cedido') : substationFlooded(b, s, x.id) ? 'subestación inundada' : 'sin corriente'}</small></li>)}</ul>}
      </>}
      <p className="consejo">Elige un tren abajo y luego su destino en el plano.</p>
    </section>
  )
}
