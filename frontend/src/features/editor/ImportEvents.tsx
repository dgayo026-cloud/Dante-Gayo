/** Traer jugadas de un archivo. Primero se comprueba sin guardar nada: se ve qué entra y qué fila falla. */
import { useQuery } from '@tanstack/react-query'
import { ExternalLink, Upload } from 'lucide-react'
import { useState } from 'react'
import { api } from '@/api/client'
import { refreshMatch, useAction } from '@/api/queries'
import type { Id, ImportResult } from '@/api/types'
import { t, tn } from '@/i18n'
import { Button, Check, ErrorBox, Loading, Modal, Notice } from '@/ui'
import { useEditor } from './context'
import { toastUndo } from './edits'
import { ImportMap } from './ImportMap'
import { draftOf, lacks, mappingOf, renames, type Draft } from './importMapping'
import { editorUrl } from './openInEditor'
import './importEvents.css'

interface Source { name: string; format: 'csv' | 'json'; content: string }

/** Excel en español guarda a menudo el CSV en Windows-1252: leído como UTF-8, las tildes se perderían. */
export function decode(bytes: ArrayBuffer): string {
  try { return new TextDecoder('utf-8', { fatal: true }).decode(bytes) } catch { return new TextDecoder('windows-1252').decode(bytes) }
}

export function ImportEvents({ matchId, assetId, onClose }: { matchId: Id; assetId: Id; onClose: () => void }) {
  const { match } = useEditor()
  const [source, setSource] = useState<Source | null>(null)
  const [players, setPlayers] = useState(false)
  const [edited, setEdited] = useState<Draft | null>(null), [checking, setChecking] = useState(false)
  // Las columnas de las que salen nombres y tipos, si la persona las ha cambiado: el servidor los vuelve a leer con ellas.
  const [columns, setColumns] = useState<Draft['columns']>()
  const look = useQuery({
    queryKey: ['mirar-archivo', matchId, source, columns], enabled: !!source, gcTime: 0, staleTime: Infinity, retry: false,
    queryFn: () => api.inspectEvents(matchId, { format: source!.format, content: source!.content, ...(columns && { columns }) }), placeholderData: (old) => (columns ? old : undefined),
  })
  const ours = !!look.data?.ours, inspection = look.data && !ours ? look.data : null
  const draft = inspection && (edited ?? draftOf(inspection))
  const missing = draft && inspection ? lacks(draft, inspection, match.periods.length) : []
  const mapping = draft && inspection && !missing.length ? mappingOf(draft, inspection) : undefined
  const body = source && { format: source.format, content: source.content, asset_id: assetId, create_players: players, ...(mapping && { mapping }) }
  const check = useQuery({
    queryKey: ['importar', matchId, assetId, source, players, mapping], enabled: !!body && (ours || (checking && !!mapping && !look.isFetching)), gcTime: 0, staleTime: Infinity, retry: false,
    queryFn: () => api.importEvents(matchId, { ...body!, dry_run: true }), placeholderData: ours ? (old) => old : undefined,
  })
  const save = useAction(() => api.importEvents(matchId, { ...body!, dry_run: false }), {
    onSuccess: (r) => { refreshMatch(matchId); void toastUndo(matchId, tn(ours ? 'editor.importados' : 'editor.importadas_propuestas', r.created + r.updated)); onClose() },
  })
  const pick = async (file: File | undefined) => {
    if (!file) return
    setEdited(null); setColumns(undefined); setChecking(false)
    setSource({ name: file.name, format: /\.json$/i.test(file.name) ? 'json' : 'csv', content: decode(await file.arrayBuffer()) })
  }
  const change = (d: Draft) => { if (draft && renames(draft.columns, d.columns)) setColumns(d.columns); setEdited(d) }
  const choosing = !!inspection && !checking
  const r = check.data, n = r ? r.created + r.updated : 0
  return (
    <Modal open wide={!!inspection} title={t('editor.importar_titulo')} onClose={onClose}
      footer={<>
        {choosing && missing.length > 0 && <span className="small im-missing" role="status">{t(missing[0])}</span>}
        {checking ? <Button key="volver" onClick={() => setChecking(false)}>{t('editor.mapa_volver')}</Button> : <Button onClick={onClose}>{t('comun.cancelar')}</Button>}
        {choosing ? <Button key="comprobar" variant="primary" disabled={!mapping || look.isFetching} onClick={() => setChecking(true)}>{t('editor.mapa_comprobar')}</Button>
          : <Button variant="primary" busy={save.isPending} disabled={!n || check.isFetching || check.isError} onClick={() => save.mutate()}>{n ? tn('editor.importar_n', n) : t('editor.importar_boton')}</Button>}
      </>}>
      {!checking && <>
        <p className="small muted">{t('editor.importar_ayuda')}</p>
        <label className="btn ed-file"><Upload size={16} aria-hidden />{source?.name ?? t('editor.importar_elegir')}
          <input type="file" className="sr-only" accept=".csv,.json,text/csv,application/json" onChange={(e) => { void pick(e.target.files?.[0]); e.target.value = '' }} /></label>
      </>}
      {ours && <Check label={t('editor.importar_crear_jugadores')} checked={players} onChange={(e) => setPlayers(e.target.checked)} />}
      {look.isError && <ErrorBox error={look.error} />}
      {choosing && draft && <ImportMap inspection={inspection} draft={draft} onChange={change} />}
      {check.isError && <ErrorBox error={check.error} />}
      {source && (look.isPending || (!choosing && !look.isError && check.isPending)) && <Loading height={60} />}
      {r && !choosing && !check.isError && <Summary r={r} matchId={matchId} foreign={!ours} />}
    </Modal>
  )
}

function Summary({ r, matchId, foreign }: { r: ImportResult; matchId: Id; foreign: boolean }) {
  const facts = [r.created && tn('editor.importar_nuevas', r.created), r.updated && tn('editor.importar_cambian', r.updated), r.skipped && tn(foreign ? 'editor.importar_fuera' : 'editor.importar_iguales', r.skipped)].filter(Boolean).join(' · ')
  const twins = r.possible_duplicates ?? []
  return (
    <div className="col" style={{ gap: 8 }} role="status">
      <p className="small"><strong>{facts || t('editor.importar_nada')}</strong>{foreign && ` ${t('editor.mapa_de_total', { n: r.total })}`}</p>
      {foreign && r.created + r.updated > 0 && <p className="small">{t('editor.mapa_propuestas')}</p>}
      <Rows title={tn('editor.importar_errores', r.errors.length)} tone="bad" rows={r.errors} />
      {twins.length > 0 && (
        <Notice tone="warn"><strong>{tn('editor.mapa_repetidas', twins.length)}</strong><p className="small">{t('editor.mapa_repetidas_ayuda')}</p>
          <ul className="ed-rows">{twins.map((x) => (
            <li key={`${x.row}:${x.event_id}`}><span className="im-twin"><span><span className="num">{t('editor.importar_fila', { n: x.row })} </span>{x.message}</span>
              {/* En otra pestaña: aquí se perdería lo que ya se ha dicho del archivo. */}
              <a href={editorUrl(matchId, { evento: x.event_id })} target="_blank" rel="noreferrer">{t('editor.mapa_ver_video')} <ExternalLink size={13} aria-hidden /><span className="sr-only"> {t('editor.mapa_otra_pestana')}</span></a></span></li>
          ))}</ul></Notice>
      )}
      <Rows title={tn('editor.importar_avisos', r.warnings.length)} tone="warn" rows={r.warnings} />
    </div>
  )
}
function Rows({ title, tone, rows }: { title: string; tone: 'bad' | 'warn'; rows: ImportResult['warnings'] }) {
  if (!rows.length) return null
  return <Notice tone={tone}><strong>{title}</strong><ul className="ed-rows">{rows.map((x, i) => <li key={i}>{x.row > 0 && <span className="num">{t('editor.importar_fila', { n: x.row })} </span>}{x.message}</li>)}</ul></Notice>
}
