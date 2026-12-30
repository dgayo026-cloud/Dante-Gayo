import { useQuery } from '@tanstack/react-query'
import { Download } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router'
import { api } from '@/api/client'
import { refresh, useAction } from '@/api/queries'
import type { Id } from '@/api/types'
import { JobRow } from '@/features/jobs/JobRow'
import { ModelsDownload } from '@/features/jobs/ModelsDownload'
import { isActive, relevantJobs, useJobs } from '@/features/jobs/useJobs'
import { fmtBytes } from '@/features/library/format'
import { fmtNumber, t } from '@/i18n'
import { Button, Check, ErrorBox, Field, Loading, Select, Status, toast } from '@/ui'

export function ModelsSection() {
  const q = useQuery({ queryKey: ['hardware'], queryFn: api.hardware, staleTime: 60_000 })
  if (q.isPending) return <Loading height={240} />
  if (q.isError) return <ErrorBox error={q.error} onRetry={() => void q.refetch()} />
  const h = q.data
  return (
    <div className="col">
      <p className="muted small">{t('biblioteca.modelos_texto')}</p>
      <dl className="aj-facts">
        <div><dt>{t('biblioteca.equipo_sistema')}</dt><dd>{h.platform}</dd></div>
        <div><dt>{t('biblioteca.equipo_nucleos')}</dt><dd className="num">{h.cpu_count}</dd></div>
        <div><dt>{t('biblioteca.equipo_memoria')}</dt><dd className="num">{h.memory_gb === null ? '–' : `${fmtNumber(h.memory_gb)} GB`}</dd></div>
        <div><dt>{t('biblioteca.equipo_calculo')}</dt><dd>{h.providers.map((p) => p.replace(/ExecutionProvider$/, '')).join(', ')}</dd></div>
      </dl>
      <h3>{t('biblioteca.modelos_titulo')}</h3>
      <div className="lib-table"><table className="table aj-stack">
        <thead><tr><th>{t('biblioteca.modelo')}</th><th>{t('biblioteca.modelo_licencia')}</th><th className="right">{t('biblioteca.modelo_tamano')}</th><th>{t('biblioteca.filtro_estado')}</th></tr></thead>
        <tbody>{h.models.map((m) => (
          <tr key={m.id}><td><strong>{m.name}</strong><p className="small muted">{m.note}</p><p className="xs muted">{m.source}</p></td><td className="aj-short">{m.license}</td><td className="right num aj-short">{fmtNumber(m.size_mb, 0)} MB</td>
            <td className="aj-short">{m.installed ? <Status tone="good">{t('biblioteca.modelo_instalado')}</Status> : <Status tone="idle">{t('biblioteca.modelo_sin_instalar')}</Status>}</td></tr>
        ))}</tbody>
      </table></div>
      <ModelsDownload hardware={h} />
      <h3>{t('biblioteca.perfiles_titulo')}</h3>
      <div className="lib-table"><table className="table aj-stack">
        <thead><tr><th>{t('biblioteca.perfil')}</th><th>{t('biblioteca.perfil_coste')}</th><th>{t('biblioteca.filtro_estado')}</th></tr></thead>
        <tbody>{h.profiles.map((p) => (
          <tr key={p.id}><td><strong>{p.label}</strong><p className="small muted">{p.description}</p></td>
            <td>{p.cost.minutes_per_minute === null ? <span className="muted">{t('biblioteca.coste_sin_medir')}</span> : <><span className="num">{t('biblioteca.coste_por_minuto', { n: fmtNumber(p.cost.minutes_per_minute, 2) })}</span>{p.cost.measured_on && <p className="xs muted">{t('biblioteca.coste_medido', { donde: p.cost.measured_on })}</p>}</>}</td>
            <td className="aj-state">{p.available ? <Status tone="good">{t('biblioteca.perfil_disponible')}</Status> : <><Status tone="idle">{t('comun.no_disponible')}</Status><p className="xs muted">{p.unavailable_reason}</p></>}</td></tr>
        ))}</tbody>
      </table></div>
    </div>
  )
}

/** Un nombre de archivo, listo para pegar en el terminal: «copia (1).zip» sin comillas no llega al programa. */
const shellWord = (name: string) => (/^[\w.-]+$/.test(name) ? name : `'${name.replaceAll("'", "'\\''")}'`)
const Command = ({ children }: { children: string }) => (
  <span className="row wrap aj-command"><code>{children}</code>
    <Button size="sm" onClick={() => void navigator.clipboard.writeText(children).then(() => toast(t('biblioteca.copiado')), () => toast(t('biblioteca.copiar_no'), { tone: 'warn' }))}>{t('comun.copiar')}</Button></span>
)

export function StorageSection() {
  const q = useQuery({ queryKey: ['storage'], queryFn: api.storage })
  const health = useQuery({ queryKey: ['health'], queryFn: api.health })
  if (q.isPending) return <Loading height={240} />
  if (q.isError) return <ErrorBox error={q.error} onRetry={() => void q.refetch()} />
  const s = q.data
  const total = (m: (typeof s.matches)[number]) => m.originals_bytes + m.derived_bytes + m.exports_bytes
  const facts = [['originales', s.originals_bytes], ['derivados', s.derived_bytes], ['exportaciones', s.exports_bytes], ['datos', s.db_bytes], ['libre', s.free_bytes]] as const
  return (
    <div className="col">
      <dl className="aj-facts">{facts.map(([k, v]) => <div key={k}><dt>{t(`biblioteca.espacio_${k}`)}</dt><dd className="num">{fmtBytes(v)}</dd></div>)}</dl>
      <p className="small muted">{t('biblioteca.espacio_texto')}</p>
      {health.data && <p className="small">{t('biblioteca.espacio_carpeta')} <code>{health.data.data_dir}</code></p>}
      {s.matches.length === 0 ? <p className="muted">{t('biblioteca.espacio_vacio')}</p> : (
        <div className="lib-table"><table className="table">
          <thead><tr><th>{t('biblioteca.tipo_match')}</th><th className="right">{t('biblioteca.espacio_originales')}</th><th className="right">{t('biblioteca.espacio_derivados')}</th><th className="right">{t('biblioteca.espacio_exportaciones')}</th><th className="right">{t('biblioteca.espacio_total')}</th></tr></thead>
          <tbody>{[...s.matches].sort((a, b) => total(b) - total(a)).map((m) => (
            <tr key={m.match_id}><td><Link to={`/partido/${m.match_id}/configurar`}>{m.title}</Link></td>
              <td className="right num">{fmtBytes(m.originals_bytes)}</td><td className="right num">{fmtBytes(m.derived_bytes)}</td><td className="right num">{fmtBytes(m.exports_bytes)}</td><td className="right num"><strong>{fmtBytes(total(m))}</strong></td></tr>
          ))}</tbody>
        </table></div>
      )}
    </div>
  )
}

export function BackupsSection() {
  const q = useQuery({ queryKey: ['backups'], queryFn: api.backups })
  const health = useQuery({ queryKey: ['health'], queryFn: api.health })
  const storage = useQuery({ queryKey: ['storage'], queryFn: api.storage })
  const [video, setVideo] = useState(false)
  // La copia se hace en segundo plano: se puede salir de aquí y, al volver, sigue contando por dónde va.
  const jobs = useJobs().data?.filter((j) => j.kind === 'backup') ?? [], job = relevantJobs(jobs)[0], running = !!job && isActive(job)
  const making = useRef<Id | null>(null)
  const create = useAction(() => api.startBackup(video), { onSuccess: (j) => { making.current = j.id; refresh(['jobs']) } })
  useEffect(() => {
    if (running) making.current = job.id
    else if (making.current && jobs.find((j) => j.id === making.current)?.status === 'done') { making.current = null; refresh(['backups'], ['storage']); toast(t('biblioteca.copia_hecha')) }
  })
  const restore = `${health.data?.program_cd ?? 'cd ~/Dante-Gayo'}/backend && uv run entrelineas restaurar`, last = q.data?.[0]?.name
  const extra = storage.data ? storage.data.originals_bytes + storage.data.derived_bytes + storage.data.exports_bytes : null
  return (
    <div className="col">
      <p className="muted small">{t('biblioteca.copias_texto')}</p>
      {running ? <><JobRow job={job} /><p className="xs muted">{t('biblioteca.copia_mientras')}</p></> : <>
        <Check label={extra === null ? t('biblioteca.copia_con_video') : t('biblioteca.copia_con_video_tamano', { tamano: fmtBytes(extra) })} checked={video} onChange={(e) => setVideo(e.target.checked)} />
        <p className="xs muted">{t(video ? 'biblioteca.copia_video_si' : 'biblioteca.copia_video_no')}</p>
        <div><Button variant="primary" busy={create.isPending} onClick={() => create.mutate()}>{t('biblioteca.copia_crear')}</Button></div>
        {job && <JobRow job={job} />}
      </>}
      {q.isPending ? <Loading height={80} /> : q.isError ? <ErrorBox error={q.error} onRetry={() => void q.refetch()} /> : q.data.length === 0 ? <p className="muted">{t('biblioteca.copias_vacio')}</p> : (
        <div className="lib-table"><table className="table">
          <thead><tr><th>{t('biblioteca.copia')}</th><th>{t('biblioteca.copia_contiene')}</th><th className="right">{t('biblioteca.modelo_tamano')}</th><th><span className="sr-only">{t('biblioteca.col_acciones')}</span></th></tr></thead>
          <tbody>{q.data.map((b) => (
            <tr key={b.name}><td><strong>{new Intl.DateTimeFormat('es', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(b.created_at))}</strong><p className="xs muted aj-break">{b.name}</p></td>
              <td>{t(b.includes_video ? 'biblioteca.copia_todo' : 'biblioteca.copia_datos')}</td><td className="right num">{fmtBytes(b.size_bytes)}</td>
              <td className="right"><a className="btn sm" href={b.url} download><Download size={14} aria-hidden />{t('comun.descargar')}</a></td></tr>
          ))}</tbody>
        </table></div>
      )}
      <h3>{t('biblioteca.restaurar_titulo')}</h3>
      <ol className="aj-steps"><li>{t('biblioteca.restaurar_1')}</li><li>{t(last ? 'biblioteca.restaurar_2' : 'biblioteca.restaurar_2_otro')} <Command>{`${restore} ${last ? shellWord(last) : ''}`}</Command></li>
        <li>{t('biblioteca.restaurar_3')} <Command>{`${restore} --forzar ${last ? shellWord(last) : ''}`}</Command></li></ol>
    </div>
  )
}

export function LanguageSection() {
  return (
    <div className="col">
      <Field label={t('biblioteca.idioma')} hint={t('biblioteca.idioma_texto')}>
        {(p) => <Select {...p} value="es" className="aj-search" onChange={() => undefined}><option value="es">Español</option><option value="ca" disabled>Català · {t('biblioteca.idioma_pendiente')}</option><option value="en" disabled>English · {t('biblioteca.idioma_pendiente')}</option></Select>}
      </Field>
    </div>
  )
}
