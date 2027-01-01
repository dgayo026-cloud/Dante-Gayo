/** Datos mínimos para las pruebas de configuración. */
import type { FormatDef, MatchDetail, Period, Segment, VideoAsset } from '@/api/types'

export const asset = (p: Partial<VideoAsset> = {}): VideoAsset => ({
  id: 'v1', match_id: 'm', ord: 1, label: '', filename: 'partido.mp4', storage: 'copied', size_bytes: 1, origin: 'personal', origin_note: '', recorded_with: '', material: '', status: 'ready', error: null,
  duration_s: 6000, usable_until_s: null, width: 1920, height: 1080, rotation: 0, codec: 'h264', pix_fmt: 'yuv420p', has_audio: true, fps_avg: 25, is_vfr: false, n_frames: 150000,
  proxy: null, sync_ref_asset_id: null, sync_offset_s: null, sync_drift: 0, sync_points: [], play_url: '/v', play_source: 'proxy', poster_url: null, sprite: null, frames_url: null, notices: [], ...p,
})
export const period = (p: Partial<Period> = {}): Period => ({ id: 'p1', match_id: 'm', kind: 'H1', name: '1.ª parte', ord: 1, nominal_s: 2700, clock_start_s: 0, duration_s: null, home_attacks: null, notes: '', ...p })
export const segment = (p: Partial<Segment> = {}): Segment => ({
  id: 's1', match_id: 'm', asset_id: 'v1', period_id: 'p1', kind: 'play', t_start: 100, t_end: 2800, period_start_s: 0, label: '', source: 'manual', confidence: null, review_status: 'confirmed', ...p,
})
export const match = (p: Partial<MatchDetail> = {}): MatchDetail => ({
  id: 'm', project_id: 'pr', kind: 'match', title: 'Prueba', date: null, season: '', competition: '', venue: '', format: 'F11', field_length_m: null, field_width_m: null, field_source: 'default',
  home_team_id: null, away_team_id: null, own_side: null, score_home: null, score_away: null, main_player_id: null, camera_kind: '', starts_off_camera: false, clock_convention: 'continuous', tags: [], notes: '',
  review_state: 'open', revision: 1, competition_kind: '', group_name: '', matchday: null, reference_url: '', kits: {}, fixture: null, created_at: '', updated_at: '', status: 'pending', status_detail: '', home_team_name: null, away_team_name: null, main_player_name: null, duration_s: null, n_assets: 1, n_events: 0,
  n_open_reviews: 0, poster_url: null, origin: 'personal', assets: [asset()], periods: [], segments: [], participations: [], coverage: [], teams: [], jobs: [], can_undo: false, can_redo: false, undo_label: null, redo_label: null, ...p,
})
export const F11: FormatDef = {
  id: 'F11', label: 'Fútbol 11', players: 11, length_m: 105, width_m: 68, per: 90, periods: [['H1', '1.ª parte', 2700, 0], ['H2', '2.ª parte', 2700, 2700]], extra: [['ET1', 'Prórroga 1', 900, 5400], ['ET2', 'Prórroga 2', 900, 6300]],
  area_depth_m: 16.5, area_width_m: 40.32, goal_area_depth_m: 5.5, goal_area_width_m: 18.32, goal_width_m: 7.32, penalty_m: 11, circle_r_m: 9.15, note: '',
}
