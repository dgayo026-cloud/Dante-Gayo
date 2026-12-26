/** Datos mínimos para las pruebas de este módulo. */
import type { Clock, MatchDetail, MatchEvent, Period, Segment, TaxonomyDef, VideoAsset } from '@/api/types'

export const clock = (label: string, extra: Partial<Clock> = {}): Clock => ({ period_id: 'p1', period_name: '1ª parte', period_s: 0, match_s: 0, label, segment_id: 's1', in_replay: false, observed: true, ...extra })
export const asset = (id: string, extra: Partial<VideoAsset> = {}) => ({ id, match_id: 'm', label: id, duration_s: 3000, play_url: `/api/${id}.mp4`, width: 1920, height: 1080, sync_ref_asset_id: null, sync_offset_s: null, sync_drift: 0, sprite: null, ...extra }) as VideoAsset
export const period = (id: string, ord: number, extra: Partial<Period> = {}): Period => ({ id, match_id: 'm', kind: `H${ord}`, name: `${ord}ª parte`, ord, nominal_s: 2700, clock_start_s: (ord - 1) * 2700, duration_s: 2700, home_attacks: 'right', notes: '', ...extra })
export const segment = (id: string, extra: Partial<Segment>): Segment => ({ id, match_id: 'm', asset_id: 'v1', period_id: 'p1', kind: 'play', t_start: 0, t_end: 100, period_start_s: 0, label: '', source: 'manual', confidence: null, review_status: 'confirmed', ...extra })
export const match = (extra: Partial<MatchDetail> = {}) => ({
  id: 'm', project_id: 'pr', teams: [], participations: [], periods: [], segments: [], coverage: [], jobs: [], assets: [asset('v1')], clock_convention: 'continuous', main_player_id: 'yo', home_team_id: 'a', away_team_id: 'b', own_side: 'home', ...extra,
}) as unknown as MatchDetail
export const event = (id: string, t: number, extra: Partial<MatchEvent> = {}): MatchEvent => ({
  id, match_id: 'm', asset_id: 'v1', type: 'reception', type_label: 'Recepción', family: 'participation', kind: 'point', t, t_end: null, clock: clock('10:00', { period_s: t }), clip: { t_start: t - 5, t_end: t + 5 }, clip_start: null, clip_end: null,
  player_id: 'yo', player_name: 'Medio', participants: [], outcome: null, attrs: {}, tags: [], notes: '', review_status: 'confirmed', source: 'manual', counts: true, is_replay: false, derived: {}, links: [], confidence: null, ...extra,
}) as unknown as MatchEvent

export const tax: TaxonomyDef = {
  families: [{ id: 'participation', label: 'Participación' }, { id: 'pressing', label: 'Presión' }],
  types: [
    { id: 'reception', family: 'participation', label: 'Recepción', kind: 'point', key: 'r', outcomes: ['success', 'fail'], attributes: ['scan', 'turned', 'between_lines', 'options_seen'] },
    { id: 'press', family: 'pressing', label: 'Presión', kind: 'episode', key: 'q', outcomes: [], attributes: [] },
  ],
  attributes: {
    scan: { label: 'Miró por encima del hombro', type: 'enum', options: [{ id: 'yes', label: 'Sí' }, { id: 'no', label: 'No' }, { id: 'unknown', label: 'No se ve' }] },
    turned: { label: 'Giró', type: 'bool', unknown: true }, between_lines: { label: 'Entre líneas', type: 'bool', derivable: true }, options_seen: { label: 'Opciones', type: 'list' },
  },
  outcomes: { success: 'Completado', fail: 'Fallado' }, presets: [],
} as unknown as TaxonomyDef
