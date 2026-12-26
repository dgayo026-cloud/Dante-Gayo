/** Vídeo con capas y mandos para ver un trozo en bucle: lo comparten Revisión y «Antes de recibir». */
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import type { MatchDetail, VideoAsset } from '@/api/types'
import { TimeSource } from '@/features/player/timeSource'
import { ClockReadout, runVideoShortcut, Transport, useFullscreen } from '@/features/player/Transport'
import { VideoPlayer, type PlayerHandle, type VideoBox } from '@/features/player/VideoPlayer'
import { cx } from '@/ui'
import type { LayerScene } from './drawLayers'
import { usePrefs } from './prefs'
import type { TimeRange } from './tagging'
import { VideoLayers } from './VideoLayers'

export function useStage(loopAtStart: boolean) {
  const time = useMemo(() => new TimeSource(), [])
  const player = useRef<PlayerHandle>(null), root = useRef<HTMLDivElement>(null)
  const [rate, setRate] = useState(1), [loop, setLoop] = useState(loopAtStart)
  const { muted, set } = usePrefs()
  const fullscreen = useFullscreen(root)
  const setMuted = (m: boolean) => set({ muted: m })
  const runShortcut = (id: string) => runVideoShortcut(id, { player: player.current, rate, setRate, toggleMuted: () => setMuted(!muted), toggleFullscreen: fullscreen.toggle, toggleLoop: () => setLoop((l) => !l) })
  return { time, player, root, rate, setRate, loop, setLoop, muted, setMuted, fullscreen, runShortcut }
}
export type Stage = ReturnType<typeof useStage>

export function ClipStage({ stage, match, asset, range, scene, itemKey, overlay, banner, tools, keyOf, onPrev, onNext, prevLabel, nextLabel, onFrame, className }: {
  stage: Stage; match: MatchDetail; asset: VideoAsset; range: TimeRange; scene: LayerScene
  /** Cambia al pasar a otro elemento: el vídeo salta a su inicio y arranca solo. */
  itemKey: string
  overlay?: (box: VideoBox) => ReactNode; banner?: ReactNode; tools?: ReactNode; keyOf: (id: string) => string
  onPrev: () => void; onNext: () => void; prevLabel: string; nextLabel: string; onFrame?: (t: number) => void; className?: string
}) {
  const { time, player } = stage
  useEffect(() => { time.set(range.start); player.current?.seek(range.start); player.current?.play() }, [itemKey]) // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div ref={stage.root} className={cx('ed-stage', className)}>
      <div className="ed-video">
        <VideoPlayer key={asset.id} ref={player} asset={asset} initialTime={range.start} autoPlay range={range} loop={stage.loop} rate={stage.rate} muted={stage.muted}
          onFrame={(at) => { time.set(at); onFrame?.(at) }} onPlayState={(on) => time.setPlaying(on)}>
          {(box) => <><VideoLayers box={box} time={time} scene={scene} />{overlay?.(box)}</>}
        </VideoPlayer>
        {banner && <div className="ed-over">{banner}</div>}
      </div>
      <Transport player={player} time={time} rate={stage.rate} onRate={stage.setRate} muted={stage.muted} onMuted={stage.setMuted} loop={stage.loop} onLoop={stage.setLoop} fullscreen={stage.fullscreen}
        keyOf={keyOf} onPrev={onPrev} onNext={onNext} prevLabel={prevLabel} nextLabel={nextLabel} clock={<ClockReadout time={time} match={match} assetId={asset.id} />}>{tools}</Transport>
    </div>
  )
}
