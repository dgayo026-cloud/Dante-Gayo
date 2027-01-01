import { useQuery } from '@tanstack/react-query'
import { Upload as UploadIcon } from 'lucide-react'
import { useMemo, useState } from 'react'
import { useNavigate } from 'react-router'
import { api } from '@/api/client'
import { keys, useProject } from '@/api/queries'
import type { Match } from '@/api/types'
import { relevantJobs, useJobs } from '@/features/jobs/useJobs'
import { Filters, useLibraryFilters } from '@/features/library/Filters'
import { ImportDialog } from '@/features/library/ImportDialog'
import { DeleteMatchDialog, EditMatchDialog } from '@/features/library/MatchDialogs'
import { MatchRow, type RowActions } from '@/features/library/MatchRow'
import { useUploads } from '@/features/library/uploads'
import { useFileDrop } from '@/features/library/useFileDrop'
import '@/features/library/library.css'
import { t, tn } from '@/i18n'
import { Button, Empty, ErrorBox, Loading, Select, toast } from '@/ui'

type Order = 'recent' | 'date'
type Dialog = { kind: 'import'; files: File[]; match: Match | null } | { kind: 'edit' | 'delete'; match: Match } | null

export function Component() {
  const project = useProject()
  if (project.isPending) return <div className="page"><Loading height={320} /></div>
  if (!project.project) return <div className="page"><ErrorBox error={project.error} onRetry={() => void project.refetch()} /></div>
  return <Library projectId={project.project.id} />
}

function Library({ projectId }: { projectId: string }) {
  const nav = useNavigate()
  const filter = useLibraryFilters()
  const query = { project_id: projectId, ...filter.filters }
  const all = useQuery({ queryKey: keys.matches({ project_id: projectId }), queryFn: () => api.matches({ project_id: projectId }),
    refetchInterval: (q) => (q.state.data?.length ? false : 5_000) })       // la demostración se crea desde el terminal: que aparezca sola
  const found = useQuery({ queryKey: keys.matches(query), queryFn: () => api.matches(query), placeholderData: (old) => old })
  const health = useQuery({ queryKey: ['health'], queryFn: api.health })
  const jobs = useJobs({ limit: 200 })
  const uploads = useUploads()
  const [order, setOrder] = useState<Order>('recent')
  const [dialog, setDialog] = useState<Dialog>(null)
  const openImport = (files: File[] = [], match: Match | null = null) => setDialog({ kind: 'import', files, match })
  const dragging = useFileDrop((files) => { if (!dialog) openImport(files) }, dialog?.kind !== 'import') && !dialog

  const pending = useMemo(() => relevantJobs(jobs.data ?? []), [jobs.data])
  const list = useMemo(() => [...(found.data ?? [])].sort((a, b) =>
    order === 'date' ? (b.date ?? '').localeCompare(a.date ?? '') || b.created_at.localeCompare(a.created_at) : b.updated_at.localeCompare(a.updated_at)), [found.data, order])

  const onlyDemo = !!all.data?.length && all.data.every((m) => m.origin === 'synthetic')
  const actions: RowActions = { onEdit: (match) => setDialog({ kind: 'edit', match }), onDelete: (match) => setDialog({ kind: 'delete', match }), onAddVideo: (match) => openImport([], match) }

  return (
    <div className="page lib-page">
      <header className="page-head">
        <h1>{t('comun.nav_partidos')}</h1>
        <Button variant="primary" icon={<UploadIcon size={16} />} onClick={() => openImport()}>{t('biblioteca.importar')}</Button>
      </header>

      {all.isPending ? <Loading height={320} /> : all.isError ? <ErrorBox error={all.error} onRetry={() => void all.refetch()} /> : (
        <>
          {!all.data.length && (
            <Empty title={t('biblioteca.vacio_titulo')} action={<Button variant="primary" icon={<UploadIcon size={16} />} onClick={() => openImport()}>{t('biblioteca.importar_boton')}</Button>}>
              <p>{t('biblioteca.vacio_texto')}</p>
              <p className="small">{t('biblioteca.demo_crear')} <code>{`${health.data?.program_cd ?? 'cd ~/Dante-Gayo'} && make demo`}</code></p>
            </Empty>
          )}
          {all.data.length > 0 && (
            <>
              <Filters projectId={projectId} all={all.data} {...filter} />
              <div className="row between lib-count">
                <span className="small muted" role="status">{tn('biblioteca.n_partidos', list.length)}</span>
                <Select aria-label={t('biblioteca.orden')} value={order} onChange={(e) => setOrder(e.target.value as Order)}>
                  <option value="recent">{t('biblioteca.orden_reciente')}</option>
                  <option value="date">{t('biblioteca.orden_fecha')}</option>
                </Select>
              </div>
              {found.isError ? <ErrorBox error={found.error} onRetry={() => void found.refetch()} />
                : list.length === 0 && !found.isPending ? <Empty title={t('biblioteca.sin_resultados')} action={<Button onClick={filter.clear}>{t('biblioteca.filtro_quitar')}</Button>}>{t('biblioteca.sin_resultados_texto')}</Empty>
                : <ul className="lib-list">{list.map((m, i) => (
                  <MatchRow key={m.id} match={m} featured={i === 0 && order === 'recent' && !filter.active} jobs={pending.filter((j) => j.match_id === m.id)} uploads={uploads.filter((u) => u.matchId === m.id)} {...actions} />
                ))}</ul>}
              {onlyDemo && <p className="small muted">{t('biblioteca.solo_demo')}</p>}
            </>
          )}
        </>
      )}

      {dragging && <div className="lib-drop" role="status"><div><UploadIcon size={32} aria-hidden /><strong>{t('biblioteca.soltar_titulo')}</strong><span className="muted">{t('biblioteca.soltar_texto')}</span></div></div>}
      {dialog?.kind === 'import' && (
        <ImportDialog projectId={projectId} initial={dialog.files} match={dialog.match} onClose={() => setDialog(null)} onImported={(id) => {
          setDialog(null)
          toast(t('biblioteca.importado'), { action: { label: t('biblioteca.importado_configurar'), run: () => void nav(`/partido/${id}/configurar?paso=video`) } })
        }} />
      )}
      {dialog?.kind === 'edit' && <EditMatchDialog match={dialog.match} onClose={() => setDialog(null)} />}
      {dialog?.kind === 'delete' && <DeleteMatchDialog match={dialog.match} onClose={() => setDialog(null)} />}
    </div>
  )
}
