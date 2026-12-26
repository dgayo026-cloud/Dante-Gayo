/** Notas en un instante y dibujos del vídeo que se está viendo. */
import { Pencil, Trash2 } from 'lucide-react'
import { useEffect, useState } from 'react'
import { api } from '@/api/client'
import { useAction } from '@/api/queries'
import type { Id } from '@/api/types'
import type { AnnotationsState } from '@/features/annotations/useAnnotations'
import { byMatchOrder, labelAt } from '@/features/player/matchClock'
import { t, type TextKey } from '@/i18n'
import { readSession, writeSession } from '@/lib/session'
import { Button, Empty, ErrorBox, Textarea } from '@/ui'
import { useEditor } from './context'
import { cacheEvent, refreshSoon } from './edits'

const KINDS: Record<string, TextKey> = { arrow: 'editor.an_flecha', line: 'editor.an_linea', circle: 'editor.an_circulo', spot: 'editor.an_foco', cone: 'editor.an_cono', text: 'editor.an_texto', pause: 'editor.an_pausa' }

export function NotesPanel({ annotations, onDraw }: { annotations: AnnotationsState; onDraw: () => void }) {
  const ed = useEditor(), { match, asset, events, playerId } = ed
  // Lo escrito sin guardar sobrevive a cambiar de pestaña del panel, de pantalla o a recargar.
  const key = `nota.${match.id}`, [draft] = useState(() => readSession<{ text: string; at: number; asset: Id }>(key))
  const [text, setText] = useState(draft?.text ?? '')
  // El sitio de la nota es el que se veía al empezar a escribirla, con su vídeo: se puede seguir viendo o cambiar de cámara.
  const [at, setAt] = useState<{ asset: Id; t: number } | null>(draft && match.assets.some((a) => a.id === draft.asset) ? { asset: draft.asset, t: draft.at } : null)
  useEffect(() => writeSession(key, at && text.trim() ? { text, at: at.t, asset: at.asset } : null), [key, text, at])
  const write = (next: string) => { setText(next); if (!next.trim()) setAt(null); else if (!at) setAt({ asset: asset.id, t: ed.time.t }) }
  const place = at ?? { asset: asset.id, t: ed.time.t }, video = match.assets.findIndex((a) => a.id === at?.asset)
  // Una nota es un evento «etiqueta propia»: así sale en la cronología, se busca, se exporta y se deshace igual.
  const add = useAction(() => api.createEvent(match.id, { type: 'label', t: place.t, asset_id: place.asset, player_id: playerId, notes: text.trim() }), { onSuccess: (e) => { cacheEvent(match.id, e); refreshSoon(match.id); setText(''); setAt(null) } })
  const notes = events.filter((e) => e.notes && e.review_status !== 'rejected').sort(byMatchOrder(match, (e) => e.t))
  return (
    <div className="ed-panel-scroll">
      <section className="ed-block">
        <Textarea rows={2} aria-label={t('editor.nota_nueva')} placeholder={t('editor.nota_escribe')} value={text} onChange={(e) => write(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && text.trim()) add.mutate() }} />
        <div className="row between"><span className="xs muted">{!at ? t('editor.nota_donde') : t(at.asset === asset.id ? 'editor.nota_en' : 'editor.nota_en_video', { t: labelAt(match, at.asset, at.t), x: match.assets[video]?.label || t('editor.video_n', { n: video + 1 }) })}</span><Button size="sm" variant="primary" disabled={!text.trim()} busy={add.isPending} onClick={() => add.mutate()}>{t('editor.nota_guardar')}</Button></div>
      </section>
      <section className="ed-block">
        <h4>{t('editor.notas')}</h4>
        {!notes.length && <p className="small muted">{t('editor.notas_vacio')}</p>}
        <ul className="ed-plain">{notes.map((e) => <li key={e.id} className="ed-note"><button type="button" className="ed-link" onClick={() => ed.select(e.id)}><span className="num">{e.clock.label}</span> {e.type !== 'label' && e.type_label}</button><p className="small">{e.notes}</p></li>)}</ul>
      </section>
      <section className="ed-block">
        <div className="row between"><h4>{t('editor.dibujos')}</h4><Button size="sm" icon={<Pencil size={14} />} onClick={onDraw}>{t('editor.dibujar')}</Button></div>
        {annotations.error !== null && <ErrorBox error={annotations.error} onRetry={annotations.retry} />}
        {!annotations.items.length && !annotations.error && <Empty title={t('editor.dibujos_vacio')}>{t('editor.dibujos_vacio_ayuda')}</Empty>}
        <ul className="ed-plain">{annotations.items.toSorted((a, b) => a.t_start - b.t_start).map((a) => (
          <li key={a.id} className="row between small"><button type="button" className="ed-link" onClick={() => { ed.goTo(a.t_start); onDraw(); annotations.select(a.id) }}><span className="num">{labelAt(match, asset.id, a.t_start)}</span> {t(KINDS[a.kind])}{a.text && ` · ${a.text}`}</button>
            <Button size="sm" variant="ghost" aria-label={t('editor.an_borrar')} icon={<Trash2 size={14} />} onClick={() => annotations.remove(a.id)} /></li>
        ))}</ul>
      </section>
    </div>
  )
}
