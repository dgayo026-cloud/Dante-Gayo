import { useState } from 'react'
import { cx } from '../common.tsx'
import { Icon } from '../icons.tsx'
import { ImportDialog, readIncoming, type Incoming } from '../replay/ImportDialog.tsx'

/** Elige un fichero y enseña qué es antes de guardar nada. Lo importado va a un borrador nuevo: el abierto no cambia. */
export function ImportButton({ main }: { main?: boolean }) {
  const [incoming, setIncoming] = useState<Incoming | null>(null)
  const take = async (file: File | undefined) => { if (file) setIncoming(await readIncoming(file)) }
  return (
    <>
      <label className={cx('boton', main && 'principal')}><Icon name="importar" /><span>Importar</span>
        <input type="file" className="vh" accept=".json,application/json" onChange={e => { void take(e.target.files?.[0]); e.target.value = '' }} /></label>
      {incoming && <ImportDialog key={incoming.name} incoming={incoming} onClose={() => setIncoming(null)} />}
    </>
  )
}
