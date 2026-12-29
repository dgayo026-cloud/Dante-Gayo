import { useState, type ReactNode } from 'react'
import { rescued, type Scenario } from '../../engine/index.ts'
import {
  makeReplay, MAX_FILE_BYTES, parseFile, sessionFromSave, type FileError, type ParseFailure, type ParseResult, type ReplayFile, type SaveFile,
} from '../../persistence/format.ts'
import { MAX_REPLAYS } from '../../persistence/library.ts'
import { BUILT_IN } from '../../scenarios/campaign.ts'
import { withDifficulty } from '../../scenarios/difficulty.ts'
import type { ValidationIssue } from '../../scenarios/validate.ts'
import { dateText, GAME_MODE, turns } from '../../text/es.ts'
import type { StoreResult } from '../../persistence/storage.ts'
import { useApp } from '../app/context.ts'
import { downloadFile, readText } from '../app/files.ts'
import { Button, Dialog } from '../common.tsx'
import { isFreeMap, levelText } from '../free/maps.ts'
import { Icon } from '../icons.tsx'
import './replay.css'

type Unread = Omit<ParseFailure, 'error'> & { error: FileError | 'lectura' }
export interface Incoming { name: string; result: Exclude<ParseResult, ParseFailure> | Unread }

/** Lee y comprueba un fichero. No guarda ni cambia nada. */
export async function readIncoming(file: File): Promise<Incoming> {
  const r = await readText(file)
  if (r.ok) {
    const result = parseFile(r.text, { missions: BUILT_IN })
    if (result.ok && result.file.kind === 'marea-partida' && result.file.mode === 'libre' && result.file.state.phase === 'jugando' && !await isFreeMap(result.file.scenario))
      result.issues.push({ level: 'aviso', code: 'mision-distinta', message: 'Este mapa no es el que sale de su código. Se abre como práctica y no deja marca.' })
    return { name: file.name, result }
  }
  const big = file.size > MAX_FILE_BYTES
  return { name: file.name, result: { ok: false, error: big ? 'grande' : 'lectura', message: r.message, details: big ? [`Este ocupa ${(file.size / 1024 / 1024).toFixed(1).replace('.', ',')} MB.`] : [] } }
}

/** Qué hacer con cada fallo. Lo que ha pasado ya lo dice el mensaje. */
const ADVICE: Record<Unread['error'], string> = {
  lectura: 'Comprueba que el fichero sigue en su sitio y vuelve a elegirlo.',
  grande: 'Lo que exporta el juego ocupa mucho menos. Comprueba que has elegido el fichero correcto.',
  'no-json': 'Descárgalo o cópialo otra vez entero, o vuelve a exportarlo desde el juego.',
  estructura: 'Elige un fichero exportado desde este juego. Si lo has cambiado a mano, vuelve a exportarlo.',
  version: 'Solo se puede abrir con la versión del juego en la que se guardó.',
  escenario: 'Hace falta el fichero original, sin cambios.',
  'mision-desconocida': 'Puede ser de una versión más nueva. Actualiza el juego y vuelve a importarlo.',
  ordenes: 'Hace falta el fichero original: estas órdenes no se podían dar en esa partida.',
  'no-coincide': 'Hace falta el fichero original, sin cambios.',
}

export function ImportDialog({ incoming: { name, result }, onClose }: { incoming: Incoming; onClose: () => void }) {
  if (!result.ok) return <Refused name={name} failure={result} onClose={onClose} />
  const { file, issues } = result, warnings = issues.filter(i => i.level === 'aviso')
  if (file.kind === 'marea-escenario') return <OpenScenario scenario={file.scenario} warnings={warnings} onClose={onClose} />
  if (file.kind === 'marea-repeticion') return <OpenReplay file={file} warnings={warnings} onClose={onClose} />
  // Una partida acabada no tiene ningún turno por jugar: se abre como repetición.
  if (file.state.phase === 'terminada') return <OpenReplay file={makeReplay(sessionFromSave(file), file.scenario.name, new Date(file.savedAt))} warnings={warnings} ended onClose={onClose} />
  // Con la misión cambiada no se puede ganar la de la campaña ni dejar marca en ella.
  const altered = issues.some(i => i.code === 'mision-distinta')
  return <OpenGame file={altered ? { ...file, mode: 'practica' } : file} warnings={warnings} onClose={onClose} />
}

function List({ items, max = 5 }: { items: string[]; max?: number }) {
  if (!items.length) return null
  return <ul className="importar-lista">{items.slice(0, max).map((x, i) => <li key={i}>{x}</li>)}{items.length > max && <li className="menor">Y {items.length - max} más.</li>}</ul>
}

function Refused({ name, failure: f, onClose }: { name: string; failure: Unread; onClose: () => void }) {
  return (
    <Dialog title={f.draft ? 'Este escenario hay que corregirlo' : 'No se puede importar'} onClose={onClose}>
      <p className="importar-nombre">{name}</p>
      <div className="alerta" role="alert"><Icon name="aviso" /><div><b>{f.message}</b><List items={f.details} /></div></div>
      <p>{f.draft ? 'Puedes abrirlo en el editor y corregirlo allí.' : ADVICE[f.error]}</p>
      <p className="menor">No se ha cambiado nada de lo que tenías guardado.</p>
      <Actions onClose={onClose} cancel={f.draft ? 'Cancelar' : 'Cerrar'}>{f.draft && <OpenInEditor scenario={f.draft} />}</Actions>
    </Dialog>
  )
}

function Actions({ children, onClose, cancel = 'Cancelar' }: { children?: ReactNode; onClose: () => void; cancel?: string }) {
  return <div className="fila">{children}<Button kind={children ? 'suave' : 'normal'} onClick={onClose}>{cancel}</Button></div>
}

/** Guarda el escenario como borrador nuevo, sin tocar los que haya, y abre el editor. */
function OpenInEditor({ scenario }: { scenario: Scenario }) {
  const app = useApp(), [error, setError] = useState<Unsaved | null>(null)
  const open = () => { const r = app.lib.saveDraft(scenario); if (r.ok) app.go({ at: 'editor', draft: r.id }); else setError(r) }
  return <>{error && <Failed why={error} />}<Button kind="principal" icon="flecha" onClick={open}>Abrir en el editor</Button></>
}

type Unsaved = Extract<StoreResult, { ok: false }>
/** Aquí el fichero ya lo tiene quien importa: lo que ayuda es saber cómo hacer sitio. */
const Failed = ({ why }: { why: Unsaved }) => (
  <p className="alerta" role="alert"><Icon name="aviso" />{why.reason === 'lleno' ? 'No se ha guardado porque no queda sitio en el navegador. Borra alguna repetición y vuelve a intentarlo.' : 'No se ha guardado: este navegador no deja guardar datos en la página.'}</p>
)

interface Opened { warnings: ValidationIssue[]; onClose: () => void }

function OpenScenario({ scenario: s, warnings, onClose }: Opened & { scenario: Scenario }) {
  return (
    <Dialog title={`Escenario: ${s.name}`} onClose={onClose}>
      <dl className="datos">
        <div><dt>Red</dt><dd>{s.stations.length} estaciones, {s.tracks.length} vías</dd></div>
        <div><dt>Trenes</dt><dd>{s.trains.length}</dd></div>
        <div><dt>Objetivo</dt><dd>{s.objective} a salvo en {turns(s.turns)}</dd></div>
      </dl>
      <List items={warnings.map(w => w.message)} />
      <p>Se guarda como un borrador nuevo. Desde el editor lo puedes jugar o cambiar.</p>
      <Actions onClose={onClose}><OpenInEditor scenario={s} /></Actions>
    </Dialog>
  )
}

function OpenReplay({ file, warnings, ended, onClose }: Opened & { file: ReplayFile; ended?: boolean }) {
  const app = useApp(), [error, setError] = useState<Unsaved | null>(null)
  const [list] = useState(() => app.lib.replays().filter(x => x.status === 'ok'))
  const known = list.some(x => x.savedAt === file.savedAt && x.title === file.title), oldest = list.length >= MAX_REPLAYS ? list.at(-1) : undefined
  const { win, people, score } = file.result
  const save = () => { const r = app.lib.saveReplay(file); if (r.ok) app.watch(file); else setError(r) }
  return (
    <Dialog title={`Repetición: ${file.title}`} onClose={onClose}>
      {ended && <p>Esta partida ya había terminado, así que se abre como repetición.</p>}
      <dl className="datos">
        <div><dt>Resultado</dt><dd>{win ? 'Ganada' : 'Perdida'}, {people} a salvo</dd></div>
        <div><dt>Puntos</dt><dd>{score}</dd></div>
        <div><dt>Modo</dt><dd>{[GAME_MODE[file.mode], levelText(file.scenario, file.difficulty)].filter(Boolean).join(' · ')}</dd></div>
        <div><dt>Guardada</dt><dd>{dateText(file.savedAt)}</dd></div>
      </dl>
      <List items={warnings.map(w => w.message)} />
      {known ? <p>Ya la tienes en la lista.</p> : oldest && <p className="alerta rep-aviso"><Icon name="aviso" />La lista está llena. Al guardar esta se borra la más antigua: {oldest.title}, {dateText(oldest.savedAt)}.</p>}
      {error && <Failed why={error} />}
      <Actions onClose={onClose}>
        {!known && !error && <Button kind="principal" icon="jugar" onClick={save}>Guardarla y verla</Button>}
        <Button kind={known || error ? 'principal' : 'normal'} icon={known || error ? 'jugar' : undefined} onClick={() => app.watch(file)}>{known ? 'Verla' : 'Verla sin guardar'}</Button>
      </Actions>
    </Dialog>
  )
}

function OpenGame({ file, warnings, onClose }: Opened & { file: SaveFile }) {
  const app = useApp(), [error, setError] = useState<Unsaved | null>(null)
  const [mine] = useState(() => app.lib.loadGame(file.mode))
  const other = file.mode !== 'editor' && mine.status === 'ok' && mine.file.check !== file.check ? mine.file : null
  const sc = withDifficulty(file.scenario, file.difficulty), at = (f: SaveFile) => `turno ${f.state.turn + 1} de ${withDifficulty(f.scenario, f.difficulty).turns}`
  const start = () => {
    // Primero se monta y se guarda la importada. Si algo falla, la que había sigue en su sitio.
    const session = sessionFromSave(file), r: StoreResult = file.mode === 'editor' ? { ok: true } : app.lib.putGame(file)
    // Sin almacenamiento no hay nada que perder: se juega igual y la mesa avisa de que no se guarda.
    if (r.ok || r.reason === 'no-disponible') app.play(session); else setError(r)
  }
  return (
    <Dialog title={`Partida: ${file.scenario.name}`} onClose={onClose}>
      <dl className="datos">
        <div><dt>Va por</dt><dd>{at(file)}</dd></div>
        <div><dt>A salvo</dt><dd>{rescued(file.state)} de {sc.objective}</dd></div>
        <div><dt>Modo</dt><dd>{[GAME_MODE[file.mode], levelText(file.scenario, file.difficulty)].filter(Boolean).join(' · ')}</dd></div>
        <div><dt>Guardada</dt><dd>{dateText(file.savedAt)}</dd></div>
      </dl>
      <List items={warnings.map(w => w.message)} />
      {file.mode === 'editor' && <p>Es una prueba del editor: puedes seguirla, pero no se guarda.</p>}
      {other && <div className="alerta rep-aviso"><Icon name="aviso" /><div>
        <p>Ya tienes una partida de {GAME_MODE[file.mode].toLowerCase()} a medias: {other.scenario.name}, {at(other)}, con {rescued(other.state)} a salvo. Si continúas la importada, la sustituye.</p>
        <button className="enlace" onClick={() => downloadFile(`${other.scenario.name}-turno-${other.state.turn}`, other)}>Exportar antes la que tienes</button>
      </div></div>}
      {error && <Failed why={error} />}
      <Actions onClose={onClose}><Button kind="principal" icon="jugar" onClick={start}>{other ? 'Sustituir y continuar' : 'Continuar esta partida'}</Button></Actions>
    </Dialog>
  )
}
