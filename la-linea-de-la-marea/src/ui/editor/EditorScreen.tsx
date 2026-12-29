import { useState } from 'react'
import { useApp } from '../app/context.ts'
import { download } from '../app/files.ts'
import { Button } from '../common.tsx'
import '../replay/replay.css'
import { DraftList } from './DraftList.tsx'
import './editor.css'
import { Workbench } from './Workbench.tsx'

/** Editor de escenarios. Sin borrador, enseña la lista. */
export function EditorScreen({ draft }: { draft?: string }) {
  return draft === undefined ? <DraftList /> : <Open id={draft} />
}

function Open({ id }: { id: string }) {
  const app = useApp(), [loaded] = useState(() => app.lib.loadDraft(id))
  if (loaded.status === 'ok') return <Workbench id={id} stored={loaded} />
  return (
    <main className="averia">
      <h1>{loaded.status === 'vacia' ? 'Este borrador ya no está' : 'No se puede abrir este borrador'}</h1>
      <p>{loaded.status === 'vacia' ? 'Se ha borrado de este navegador. Los demás siguen en la lista.' : `${loaded.message} Descarga una copia si quieres conservarlo.`}</p>
      <div className="fila">
        <Button kind="principal" icon="atras" onClick={() => app.go({ at: 'editor' })}>Ver los borradores</Button>
        {loaded.status === 'danada' && <Button icon="exportar" onClick={() => download(`borrador-ilegible-${id}`, loaded.raw)}>Descargar una copia</Button>}
      </div>
    </main>
  )
}
