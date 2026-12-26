import { useQuery } from '@tanstack/react-query'
import { Download, FileDown, Pencil, Printer, RefreshCw, Trash2 } from 'lucide-react'
import { useState } from 'react'
import { useNavigate, useParams } from 'react-router'
import { api } from '@/api/client'
import { keys, queryClient, refresh, useAction } from '@/api/queries'
import type { Report } from '@/api/types'
import { AssistantBox } from '@/features/assistant/AssistantBox'
import { ExportList } from '@/features/clips/ExportList'
import { useExports } from '@/features/clips/useClips'
import { EvidenceDrawer, type EvidenceRequest } from '@/features/evidence/EvidenceDrawer'
import { fmtDate } from '@/features/library/format'
import type { Edits } from '@/features/reports/edits'
import { ReportBody } from '@/features/reports/ReportBody'
import '@/features/reports/reports.css'
import { t } from '@/i18n'
import { Button, ErrorBox, Input, Loading, Modal, Notice, Select, toast, toastError } from '@/ui'

/** Igual que pulsar el enlace de descarga, desde el botón de un aviso. */
function download(url: string) { const a = document.createElement('a'); a.href = url; a.download = ''; a.click() }

export function Component() {
  const { reportId = '' } = useParams()
  const q = useQuery({ queryKey: keys.report(reportId), queryFn: () => api.report(reportId) })
  if (q.isError) return <div className="page"><ErrorBox error={q.error} onRetry={() => void q.refetch()} /></div>
  if (!q.data) return <div className="page"><Loading height={420} /></div>
  return <ReportView key={q.data.id} report={q.data} />
}

function ReportView({ report }: { report: Report }) {
  const go = useNavigate()
  const [editing, setEditing] = useState(false)
  const [title, setTitle] = useState(report.title)
  const [confirm, setConfirm] = useState(false)
  const [evidence, setEvidence] = useState<EvidenceRequest | null>(null)
  const exports = useExports({ project_id: report.project_id }).data?.filter((e) => e.kind === 'report_html' && e.params.report_id === report.id) ?? []
  const put = (r: Report) => { queryClient.setQueryData(keys.report(r.id), r); refresh(['reports']) }
  const saving = ['informe', report.id]
  const save = useAction((b: { title?: string; edits?: Edits }) => api.updateReport(report.id, b), {
    // Dos cambios seguidos parten el uno del otro, no del informe de antes, y se guardan en orden. La respuesta del primero no pisa al segundo.
    mutationKey: saving, scope: { id: saving.join() },
    onMutate: (b) => { queryClient.setQueryData<Report>(keys.report(report.id), (old) => old && { ...old, ...b }) },
    onSuccess: (r) => { if (queryClient.isMutating({ mutationKey: saving }) === 1) put(r) }, onError: (e) => { toastError(e); refresh(keys.report(report.id)) },
  })
  const again = useAction(() => api.recalcReport(report.id), {
    onSuccess: (r) => { put(r); if (r.id !== report.id) { toast(t('informes.version_nueva', { n: r.version })); void go(`/informes/${r.id}`) } else toast(t('informes.recalculado')) },
  })
  const send = useAction(() => api.exportReport(report.id), { onSuccess: (item) => { refresh(['exports'], ['report'], ['reports']); toast(t('informes.informe_exportado'), item.url ? { action: { label: t('comun.descargar'), run: () => download(item.url!) } } : {}) } })
  const remove = useAction(() => api.deleteReport(report.id), { onSuccess: () => { refresh(['reports']); void go(report.match_ids[0] ? `/partido/${report.match_ids[0]}/informes` : '/') } })
  const file = exports.find((e) => e.status === 'done' && e.url)
  const last = Math.max(report.version, ...report.versions.map((v) => v.version))

  return (
    <div className="page rp">
      <header className="rp-head">
        <div className="row wrap no-print">
          {report.versions.length > 1 ? <Select className="rp-version" aria-label={t('informes.version')} value={report.id} onChange={(e) => void go(`/informes/${e.target.value}`)}>{report.versions.map((v) => <option key={v.id} value={v.id}>{t('informes.version_n', { n: v.version })} · {fmtDate(v.created_at)}</option>)}</Select> : <span className="small muted">{t('informes.version_n', { n: report.version })}</span>}
          <span className="grow" />
          <Button pressed={editing} icon={<Pencil size={16} />} onClick={() => setEditing(!editing)}>{t(editing ? 'informes.terminar_edicion' : 'comun.editar')}</Button>
          <Button icon={<Printer size={16} />} onClick={() => window.print()}>{t('informes.imprimir')}</Button>
          <Button variant="primary" icon={<FileDown size={16} />} busy={send.isPending} onClick={() => send.mutate()}>{t('comun.exportar')}</Button>
          {file && <a className="btn ghost" href={file.url!} download title={t('informes.exp_descargar', { x: file.title })}><Download size={16} aria-hidden />{t('informes.ultimo_exportado')}{file.stale && <span className="xs muted"> · {t('informes.exp_vieja')}</span>}</a>}
          <Button variant="ghost" icon={<Trash2 size={16} />} aria-label={t('informes.borrar_informe')} title={t('informes.borrar_informe')} onClick={() => setConfirm(true)} />
        </div>
        {editing ? <Input className="rp-title" aria-label={t('informes.titulo')} value={title} maxLength={300} onChange={(e) => setTitle(e.target.value)} onBlur={() => { if (title.trim() && title !== report.title) save.mutate({ title: title.trim() }); else setTitle(report.title) }} /> : <h1>{report.title}</h1>}
        <p className="small muted">{t(`informes.tipo_${report.kind}`)} · {t('informes.calculado_el', { fecha: fmtDate(report.content.generated_at, 'long') })} · {t('informes.origen', { revision: Object.values(report.source_revisions).join(', '), criterios: report.content.criteria_version })}</p>
      </header>
      {report.stale && report.version === last && <Notice tone="warn" action={<Button size="sm" icon={<RefreshCw size={15} />} busy={again.isPending} onClick={() => again.mutate()}>{t('informes.recalcular')}</Button>}>{t(report.exported ? 'informes.viejo_exportado' : 'informes.viejo')}</Notice>}
      {report.version < last && <Notice action={<Button size="sm" onClick={() => void go(`/informes/${report.versions.find((v) => v.version === last)!.id}`)}>{t('informes.ir_ultima')}</Button>}>{t('informes.version_antigua')}</Notice>}
      {editing && <p className="small muted no-print">{t('informes.editar_ayuda')}</p>}
      <ReportBody report={report} editing={editing} onEdits={(edits) => save.mutate({ edits })} onEvidence={setEvidence} />
      {exports.length > 0 && <section className="rp-section no-print"><h2>{t('informes.exportaciones')}</h2><ExportList items={exports} /></section>}
      {report.match_ids.length > 0 && <div className="no-print rp-ask"><AssistantBox matchIds={report.match_ids} playerId={report.player_id} teamId={report.kind === 'team' ? report.team_id : null} onEvidence={setEvidence} /></div>}
      <Modal open={confirm} title={t('informes.borrar_informe')} onClose={() => setConfirm(false)} footer={<><Button onClick={() => setConfirm(false)}>{t('comun.cancelar')}</Button><Button variant="danger" busy={remove.isPending} onClick={() => remove.mutate()}>{t('informes.borrar_informe')}</Button></>}>{t('informes.borrar_informe_texto')}</Modal>
      <EvidenceDrawer request={evidence} onClose={() => setEvidence(null)} />
    </div>
  )
}
