import type { ComponentProps } from 'react'
import type { Clip } from '@/api/types'
import { followPath } from './crop'
import { CropOverlay } from './CropOverlay'
import { MIN_FOLLOW } from './RenderSettings'
import { useFollowable } from './useClips'

/** El encuadre con el que saldrá el clip: el del jugador si se le sigue y se le ve lo bastante; si no, el puesto a mano. */
export function Framing({ clip, render, onChange, ...rest }: { clip: Clip } & ComponentProps<typeof CropOverlay>) {
  const who = render.follow_player_id
  const followed = useFollowable(who ? clip : null, []).find((p) => p.id === who && (p.ratio ?? 0) >= MIN_FOLLOW)
  if (!followed) return <CropOverlay render={render} onChange={onChange} {...rest} />
  return <CropOverlay render={{ ...render, crop: followPath(followed.seen, clip.t_start, clip.t_end) }} {...rest} />
}
