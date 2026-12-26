import { Link } from 'react-router'
import { useEvents } from '@/api/queries'
import { EDITOR_FILTERS } from '@/features/editor/edits'
import { typeOf, useTaxonomy } from '@/features/editor/taxonomy'
import { isPreparing, VideoTrouble } from '@/features/player/VideoTrouble'
import { Receiving } from '@/features/receiving/Receiving'
import { t } from '@/i18n'
import { Empty, ErrorBox, Loading } from '@/ui'
import { useMatchContext } from './AppShell'
import '@/features/editor/editor.css'

export function Component() {
  const match = useMatchContext()
  const events = useEvents(match.id, EDITOR_FILTERS)
  const tax = useTaxonomy(match.project_id)
  const broken = match.assets.find((a) => !isPreparing(a))
  if (broken && !match.assets.some((a) => a.play_url)) return <div className="br-empty"><VideoTrouble asset={broken} /></div>
  if (!match.assets.some((a) => a.play_url)) return <div className="br-empty"><Empty title={t(match.assets.length ? 'editor.video_preparando' : 'editor.sin_video')} action={<Link className="btn primary" to={`/partido/${match.id}/configurar`}>{t(match.assets.length ? 'editor.sin_video_ver' : 'editor.sin_video_accion')}</Link>}>{t(match.assets.length ? 'editor.video_preparando_ayuda' : 'editor.sin_video_ayuda')}</Empty></div>
  if (events.isError || tax.isError) return <div className="br-empty"><ErrorBox error={events.error ?? tax.error} onRetry={() => { void events.refetch(); void tax.refetch() }} /></div>
  if (!events.data || !tax.taxonomy) return <Loading height={480} />
  if (!typeOf(tax.taxonomy, 'reception')) return <div className="br-empty"><Empty title={t('editor.br_sin_tipo')}>{t('editor.br_sin_tipo_ayuda')}</Empty></div>
  return <Receiving key={match.id} match={match} tax={tax.taxonomy} events={events.data} />
}
