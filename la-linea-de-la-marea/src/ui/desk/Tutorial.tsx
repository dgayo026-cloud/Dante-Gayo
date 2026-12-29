import { useEffect, useMemo, useState } from 'react'
import type { TutorialStepDef } from '../../engine/index.ts'
import type { Session } from '../../game/session.ts'
import { Button } from '../common.tsx'
import { Icon } from '../icons.tsx'
import type { Selection } from '../map/CityMap.tsx'
import { sound } from '../sound.ts'

/** Un paso está cumplido si la partida ya lo demuestra, haya llegado como haya llegado el jugador. */
function fulfilled(session: Session, step: TutorialStepDef, selection: Selection | null): boolean {
  const d = step.done, s = session.state
  const all = [...session.history.flat(), ...session.queue]
  switch (d.type) {
    case 'tren-elegido': return (selection?.kind === 'tren' && (!d.train || selection.id === d.train)) || all.some(o => o.type === 'ruta' && o.legs.length > 0 && (!d.train || o.train === d.train))
    case 'ruta-en-cola': return all.some(o => o.type === 'ruta' && o.legs.length > 0 && (!d.train || o.train === d.train) && (!d.to || o.legs.some(l => l.to === d.to)))
    case 'turno': return s.turn >= d.n && !session.resolving
    case 'suceso': return !session.resolving && s.log.some(e => e.type === d.event && (!d.ref || [e.train, e.station, e.track, e.gate, e.zone].includes(d.ref)))
    case 'orden': return all.some(o => o.type === d.order)
    case 'inspeccion': return selection?.id === d.ref
    case 'leido': return false
  }
}

export function useTutorial(session: Session, active: boolean, selection: Selection | null, onEnd: () => void) {
  const steps = useMemo(() => session.source.tutorial ?? [], [session])
  const [at, setAt] = useState(0)
  useEffect(() => { if (active) setAt(0) }, [active])
  const step = active ? steps[at] ?? null : null
  const next = () => { if (at + 1 >= steps.length) onEnd(); setAt(at + 1) }
  const met = !!step && fulfilled(session, step, selection)
  useEffect(() => {
    if (!met) return
    sound.select()
    if (at + 1 >= steps.length) onEnd()
    setAt(at + 1)
  }, [met, at, steps.length, onEnd])
  return { step, at, total: steps.length, next, end: onEnd }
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
        {step.done.type === 'leido' && <Button kind="principal" onClick={guide.next}>Entendido</Button>}
        <Button kind="suave" onClick={guide.end}><Icon name="cerrar" size={12} />Saltar tutorial</Button>
      </div>
    </div>
  )
}
