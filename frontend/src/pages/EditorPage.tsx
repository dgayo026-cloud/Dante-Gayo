import { Film } from 'lucide-react'
import { Link } from 'react-router'
import { useEvents } from '@/api/queries'
import { EDITOR_FILTERS } from '@/features/editor/edits'
import { useTaxonomy } from '@/features/editor/taxonomy'
import { Workspace } from '@/features/editor/Workspace'
import { isPreparing, VideoTrouble } from '@/features/player/VideoTrouble'
import { t } from '@/i18n'
import { Empty, ErrorBox, Loading } from '@/ui'
import { useMatchContext } from './AppShell'
import '@/features/editor/editor.css'

export function Component() {
  const match = useMatchContext()
  const events = useEvents(match.id, EDITOR_FILTERS)
  const tax = useTaxonomy(match.project_id)
  const ready = match.assets.filter((a) => a.play_url)
  if (!match.assets.length) return <Empty title={t('editor.sin_video')} action={<Link className="btn primary" to={`/partido/${match.id}/configurar`}><Film size={16} aria-hidden />{t('editor.sin_video_accion')}</Link>}>{t('editor.sin_video_ayuda')}</Empty>
  const broken = match.assets.find((a) => !isPreparing(a))
  if (!ready.length && broken) return <div className="ed-pad"><VideoTrouble asset={broken} /></div>
  if (!ready.length) return <Empty title={t('editor.video_preparando')} action={<Link className="btn" to={`/partido/${match.id}/configurar`}>{t('editor.sin_video_ver')}</Link>}>{t('editor.video_preparando_ayuda')}</Empty>
  if (events.isError) return <div className="ed-pad"><ErrorBox error={events.error} onRetry={() => void events.refetch()} /></div>
  if (tax.isError) return <div className="ed-pad"><ErrorBox error={tax.error} onRetry={() => void tax.refetch()} /></div>
  if (!events.data || !tax.taxonomy) return <Loading height={480} />
  return <Workspace key={match.id} match={match} tax={tax.taxonomy} events={events.data} />
}
