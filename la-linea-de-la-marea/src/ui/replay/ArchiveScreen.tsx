import { useRef, useState, type DragEvent } from 'react'
import { MAX_REPLAYS, type ReplayEntry } from '../../persistence/library.ts'
import { CAMPAIGN } from '../../scenarios/campaign.ts'
import { DIFFICULTIES } from '../../scenarios/difficulty.ts'
import { dateText, GAME_MODE, people } from '../../text/es.ts'
import { StillMap } from '../app/Backdrop.tsx'
import { useApp } from '../app/context.ts'
import { download, downloadFile } from '../app/files.ts'
import { Button, cx, Dialog } from '../common.tsx'
import { Icon } from '../icons.tsx'
import { ImportDialog, readIncoming, type Incoming } from './ImportDialog.tsx'
import './replay.css'

/** Lo que se va a borrar, con lo que hace falta para preguntarlo. */
interface Doomed { what: string; warning: string; remove: () => void }

/** Repeticiones guardadas e importación de ficheros. */
export function ArchiveScreen() {
  const app = useApp(), { lib } = app
  const read = () => ({ replays: lib.replays(), asides: lib.asides() })
  const [{ replays, asides }, setLists] = useState(read)
  const [incoming, setIncoming] = useState<Incoming | null>(null)
  const [doomed, setDoomed] = useState<Doomed | null>(null)
  const [over, setOver] = useState(false)
  const title = useRef<HTMLHeadingElement>(null)

  const take = async (file: File | undefined) => { if (file) setIncoming(await readIncoming(file)) }
  const carries = (e: DragEvent) => e.dataTransfer.types.includes('Files')
  /** La lista solo lee la cabecera de cada repetición. Si al abrirla entera no vale, su fila pasa a ilegible, con el motivo y la descarga. */
  const load = (id: string) => {
    const r = lib.loadReplay(id)
    if (r.status === 'ok') return r.file
    app.say(r.status === 'danada' ? `No se puede abrir la repetición. ${r.message}` : 'Esa repetición ya no está en este navegador.')
    setLists(x => (r.status === 'danada' ? { ...x, replays: x.replays.map(e => (e.id === id ? { id, ...r } : e)) } : read()))
    return null
  }
  const erase = (d: Doomed) => {
    d.remove()
    setDoomed(null)
    setLists(read())
    // El botón que tenía el foco ya no existe.
    requestAnimationFrame(() => title.current?.focus())
  }

  return (
    <div className={cx('archivo', over && 'soltando')}
      onDragOver={e => { if (carries(e)) { e.preventDefault(); setOver(true) } }}
      onDragLeave={e => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOver(false) }}
      onDrop={e => { if (!carries(e)) return; e.preventDefault(); setOver(false); void take(e.dataTransfer.files[0]) }}>
      <StillMap scenario={CAMPAIGN[0]!.scenario} />
      <main className="archivo-hoja">
        <header className="fila"><Button kind="suave" icon="atras" onClick={() => app.go({ at: 'portada' })}>Portada</Button></header>
        <h1 ref={title} tabIndex={-1}>Repeticiones y archivos</h1>

        <section className="archivo-importar">
          <label className="boton principal"><Icon name="importar" />Importar un fichero
            <input type="file" className="vh" accept=".json,application/json" onChange={e => { void take(e.target.files?.[0]); e.target.value = '' }} /></label>
          <p className="menor">{over ? 'Suéltalo en cualquier parte de esta página.' : 'Una partida, una repetición o un escenario exportados desde el juego. También puedes arrastrarlo hasta aquí. Verás qué es antes de guardar nada.'}</p>
        </section>

        <section>
          <h2>Repeticiones</h2>
          {replays.length ? <>
            <ul className="archivo-lista">{replays.map(x => <Row key={x.id} entry={x}
              onWatch={() => { const f = load(x.id); if (f) app.watch(f) }}
              onExport={() => { if (x.status === 'danada') { download(`repeticion-ilegible-${x.id}`, x.raw); return } const f = load(x.id); if (f) downloadFile(`${f.scenario.name}-${f.result.people}-a-salvo`, f) }}
              onDelete={() => setDoomed({ what: x.status === 'ok' ? `la repetición de ${x.title}` : 'la repetición ilegible', warning: 'No se puede recuperar. Si la quieres conservar, expórtala antes.', remove: () => lib.deleteReplay(x.id) })} />)}</ul>
            <p className="menor">Caben {MAX_REPLAYS}. Al guardar una más se borra la más antigua.</p>
          </> : (
            <div className="archivo-vacio">
              <p>Todavía no hay ninguna. Al terminar una partida de campaña, de Turno libre o de práctica, su repetición se guarda aquí sola.</p>
              <Button icon="jugar" onClick={() => app.go({ at: 'campana' })}>Jugar una misión</Button>
            </div>
          )}
        </section>

        {asides.length > 0 && (
          <section>
            <h2>Datos apartados</h2>
            <p className="menor">Estaban estropeados y el juego los apartó antes de escribir en su sitio. Puedes descargarlos o borrarlos.</p>
            <ul className="archivo-lista">{asides.map(x => <Row key={x.key} entry={{ id: x.key, name: asideName(x.key) }}
              onExport={() => download(`apartado-${asideName(x.key)}`, x.raw)}
              onDelete={() => setDoomed({ what: `la copia apartada (${asideName(x.key).toLowerCase()})`, warning: 'No se puede recuperar. No afecta a lo que tienes guardado ahora.', remove: () => lib.deleteAside(x.key) })} />)}</ul>
          </section>
        )}
      </main>
      {incoming && <ImportDialog key={incoming.name} incoming={incoming} onClose={() => { setIncoming(null); setLists(read()) }} />}
      {doomed && (
        <Dialog title={`¿Borrar ${doomed.what}?`} onClose={() => setDoomed(null)}>
          <p>{doomed.warning}</p>
          <div className="fila"><Button kind="peligro" icon="papelera" onClick={() => erase(doomed)}>Borrar</Button><Button kind="suave" onClick={() => setDoomed(null)}>Cancelar</Button></div>
        </Dialog>
      )}
    </div>
  )
}

/** `marea/v1/apartado/partida/campana/1` se enseña como «Partida». */
const ASIDE: Record<string, string> = { partida: 'Partida', marcas: 'Mejores marcas', progreso: 'Progreso de la campaña', preferencias: 'Ajustes', borrador: 'Borrador del editor' }
const asideName = (key: string): string => ASIDE[key.split('/')[3] ?? ''] ?? 'Datos'

function Row({ entry: x, onWatch, onExport, onDelete }: { entry: ReplayEntry | { id: string; name: string }; onWatch?: () => void; onExport: () => void; onDelete: () => void }) {
  if ('name' in x || x.status === 'danada') {
    const name = 'name' in x ? x.name : 'Repetición que no se puede abrir'
    return (
      <li className="ilegible">
        <Icon name="aviso" size={18} />
        <div><b>{name}</b>{'message' in x && <small>{x.message}</small>}</div>
        <span className="fila"><Button icon="exportar" onClick={onExport}>Descargar</Button><button className="icono" onClick={onDelete} aria-label={`Borrar: ${name}`} title="Borrar"><Icon name="papelera" /></button></span>
      </li>
    )
  }
  const { win, people: safe, score } = x.result, about = `${x.title}, ${dateText(x.savedAt)}`
  return (
    <li>
      <span className={cx('archivo-senal', win ? 'ganada' : 'perdida')}><Icon name={win ? 'hecho' : 'cerrar'} size={13} /></span>
      <div><b>{x.title}</b><small>{[!x.title.startsWith(x.mission) && x.mission, GAME_MODE[x.mode], x.mode === 'campana' && DIFFICULTIES[x.difficulty].name, dateText(x.savedAt)].filter(Boolean).join(' · ')}</small></div>
      <p><b>{win ? 'Ganada' : 'Perdida'}</b><small>{people(safe)} a salvo · {score} puntos</small></p>
      <span className="fila">
        <Button icon="jugar" onClick={onWatch} aria-label={`Ver ${about}`}>Ver</Button>
        <button className="icono" onClick={onExport} aria-label={`Exportar ${about}`} title="Exportar"><Icon name="exportar" /></button>
        <button className="icono" onClick={onDelete} aria-label={`Borrar ${about}`} title="Borrar"><Icon name="papelera" /></button>
      </span>
    </li>
  )
}
