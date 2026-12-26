/** Traer jugadas de un archivo. Primero se comprueba sin guardar nada: se ve qué entra y qué fila falla. */
import { useQuery } from '@tanstack/react-query'
import { Upload } from 'lucide-react'
import { useState } from 'react'
import { api } from '@/api/client'
import { refreshMatch, useAction } from '@/api/queries'
import type { Id, ImportResult } from '@/api/types'
import { t, tn } from '@/i18n'
import { Button, Check, ErrorBox, Loading, Modal, Notice } from '@/ui'
import { toastUndo } from './edits'

interface Source { name: string; format: 'csv' | 'json'; content: string }

/** Excel en español guarda a menudo el CSV en Windows-1252: leído como UTF-8, las tildes se perderían. */
export function decode(bytes: ArrayBuffer): string {
  try { return new TextDecoder('utf-8', { fatal: true }).decode(bytes) } catch { return new TextDecoder('windows-1252').decode(bytes) }
}

export function ImportEvents({ matchId, assetId, onClose }: { matchId: Id; assetId: Id; onClose: () => void }) {
  const [source, setSource] = useState<Source | null>(null)
  const [players, setPlayers] = useState(false)
  const body = source && { format: source.format, content: source.content, asset_id: assetId, create_players: players }
  const check = useQuery({ queryKey: ['importar', matchId, assetId, source, players], queryFn: () => api.importEvents(matchId, { ...body!, dry_run: true }), enabled: !!body, gcTime: 0, staleTime: Infinity, retry: false, placeholderData: (old) => old })
  const save = useAction(() => api.importEvents(matchId, { ...body!, dry_run: false }), {
    onSuccess: (r) => { refreshMatch(matchId); void toastUndo(matchId, tn('editor.importados', r.created + r.updated)); onClose() },
  })
  const pick = async (file: File | undefined) => { if (file) setSource({ name: file.name, format: /\.json$/i.test(file.name) ? 'json' : 'csv', content: decode(await file.arrayBuffer()) }) }
  const r = check.data, n = r ? r.created + r.updated : 0
  return (
    <Modal open title={t('editor.importar_titulo')} onClose={onClose}
      footer={<><Button onClick={onClose}>{t('comun.cancelar')}</Button><Button variant="primary" busy={save.isPending} disabled={!n || check.isFetching || check.isError} onClick={() => save.mutate()}>{n ? tn('editor.importar_n', n) : t('editor.importar_boton')}</Button></>}>
      <p className="small muted">{t('editor.importar_ayuda')}</p>
      <label className="btn ed-file"><Upload size={16} aria-hidden />{source?.name ?? t('editor.importar_elegir')}
        <input type="file" className="sr-only" accept=".csv,.json,text/csv,application/json" onChange={(e) => { void pick(e.target.files?.[0]); e.target.value = '' }} /></label>
      {source && <Check label={t('editor.importar_crear_jugadores')} checked={players} onChange={(e) => setPlayers(e.target.checked)} />}
      {check.isError && <ErrorBox error={check.error} />}
      {source && check.isPending && <Loading height={60} />}
      {r && !check.isError && <Summary r={r} />}
    </Modal>
  )
}

function Summary({ r }: { r: ImportResult }) {
  const facts = [r.created && tn('editor.importar_nuevas', r.created), r.updated && tn('editor.importar_cambian', r.updated), r.skipped && tn('editor.importar_iguales', r.skipped)].filter(Boolean).join(' · ')
  return (
    <div className="col" style={{ gap: 8 }} role="status">
      <p className="small"><strong>{facts || t('editor.importar_nada')}</strong></p>
      <Rows title={tn('editor.importar_errores', r.errors.length)} tone="bad" rows={r.errors} />
      <Rows title={tn('editor.importar_avisos', r.warnings.length)} tone="warn" rows={r.warnings} />
    </div>
  )
}
function Rows({ title, tone, rows }: { title: string; tone: 'bad' | 'warn'; rows: ImportResult['warnings'] }) {
  if (!rows.length) return null
  return <Notice tone={tone}><strong>{title}</strong><ul className="ed-rows">{rows.map((x, i) => <li key={i}>{x.row > 0 && <span className="num">{t('editor.importar_fila', { n: x.row })} </span>}{x.message}</li>)}</ul></Notice>
}
