import { useState } from 'react'
import type { Board } from '../../engine/index.ts'
import { Session } from '../../game/session.ts'
import { sessionFromSave, type ReplayFile } from '../../persistence/format.ts'
import { clockAt, orderText } from '../../text/es.ts'
import { useApp } from '../app/context.ts'
import { Button, Dialog } from '../common.tsx'
import { Icon } from '../icons.tsx'

/** Abre una partida de práctica con las órdenes de los turnos anteriores ya dadas. `playable` son los turnos en los que aún se podía decidir. */
export function BranchDialog({ file, board: b, playable, initial, onClose }: { file: ReplayFile; board: Board; playable: number[]; initial: number; onClose: () => void }) {
  const app = useApp(), [turn, setTurn] = useState(initial), [saved] = useState(() => app.lib.loadGame('practica'))
  const before = turn - 1, orders = file.turns[before]
  const start = () => app.play(new Session({ scenario: file.scenario, mode: 'practica', difficulty: file.difficulty, history: file.turns.slice(0, before) }))
  return (
    <Dialog title="Probar otra decisión" onClose={onClose}>
      <p>Se abre una partida de práctica: {before ? `${before === 1 ? 'el primer turno se repite' : `los ${before} primeros turnos se repiten`} tal cual y desde ahí decides tú.` : 'decides tú desde el principio.'}</p>
      <label className="campo"><span>Decides desde el</span>
        <select value={turn} onChange={e => setTurn(Number(e.target.value))}>{playable.map(k => <option key={k} value={k}>turno {k} · {clockAt(b.scenario.clock, k - 1)}</option>)}</select>
      </label>
      {orders && <p className="menor">{orders.length ? <>En la original, ese turno: {orders.map(o => orderText(b, o)).join(', ')}.</> : 'En la original, ese turno no hubo órdenes nuevas.'}</p>}
      <p className="menor">No cuenta para las mejores marcas ni para el progreso de la campaña. La repetición original se queda como está.</p>
      {saved.status === 'ok' && <p className="alerta rep-aviso"><Icon name="aviso" />Tienes otra práctica a medias: {saved.file.scenario.name}, turno {saved.file.state.turn + 1}. Se sustituye en cuanto avances un turno en esta.</p>}
      <div className="fila">
        <Button kind="principal" icon="rama" onClick={start}>Empezar la práctica</Button>
        {saved.status === 'ok' && <Button onClick={() => app.play(sessionFromSave(saved.file))}>Seguir la que tienes</Button>}
        <Button kind="suave" onClick={onClose}>Cancelar</Button>
      </div>
    </Dialog>
  )
}
