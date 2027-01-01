/**
 * Contrato de datos entre la interfaz y la API. Los nombres coinciden con las columnas de
 * backend/entrelineas/migrations. Reglas:
 *  - Todo tiempo `t*` es tiempo de vídeo del ORIGINAL en segundos. Los relojes vienen calculados en `clock`.
 *  - `null` significa "no se sabe" o "no disponible"; nunca se sustituye por 0.
 *  - Coordenadas de imagen 0..1 en la orientación en que se ve. Campo en metros, coordenadas originales.
 */

export type Id = string
export type Iso = string

export interface Clock {
  period_id: Id | null
  period_name: string | null
  period_s: number | null
  match_s: number | null
  /** Texto listo para mostrar: "63:12", "45+2:10" o "vídeo 12:03" si no hay parte marcada. */
  label: string
  segment_id: Id | null
  in_replay: boolean
  observed: boolean
}

export interface ApiErrorBody { code: string; message: string; detail: unknown }

// ── Proyecto, equipos, jugadores ──
export interface Criteria {
  version: number
  clip_before_s: number
  clip_after_s: number
  /** Ver metrics/criteria.py. Todos los umbrales editables, con su descripción en `CriteriaCard`. */
  [key: string]: number | string | boolean
}
export interface CriteriaCard { key: string; label: string; unit: string; description: string; default: number | string | boolean; group: string }
export interface Project {
  id: Id; name: string; notes: string
  settings: { criteria?: Partial<Criteria>; shortcuts?: Record<string, string>; [k: string]: unknown }
  created_at: Iso; updated_at: Iso
}
export interface Team {
  id: Id; project_id: Id; name: string; short_name: string
  color_primary: string | null; color_secondary: string | null; is_own: boolean; notes: string
  n_players?: number; n_matches?: number
}
export type Role = 'goalkeeper' | 'centre_back' | 'full_back' | 'midfielder' | 'winger' | 'forward' | 'other'
export interface Player {
  id: Id; project_id: Id; team_id: Id | null; name: string; default_number: number | null
  role: Role | null; position_label: string; dominant_foot: 'left' | 'right' | 'both' | null
  is_me: boolean; notes: string; team_name?: string | null; n_matches?: number
}

// ── Partido ──
export type MatchFormat = 'F11' | 'F7' | 'sala' | 'custom'
export type CompetitionKind = '' | 'league' | 'cup' | 'friendly'
export interface Kit {
  shirt?: string | null; keeper?: string | null
  /** Jugadores señalados cuando las dos camisetas se parecen, con el color que se vio en cada uno. */
  examples?: { asset_id: Id; t: number; x: number; y: number; hex: string }[]
}
export type MatchStatus = 'pending' | 'processing' | 'to_review' | 'ready' | 'error'
export interface Match {
  id: Id; project_id: Id; kind: 'match' | 'training' | 'free'; title: string
  date: string | null; season: string; competition: string; venue: string
  format: MatchFormat; field_length_m: number | null; field_width_m: number | null
  field_source: 'default' | 'declared' | 'measured'
  home_team_id: Id | null; away_team_id: Id | null; own_side: 'home' | 'away' | null
  score_home: number | null; score_away: number | null
  main_player_id: Id | null
  camera_kind: '' | 'stand_fixed' | 'stand_pan' | 'phone' | 'broadcast' | 'drone' | 'other'
  starts_off_camera: boolean; clock_convention: 'continuous' | 'per_period'
  tags: string[]; notes: string; review_state: 'open' | 'ready'; revision: number
  competition_kind: CompetitionKind; group_name: string; matchday: number | null
  /** Enlace de Veo u otra plataforma. Solo se abre en el navegador: la aplicación no descarga nada de ahí. */
  reference_url: string
  /** Camisetas de ese día. Un lado sin dato usa los colores del equipo. */
  kits: { home?: Kit; away?: Kit }
  created_at: Iso; updated_at: Iso
  // Calculados
  status: MatchStatus
  status_detail: string
  home_team_name: string | null; away_team_name: string | null; main_player_name: string | null
  duration_s: number | null; n_assets: number; n_events: number; n_open_reviews: number
  poster_url: string | null
  origin: 'personal' | 'synthetic' | 'licensed' | null
}
export interface MatchDetail extends Match {
  assets: VideoAsset[]; periods: Period[]; segments: Segment[]
  participations: Participation[]; coverage: ReviewCoverage[]
  teams: Team[]; jobs: Job[]
  /** Encuentro del calendario al que está vinculado, con lo que no coincide. */
  fixture: MatchFixture | null
  can_undo: boolean; can_redo: boolean; undo_label: string | null; redo_label: string | null
}
export interface Participation {
  id: Id; match_id: Id; player_id: Id; team_id: Id | null; number: number | null
  role: Role | null; position_label: string; starter: boolean | null
  /** Convocado que no jugó = false; null = no consta. */
  played: boolean | null
  /** Lo apuntó la aplicación porque tiene algo en el partido. Se va si deja de tenerlo; editarlo lo hace de la persona. */
  implied?: boolean
  minutes_declared: number | null
  /** `number` solo si en ese rato llevó otro dorsal. */
  stints: { period_id: Id; start_s: number; end_s: number | null; role?: Role | null; number?: number | null }[]
  notes: string; player_name: string
}

// ── Vídeo ──
export type RecordedWith = '' | 'veo' | 'fixed' | 'phone' | 'other'
/** full: partido entero · part: un trozo seguido · speedrun: solo balón en juego, con cortes · clips: jugadas sueltas o unidas. */
export type Material = '' | 'full' | 'part' | 'speedrun' | 'clips'
/** Lo que se sabe de un archivo antes de importarlo o prepararlo. */
export interface Inspection {
  filename: string; size_bytes: number | null; duration_s: number | null; width: number | null; height: number | null
  aspect: string | null; rotation: number; codec: string | null; fps_avg: number | null; is_vfr: boolean | null; has_audio: boolean | null
  start_s: number | null
  /** Copia de reproducción y miniaturas, aproximado. `free_bytes`: lo que queda en el disco de la aplicación. */
  derived_estimate_bytes: number | null; free_bytes: number
  warnings: { code: string; message: string }[]
}
export interface VideoAsset {
  id: Id; match_id: Id; ord: number; label: string; filename: string
  storage: 'copied' | 'linked'; size_bytes: number | null
  origin: 'personal' | 'synthetic' | 'licensed'; origin_note: string
  /** Con qué se grabó y qué contiene. '' = sin decir. */
  recorded_with: RecordedWith; material: Material
  status: 'pending' | 'processing' | 'ready' | 'partial' | 'error'
  error: { code: string; message: string; usable: string } | null
  duration_s: number | null; usable_until_s: number | null
  width: number | null; height: number | null; rotation: number
  codec: string | null; pix_fmt: string | null; has_audio: boolean | null
  fps_avg: number | null; is_vfr: boolean | null; n_frames: number | null
  proxy: { width: number; height: number; n_frames: number; max_drift_s: number; verified: boolean } | null
  sync_ref_asset_id: Id | null; sync_offset_s: number | null; sync_drift: number
  sync_points: { t_this: number; t_ref: number }[]
  // Calculados
  play_url: string | null          // proxy si existe; si no, el original cuando el navegador puede con él
  play_source: 'proxy' | 'original' | null
  poster_url: string | null
  sprite: { url: string; cols: number; rows: number; tile_w: number; tile_h: number; interval_s: number; count: number } | null
  frames_url: string | null        // Float64Array little-endian con el PTS (s) de cada fotograma del original
  /** Avisos que no impiden usarlo: hdr, duplicado, fotogramas_danados, original_cambiado. */
  notices?: { code: string; message: string }[]
}
export interface Period {
  id: Id; match_id: Id; kind: string; name: string; ord: number
  nominal_s: number | null; clock_start_s: number; duration_s: number | null
  home_attacks: 'right' | 'left' | null; notes: string
}
export type SegmentKind = 'play' | 'break' | 'stoppage' | 'replay' | 'closeup' | 'no_field' | 'excluded'
export interface Segment {
  id: Id; match_id: Id; asset_id: Id; period_id: Id | null; kind: SegmentKind
  t_start: number; t_end: number; period_start_s: number | null; label: string
  source: 'manual' | 'auto'; confidence: number | null; review_status: ReviewStatus
}
export interface ReviewCoverage {
  id: Id; match_id: Id; asset_id: Id; scope: 'player' | 'team' | 'all'
  player_id: Id | null; team_id: Id | null; families: string[]; t_start: number; t_end: number
}

// ── Taxonomía y eventos ──
export type ReviewStatus = 'proposed' | 'confirmed' | 'corrected' | 'rejected' | 'deferred'
export interface AttrDef { label: string; type: 'enum' | 'bool' | 'text' | 'number' | 'list'; options?: { id: string; label: string }[]; derivable?: boolean
  /** En un `bool`: además de sí y no admite "unknown", «No se ve» (distinto de no tener valor, que es sin contestar). */
  unknown?: boolean }
export interface EventTypeDef {
  id: string; family: string; label: string; kind: 'point' | 'episode'; key?: string
  touch?: boolean; has_end_location?: boolean; secondary?: string; outcomes: string[]; attributes: string[]
}
export interface PresetDef { id: string; label: string; type: string; outcome?: string; attrs?: Record<string, unknown>; key?: string }
export interface TaxonomyDef {
  id: string; name: string; version: number
  families: { id: string; label: string }[]
  attributes: Record<string, AttrDef>; types: EventTypeDef[]; presets: PresetDef[]; outcomes: Record<string, string>
}
export interface Taxonomy { id: Id; project_id: Id | null; name: string; version: number; builtin: boolean; archived: boolean; definition: TaxonomyDef }

export interface EventParticipant { player_id: Id; role: string; player_name?: string | null }
export interface MatchEvent {
  id: Id; match_id: Id; asset_id: Id | null; type: string; family: string; kind: 'point' | 'episode'
  t: number; t_end: number | null; clip_start: number | null; clip_end: number | null
  period_id: Id | null; team_id: Id | null; player_id: Id | null; participants: EventParticipant[]
  outcome: string | null
  img_x: number | null; img_y: number | null
  field_x: number | null; field_y: number | null; field_end_x: number | null; field_end_y: number | null
  location_source: 'manual' | 'calibrated' | null
  attrs: Record<string, unknown>; tags: string[]; notes: string
  source: 'manual' | 'auto' | 'import'; run_id: Id | null; confidence: number | null
  review_status: ReviewStatus; evidence: Record<string, unknown>; is_replay: boolean
  taxonomy_id: string | null; taxonomy_version: number | null
  external_id?: string | null; calibration_id?: Id | null
  created_by: string; updated_by: string; created_at: Iso; updated_at: Iso
  // Calculados
  type_label: string; player_name: string | null; team_name: string | null
  clock: Clock
  clip: { t_start: number; t_end: number }        // rango efectivo con los márgenes vigentes
  counts: boolean                                  // false si está rechazado, propuesto o en repetición
  attack_x: number | null; attack_y: number | null // posición normalizada al sentido de ataque (m)
  attack_end_x: number | null; attack_end_y: number | null
  derived: Record<string, boolean | string | null> // progressive, switch, final_third… según criterios vigentes
  links: { id: Id; kind: string; other_id: Id; direction: 'from' | 'to' }[]
}
export type EventInput = Partial<Omit<MatchEvent, 'clock' | 'clip' | 'counts' | 'links' | 'derived'>> & { type: string; t: number }
export interface EventFilters {
  match_id?: Id[]; type?: string[]; family?: string[]; player_id?: Id[]; team_id?: Id[]
  period_id?: Id[]; asset_id?: Id; outcome?: string[]; review_status?: ReviewStatus[]; source?: string[]
  tag?: string[]; t_from?: number; t_to?: number; attr?: string[]   // "body:back"
  q?: string; ids?: Id[]; include_rejected?: boolean
}
export interface ControlInterval {
  id: Id; match_id: Id; asset_id: Id; t_start: number; t_end: number
  state: 'team' | 'contested' | 'out' | 'unknown'; team_id: Id | null; player_id: Id | null
  source: 'manual' | 'auto'; confidence: number | null; review_status: ReviewStatus
}
export type Phase = 'build_up' | 'attack' | 'defence' | 'transition_off' | 'transition_def' | 'set_piece' | 'other'
export interface Sequence {
  id: Id; match_id: Id; asset_id: Id; phase: Phase; team_id: Id | null; t_start: number; t_end: number
  title: string; event_ids: Id[]; tags: string[]; outcome: string | null; notes: string
  source: 'manual' | 'auto'; review_status: ReviewStatus; clock: Clock
}
export interface Annotation {
  id: Id; match_id: Id; asset_id: Id; event_id: Id | null
  kind: 'arrow' | 'line' | 'circle' | 'spot' | 'cone' | 'text' | 'pause'
  t_start: number; t_end: number
  /** arrow/line {x1,y1,x2,y2}; circle {x,y,rx,ry}; spot {x,y,r}; cone {x,y,angle,spread,length}; text {x,y}; pause {hold_s}
   *  Unidades: x, r, rx y length en fracción del ancho; y, ry en fracción del alto. angle y spread en grados: 0 = derecha, sentido horario; spread es la apertura total. */
  geometry: Record<string, number>
  style: { color?: string; width?: number; opacity?: number; curve?: number }
  text: string
}
export interface ChangeGroup {
  id: Id; seq: number; label: string; author: string; created_at: Iso; undone: boolean
  /** Ya no se puede deshacer ni rehacer: depende de algo que se borró. Deshacer pasa al paso anterior. */
  stuck?: boolean
  changes: { entity: string; entity_id: Id; before: Record<string, unknown> | null; after: Record<string, unknown> | null }[]
}
export interface ImportResult {
  dry_run: boolean; total: number; created: number; updated: number; skipped: number
  /** Acciones que ya estaban, etiquetadas a mano o por el análisis, y que se pisan con las del archivo. Entran como propuestas. */
  possible_duplicates?: { row: number; event_id: Id; message: string }[]
  errors: { row: number; field: string | null; message: string; value?: unknown }[]
  warnings: { row: number; field: string | null; message: string }[]
}

/** Cómo leer un archivo de eventos que no es nuestro. */
export interface ImportMapping {
  provider: string; provider_version?: string
  /** Columna del archivo → campo nuestro (t, t_end, type, outcome, player, player_number, team, period, notes, external_id…). null = ignorar. */
  columns: Record<string, string | null>
  /** Qué cuenta el reloj del archivo: segundos del vídeo, reloj de partido o reloj de cada parte. */
  clock: 'video' | 'match' | 'period'; clock_offset_s?: number
  teams: Record<string, Id | null>; players: Record<string, Id | null>
  /** Valor del archivo → tipo y resultado de nuestro vocabulario. null = no importar. */
  types: Record<string, { type: string; outcome?: string | null } | null>
}
export interface ImportInspection {
  format: 'csv' | 'json'; ours: boolean; total: number
  columns: { name: string; suggestion: string | null; samples: string[] }[]
  values: { teams: string[]; players: string[]; types: string[] }
  suggestion: ImportMapping
}

// ── Visión ──
export interface Hardware {
  providers: string[]; cpu_count: number; memory_gb: number | null; platform: string
  models: { id: string; name: string; license: string; source: string; installed: boolean; size_mb: number; note: string }[]
  profiles: AnalysisProfile[]
}
export interface AnalysisProfile {
  id: string; label: string; description: string; available: boolean; unavailable_reason: string | null
  /** El que conviene usar en vídeo real si está instalado. */
  recommended: boolean
  config: Record<string, unknown>
  /** Medido en este equipo (o en la referencia del benchmark): minutos de cálculo por minuto de vídeo. */
  cost: { minutes_per_minute: number | null; measured_on: string | null }
}
export interface AnalysisRun {
  id: Id; match_id: Id; asset_id: Id; kind: 'tracking' | 'cuts' | 'proposals'; profile: string
  config: Record<string, unknown>; config_hash: string
  model: { name?: string; version?: string; source?: string; license?: string }
  t_start: number; t_end: number; status: 'running' | 'done' | 'error' | 'canceled' | 'superseded'
  is_active: boolean; stats: Record<string, unknown>; created_at: Iso
}
export interface Track {
  id: Id; run_id: Id; asset_id: Id; cls: 'player' | 'goalkeeper' | 'referee' | 'ball' | 'person'
  t_start: number; t_end: number; n: number; mean_conf: number | null
  team_id: Id | null; team_conf: number | null; color: { rgb: [number, number, number]; cluster: number } | null
  start_reason: string; end_reason: string; excluded: boolean
  links: IdentityLink[]
}
export interface IdentityLink {
  id: Id; match_id: Id; asset_id: Id; track_id: Id; player_id: Id; t_start: number; t_end: number
  status: 'proposed' | 'confirmed' | 'rejected' | 'deferred'; source: 'user' | 'auto'; score: number | null
  reason: Record<string, unknown>; player_name?: string
}
/** Muestras para dibujar un rango. Columnas paralelas para no repetir claves. */
export interface TrackWindow {
  t_from: number; t_to: number
  tracks: {
    id: Id; cls: Track['cls']; team_id: Id | null; rgb: [number, number, number] | null
    player_id: Id | null; player_name: string | null; number: number | null
    identity: 'confirmed' | 'proposed' | null
    t: number[]; x: number[]; y: number[]; w: number[]; h: number[]; conf: number[]
    flags: number[]                                // 1 interpolado · 2 manual · 4 baja calidad
  }[]
  gaps: { player_id: Id; t_start: number; t_end: number; reason: string }[]
}
export interface PlayerPath {
  player_id: Id; asset_id: Id
  spans: { track_id: Id; t_start: number; t_end: number; status: 'confirmed' | 'proposed' }[]
  gaps: { t_start: number; t_end: number; reason: string }[]
  visible_s: number; reliable_s: number; calibrated_s: number
}
export interface FieldPosition { t: number; x: number; y: number; player_id: Id | null; team_id: Id | null; track_id: Id; interpolated: boolean }
/** `error_m`: distancia entre la posición marcada y la que da la calibración. Solo en las respuestas. */
export interface CalibrationPoint { name: string; img: [number, number]; field: [number, number]; use: 'fit' | 'check'; error_m?: number }
export interface Calibration {
  id: Id; match_id: Id; asset_id: Id; t_start: number; t_end: number; t_ref: number; version: number
  method: 'manual' | 'assisted'; motion: 'static' | 'compensated'; points: CalibrationPoint[]
  h: number[][] | null; field_length_m: number; field_width_m: number
  fit_rms_m: number | null; fit_max_m: number | null; check_rms_m: number | null; check_max_m: number | null; n_check: number
  drift: { max_m: number | null; checked_at: number[]; lost_from: number | null; lost_before?: number | null } | null
  status: 'draft' | 'valid' | 'low_quality' | 'invalid'; status_reason: string; notes: string
  /** Error por zonas del campo. `check_max_m` null = ahí no hay ningún punto de comprobación. */
  zones?: { zone: string; label: string; n: number; n_check: number; check_max_m: number | null; m_per_px: number | null }[]
  /** Líneas del campo proyectadas a la imagen en t_ref, para comprobar a ojo. Polilíneas 0..1. */
  overlay?: [number, number][][]
}
export interface FieldReference { name: string; label: string; field: [number, number] }
export type ReviewItemKind = 'identity_lost' | 'identity_ambiguous' | 'identity_proposal' | 'event_proposal' | 'duplicate' | 'out_of_frame' | 'cut' | 'low_calibration'
export interface ReviewItem {
  id: Id; match_id: Id; asset_id: Id | null; kind: ReviewItemKind; t_start: number; t_end: number
  impact: number; uncertainty: number; status: 'open' | 'resolved' | 'dismissed' | 'deferred'
  title: string; description: string; clock: Clock
  payload: {
    event_id?: Id; event_ids?: Id[]; player_id?: Id; segment_id?: Id; link_id?: Id; calibration_id?: Id
    candidates?: { track_id: Id; score: number; reasons: string[]; t_start: number; t_end: number }[]
  }
  event?: MatchEvent | null
}
/** Lo que el análisis no pudo ver o no tiene claro, por intervalos. */
export type ReviewGapKind = 'no_ball' | 'player_lost' | 'shirt_change' | 'zoom' | 'cut'
export interface ReviewSummary {
  /** null: ese dato no se ha calculado en este partido, y por qué. */
  totals: { kind: ReviewGapKind; seconds: number | null; n: number | null; ratio: number | null; reason: string | null }[]
  analysed_s: number
  gaps: { kind: ReviewGapKind; asset_id: Id; t_start: number; t_end: number; clock: Clock; detail: string; item_id: Id | null }[]
  /** Intervalos que no van en `gaps` porque son demasiados: los más cortos de cada asunto. */
  gaps_left_out?: number
  open_by_kind: Partial<Record<ReviewItemKind, number>>
}
/** Grupos de camisetas vistos en el vídeo y con qué lado se ha asociado cada uno. */
export interface Shirts {
  status: 'none' | 'running' | 'ready' | 'unclear'; reason: string | null
  /** De un muestreo rápido de fotogramas o de un análisis ya hecho. */
  source: 'sample' | 'analysis' | null
  groups: { key: string; hex: string; people: number; kind: 'team' | 'goalkeeper' | 'referee' | 'other'; side: 'home' | 'away' | null
    samples: { asset_id: Id; t: number; box: { x: number; y: number; w: number; h: number } }[] }[]
  /** Los dos equipos visten parecido: hace falta señalar varios ejemplos de cada uno. */
  similar: boolean; confirmed: boolean; kits: Match['kits']
  /** Al confirmar o intercambiar: propuestas sin revisar que han cambiado de equipo. */
  proposals_changed?: number
}
export type ReviewAction = 'accept' | 'correct' | 'merge' | 'reject' | 'defer' | 'reopen'

// ── Métricas ──
export type MetricStatus = 'ok' | 'zero' | 'partial' | 'pending' | 'unavailable'
export interface MetricCard {
  id: string; area: string; name: string; definition: string; unit: string
  numerator: string | null; denominator: string | null; inputs: string[]; source: string
  filters: string[]; version: string; criteria: string[]; roles: string[]; formats: MatchFormat[]; higher_is_better: boolean | null
}
export interface MetricQuery {
  match_ids: Id[]; player_id?: Id | null; team_id?: Id | null
  period_ids?: Id[]; metric_ids?: string[]; areas?: string[]
  zone?: string | null; phase?: string | null; score_state?: 'winning' | 'drawing' | 'losing' | null
  pressure?: string | null; venue?: 'home' | 'away' | null; rival_id?: Id | null; role?: string | null
  /** Por defecto solo cuenta lo confirmado o corregido. Con true, las propuestas van en `proposed`, nunca sumadas. */
  include_proposed?: boolean
}
export interface MetricValue {
  id: string; name: string; area: string; unit: string
  value: number | null; status: MetricStatus; reason: string | null
  numerator: number | null; denominator: number | null; unknown: number | null; n: number
  /** Minutos que respaldan el valor. `scope_min` = lo que habría que cubrir. */
  coverage: { observed_min: number | null; scope_min: number | null; ratio: number | null; basis: string }
  rate: { value: number | null; per_min: number; label: string } | null
  /** Porcentaje o cociente con pocas acciones detrás (criterio `small_sample_n`): vale, pero `reason` lo avisa. */
  small_sample?: boolean
  sources: { manual: number; auto: number; import: number }
  proposed: number | null
  event_ids: Id[]
  /** Secuencias que cuentan y no tienen ninguna jugada dentro: se abre el tramo marcado. */
  sequences: { id: Id; match_id: Id }[]
  breakdown: { key: string; label: string; value: number | null; n: number; event_ids?: Id[]; sequences?: { id: Id; match_id: Id }[] }[]
  version: string; criteria_version: number
}
export interface Exposure {
  played_min: number | null; played_source: 'declared' | 'stints' | 'none'
  recorded_min: number; visible_min: number | null; reliable_min: number | null; calibrated_min: number | null
  reviewed_min: number
  by_period: { period_id: Id; name: string; played_min: number | null; recorded_min: number; reviewed_min: number; visible_min: number | null }[]
}
export interface MetricsResult {
  query: MetricQuery; exposure: Exposure; metrics: MetricValue[]
  source_revisions: Record<Id, number>; criteria_version: number; warnings: string[]
}
export interface HeatmapResult {
  status: MetricStatus; reason: string | null; basis: 'positions' | 'events'
  cols: number; rows: number; field_length_m: number; field_width_m: number
  values: number[][]            // filas × columnas; minutos u ocurrencias por celda, ataque hacia la derecha
  unit: string; minutes: number | null; n: number; source_note: string
}
export interface PitchPoint {
  event_id: Id; type: string; outcome: string | null; x: number; y: number; end_x: number | null; end_y: number | null
  label: string; clock: string; match_id: Id; t: number; asset_id: Id | null; player_id: Id | null; receiver_id: Id | null; flags: string[]
}
export interface PitchData {
  field_length_m: number; field_width_m: number; format: MatchFormat; normalized: boolean
  points: PitchPoint[]; n_total: number; n_without_location: number; n_without_direction: number
  connections: { from: Id; to: Id; from_name: string; to_name: string; n: number; event_ids: Id[] }[]
}
export interface CompareResult {
  columns: { key: string; label: string; exposure: Exposure; role: string | null; format: MatchFormat | null; warnings: string[] }[]
  rows: { metric_id: string; name: string; unit: string; cells: MetricValue[]; comparable: boolean; note: string | null; small_sample: boolean }[]
  warnings: string[]
}
export interface PlayerProfile {
  player: Player
  matches: { match: Match; role: string | null; position_label: string; number: number | null; exposure: Exposure; metrics: MetricValue[] }[]
  totals: MetricsResult; objectives: Objective[]
  evolution_metrics: string[]
}

// ── Clips, colecciones, objetivos ──
export interface ClipRender {
  aspect?: 'source' | '9:16' | '1:1'
  /** Centro horizontal del encuadre 0..1 con claves temporales (tiempo de vídeo). */
  crop?: { t: number; cx: number }[]
  follow_player_id?: Id | null
  highlight?: 'none' | 'circle' | 'spot'
  annotations?: boolean
  audio?: 'original' | 'mute'
  title_card?: boolean
}
export interface Clip {
  id: Id; match_id: Id; asset_id: Id; event_id: Id | null; sequence_id: Id | null; player_id: Id | null
  title: string; t_start: number; t_end: number; comment: string; favorite: boolean; tags: string[]; render: ClipRender
  created_at: Iso; updated_at: Iso
  clock: Clock; match_title: string; event?: MatchEvent | null; exports: ExportItem[]
  /** Todos los eventos del clip: más de uno si se fusionaron. */
  event_ids?: Id[]
}
export interface Collection {
  id: Id; project_id: Id; name: string; description: string; kind: string; n_items: number; duration_s: number
  created_at: Iso; updated_at: Iso
}
export interface CollectionDetail extends Collection { items: { id: Id; ord: number; comment: string; clip: Clip }[] }
export interface Objective {
  id: Id; project_id: Id; player_id: Id; title: string; description: string
  status: 'open' | 'improving' | 'achieved' | 'dropped'
  origin_match_id: Id | null; review_match_id: Id | null; clip_ids: Id[]; review_notes: string; created_at: Iso; updated_at: Iso
}
export interface ExportItem {
  id: Id; project_id: Id; match_id: Id | null; kind: 'clip' | 'montage' | 'events_csv' | 'events_json' | 'stats_csv' | 'report_html'
  title: string; status: 'pending' | 'done' | 'error'; job_id: Id | null; size_bytes: number | null
  params: Record<string, unknown>; source_revisions: Record<Id, number>; stale: boolean
  result: { n_frames?: number; expected_frames?: number; first_t?: number; last_t?: number; duration_s?: number; verified?: boolean; /** Lo que no se pudo hacer como se pedía. */ notes?: string[] }
  error: ApiErrorBody | null; url: string | null; created_at: Iso
}

// ── Informes y asistente ──
export interface Ref { kind: 'event' | 'metric' | 'clip' | 'match' | 'sequence'; id: Id; label: string; match_id?: Id | null; asset_id?: Id | null; t?: number | null }
export interface Statement { id: string; text: string; refs: Ref[]; tone: 'neutral' | 'positive' | 'review' | 'missing' }
export interface ReportSection { id: string; title: string; kind: 'context' | 'metrics' | 'statements' | 'clips' | 'coverage' | 'text' | 'patterns'
  statements?: Statement[]; metrics?: MetricValue[]; clip_ids?: Id[]; text?: string; rows?: { label: string; value: string }[] }
export interface Report {
  id: Id; series_id: Id; version: number; project_id: Id; kind: 'individual' | 'team' | 'rival'; title: string
  match_ids: Id[]; player_id: Id | null; team_id: Id | null; params: Record<string, unknown>
  content: { sections: ReportSection[]; exposure: Exposure | null; generated_at: Iso; criteria_version: number; pitch?: PitchData | null }
  /** Texto cambiado por la persona, por sección o frase: {"statement:<id>": "…", "section:<id>": "…", hidden: []}. params.review_edits: claves cuyo dato calculado cambió después. */
  edits: Record<string, unknown>
  source_revisions: Record<Id, number>; exported: boolean; stale: boolean; versions: { id: Id; version: number; created_at: Iso }[]
  created_at: Iso; updated_at: Iso
}
export interface AssistantAnswer {
  question: string; understood: boolean
  interpretation: { label: string; value: string }[]      // filtros aplicados, visibles y editables
  filters: EventFilters
  statements: Statement[]; events: MatchEvent[]
  missing: Statement[]                                     // qué falta para poder responder
  suggestions: string[]
  created_collection_id: Id | null
}
export interface RivalPattern {
  id: Id; project_id: Id; team_id: Id; title: string; phase: Phase | null; description: string; tag: string | null
  clip_ids: Id[]; counter_clip_ids: Id[]
  frequency: number; n_matches: number; matches_observed: number; observed_min: number; created_at: Iso
}

// ── Sistema ──
export interface Job {
  id: Id; project_id: Id | null; match_id: Id | null; asset_id: Id | null; kind: string; payload: Record<string, unknown>
  status: 'queued' | 'running' | 'done' | 'error' | 'canceled'; cancel_requested: boolean
  stage: string; stages_done: string[]; progress: number; message: string; attempts: number; max_attempts: number
  result: Record<string, unknown> | null; error: (ApiErrorBody & { trace?: string }) | null
  created_at: Iso; started_at: Iso | null; finished_at: Iso | null
  /** Segundos que faltan según trabajos parecidos de este equipo; null si no hay con qué comparar. */
  eta_s: number | null
  metrics: JobMetrics
}
export interface JobMetrics {
  stages?: { name: string; s: number; reused: boolean }[]; wall_s?: number; video_s?: number; profile?: string; detector?: string
  provider?: string; resolution?: string; peak_rss_mb?: number; bytes_in?: number; bytes_out?: number; hardware?: string
  /** Aprovechó algo ya calculado: su tiempo no dice lo que cuesta. */ reused?: boolean
}
export interface Health { ok: boolean; version: string; code: number; schema: number; /** «cd» a la carpeta del programa, listo para pegar en un terminal. */ program_cd: string; workers: { lane: string; alive: boolean; busy: boolean }[]; data_dir: string; free_gb: number }
export interface Storage { originals_bytes: number; derived_bytes: number; exports_bytes: number; db_bytes: number; free_bytes: number
  matches: { match_id: Id; title: string; originals_bytes: number; derived_bytes: number; exports_bytes: number }[] }
/** `fixed`: viene de la configuración del equipo y no se quita desde Ajustes. `exists`: la carpeta está ahora mismo (un disco externo puede faltar). */
export interface ImportDirs { dirs: { path: string; fixed: boolean; exists: boolean }[] }
export interface Backup { name: string; size_bytes: number; created_at: Iso; includes_video: boolean; url: string }
export interface FormatDef {
  id: MatchFormat; label: string; players: number; length_m: number | null; width_m: number | null
  periods: [string, string, number | null, number][]; extra: [string, string, number, number][]; per: number
  area_depth_m: number | null; area_width_m: number | null; goal_area_depth_m: number | null; goal_area_width_m: number | null
  goal_width_m: number | null; penalty_m: number | null; circle_r_m: number | null; note: string
}

// ── Calendario de competición (api/catalog.py) ──
export type Branch = '' | 'mixt' | 'femeni'
export type Discipline = '' | 'F11' | 'F7' | 'F5' | 'sala' | 'platja'
export type FixtureStatus = 'scheduled' | 'played' | 'postponed' | 'canceled' | 'suspended' | 'unknown'
export interface CatalogSnapshot {
  id: Id; source_id: Id; version: string; consulted_at: string; reference_url: string; filename: string; format: 'csv' | 'json' | 'ics'
  stats: CatalogStats; created_at: Iso
}
export interface CatalogStats { rows: number; new: number; updated: number; unchanged: number; missing: number; skipped: number }
export interface CatalogSource {
  id: Id; provider: string; name: string; kind: string; is_synthetic: boolean; reference_url: string; permission_note: string
  last_attempt_at: Iso | null; last_error: { code: string; message: string } | null
  can_refresh: boolean; snapshot: CatalogSnapshot | null; n_groups: number; n_fixtures: number
}
/** Lo que el archivo no dice y pone la persona (sobre todo con un .ics, que solo trae partidos de un equipo). */
export interface CatalogDefaults {
  provider?: string; provider_name?: string; season?: string; branch?: Branch; discipline?: Discipline
  competition?: string; competition_kind?: CompetitionKind; category?: string; division?: string; group?: string; version?: string; consulted_at?: string
  reference_url?: string; permission_note?: string
}
export interface CatalogRow {
  row: number; status: 'new' | 'updated' | 'unchanged' | 'error'
  season: string; competition: string; group: string; matchday: number | null; date: string | null; time: string | null
  home: string; away: string; fixture_status: FixtureStatus; score: string | null
  changes: { field: string; before: string | null; after: string | null }[]
}
export interface CatalogPreview {
  format: 'csv' | 'json' | 'ics'; is_synthetic: boolean
  source: { provider: string; name: string; known: boolean }; version: string; consulted_at: string
  /** Datos que faltan en el archivo y hay que completar en `defaults` antes de importar. */
  needs: (keyof CatalogDefaults)[]
  stats: CatalogStats; groups: { season: string; competition: string; group: string; n_entries: number; n_fixtures: number }[]
  rows: CatalogRow[]
  errors: { row: number | null; field: string | null; message: string }[]; warnings: { row: number | null; field: string | null; message: string }[]
  /** Columnas con datos de personas que se han descartado sin leerlas. */
  dropped_columns: string[]
  /** El mismo archivo ya se importó: no cambiaría nada. */
  already_imported: boolean
}
export interface CatalogFilterQuery { season?: string; branch?: string; discipline?: string; competition?: string; category?: string; division?: string; group_id?: Id }
/** Un desplegable por nivel, en orden. Las opciones de cada uno dependen de lo elegido en los anteriores. */
export interface CatalogFilters { levels: { key: keyof CatalogFilterQuery; label: string; options: { value: string; label: string; n: number }[] }[] }
export interface CatalogEntry {
  id: Id; name: string; letter: string; club_id: Id; club_name: string; aliases: string[]; reference_url: string
  group_id: Id; season: string; branch: Branch; discipline: Discipline; competition: string; category: string; division: string; group_name: string
  is_synthetic: boolean; n_fixtures: number
  /** Equipo del proyecto con el que se ha vinculado. */
  team_id: Id | null; team_name: string | null
}
export interface Fixture {
  id: Id; group_id: Id; season: string; competition: string; competition_kind: CompetitionKind; group_name: string; discipline: Discipline
  matchday: number | null; date: string | null; time: string | null; status: FixtureStatus; venue: string
  home: { entry_id: Id; name: string; team_id: Id | null }; away: { entry_id: Id; name: string; team_id: Id | null }
  score_home: number | null; score_away: number | null; reference_url: string; is_synthetic: boolean
  /** Ya no sale en la última foto de su grupo. Se conserva. */
  missing: boolean
  history: { on: string; changes: Record<string, [unknown, unknown]> }[]
  source: { name: string; version: string; consulted_at: string }
  /** Partido del proyecto al que está vinculado. */
  match_id: Id | null
}
export interface CatalogGroup {
  id: Id; season: string; branch: Branch; discipline: Discipline; competition: string; competition_kind: CompetitionKind
  category: string; division: string; name: string; reference_url: string; is_synthetic: boolean
  entries: CatalogEntry[]; fixtures: Fixture[]
  standings: { entry_id: Id; name: string; position: number; played: number | null; won: number | null; drawn: number | null; lost: number | null
    goals_for: number | null; goals_against: number | null; points: number | null }[]
  standings_on: string | null
  source: { name: string; version: string; consulted_at: string }
}
/** Tres marcadores de tres sitios distintos: el del calendario, el que escribe la persona y los goles etiquetados en el vídeo. */
export interface ScoreLine { home: number | null; away: number | null; note: string | null }
export interface MatchFixture {
  fixture: Fixture
  results: { official: ScoreLine; annotated: ScoreLine; observed: ScoreLine; differ: boolean; explanation: string | null }
  /** Lo que ahora dice el calendario y el partido no. Nada se cambia solo. */
  differences: { field: 'date' | 'venue' | 'season' | 'competition' | 'group_name' | 'matchday' | 'home_team_id' | 'away_team_id'; label: string; calendar: string | null; match: string | null }[]
}

// ── Temporada (api/season.py) ──
/** El mismo filtro en la dirección de la página, en la ficha, en el equipo, en el comparador y en la exportación. */
export interface SeasonFilters {
  season?: string; competition?: string; group?: string; kind?: CompetitionKind; venue?: 'home' | 'away'; rival_id?: Id
  /** `team_id`: partidos que ese jugador jugó con ese equipo, o partidos de ese equipo. */
  team_id?: Id; from?: string; to?: string; role?: Role; part?: string; format?: MatchFormat; match_id?: Id[]
}
export interface SeasonOption { value: string; label: string; n: number }
export interface SeasonOptions {
  seasons: SeasonOption[]; competitions: SeasonOption[]; groups: SeasonOption[]; kinds: SeasonOption[]; rivals: SeasonOption[]
  teams: SeasonOption[]; roles: SeasonOption[]; parts: SeasonOption[]; formats: SeasonOption[]
}
/** none: sin grabación · imported: vídeo importado, sin analizar ni etiquetar · analysing · to_review · reviewed. */
export type LocalState = 'none' | 'preparing' | 'imported' | 'analysing' | 'to_review' | 'reviewed'
export interface Coverage { reviewed_min: number; recorded_min: number; scope_min: number | null; ratio: number | null; explanation: string }
export interface SeasonMatchRow {
  match: Match; matchday: number | null; rival_name: string | null; venue: 'home' | 'away' | null; state: LocalState
  /** Cómo estuvo en ese partido: sale de la participación, no de la ficha de hoy. */
  number: number | null; team_id: Id | null; team_name: string | null; role: Role | null; position_label: string
  starter: boolean | null; played: boolean | null
  exposure: Exposure; coverage: Coverage; metrics: MetricValue[]; before_receiving: { reviewed: number; total: number } | null
}
export interface PlayerSeason {
  player: Player; filters: SeasonFilters
  counts: { matches: number; called: number | null; played: number; starts: number | null; reviewed: number; partial: number; without_video: number
    played_min: number | null; played_known_in: number; visible_min: number | null; reviewed_min: number; positions: { label: string; n: number }[] }
  /** Totales sumando numeradores y denominadores de los partidos de la lista. */
  totals: MetricsResult; matches: SeasonMatchRow[]; evolution_metrics: string[]; objectives: Objective[]
}
export interface TeamCalendarRow {
  key: string; fixture: Fixture | null; match: Match | null; matchday: number | null; date: string | null; time: string | null
  venue: 'home' | 'away' | null; rival_name: string; state: LocalState; coverage: Coverage | null; differs: boolean
}
export interface TeamCalendar { entries: CatalogEntry[]; rows: TeamCalendarRow[]; standings: CatalogGroup['standings']; standings_on: string | null; group: Pick<CatalogGroup, 'id' | 'name' | 'competition' | 'reference_url' | 'source'> | null }
export interface TeamSeason {
  team: Team; filters: SeasonFilters; totals: MetricsResult; matches: SeasonMatchRow[]
  /** Acciones del equipo que aún no son de nadie: cuentan en el equipo y en ningún jugador. */
  attribution: { family: string; label: string; total: number; attributed: number; unattributed: number; event_ids: Id[] }[]
  players: { player_id: Id; name: string; number: number | null; matches: number; reviewed_min: number; metrics: MetricValue[] }[]
}
export interface SeasonCompare extends CompareResult {
  mode: 'common' | 'all'
  /** Partidos que entran en cada columna, y los que quedan fuera con su motivo. */
  used: { player_id: Id; match_ids: Id[]; minutes: number | null }[]
  excluded: { match_id: Id; title: string; reason: string }[]
}
export interface MergePreview {
  kept: Player; merged: Player; can_merge: boolean; blocked_reason: string | null
  matches: { match_id: Id; title: string; date: string | null; events: number; in_both: boolean }[]
  counts: { participations: number; events: number; identity_links: number; clips: number; reports: number; objectives: number; coverage: number }
}
/** Al separarlas, `merged_player` se queda solo con su `id`: la ficha vuelve a estar entre los jugadores. */
export interface PlayerMerge { id: Id; kept_player_id: Id; merged_player: Player; moved: Record<string, number>; undone_at: Iso | null; created_at: Iso }

// ── Alineación (api/lineup.py) ──
export interface LineupEntry { player_id?: Id | null; player_name?: string; team_id?: Id | null; number?: number | null; role?: Role | null; position_label?: string; starter?: boolean | null; played?: boolean | null }
export interface LineupSuggestion { source: 'last_match' | 'roster'; title: string | null; entries: (LineupEntry & { player_id: Id; player_name: string })[] }
