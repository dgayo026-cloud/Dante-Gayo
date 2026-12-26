import { useQuery } from '@tanstack/react-query'
import { Download, Play, Star, Upload } from 'lucide-react'
import { Link } from 'react-router'
import { api } from '@/api/client'
import { keys, refresh, useAction } from '@/api/queries'
import type { Clip } from '@/api/types'
import { byMatchOrder } from '@/features/player/matchClock'
import { fmtNumber, t } from '@/i18n'
import { Button, Empty, ErrorBox, Loading, Status, toast } from '@/ui'
import { useEditor } from './context'

/** Clips del partido, a mano mientras se edita. El montaje y los formatos están en la pestaña Clips. */
export function ClipsPanel({ onPlay, onCreate }: { onPlay: (c: Clip) => void; onCreate: () => void }) {
  const { match, range } = useEditor()
  const filters = { match_id: match.id }
  const q = useQuery({ queryKey: keys.clips(filters), queryFn: () => api.clips(filters), refetchInterval: (x) => (x.state.data?.some((c) => c.exports.some((e) => e.status === 'pending')) ? 1500 : false) })
  const done = () => refresh(['clips'], ['exports'], ['match', match.id])
  const star = useAction((c: Clip) => api.updateClip(c.id, { favorite: !c.favorite }), { onSuccess: done })
  const send = useAction((c: Clip) => api.exportClip(c.id), { onSuccess: () => { done(); toast(t('editor.clip_exportando')) } })
  return (
    <div className="ed-panel-scroll">
      <section className="ed-block"><Button size="sm" disabled={!range} onClick={onCreate}>{t('editor.clip_del_rango')}</Button><span className="xs muted">{t('editor.clip_del_rango_ayuda')}</span></section>
      {q.isPending && <Loading />}
      {q.isError && <ErrorBox error={q.error} onRetry={() => void q.refetch()} />}
      {q.data?.length === 0 && <Empty title={t('editor.clips_vacio')}>{t('editor.clips_vacio_ayuda')}</Empty>}
      <ul className="ed-plain">{q.data?.toSorted(byMatchOrder(match, (c) => c.t_start)).map((c) => {
        const file = c.exports.find((e) => e.status === 'done' && e.url), pending = c.exports.some((e) => e.status === 'pending')
        return (
          <li key={c.id} className="ed-clip">
            <Button size="sm" variant="ghost" aria-label={t('editor.ver_en_bucle', { x: c.title })} icon={<Play size={15} />} onClick={() => onPlay(c)} />
            <span className="grow" style={{ minWidth: 0 }}><span className="truncate" style={{ display: 'block' }}>{c.title}</span><span className="xs muted num">{c.clock.label} · {t('comun.segundos', { n: fmtNumber(c.t_end - c.t_start, 1) })}</span></span>
            <Button size="sm" variant="ghost" pressed={c.favorite} aria-label={t('editor.favorito')} icon={<Star size={15} fill={c.favorite ? 'currentColor' : 'none'} />} onClick={() => star.mutate(c)} />
            {pending ? <Status tone="busy">{t('editor.clip_haciendo')}</Status> : file ? <a className="btn sm icon ghost" href={file.url!} download aria-label={t('comun.descargar')} title={t('comun.descargar')}><Download size={15} /></a> : <Button size="sm" variant="ghost" aria-label={t('editor.clip_exportar')} icon={<Upload size={15} />} onClick={() => send.mutate(c)} />}
          </li>
        )
      })}</ul>
      {!!q.data?.length && <Link className="small" to={`/partido/${match.id}/clips`}>{t('editor.clips_ir')}</Link>}
    </div>
  )
}
