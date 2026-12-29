import { useMemo, useRef, useState } from 'react'
import type { Scenario } from '../../engine/index.ts'
import { makeScenarioFile } from '../../persistence/format.ts'
import type { DraftEntry } from '../../persistence/library.ts'
import { CAMPAIGN } from '../../scenarios/campaign.ts'
import { drawable, duplicate } from '../../scenarios/draft.ts'
import { dateText, people, turns } from '../../text/es.ts'
import { StillMap } from '../app/Backdrop.tsx'
import { useApp } from '../app/context.ts'
import { download, downloadFile } from '../app/files.ts'
import { Button, Dialog } from '../common.tsx'
import { Icon } from '../icons.tsx'
import { forget } from './bench.ts'
import { ImportButton } from './ImportButton.tsx'

/** Borradores guardados y misiones de las que partir. */
export function DraftList() {
  const app = useApp(), { lib } = app
  const [list, setList] = useState(() => lib.drafts())
  /** Borrador o misión cuyo plano se ve al lado. */
  const [shown, setShown] = useState<{ draft: string } | { mission: number }>(() => { const d = list.find(x => x.status === 'ok'); return d ? { draft: d.id } : { mission: 0 } })
  const [doomed, setDoomed] = useState<DraftEntry | null>(null), [error, setError] = useState<string | null>(null)
  const title = useRef<HTMLHeadingElement>(null)
  const read = (id: string) => { const r = lib.loadDraft(id); return r.status === 'ok' ? r.scenario : null }
  const preview = useMemo(() => drawable(('draft' in shown ? read(shown.draft) : null) ?? CAMPAIGN['mission' in shown ? shown.mission : 0]!.scenario), [shown, list])

  const copy = (source: Scenario) => {
    const r = lib.saveDraft(duplicate(source, lib.drafts().flatMap(d => (d.status === 'ok' ? [read(d.id)].filter(x => x !== null) : []))))
    if (r.ok) app.go({ at: 'editor', draft: r.id })
    else setError(r.reason === 'lleno' ? 'No queda sitio en este navegador. Borra algún borrador o alguna repetición y vuelve a probar.' : 'Este navegador no deja guardar datos, y el editor guarda cada borrador en él. Prueba fuera de la navegación privada.')
  }
  /** La lista solo lee la cabecera: al abrir el borrador entero puede verse que no vale. */
  const using = (id: string, use: (s: Scenario) => void) => { const s = read(id); if (s) use(s); else setList(lib.drafts()) }

  return (
    <div className="borradores">
      <StillMap scenario={preview} />
      <main className="borradores-hoja">
        <header className="fila"><Button kind="suave" icon="atras" onClick={() => app.go({ at: 'portada' })}>Portada</Button></header>
        <h1 ref={title} tabIndex={-1}>Editor de escenarios</h1>
        {error && <p className="alerta" role="alert"><Icon name="aviso" />{error}</p>}
        <section>
          <div className="borradores-titulo"><h2>Tus borradores</h2><ImportButton /></div>
          {list.length ? <ul className="borradores-lista">{list.map(d => d.status === 'ok' ? (
            <li key={d.id} onPointerEnter={() => setShown({ draft: d.id })} onFocus={() => setShown({ draft: d.id })}>
              <button className="borrador" onClick={() => app.go({ at: 'editor', draft: d.id })}><b>{d.name || 'Escenario sin nombre'}</b><small>Cambiado el {dateText(d.savedAt)}</small></button>
              <span className="fila">
                <button className="icono" onClick={() => using(d.id, copy)} aria-label={`Duplicar ${d.name}`} title="Duplicar"><Icon name="copiar" /></button>
                <button className="icono" onClick={() => using(d.id, s => downloadFile(s.name || 'escenario', makeScenarioFile(s)))} aria-label={`Exportar ${d.name}`} title="Exportar"><Icon name="exportar" /></button>
                <button className="icono" onClick={() => setDoomed(d)} aria-label={`Borrar ${d.name}`} title="Borrar"><Icon name="papelera" /></button>
              </span>
            </li>
          ) : (
            <li key={d.id} className="ilegible"><Icon name="aviso" size={18} /><div><b>Borrador que no se puede abrir</b><small>{d.message}</small></div>
              <span className="fila"><Button icon="exportar" onClick={() => download(`borrador-ilegible-${d.id}`, d.raw)}>Descargar</Button><button className="icono" onClick={() => setDoomed(d)} aria-label="Borrar el borrador que no se puede abrir" title="Borrar"><Icon name="papelera" /></button></span></li>
          ))}</ul> : <p className="consejo">Todavía no tienes ninguno. Parte de una misión: se copia entera y cambias lo que quieras, sin tocar la original.</p>}
        </section>
        <section>
          <h2>Partir de una misión</h2>
          <ul className="borradores-lista">{CAMPAIGN.map(({ scenario: m }, i) => (
            <li key={m.id} onPointerEnter={() => setShown({ mission: i })} onFocus={() => setShown({ mission: i })}>
              <div><b>{m.name}</b><small>{m.stations.length} estaciones, {m.trains.length} trenes, {turns(m.turns)}. Pide salvar a {people(m.objective)}.</small></div>
              <Button icon="copiar" onClick={() => copy(m)} aria-label={`Duplicar ${m.name}`}>Duplicar</Button>
            </li>
          ))}</ul>
        </section>
      </main>
      {doomed && (
        <Dialog title={doomed.status === 'ok' ? `¿Borrar ${doomed.name || 'este borrador'}?` : '¿Borrar el borrador que no se puede abrir?'} onClose={() => setDoomed(null)}>
          <p>No se puede recuperar. Si lo quieres conservar, {doomed.status === 'ok' ? 'expórtalo' : 'descárgalo'} antes.</p>
          <div className="fila"><Button kind="peligro" icon="papelera" onClick={() => {
            lib.deleteDraft(doomed.id)
            forget(doomed.id)
            setDoomed(null)
            const left = lib.drafts(), next = left.find(x => x.status === 'ok')
            setList(left)
            setShown(next ? { draft: next.id } : { mission: 0 })
            requestAnimationFrame(() => title.current?.focus())
          }}>Borrar</Button><Button kind="suave" onClick={() => setDoomed(null)}>Cancelar</Button></div>
        </Dialog>
      )}
    </div>
  )
}
