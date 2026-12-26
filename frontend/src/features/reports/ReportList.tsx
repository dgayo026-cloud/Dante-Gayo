import { useQuery } from '@tanstack/react-query'
import { Link } from 'react-router'
import { api } from '@/api/client'
import { keys } from '@/api/queries'
import type { Report } from '@/api/types'
import { fmtDate } from '@/features/library/format'
import { t } from '@/i18n'
import { Empty, ErrorBox, Loading, Status } from '@/ui'
import './reports.css'

export function ReportList({ filters, empty, keep }: { filters: Parameters<typeof api.reports>[0]; empty: string; /** Lo que el servidor no sabe filtrar. */ keep?: (r: Report) => boolean }) {
  const q = useQuery({ queryKey: keys.reports(filters), queryFn: () => api.reports(filters), enabled: !!filters.project_id })
  if (q.isError) return <ErrorBox error={q.error} onRetry={() => void q.refetch()} />
  if (!q.data) return <Loading height={100} />
  const list = keep ? q.data.filter(keep) : q.data
  if (!list.length) return <Empty title={t('informes.sin_informes')}>{empty}</Empty>
  return (
    <ul className="rl">{list.map((r) => (
      <li key={r.id}><Link to={`/informes/${r.id}`}>
        <span className="rl-name"><strong className="truncate">{r.title}</strong><span className="small muted">{t(`informes.tipo_${r.kind}`)} · {t('informes.version_n', { n: r.version })} · {fmtDate(r.updated_at)}</span></span>
        {r.stale ? <Status tone="warn">{t('informes.datos_cambiados')}</Status> : <Status tone="good">{t('informes.al_dia')}</Status>}
      </Link></li>
    ))}</ul>
  )
}
