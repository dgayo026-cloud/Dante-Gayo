/**
 * Señalar jugadores sobre el vídeo y corregir quién es quién. Un clic señala; arrastrar un recuadro
 * sirve donde el análisis no ha visto a nadie. Nada amplio se aplica sin enseñar antes a qué tiempo afecta.
 */
import { useQuery } from '@tanstack/react-query'
import { Ban, Check, Scissors, UserX, X } from 'lucide-react'
import { useRef, useState, type PointerEvent } from 'react'
import { api } from '@/api/client'
import { keys, refreshMatch, useAction } from '@/api/queries'
import type { Id, IdentityLink, Track } from '@/api/types'
import type { VideoBox } from '@/features/player/VideoPlayer'
import { fmtNumber, t, tn } from '@/i18n'
import { fmtTime } from '@/lib/time'
import { Button, ErrorBox, Loading, Notice, Segmented, toast } from '@/ui'
import { useEditor } from './context'
import { stepHistory } from './edits'
import { PersonSelect } from './EventFields'
import type { Box } from './layers'

export interface Picked { t: number; x: number; y: number; track: Track | null; box: Box | null; drawn: boolean }
type Reach = 'track' | 'after' | 'before' | 'range'

const place = (b: Box) => ({ left: `${b.x * 100}%`, top: `${b.y * 100}%`, width: `${b.w * 100}%`, height: `${b.h * 100}%` })

/** Superficie que recibe clics y recuadros sobre la imagen. */
export function VideoSurface({ box, pointing, onClick, onBox }: { box: VideoBox; pointing: boolean; onClick: (x: number, y: number) => void; onBox: (b: Box) => void }) {
  const [drag, setDrag] = useState<{ x0: number; y0: number; x1: number; y1: number } | null>(null)
  const el = useRef<HTMLDivElement>(null)
  const at = (e: PointerEvent) => { const r = el.current!.getBoundingClientRect(); return { x: Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)), y: Math.min(1, Math.max(0, (e.clientY - r.top) / r.height)) } }
  const rect = drag && { x: Math.min(drag.x0, drag.x1), y: Math.min(drag.y0, drag.y1), w: Math.abs(drag.x1 - drag.x0), h: Math.abs(drag.y1 - drag.y0) }
  const big = !!rect && rect.w * box.width > 6 && rect.h * box.height > 10
  return (
    <div ref={el} className={pointing ? 'ed-surface pointing' : 'ed-surface'}
      onPointerDown={(e) => { if (e.button !== 0) return; el.current!.setPointerCapture?.(e.pointerId); const p = at(e); setDrag({ x0: p.x, y0: p.y, x1: p.x, y1: p.y }) }}
      onPointerMove={(e) => { if (drag) { const p = at(e); setDrag({ ...drag, x1: p.x, y1: p.y }) } }}
      onPointerCancel={() => setDrag(null)}
      onPointerUp={() => { if (!drag || !rect) return; setDrag(null); if (!big) onClick(drag.x0, drag.y0); else if (pointing) onBox(rect) }}>
      {pointing && big && rect && <div className="ed-rubber" style={place(rect)} />}
    </div>
  )
}

export function IdentityCard({ picked, box, onClose }: { picked: Picked; box: VideoBox; onClose: () => void }) {
  const { match, asset, people, playerId, range } = useEditor()
  const { track, t: at } = picked
  const link = track?.links.find((l) => l.t_start <= at && at < l.t_end && (l.status === 'confirmed' || l.status === 'proposed')) ?? null
  const [who, setWho] = useState<Id | null>(playerId)
  const [reach, setReach] = useState<Reach>('track')
  const span = reach === 'after' ? { t_start: at } : reach === 'before' ? { t_end: at } : reach === 'range' && range ? { t_start: range.start, t_end: range.end } : {}
  const same = link?.status === 'confirmed' && link.player_id === who
  const preview = useQuery({
    queryKey: keys.derived(match.id, 'link-preview', track?.id, who, span), enabled: !!track && !!who && !same,
    queryFn: () => api.previewLink(asset.id, { track_id: track!.id, player_id: who!, t: at, ...span }),
  })
  const done = (text: string) => { refreshMatch(match.id); toast(text, { action: { label: t('comun.deshacer'), run: () => void stepHistory(match.id, 'undo') } }); onClose() }
  const name = (id: Id | null | undefined) => people.find((p) => p.id === id)?.name ?? t('editor.jugador')
  const apply = useAction(() => api.linkTrack(asset.id, { track_id: track!.id, player_id: who!, t_start: preview.data!.t_start, t_end: preview.data!.t_end, status: 'confirmed' }), { onSuccess: () => done(t('editor.id_aplicado', { x: name(who) })) })
  const manual = useAction(() => api.manualBox(asset.id, { player_id: who!, boxes: [{ t: at, ...picked.box! }] }), { onSuccess: () => done(t('editor.id_marcado', { x: name(who) })) })
  const reject = useAction((l: IdentityLink) => api.updateLink(l.id, { status: 'rejected' }), { onSuccess: () => done(t('editor.id_rechazado', { x: name(link?.player_id) })) })
  const split = useAction(({ l, keep }: { l: IdentityLink; keep: 'before' | 'after' | 'both' }) => api.splitLink(l.id, { t: at, keep }), { onSuccess: () => done(t('editor.id_dividido')) })
  const cut = useAction(() => api.linkTrack(asset.id, { track_id: track!.id, player_id: link!.player_id, t_start: range!.start, t_end: range!.end, status: 'rejected' }), { onSuccess: () => done(t('editor.id_rango_quitado')) })
  const notPlayer = useAction(() => api.updateTrack(track!.id, { excluded: true }), { onSuccess: () => done(t('editor.id_pista_excluida')) })

  const conflicts = preview.data?.conflicts ?? []
  const sameElsewhere = conflicts.some((c) => c.player_id === who)
  const others = [...new Set(conflicts.filter((c) => c.player_id !== who).map((c) => c.player_name ?? name(c.player_id)))]

  // La ficha se pone al lado contrario del jugador para no taparlo.
  const side = picked.x > 0.5 ? { right: `calc(${(1 - picked.x) * 100}% + 28px)` } : { left: `calc(${picked.x * 100}% + 28px)` }
  return (
    <>
    {picked.box && <div className="ed-rubber" style={place(picked.box)} />}
    <section className="ed-id" role="dialog" aria-label={t('editor.id_titulo')} style={{ ...(box.width > 620 ? side : { left: 8, right: 8 }), maxHeight: box.height - 16 }} onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); onClose() } }}>
      <header className="row between"><h4>{t('editor.id_titulo')}</h4><Button size="sm" variant="ghost" aria-label={t('comun.cerrar')} icon={<X size={15} />} onClick={onClose} /></header>
      {!track && !picked.drawn && <p className="small">{t('editor.id_nadie')}</p>}
      {track && (
        <p className="small muted">
          {link ? t(link.status === 'confirmed' ? 'editor.id_ahora_confirmado' : 'editor.id_ahora_propuesto', { x: name(link.player_id) }) : t('editor.id_sin_nombre')}{' '}
          {t('editor.id_pista', { a: fmtTime(track.t_start), b: fmtTime(track.t_end) })}
        </p>
      )}
      {(track || picked.drawn) && <PersonSelect aria-label={t('editor.id_quien_es')} people={people} match={match} value={who} onChange={setWho} empty={t('editor.id_elige')} />}

      {picked.drawn && picked.box && (
        <>
          <p className="xs muted">{t('editor.id_recuadro_ayuda')}</p>
          <Button variant="primary" size="sm" icon={<Check size={15} />} disabled={!who} busy={manual.isPending} onClick={() => manual.mutate()}>{t('editor.id_guardar_recuadro')}</Button>
        </>
      )}

      {track && who && !same && (
        <>
          <Segmented label={t('editor.id_alcance')} value={reach} onChange={setReach} options={[
            { value: 'track', label: t('editor.id_toda') }, { value: 'before', label: t('editor.id_hasta_aqui') }, { value: 'after', label: t('editor.id_desde_aqui') }, ...(range ? [{ value: 'range' as const, label: t('editor.id_rango') }] : []),
          ]} />
          {preview.isPending && <Loading height={44} />}
          {preview.isError && <ErrorBox error={preview.error} onRetry={() => void preview.refetch()} />}
          {preview.data && (
            <>
              <p className="small">{t('editor.id_efecto', { x: name(who), a: fmtTime(preview.data.t_start, 1), b: fmtTime(preview.data.t_end, 1), n: fmtNumber(preview.data.seconds, 1) })}{preview.data.affected_events > 0 && ` ${tn('editor.id_eventos_afectados', preview.data.affected_events)}`}</p>
              {sameElsewhere && <Notice tone="info">{t('editor.id_por_otro_lado', { x: name(who!) })}</Notice>}
              {others.length > 0 && <Notice tone="warn">{t('editor.id_conflictos', { x: others.join(', ') })}</Notice>}
              <Button variant="primary" size="sm" icon={<Check size={15} />} busy={apply.isPending} onClick={() => apply.mutate()}>{t('editor.id_aplicar', { x: name(who) })}</Button>
            </>
          )}
        </>
      )}

      {track && (
        <div className="ed-id-fix">
          {link && <Button size="sm" icon={<UserX size={14} />} busy={reject.isPending} onClick={() => reject.mutate(link)}>{t('editor.id_no_es', { x: name(link.player_id) })}</Button>}
          {link && <Button size="sm" icon={<Scissors size={14} />} busy={split.isPending} onClick={() => split.mutate({ l: link, keep: 'before' })}>{t('editor.id_dividir_antes', { x: name(link.player_id) })}</Button>}
          {link && <Button size="sm" icon={<Scissors size={14} />} busy={split.isPending} onClick={() => split.mutate({ l: link, keep: 'after' })}>{t('editor.id_dividir_despues', { x: name(link.player_id) })}</Button>}
          {link && range && <Button size="sm" icon={<Ban size={14} />} busy={cut.isPending} onClick={() => cut.mutate()}>{t('editor.id_quitar_rango', { a: fmtTime(range.start, 1), b: fmtTime(range.end, 1) })}</Button>}
          <Button size="sm" variant="ghost" icon={<Ban size={14} />} busy={notPlayer.isPending} onClick={() => notPlayer.mutate()}>{t('editor.id_no_es_jugador')}</Button>
        </div>
      )}
    </section>
    </>
  )
}
