/** Elegir clips ya creados. Los favoritos van primero: son los que se guardaron para enseñar. */
import { Star } from 'lucide-react'
import { useState } from 'react'
import type { Clip, Id } from '@/api/types'
import { useClipList } from '@/features/clips/useClips'
import { t, tn } from '@/i18n'
import { ErrorBox, Input, Loading } from '@/ui'
import './reports.css'

export function ClipPicker({ projectId, value, onChange, label, only }: { projectId: Id; value: Id[]; onChange: (ids: Id[]) => void; label: string; /** Qué clips se ofrecen además de los ya elegidos. */ only?: (c: Clip) => boolean }) {
  const q = useClipList({ project_id: projectId })
  const [find, setFind] = useState('')
  if (q.isError) return <ErrorBox error={q.error} onRetry={() => void q.refetch()} />
  if (!q.data) return <Loading height={80} />
  const text = find.toLocaleLowerCase()
  const list = q.data.filter((c) => (value.includes(c.id) || !only || only(c)) && `${c.title} ${c.match_title} ${c.comment}`.toLocaleLowerCase().includes(text)).toSorted((a, b) => Number(b.favorite) - Number(a.favorite) || a.match_title.localeCompare(b.match_title) || a.t_start - b.t_start)
  return (
    <fieldset className="pk"><legend className="small">{label} · {tn('informes.elegidos', value.length)}</legend>
      {q.data.length > 8 && <Input type="search" aria-label={t('informes.buscar_clip')} placeholder={t('informes.buscar_clip')} value={find} onChange={(e) => setFind(e.target.value)} />}
      {!list.length ? <p className="small muted">{t(q.data.length ? 'informes.clip_no_encontrado' : 'informes.sin_clips_aun')}</p> : <ul>{list.map((c) => (
        <li key={c.id}><label><input type="checkbox" checked={value.includes(c.id)} onChange={(e) => onChange(e.target.checked ? [...value, c.id] : value.filter((x) => x !== c.id))} /><span className="num">{c.clock.label}</span><span className="grow truncate">{c.title} <span className="muted">· {c.match_title}</span></span>{c.favorite && <Star size={13} fill="currentColor" aria-label={t('informes.favorito_si')} />}</label></li>
      ))}</ul>}
    </fieldset>
  )
}
