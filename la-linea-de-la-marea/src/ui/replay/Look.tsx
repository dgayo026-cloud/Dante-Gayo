import {
  CLASSES, count, countKind, trackBlock, trackDanger, trainsOn, trainStatus,
  type Board, type GameState, type Id,
} from '../../engine/index.ts'
import { HOLD, people, stationName, statusText, trackName, TRACK_KIND, trainName, zoneName } from '../../text/es.ts'
import { cx, Meter } from '../common.tsx'
import { Gauge } from '../desk/Inspector.tsx'
import { Icon } from '../icons.tsx'
import type { Selection } from '../map/CityMap.tsx'

/** Ficha de consulta sobre el plano. Se pone arriba o abajo para no tapar lo que se ha elegido. */
export function Look({ board: b, state: s, selection, onClose }: { board: Board; state: GameState; selection: Selection; onClose: () => void }) {
  const ys = b.stations.map(x => x.y), low = heightOf(b, s, selection) > (Math.min(...ys) + Math.max(...ys)) / 2
  const { icon, title, note, body } = read(b, s, selection)
  return (
    <section className={cx('ficha rep-ficha', low ? 'arriba' : 'abajo')} aria-label={title}>
      <header className="ficha-cabeza"><Icon name={icon} size={20} /><div><h2>{title}</h2><p>{note}</p></div><button className="icono" onClick={onClose} aria-label="Cerrar la ficha" title="Cerrar (Esc)"><Icon name="cerrar" /></button></header>
      {body}
    </section>
  )
}

function heightOf(b: Board, s: GameState, { kind, id }: Selection): number {
  const mean = (list: number[]) => list.reduce((n, y) => n + y, 0) / Math.max(1, list.length)
  const track = (t: Id) => { const d = b.track.get(t)!; return mean([b.station.get(d.a)!.y, b.station.get(d.b)!.y]) }
  switch (kind) {
    case 'estacion': return b.station.get(id)!.y
    case 'tramo': return track(id)
    case 'compuerta': { const t = b.gate.get(id)!.track; return t ? track(t) : 0 }
    case 'zona': return mean(b.stations.filter(x => x.zone === id).map(x => x.y))
    case 'tren': { const p = s.trains[id]!.place; return p.kind === 'station' ? b.station.get(p.station)!.y : track(p.track) }
  }
}

function read(b: Board, s: GameState, { kind, id }: Selection) {
  switch (kind) {
    case 'tren': {
      const def = b.train.get(id)!, t = s.trains[id]!, spec = CLASSES[def.cls], n = count(t.onboard), goal = t.route.at(-1)?.to, p = t.place
      return {
        icon: def.cls, title: def.name, note: `${spec.label} · ${statusText(b, trainStatus(b, s, id))}`,
        body: <>
          <div className="linea"><Meter value={n} max={spec.capacity} label={`${n} de ${spec.capacity} plazas`} /><b className="cifra">{n}/{spec.capacity}</b></div>
          <p>{p.kind === 'station' ? `En ${stationName(b, p.station)}` : `Entre ${stationName(b, p.from)} y ${stationName(b, p.to)}`}{goal && `, con destino ${stationName(b, goal)}`}.</p>
        </>,
      }
    }
    case 'estacion': {
      const st = b.station.get(id)!, n = count(s.waiting[id] ?? []), first = countKind(s.waiting[id] ?? [], 'prioritario'), inside = count(s.sheltered[id] ?? [])
      return {
        icon: st.refuge ? 'refugio' : 'persona', title: st.name, note: `${st.refuge ? 'Refugio' : 'Estación'} · ${zoneName(b, st.zone)}`,
        body: <>
          {st.refuge ? <div className="linea"><Meter value={inside} max={st.refuge.capacity} label={`${inside} de ${st.refuge.capacity} plazas ocupadas`} /><b className="cifra">{inside}/{st.refuge.capacity}</b></div>
            : <p>{n ? `${n === 1 ? 'Espera' : 'Esperan'} ${people(n)}${first ? `, ${first} con prioridad` : ''}` : 'Nadie esperando'}{s.isolated.includes(id) && <b className="grave">, sin salida hacia un refugio</b>}.</p>}
          <div className="campo"><span>Agua</span><Gauge level={s.levels[st.zone] ?? 0} cota={st.cota} /></div>
        </>,
      }
    }
    case 'tramo': {
      const t = b.track.get(id)!, block = trackBlock(b, s, id), inside = trainsOn(s, id), left = s.tracks[id]!.crossings
      return {
        icon: 'flecha', title: trackName(b, id), note: `${TRACK_KIND[t.kind]} ${t.double ? 'doble' : 'sencilla'} · ${zoneName(b, t.zone)}`,
        body: <>
          <p className={cx(block && 'grave')}>{block ? `No se puede pasar: ${HOLD[block]}.` : trackDanger(b, s, null, id) === 'riesgo' ? 'Se puede pasar. Al agua le falta un nivel para cortarla.' : 'Se puede pasar.'}{inside.length > 0 && ` Dentro: ${inside.map(x => trainName(b, x.id)).join(', ')}.`}</p>
          {left !== null && <p>{left ? `Aguanta ${left === 1 ? 'un cruce más' : `${left} cruces más`}.` : 'No aguanta más cruces.'}</p>}
          <div className="campo"><span>Agua</span><Gauge level={s.levels[t.zone] ?? 0} cota={t.cota} /></div>
        </>,
      }
    }
    case 'compuerta': {
      const g = b.gate.get(id)!, st = s.gates[id]!, link = b.links.find(l => l.id === g.link)
      return {
        icon: 'compuerta', title: g.name, note: st === 'abierta' ? 'Abierta' : st === 'cerrada' ? 'Cerrada' : 'Cerrándose',
        body: <p>{st === 'abierta' ? 'Deja pasar' : 'Corta'} {[g.track && `la vía ${trackName(b, g.track)}`, link && `el agua entre ${zoneName(b, link.a)} y ${zoneName(b, link.b)}`].filter(Boolean).join(' y ')}.</p>,
      }
    }
    case 'zona': return { icon: 'ola', title: zoneName(b, id), note: `Agua a nivel ${s.levels[id] ?? 0}`, body: null }
  }
}
