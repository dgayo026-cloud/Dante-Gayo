/** Dos cámaras del mismo partido. Se marca un mismo instante en las dos y comparten reloj; con un segundo punto lejano se corrige además la deriva. */
import { ChevronLeft, ChevronRight, Link2, Pause, Play, Trash2 } from 'lucide-react'
import { useRef, useState } from 'react'
import { api } from '@/api/client'
import type { MatchDetail, VideoAsset } from '@/api/types'
import { VideoPlayer, type PlayerHandle } from '@/features/player/VideoPlayer'
import { fmtNumber, t } from '@/i18n'
import { fmtTime } from '@/lib/time'
import { Button, Field, Notice, Select, Status, toast } from '@/ui'
import { useMatchAction, useSetup } from './context'
import { TimeField } from './TimeField'

type Point = VideoAsset['sync_points'][number]
/** Con menos separación, medio fotograma de error ya parecería deriva. Es el mínimo del servidor. */
const MIN_SPREAD_S = 10

const nameOf = (m: MatchDetail, a: VideoAsset) => a.label || a.filename || t('biblioteca.video_n', { n: m.assets.indexOf(a) + 1 })
/** «Empieza 12,4 s después que…»: dicho desde el vídeo a la vista. t_ref = t_este + desfase. */
export function offsetText(offset: number, ref: string): string {
  const n = fmtNumber(Math.abs(offset), 1)
  return Math.abs(offset) < 0.05 ? t('biblioteca.sinc_a_la_vez', { x: ref }) : t(offset > 0 ? 'biblioteca.sinc_despues' : 'biblioteca.sinc_antes', { n, x: ref })
}

export function SyncCameras() {
  const { match, asset } = useSetup()
  const [editing, setEditing] = useState(false)
  const stop = useMatchAction(() => api.updateAsset(asset!.id, { sync_ref_asset_id: null, sync_points: [] }), () => toast(t('biblioteca.sinc_quitada')))
  if (!asset || match.assets.length < 2) return null
  const followers = match.assets.filter((a) => a.sync_ref_asset_id === asset.id)
  const ref = match.assets.find((a) => a.id === asset.sync_ref_asset_id)
  // El servidor no deja encadenar: la referencia no puede depender de otro vídeo.
  const candidates = match.assets.filter((a) => a.id !== asset.id && a.play_url && !a.sync_ref_asset_id)
  return (
    <section className="cfg-section">
      <h4>{t('biblioteca.sinc_titulo')}</h4>
      {followers.length > 0 ? <p className="small">{t('biblioteca.sinc_es_referencia', { x: followers.map((a) => nameOf(match, a)).join(', ') })}</p>
        : editing ? <SyncEditor asset={asset} candidates={candidates} onClose={() => setEditing(false)} />
        : ref && asset.sync_offset_s !== null ? (
          <>
            <Status tone="good">{offsetText(asset.sync_offset_s, nameOf(match, ref))}</Status>
            <div className="row wrap"><Button size="sm" onClick={() => setEditing(true)}>{t('biblioteca.sinc_cambiar')}</Button><Button size="sm" variant="ghost" busy={stop.isPending} onClick={() => stop.mutate()}>{t('biblioteca.sinc_quitar')}</Button></div>
          </>
        ) : (
          <>
            <p className="small muted">{t('biblioteca.sinc_texto')}</p>
            {candidates.length ? <Button size="sm" className="cfg-start" icon={<Link2 size={15} />} onClick={() => setEditing(true)}>{t('biblioteca.sinc_empezar')}</Button> : <p className="small">{t('biblioteca.sinc_sin_otro')}</p>}
          </>
        )}
    </section>
  )
}

function SyncEditor({ asset, candidates, onClose }: { asset: VideoAsset; candidates: VideoAsset[]; onClose: () => void }) {
  const { match, player } = useSetup()
  const [refId, setRefId] = useState(asset.sync_ref_asset_id ?? candidates[0].id)
  const [points, setPoints] = useState<Point[]>(asset.sync_points)
  const [now, setNow] = useState(0), [playing, setPlaying] = useState(false)
  const other = useRef<PlayerHandle>(null)
  const ref = candidates.find((a) => a.id === refId) ?? candidates[0]
  const save = useMatchAction(() => api.updateAsset(asset.id, { sync_ref_asset_id: ref.id, sync_points: points }), (a) => { toast(offsetText(a.sync_offset_s ?? 0, nameOf(match, ref))); onClose() })
  const close = points.length > 1 && Math.abs(points[1].t_this - points[0].t_this) < MIN_SPREAD_S
  const mark = () => { player.current?.pause(); other.current?.pause(); setPoints((l) => [...l, { t_this: player.current?.time() ?? 0, t_ref: other.current?.time() ?? 0 }]) }
  return (
    <div className="col">
      <Field label={t('biblioteca.sinc_con')}>{(p) => (
        <Select {...p} value={ref.id} onChange={(e) => { setRefId(e.target.value); setPoints([]) }}>{candidates.map((a) => <option key={a.id} value={a.id}>{nameOf(match, a)}</option>)}</Select>
      )}</Field>
      <div className="cfg-other"><VideoPlayer key={ref.id} ref={other} asset={ref} muted initialTime={0} onFrame={setNow} onPlayState={setPlaying} /></div>
      <div className="row" role="group" aria-label={nameOf(match, ref)}>
        <Button size="sm" variant="ghost" aria-label={t('biblioteca.fotograma_anterior')} icon={<ChevronLeft size={16} />} onClick={() => other.current?.step(-1)} />
        <Button size="sm" aria-label={t(playing ? 'biblioteca.pausa' : 'biblioteca.reproducir')} icon={playing ? <Pause size={16} /> : <Play size={16} />} onClick={() => other.current?.toggle()} />
        <Button size="sm" variant="ghost" aria-label={t('biblioteca.fotograma_siguiente')} icon={<ChevronRight size={16} />} onClick={() => other.current?.step(1)} />
        <input className="grow" type="range" min={0} max={ref.duration_s ?? 0} step={0.1} value={now} aria-label={t('biblioteca.tiempo_video')} onChange={(e) => other.current?.seek(Number(e.target.value))} />
        {playing ? <span className="num cfg-time">{fmtTime(now, 2)}</span> : <TimeField label={t('biblioteca.tiempo_video')} value={now} onCommit={(x) => other.current?.seek(x)} />}
      </div>
      <p className="small">{t('biblioteca.sinc_como')}</p>
      {points.length > 0 && (
        <ul className="cfg-list">{points.map((p, i) => (
          <li key={i}>
            <button type="button" className="cfg-link num grow" onClick={() => { player.current?.seek(p.t_this); other.current?.seek(p.t_ref) }}>{t('biblioteca.sinc_punto', { n: i + 1, a: fmtTime(p.t_this, 2), b: fmtTime(p.t_ref, 2) })}</button>
            <Button size="sm" variant="ghost" icon={<Trash2 size={14} />} aria-label={t('biblioteca.sinc_borrar_punto', { n: i + 1 })} onClick={() => setPoints((l) => l.filter((_, k) => k !== i))} />
          </li>
        ))}</ul>
      )}
      {close && <Notice tone="warn">{t('biblioteca.sinc_juntos', { n: MIN_SPREAD_S })}</Notice>}
      <div className="row wrap">
        {points.length < 2 && <Button variant={points.length ? undefined : 'primary'} onClick={mark}>{t(points.length ? 'biblioteca.sinc_otro_punto' : 'biblioteca.sinc_marcar')}</Button>}
        {points.length > 0 && <Button variant="primary" busy={save.isPending} disabled={close} onClick={() => save.mutate()}>{t('biblioteca.sinc_guardar')}</Button>}
        <Button variant="ghost" onClick={onClose}>{t('comun.cancelar')}</Button>
      </div>
      {points.length === 1 && <p className="xs muted">{t('biblioteca.sinc_segundo')}</p>}
    </div>
  )
}
