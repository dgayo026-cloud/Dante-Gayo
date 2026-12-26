import { useQuery } from '@tanstack/react-query'
import { useMemo } from 'react'
import { api } from '@/api/client'
import { keys } from '@/api/queries'
import type { Id, MatchDetail, MatchEvent, ReviewStatus, SegmentKind, TaxonomyDef, VideoAsset } from '@/api/types'
import { clockAt, mapRange, mapTime, mmss } from '@/features/player/matchClock'
import { t, type TextKey } from '@/i18n'
import type { TimelineModel } from './drawTimeline'
import { gapReason } from './gaps'
import { sequenceName, useSequences } from './SequenceDialog'
import { eventRows } from './timelineView'

const SEGMENT_NAMES: Record<Exclude<SegmentKind, 'play'>, TextKey> = {
  break: 'editor.tramo_break', stoppage: 'editor.tramo_stoppage', replay: 'editor.tramo_replay', closeup: 'editor.tramo_closeup', no_field: 'editor.tramo_no_field', excluded: 'editor.tramo_excluded',
}

/** Todo lo que se enseña en la cronología del vídeo actual, en el tiempo de ese vídeo. */
export function useTimelineModel(match: MatchDetail, asset: VideoAsset, tax: TaxonomyDef, events: MatchEvent[], playerId: Id | null, ownTeamId: Id | null, describeCoverage: (c: MatchDetail['coverage'][number]) => string): TimelineModel {
  const control = useQuery({ queryKey: keys.derived(match.id, 'control'), queryFn: () => api.control(match.id) }).data
  const sequences = useSequences(match.id)
  const paths = useQuery({ queryKey: keys.derived(match.id, 'path', playerId, asset.id), queryFn: () => api.playerPath(match.id, playerId!, asset.id), enabled: !!playerId }).data
  const rows = useMemo(() => eventRows(events, tax, playerId, (e, at) => mapTime(match.assets, e.asset_id, asset.id, at)), [events, tax, playerId, match.assets, asset.id])
  return useMemo(() => {
    const path = paths?.find((p) => p.asset_id === asset.id)
    const duration = asset.duration_s ?? 0
    // Lo marcado en otra cámara sincronizada es del mismo partido: se ve en su momento, como las jugadas. Si no, se marcaría dos veces.
    const here = (x: { asset_id: Id; t_start: number; t_end: number; review_status: ReviewStatus }) => (x.review_status === 'rejected' ? null : mapRange(match.assets, x.asset_id, asset.id, { start: x.t_start, end: x.t_end }))
    return {
      duration, rows, sprite: asset.sprite,
      // De otra cámara solo se traen las partes: una repetición o un corte lo son de la imagen que se está viendo.
      segments: match.segments.filter((s) => s.asset_id === asset.id || s.kind === 'play').flatMap((s) => { const at = here(s); return at ? [{
        ...at, kind: s.kind, label: s.kind === 'play' ? match.periods.find((p) => p.id === s.period_id)?.name ?? s.label : s.label || t(SEGMENT_NAMES[s.kind]),
      }] : [] }),
      coverage: match.coverage.filter((c) => c.asset_id === asset.id).map((c) => ({ start: c.t_start, end: c.t_end, label: describeCoverage(c) })),
      control: (control ?? []).flatMap((c) => { const at = here(c); return at ? [{
        id: c.id, ...at, proposed: c.review_status === 'proposed' || c.review_status === 'deferred',
        who: c.state === 'team' ? (c.team_id === ownTeamId ? 'own' as const : 'rival' as const) : c.state,
      }] : [] }),
      sequences: sequences.flatMap((s) => { const at = here(s); return at ? [{
        id: s.id, ...at, label: sequenceName(s), who: s.team_id === null ? 'unknown' as const : s.team_id === ownTeamId ? 'own' as const : 'rival' as const,
      }] : [] }),
      presence: (path?.spans ?? []).map((s) => ({ start: s.t_start, end: s.t_end, proposed: s.status === 'proposed' })),
      gaps: (path?.gaps ?? []).map((g) => ({ start: g.t_start, end: g.t_end, reason: gapReason(g.reason) })),
      hasPresence: !!path,
      clockLabel: (at: number) => { const c = clockAt(match, asset.id, at); return { label: c.label ?? t('editor.reloj_video', { t: mmss(at) }), inPlay: c.period !== null } },
      tickOffset: (at: number) => {
        const c = clockAt(match, asset.id, at)
        // Redondeado: dentro de una parte tiene que salir siempre el mismo valor.
        return c.period_s === null ? 0 : Math.round((at - c.period_s - (match.clock_convention === 'continuous' ? c.period!.clock_start_s : 0)) * 1000) / 1000
      },
    }
  }, [match, asset, rows, control, sequences, paths, ownTeamId, describeCoverage])
}
