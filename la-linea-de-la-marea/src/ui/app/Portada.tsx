import { useState } from 'react'
import { ENGINE_VERSION } from '../../engine/index.ts'
import { Session } from '../../game/session.ts'
import { sessionFromSave } from '../../persistence/format.ts'
import type { Damaged } from '../../persistence/library.ts'
import type { GameMode } from '../../game/session.ts'
import { CAMPAIGN, MISSIONS } from '../../scenarios/campaign.ts'
import { Button, Dialog } from '../common.tsx'
import { Icon } from '../icons.tsx'
import { LiveMap } from './Backdrop.tsx'
import { useApp } from './context.ts'
import { download } from './files.ts'
import { GAME_MODE } from '../../text/es.ts'


export function Portada() {
  const app = useApp()
  const [saves, setSaves] = useState(() => app.lib.savedGames())
  const [broken, setBroken] = useState(false)
  const bad = saves.filter(x => x.game.status === 'danada')
  const [file = null, ...others] = saves.flatMap(x => (x.game.status === 'ok' ? [x.game.file] : []))
  const first = CAMPAIGN[0]!
  const start = () => app.play(new Session({ scenario: first.scenario, mode: 'campana', difficulty: 'guardia' }))
  const fresh = !file && app.lib.progress(MISSIONS.map(m => m.id)).completed.length === 0

  return (
    <div className="portada">
      <LiveMap scenario={first.scenario} orders={first.games.win.orders} still={app.still} rain={!app.prefs.reducedEffects} />
      <main className="portada-texto">
        <h1>La Línea<br />de la Marea</h1>
        <p className="lema">El mar entra en la ciudad. Tienes unos pocos trenes, un par de compuertas y menos de una hora para sacar a la gente.</p>
        <nav aria-label="Menú principal">
          <ul className="linea-menu">
            {file && <Stop main title="Continuar" note={`${file.scenario.name}, turno ${Math.min(file.state.turn + 1, file.scenario.turns)} · ${GAME_MODE[file.mode]}`} onClick={() => app.play(sessionFromSave(file))} />}
            {fresh ? <Stop main={!file} title="Empezar servicio" note={`${first.scenario.name}. Primera misión, con tutorial`} onClick={start} />
              : <Stop main={!file} title="Campaña" note="Misiones, mejores marcas y dificultad" onClick={() => app.go({ at: 'campana' })} />}
            {fresh && <Stop title="Campaña" note="Todas las misiones" onClick={() => app.go({ at: 'campana' })} />}
            <Stop title="Turno libre" note="Una ciudad distinta por cada semilla" onClick={() => app.go({ at: 'libre' })} />
            <Stop title="Repeticiones y archivos" note="Volver a ver una partida, importar" onClick={() => app.go({ at: 'archivo' })} />
            <Stop title="Editor" note="Hacer un mapa propio y jugarlo" onClick={() => app.go({ at: 'editor' })} />
          </ul>
        </nav>
        {others.length > 0 && <p className="tambien">También a medias: {others.map(x => <button key={x.mode} className="enlace" onClick={() => app.play(sessionFromSave(x))}>{x.scenario.name}, turno {Math.min(x.state.turn + 1, x.scenario.turns)} ({GAME_MODE[x.mode].toLowerCase()})</button>)}</p>}
        {bad.length > 0 && <button className="alerta" onClick={() => setBroken(true)}><Icon name="aviso" />Hay una partida guardada que no se puede leer. Ver opciones</button>}
        <p className="fila pie"><Button kind="suave" icon="ajustes" onClick={app.openSettings}>Ajustes</Button><Button kind="suave" icon="ayuda" onClick={app.openHelp}>Cómo se juega</Button></p>
      </main>
      <span className="vh">Reglas, versión {ENGINE_VERSION}</span>
      {broken && bad.map(x => x.game.status === 'danada' && (
        <Recovery key={x.mode} mode={x.mode} damaged={x.game} onClose={() => setBroken(false)} onDone={() => { app.lib.clearGame(x.mode); setSaves(app.lib.savedGames()); setBroken(false) }} />
      ))}
    </div>
  )
}

export function Stop({ title, note, onClick, main }: { title: string; note: string; onClick: () => void; main?: boolean }) {
  return <li><button className={main ? 'parada principal' : 'parada'} onClick={onClick}><b>{title}</b><small>{note}</small></button></li>
}

function Recovery({ mode, damaged, onClose, onDone }: { mode: GameMode; damaged: Damaged; onClose: () => void; onDone: () => void }) {
  return (
    <Dialog title="No se puede abrir la partida guardada" onClose={onClose}>
      <p>La partida de {GAME_MODE[mode].toLowerCase()} que hay en este navegador está dañada. {damaged.message}</p>
      <p>Las demás partidas, las marcas y el progreso de la campaña están aparte y siguen en su sitio.</p>
      <div className="fila">
        <Button kind="principal" icon="exportar" onClick={() => download(`partida-danada-${mode}`, damaged.raw)}>Descargar una copia</Button>
        <Button kind="peligro" icon="papelera" onClick={onDone}>Borrarla y seguir</Button>
        <Button kind="suave" onClick={onClose}>Dejarla como está</Button>
      </div>
    </Dialog>
  )
}
