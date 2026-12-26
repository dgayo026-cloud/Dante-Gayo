/** Reproduce una lista de trozos, uno detrás de otro, aunque sean de vídeos o partidos distintos. Lo usan la evidencia, los clips y los montajes. */
import { forwardRef, useEffect, useImperativeHandle, useRef, useState, type ReactNode } from 'react'
import { useMatch } from '@/api/queries'
import type { VideoAsset } from '@/api/types'
import { TimeSource } from '@/features/player/timeSource'
import { ClockReadout, Transport } from '@/features/player/Transport'
import { VideoPlayer, type PlayerHandle, type VideoBox } from '@/features/player/VideoPlayer'
import { t } from '@/i18n'
import { cx, ErrorBox, Loading, Notice } from '@/ui'
import { neighbour, type ChainItem } from './chain'
import './evidence.css'

export interface ChainPlayerProps {
  items: ChainItem[]
  index: number
  onIndex: (i: number) => void
  /** Empieza a reproducir al abrirse. */
  autoPlay?: boolean
  /** Capa sobre la imagen del trozo que se ve. */
  overlay?: (item: ChainItem, box: VideoBox, time: TimeSource, asset: VideoAsset) => ReactNode
  /** Instante que se ve, si quien lo usa también lo necesita. */
  time?: TimeSource
  children?: ReactNode
  className?: string
}
export interface ChainHandle { player: () => PlayerHandle | null }

export const ChainPlayer = forwardRef<ChainHandle, ChainPlayerProps>(function ChainPlayer({ items, index, onIndex, autoPlay, overlay, time: given, children, className }, ref) {
  const item = items[index]
  const match = useMatch(item?.match_id ?? '')
  const player = useRef<PlayerHandle>(null)
  const [own] = useState(() => new TimeSource())
  const time = given ?? own
  const [rate, setRate] = useState(1)
  const [muted, setMuted] = useState(false)
  const [loop, setLoop] = useState(false)
  /** Al pasar de un trozo a otro el vídeo se pausa solo; esto recuerda que hay que seguir. */
  const resume = useRef(!!autoPlay)
  useImperativeHandle(ref, () => ({ player: () => player.current }), [])

  const asset = match.data?.assets.find((a) => a.id === item?.asset_id)
  useEffect(() => {
    if (!asset || !resume.current) return
    resume.current = false
    player.current?.play()
  }, [asset, item?.key])

  const go = (to: number | null, play: boolean) => { if (to !== null) { resume.current = play; onIndex(to) } }
  const next = neighbour(items, index, 1), prev = neighbour(items, index, -1)
  if (!item) return null
  const missing = !item.asset_id ? t('analisis.ev_sin_video') : match.data && !asset ? t('analisis.ev_video_borrado') : null
  return (
    <div className={cx('chain', className)}>
      <div className="chain-video">
        {match.isError ? <ErrorBox error={match.error} onRetry={() => void match.refetch()} /> : missing ? <Notice tone="warn">{missing}</Notice> : !asset ? <Loading height={180} /> : (
          <VideoPlayer key={asset.id} ref={player} asset={asset} range={{ start: item.start, end: item.end }} loop={loop} rate={rate} muted={muted} initialTime={item.start}
            onFrame={(at) => time.set(at)} onPlayState={(on) => time.setPlaying(on)} onEnded={() => { if (loop) player.current?.play(); else if (!resume.current) go(next, true) }}>
            {overlay && ((box) => overlay(item, box, time, asset))}
          </VideoPlayer>
        )}
      </div>
      {asset && match.data && (
        <Transport player={player} time={time} rate={rate} onRate={setRate} muted={muted} onMuted={setMuted} loop={loop} onLoop={setLoop} loopLabel={t('analisis.ev_bucle')}
          onPrev={prev === null ? undefined : () => go(prev, time.playing)} onNext={next === null ? undefined : () => go(next, time.playing)}
          prevLabel={t('analisis.ev_anterior')} nextLabel={t('analisis.ev_siguiente')} clock={<ClockReadout time={time} match={match.data} assetId={asset.id} />}>{children}</Transport>
      )}
    </div>
  )
})
