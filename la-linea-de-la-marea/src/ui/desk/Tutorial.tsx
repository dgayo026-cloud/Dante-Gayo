import { useEffect, useMemo, useRef, useState } from 'react'
import type { TutorialStepDef } from '../../engine/index.ts'
import type { Session } from '../../game/session.ts'
import { Button } from '../common.tsx'
import { Icon } from '../icons.tsx'
import type { Selection } from '../map/CityMap.tsx'
import { sound } from '../sound.ts'

/** Un paso está cumplido si lo hecho desde el turno `since` lo demuestra, haya llegado como haya llegado el jugador. */
function fulfilled(session: Session, step: TutorialStepDef, selection: Selection | null, since: number): boolean {
  const d = step.done, s = session.state
  const all = [...session.history.slice(since).flat(), ...session.queue]
  switch (d.type) {
    case 'tren-elegido': return (selection?.kind === 'tren' && (!d.train || selection.id === d.train)) || all.some(o => o.type === 'ruta' && o.legs.length > 0 && (!d.train || o.train === d.train))
    case 'ruta-en-cola': return all.some(o => o.type === 'ruta' && o.legs.length > 0 && (!d.train || o.train === d.train) && (!d.to || o.legs.some(l => l.to === d.to)))
    case 'turno': return s.turn >= since + d.n && !session.resolving
    case 'suceso': return !session.resolving && s.log.some(e => e.turn > since && e.type === d.event && (!d.ref || [e.train, e.station, e.track, e.gate, e.zone].includes(d.ref)))
    case 'orden': return all.some(o => o.type === d.order)
    case 'inspeccion': return selection?.id === d.ref
    case 'leido': return false
  }
}

export function useTutorial(session: Session, active: boolean, selection: Selection | null, onEnd: () => void) {
  const steps = useMemo(() => session.source.tutorial ?? [], [session])
  // Reabierto a mitad de partida cuenta lo que se haga desde ese turno, y cada paso se puede pasar a mano.
  const [run, setRun] = useState<{ at: number; since: number } | null>(null)
  if (active !== !!run) setRun(active ? { at: 0, since: session.state.turn } : null)
  const at = run?.at ?? 0, since = run?.since ?? 0, step = run ? steps[at] ?? null : null
  const next = () => { if (at + 1 >= steps.length) onEnd(); else setRun({ at: at + 1, since }) }
  const met = !!step && fulfilled(session, step, selection, since)
  // Reabierto a mitad de partida, un paso que ya estaba cumplido se enseña igual: pasa solo si se cumple con él a la vista.
  const seen = useRef(-1)
  useEffect(() => {
    if (!step) { seen.current = -1; return }
    if (!met) { seen.current = at; return }
    if (since > 0 && seen.current !== at) return
    sound.select()
    next()
  }, [met, at, step])
  return { step, at, total: steps.length, next, end: onEnd, free: session.state.turn > 0 || step?.done.type === 'leido' }
}

export function TutorialBox({ guide }: { guide: ReturnType<typeof useTutorial> }) {
  const { step, at, total } = guide
  if (!step) return null
  return (
    <div className="guia" role="region" aria-label="Tutorial" aria-live="polite">
      <p className="guia-paso">Paso {at + 1} de {total}</p>
      <h2>{step.title}</h2>
      <p>{step.text}</p>
      <div className="fila">
        {guide.free && <Button kind="principal" onClick={guide.next}>{at + 1 < total ? 'Siguiente' : 'Entendido'}</Button>}
        <Button kind="suave" onClick={guide.end}><Icon name="cerrar" size={12} />{at + 1 < total ? 'Saltar tutorial' : 'Cerrar'}</Button>
      </div>
    </div>
  )
}
