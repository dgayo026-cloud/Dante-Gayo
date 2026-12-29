import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { RadioDef, Speaker } from '../../engine/index.ts'
import type { Session } from '../../game/session.ts'
import { Icon } from '../icons.tsx'

export const SPEAKERS: Record<Speaker, { name: string; role: string }> = {
  alma: { name: 'Alma', role: 'control de vía' },
  vera: { name: 'Vera', role: 'hospital' },
  nico: { name: 'Nico', role: 'compuertas y bombas' },
  control: { name: 'Puesto central', role: 'megafonía' },
}

/** Turno en el que sonó cada mensaje. Se deduce de la partida, así que recargar no los repite ni los pierde. */
export function radioTurns(session: Session): { def: RadioDef; turn: number }[] {
  const s = session.state
  return session.scenario.radio.flatMap(def => {
    if (def.turn !== undefined) return def.turn <= s.turn ? [{ def, turn: def.turn }] : []
    const on = def.on
    if (!on) return []
    const hit = s.log.find(e => e.type === on.type && (!on.ref || [e.train, e.station, e.track, e.gate, e.pump, e.sector, e.feeder, e.zone, e.source, e.event].includes(on.ref)))
    return hit ? [{ def, turn: hit.turn }] : []
  }).sort((p, q) => p.turn - q.turn)
}

/** Mensajes por leer, del más antiguo al más nuevo. Pasar de turno da por leído el que se estaba viendo, pero no los que
 *  esperaban detrás. Con `quiet`, por ejemplo durante el tutorial, no se enseña ninguno y ninguno se pierde. */
export function useRadio(session: Session, quiet: boolean) {
  const all = useMemo(() => radioTurns(session), [session, session.state])
  // Al volver a una partida guardada, lo de turnos anteriores ya está en el parte.
  const [closed, setClosed] = useState<ReadonlySet<string>>(() => new Set(all.filter(x => x.turn < session.state.turn).map(x => x.def.id)))
  const [folded, setFolded] = useState(-1)
  const pending = all.filter(x => !closed.has(x.def.id)), current = quiet ? null : pending[0] ?? null
  // Con los turnos al instante, al llegar el efecto la partida ya no está resolviendo: se mira lo que había al pintar.
  const seen = useRef<string | null>(null), { resolving } = session
  if (!resolving && folded !== session.state.turn) seen.current = current?.def.id ?? null
  useEffect(() => { const id = seen.current; if (resolving && id) { seen.current = null; setClosed(c => new Set([...c, id])) } }, [resolving])
  return {
    current: resolving || folded === session.state.turn ? null : current?.def ?? null,
    more: pending.length - 1,
    close: (id: string) => setClosed(c => new Set([...c, id])),
    /** Aparta los mensajes hasta el próximo turno sin darlos por leídos. */
    fold: () => setFolded(session.state.turn),
    heard: all.map(x => ({ turn: x.turn, who: SPEAKERS[x.def.who].name, text: x.def.text })),
  }
}

export function RadioBox({ radio }: { radio: ReturnType<typeof useRadio> }) {
  const m = radio.current
  return (
    <div aria-live="polite" className="radio-hueco">
      {m && <div className={`radio-caja ${m.who}`} key={m.id}>
        <Icon name="radio" size={20} />
        <Message who={m.who} text={m.text} />
        <button className="icono" onClick={() => radio.close(m.id)} aria-label={radio.more > 0 ? `Siguiente mensaje, quedan ${radio.more}` : 'Cerrar el mensaje'}>{radio.more > 0 && <small>+{radio.more}</small>}<Icon name={radio.more > 0 ? 'saltar' : 'cerrar'} size={14} /></button>
      </div>}
    </div>
  )
}

/** En pantallas pequeñas el mensaje se pliega a dos líneas para no quitarle sitio al plano. */
function Message({ who, text }: { who: Speaker; text: string }) {
  const p = useRef<HTMLParagraphElement>(null), [long, setLong] = useState(false), [whole, setWhole] = useState(false)
  useLayoutEffect(() => { const el = p.current!; setLong(el.scrollHeight > el.clientHeight + 2) }, [])
  return (
    <div className="radio-texto">
      <p ref={p} className={whole ? 'entero' : undefined}><b>{SPEAKERS[who].name}</b> <small>{SPEAKERS[who].role}</small><br />{text}</p>
      {long && !whole && <button className="enlace" onClick={() => setWhole(true)}>Ver más</button>}
    </div>
  )
}
