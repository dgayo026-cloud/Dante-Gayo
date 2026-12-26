-- Entre Líneas · esquema inicial.
-- Convenciones:
--   * IDs de texto estables con prefijo (evt_…, mat_…).
--   * *_s: segundos (REAL). "t" es siempre tiempo de vídeo del ORIGINAL: (pts - start_pts) * time_base.
--   * Coordenadas de imagen normalizadas 0..1 en la orientación en que se ve el vídeo (rotación aplicada).
--   * Coordenadas de campo en metros, origen en una esquina, x a lo largo (0..field_length_m), y a lo ancho.
--   * Columnas JSON y BOOLEAN se convierten solas al leer (ver db.py).

CREATE TABLE projects (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  notes TEXT NOT NULL DEFAULT '',
  settings JSON NOT NULL DEFAULT '{}',          -- criterios de métricas, atajos, márgenes de clip
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE teams (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  short_name TEXT NOT NULL DEFAULT '',
  color_primary TEXT,
  color_secondary TEXT,
  is_own BOOLEAN NOT NULL DEFAULT 0,
  notes TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX ix_teams_project ON teams(project_id);

CREATE TABLE players (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  team_id TEXT REFERENCES teams(id) ON DELETE SET NULL,
  name TEXT NOT NULL,
  default_number INTEGER,
  role TEXT,                                    -- goalkeeper|centre_back|full_back|midfielder|winger|forward|other
  position_label TEXT NOT NULL DEFAULT '',      -- texto libre: "mediocentro", "interior"…
  dominant_foot TEXT,
  is_me BOOLEAN NOT NULL DEFAULT 0,
  notes TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX ix_players_project ON players(project_id, team_id);

CREATE TABLE matches (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  kind TEXT NOT NULL DEFAULT 'match',           -- match|training|free
  title TEXT NOT NULL,
  date TEXT,                                    -- YYYY-MM-DD
  season TEXT NOT NULL DEFAULT '',
  competition TEXT NOT NULL DEFAULT '',
  venue TEXT NOT NULL DEFAULT '',
  format TEXT NOT NULL DEFAULT 'F11',           -- F11|F7|sala|custom
  field_length_m REAL,                          -- NULL = desconocido; no se inventan metros
  field_width_m REAL,
  field_source TEXT NOT NULL DEFAULT 'default', -- default|declared|measured
  home_team_id TEXT REFERENCES teams(id) ON DELETE SET NULL,
  away_team_id TEXT REFERENCES teams(id) ON DELETE SET NULL,
  own_side TEXT,                                -- home|away|NULL
  score_home INTEGER,
  score_away INTEGER,
  main_player_id TEXT REFERENCES players(id) ON DELETE SET NULL,
  camera_kind TEXT NOT NULL DEFAULT '',         -- stand_fixed|stand_pan|phone|broadcast|drone|other
  starts_off_camera BOOLEAN NOT NULL DEFAULT 0,
  clock_convention TEXT NOT NULL DEFAULT 'continuous', -- continuous (45'+) | per_period (cada parte desde 0)
  tags JSON NOT NULL DEFAULT '[]',
  notes TEXT NOT NULL DEFAULT '',
  review_state TEXT NOT NULL DEFAULT 'open',    -- open|ready (lo marca la persona)
  revision INTEGER NOT NULL DEFAULT 0,          -- sube con cada edición que afecte a datos
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX ix_matches_project ON matches(project_id, date);

CREATE TABLE participations (
  id TEXT PRIMARY KEY,
  match_id TEXT NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
  player_id TEXT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  team_id TEXT REFERENCES teams(id) ON DELETE SET NULL,
  number INTEGER,
  role TEXT,
  position_label TEXT NOT NULL DEFAULT '',
  starter BOOLEAN,
  minutes_declared REAL,                        -- minutos jugados introducidos a mano (NULL = no declarado)
  stints JSON NOT NULL DEFAULT '[]',            -- [{period_id, start_s, end_s|null, role}] en reloj de periodo
  notes TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (match_id, player_id)
);

CREATE TABLE video_assets (
  id TEXT PRIMARY KEY,
  match_id TEXT NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
  ord INTEGER NOT NULL DEFAULT 0,
  label TEXT NOT NULL DEFAULT '',
  filename TEXT NOT NULL,                       -- nombre original, solo para mostrar
  storage TEXT NOT NULL DEFAULT 'copied',       -- copied (dentro de la carpeta de datos) | linked (ruta externa)
  original_path TEXT NOT NULL,                  -- relativa a la carpeta de datos si copied; absoluta si linked
  size_bytes INTEGER,
  sha256 TEXT,
  origin TEXT NOT NULL DEFAULT 'personal',      -- personal|synthetic|licensed
  origin_note TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'pending',       -- pending|processing|ready|partial|error
  error JSON,                                   -- {code, message, usable}
  duration_s REAL,
  usable_until_s REAL,                          -- si el archivo está truncado, hasta dónde se puede leer
  width INTEGER, height INTEGER,                -- dimensiones ya giradas (como se ve)
  coded_width INTEGER, coded_height INTEGER,
  rotation INTEGER NOT NULL DEFAULT 0,          -- grados horarios que hay que girar para verlo derecho
  codec TEXT, pix_fmt TEXT, has_audio BOOLEAN,
  time_base_num INTEGER, time_base_den INTEGER, start_pts INTEGER,
  fps_avg REAL, is_vfr BOOLEAN, n_frames INTEGER,
  probe JSON NOT NULL DEFAULT '{}',
  proxy JSON,                                   -- {path,width,height,codec,n_frames,max_drift_s,verified}
  thumbs JSON,                                  -- {poster, sprite, sprite_cols, sprite_rows, tile_w, tile_h, interval_s}
  sync_ref_asset_id TEXT REFERENCES video_assets(id) ON DELETE SET NULL, -- segunda cámara
  sync_offset_s REAL,                           -- t_ref = t_este + offset (+ deriva lineal)
  sync_drift REAL NOT NULL DEFAULT 0,           -- s de desfase por s
  sync_points JSON NOT NULL DEFAULT '[]',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX ix_assets_match ON video_assets(match_id, ord);

CREATE TABLE periods (
  id TEXT PRIMARY KEY,
  match_id TEXT NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
  kind TEXT NOT NULL,                           -- H1|H2|ET1|ET2|PENS|Q|BLOCK (bloque de entrenamiento)
  name TEXT NOT NULL,
  ord INTEGER NOT NULL,
  nominal_s REAL,                               -- 2700 en F11
  clock_start_s REAL NOT NULL DEFAULT 0,        -- desde dónde cuenta el reloj de partido continuo (0, 2700…)
  duration_s REAL,                              -- duración real declarada (con descuento), NULL si no se sabe
  home_attacks TEXT,                            -- right (hacia x = largo) | left | NULL
  notes TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX ix_periods_match ON periods(match_id, ord);

-- Tramos de vídeo. 'play' enlaza vídeo y periodo. El resto descuenta observación o marca contexto.
CREATE TABLE segments (
  id TEXT PRIMARY KEY,
  match_id TEXT NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
  asset_id TEXT NOT NULL REFERENCES video_assets(id) ON DELETE CASCADE,
  period_id TEXT REFERENCES periods(id) ON DELETE CASCADE,
  kind TEXT NOT NULL,                           -- play|break|stoppage|replay|closeup|no_field|excluded
  t_start REAL NOT NULL,
  t_end REAL NOT NULL,
  period_start_s REAL,                          -- reloj de periodo en t_start (solo play)
  label TEXT NOT NULL DEFAULT '',
  source TEXT NOT NULL DEFAULT 'manual',        -- manual|auto
  confidence REAL,
  review_status TEXT NOT NULL DEFAULT 'confirmed', -- proposed|confirmed|corrected|rejected|deferred
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  CHECK (t_end > t_start)
);
CREATE INDEX ix_segments_asset ON segments(asset_id, t_start);
CREATE INDEX ix_segments_match ON segments(match_id);

-- Declaración humana "he revisado esto entero". Es lo que permite distinguir cero observado de pendiente.
CREATE TABLE review_coverage (
  id TEXT PRIMARY KEY,
  match_id TEXT NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
  asset_id TEXT NOT NULL REFERENCES video_assets(id) ON DELETE CASCADE,
  scope TEXT NOT NULL,                          -- player|team|all
  player_id TEXT REFERENCES players(id) ON DELETE CASCADE,
  team_id TEXT REFERENCES teams(id) ON DELETE CASCADE,
  families JSON NOT NULL DEFAULT '["*"]',       -- familias de eventos revisadas, o ["*"]
  t_start REAL NOT NULL,
  t_end REAL NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  CHECK (t_end > t_start)
);
CREATE INDEX ix_coverage_match ON review_coverage(match_id);

CREATE TABLE taxonomies (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1,
  definition JSON NOT NULL,                     -- mismo esquema que domain/taxonomy_base.json
  archived BOOLEAN NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE events (
  id TEXT PRIMARY KEY,
  match_id TEXT NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
  asset_id TEXT REFERENCES video_assets(id) ON DELETE SET NULL,
  type TEXT NOT NULL,                           -- id de la taxonomía: reception, pass, custom:…
  family TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'point',           -- point|episode
  t REAL NOT NULL,                              -- instante en tiempo de vídeo
  t_end REAL,                                   -- fin del episodio (kind = episode)
  clip_start REAL,                              -- rango de clip propio; NULL = márgenes por defecto
  clip_end REAL,
  period_id TEXT REFERENCES periods(id) ON DELETE SET NULL, -- solo si se fija a mano; si NULL se deduce del tramo
  team_id TEXT REFERENCES teams(id) ON DELETE SET NULL,
  player_id TEXT REFERENCES players(id) ON DELETE SET NULL,
  participants JSON NOT NULL DEFAULT '[]',      -- [{player_id, role: receiver|presser|duel|assist|…}]
  outcome TEXT,                                 -- success|fail|unknown|… (según la taxonomía); NULL = sin rellenar
  img_x REAL, img_y REAL,
  field_x REAL, field_y REAL,                   -- metros, coordenadas originales (sin girar al ataque)
  field_end_x REAL, field_end_y REAL,
  location_source TEXT,                         -- manual|calibrated
  calibration_id TEXT,
  attrs JSON NOT NULL DEFAULT '{}',             -- atributos de la taxonomía (pressure, body, first_touch…)
  tags JSON NOT NULL DEFAULT '[]',
  notes TEXT NOT NULL DEFAULT '',
  source TEXT NOT NULL DEFAULT 'manual',        -- manual|auto|import
  run_id TEXT,
  confidence REAL,                              -- del cálculo, no de la revisión
  review_status TEXT NOT NULL DEFAULT 'confirmed', -- proposed|confirmed|corrected|rejected|deferred
  evidence JSON NOT NULL DEFAULT '{}',
  is_replay BOOLEAN NOT NULL DEFAULT 0,         -- marcado a mano; además se deduce de tramos replay
  taxonomy_id TEXT,
  taxonomy_version INTEGER,
  external_id TEXT,
  created_by TEXT NOT NULL DEFAULT 'local',
  updated_by TEXT NOT NULL DEFAULT 'local',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX ix_events_match_t ON events(match_id, asset_id, t);
CREATE INDEX ix_events_player ON events(player_id, type);
CREATE UNIQUE INDEX ux_events_external ON events(match_id, external_id) WHERE external_id IS NOT NULL;

CREATE TABLE event_links (
  id TEXT PRIMARY KEY,
  match_id TEXT NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
  from_id TEXT NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  to_id TEXT NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  kind TEXT NOT NULL,                           -- reception_of_pass|shot_in_sequence|recovery_starts|assist_of|second_play_of|same_play
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (from_id, to_id, kind)
);

-- El mismo evento visto desde otra cámara. No duplica el recuento.
CREATE TABLE event_sightings (
  id TEXT PRIMARY KEY,
  match_id TEXT NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
  event_id TEXT NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  asset_id TEXT NOT NULL REFERENCES video_assets(id) ON DELETE CASCADE,
  t REAL NOT NULL,
  clip_start REAL, clip_end REAL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (event_id, asset_id)
);

CREATE TABLE control_intervals (
  id TEXT PRIMARY KEY,
  match_id TEXT NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
  asset_id TEXT NOT NULL REFERENCES video_assets(id) ON DELETE CASCADE,
  t_start REAL NOT NULL,
  t_end REAL NOT NULL,
  state TEXT NOT NULL,                          -- team|contested|out|unknown
  team_id TEXT REFERENCES teams(id) ON DELETE SET NULL,
  player_id TEXT REFERENCES players(id) ON DELETE SET NULL,
  source TEXT NOT NULL DEFAULT 'manual',
  run_id TEXT,
  confidence REAL,
  review_status TEXT NOT NULL DEFAULT 'confirmed',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  CHECK (t_end > t_start)
);
CREATE INDEX ix_control_match ON control_intervals(match_id, asset_id, t_start);

CREATE TABLE sequences (
  id TEXT PRIMARY KEY,
  match_id TEXT NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
  asset_id TEXT NOT NULL REFERENCES video_assets(id) ON DELETE CASCADE,
  phase TEXT NOT NULL,                          -- build_up|attack|defence|transition_off|transition_def|set_piece|other
  team_id TEXT REFERENCES teams(id) ON DELETE SET NULL,
  t_start REAL NOT NULL,
  t_end REAL NOT NULL,
  title TEXT NOT NULL DEFAULT '',
  event_ids JSON NOT NULL DEFAULT '[]',
  tags JSON NOT NULL DEFAULT '[]',
  outcome TEXT,
  notes TEXT NOT NULL DEFAULT '',
  source TEXT NOT NULL DEFAULT 'manual',
  review_status TEXT NOT NULL DEFAULT 'confirmed',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  CHECK (t_end > t_start)
);
CREATE INDEX ix_sequences_match ON sequences(match_id, t_start);

-- ── Visión ────────────────────────────────────────────────────────────────────────────────────
CREATE TABLE analysis_runs (
  id TEXT PRIMARY KEY,
  match_id TEXT NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
  asset_id TEXT NOT NULL REFERENCES video_assets(id) ON DELETE CASCADE,
  kind TEXT NOT NULL,                           -- tracking|cuts|proposals
  profile TEXT NOT NULL DEFAULT '',
  config JSON NOT NULL DEFAULT '{}',
  config_hash TEXT NOT NULL,                    -- sha256(asset.sha256 + modelo + config + rango)
  model JSON NOT NULL DEFAULT '{}',             -- {name, version, source, license, sha256}
  t_start REAL NOT NULL,
  t_end REAL NOT NULL,
  status TEXT NOT NULL DEFAULT 'running',       -- running|done|error|canceled|superseded
  is_active BOOLEAN NOT NULL DEFAULT 0,         -- la ejecución que se dibuja y de la que salen propuestas
  stats JSON NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX ix_runs_asset ON analysis_runs(asset_id, kind);

-- Muestras empaquetadas (ver vision/samples.py) e indexadas por rango temporal.
CREATE TABLE detection_chunks (
  run_id TEXT NOT NULL REFERENCES analysis_runs(id) ON DELETE CASCADE,
  t_start REAL NOT NULL,
  t_end REAL NOT NULL,
  n INTEGER NOT NULL,
  data BLOB NOT NULL,
  PRIMARY KEY (run_id, t_start)
) WITHOUT ROWID;

CREATE TABLE tracks (
  id TEXT PRIMARY KEY,
  run_id TEXT NOT NULL REFERENCES analysis_runs(id) ON DELETE CASCADE,
  match_id TEXT NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
  asset_id TEXT NOT NULL REFERENCES video_assets(id) ON DELETE CASCADE,
  cls TEXT NOT NULL,                            -- player|goalkeeper|referee|ball|person
  t_start REAL NOT NULL,
  t_end REAL NOT NULL,
  n INTEGER NOT NULL,
  mean_conf REAL,
  team_id TEXT REFERENCES teams(id) ON DELETE SET NULL,
  team_conf REAL,
  color JSON,                                   -- {rgb:[r,g,b], cluster:int}
  start_reason TEXT NOT NULL DEFAULT '',        -- start|enter|cut|reappear
  end_reason TEXT NOT NULL DEFAULT '',          -- end|exit|cut|occlusion|lost
  excluded BOOLEAN NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX ix_tracks_run ON tracks(run_id, t_start, t_end);
CREATE INDEX ix_tracks_asset ON tracks(asset_id, t_start, t_end);

CREATE TABLE track_chunks (
  track_id TEXT NOT NULL REFERENCES tracks(id) ON DELETE CASCADE,
  t_start REAL NOT NULL,
  t_end REAL NOT NULL,
  n INTEGER NOT NULL,
  data BLOB NOT NULL,
  PRIMARY KEY (track_id, t_start)
) WITHOUT ROWID;

-- Quién es esta pista entre t_start y t_end. Dividir una pista = dos asociaciones con rangos distintos.
CREATE TABLE identity_links (
  id TEXT PRIMARY KEY,
  match_id TEXT NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
  asset_id TEXT NOT NULL REFERENCES video_assets(id) ON DELETE CASCADE,
  track_id TEXT NOT NULL REFERENCES tracks(id) ON DELETE CASCADE,
  player_id TEXT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  t_start REAL NOT NULL,
  t_end REAL NOT NULL,
  status TEXT NOT NULL DEFAULT 'confirmed',     -- proposed|confirmed|rejected|deferred
  source TEXT NOT NULL DEFAULT 'user',          -- user|auto
  score REAL,
  reason JSON NOT NULL DEFAULT '{}',            -- pistas usadas: continuidad, equipo, color, dorsal
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  CHECK (t_end > t_start)
);
CREATE INDEX ix_links_player ON identity_links(match_id, player_id, t_start);
CREATE INDEX ix_links_track ON identity_links(track_id);

CREATE TABLE calibrations (
  id TEXT PRIMARY KEY,
  match_id TEXT NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
  asset_id TEXT NOT NULL REFERENCES video_assets(id) ON DELETE CASCADE,
  t_start REAL NOT NULL,
  t_end REAL NOT NULL,
  t_ref REAL NOT NULL,                          -- fotograma donde se marcaron las referencias
  version INTEGER NOT NULL DEFAULT 1,
  method TEXT NOT NULL DEFAULT 'manual',        -- manual|assisted
  motion TEXT NOT NULL DEFAULT 'static',        -- static|compensated
  points JSON NOT NULL,                         -- [{name, img:[x,y], field:[X,Y], use:'fit'|'check'}]
  h JSON,                                       -- 3x3 imagen normalizada -> metros, en t_ref
  field_length_m REAL NOT NULL,
  field_width_m REAL NOT NULL,
  fit_rms_m REAL, fit_max_m REAL,
  check_rms_m REAL, check_max_m REAL, n_check INTEGER NOT NULL DEFAULT 0,
  drift JSON,                                   -- validación durante el movimiento de cámara
  status TEXT NOT NULL DEFAULT 'draft',         -- draft|valid|low_quality|invalid
  status_reason TEXT NOT NULL DEFAULT '',
  notes TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  CHECK (t_end > t_start)
);
CREATE INDEX ix_calib_asset ON calibrations(asset_id, t_start);

-- Homografía de cada instante hacia t_ref cuando la cámara se mueve (muestras empaquetadas).
CREATE TABLE calibration_motion (
  calibration_id TEXT PRIMARY KEY REFERENCES calibrations(id) ON DELETE CASCADE,
  n INTEGER NOT NULL,
  data BLOB NOT NULL
);

-- Bandeja de revisión. Se regenera, salvo lo que la persona ya haya resuelto.
CREATE TABLE review_items (
  id TEXT PRIMARY KEY,
  match_id TEXT NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
  asset_id TEXT REFERENCES video_assets(id) ON DELETE CASCADE,
  kind TEXT NOT NULL,                           -- identity_lost|identity_ambiguous|identity_proposal|event_proposal|duplicate|out_of_frame|cut|low_calibration
  dedupe_key TEXT NOT NULL,
  t_start REAL NOT NULL,
  t_end REAL NOT NULL,
  impact REAL NOT NULL DEFAULT 0,               -- 0..1
  uncertainty REAL NOT NULL DEFAULT 0,          -- 0..1
  payload JSON NOT NULL DEFAULT '{}',           -- {event_id, track_ids, candidates, player_id…}
  status TEXT NOT NULL DEFAULT 'open',          -- open|resolved|dismissed|deferred
  resolution JSON,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (match_id, dedupe_key)
);

-- ── Anotaciones, clips, informes ─────────────────────────────────────────────────────────────
CREATE TABLE annotations (
  id TEXT PRIMARY KEY,
  match_id TEXT NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
  asset_id TEXT NOT NULL REFERENCES video_assets(id) ON DELETE CASCADE,
  event_id TEXT REFERENCES events(id) ON DELETE CASCADE,
  kind TEXT NOT NULL,                           -- arrow|line|circle|spot|cone|text|pause
  t_start REAL NOT NULL,
  t_end REAL NOT NULL,
  geometry JSON NOT NULL,                       -- normalizada 0..1; ver docs/CONTRATO.md
  style JSON NOT NULL DEFAULT '{}',
  text TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX ix_annotations_asset ON annotations(asset_id, t_start);

CREATE TABLE clips (
  id TEXT PRIMARY KEY,
  match_id TEXT NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
  asset_id TEXT NOT NULL REFERENCES video_assets(id) ON DELETE CASCADE,
  event_id TEXT REFERENCES events(id) ON DELETE SET NULL,
  sequence_id TEXT REFERENCES sequences(id) ON DELETE SET NULL,
  player_id TEXT REFERENCES players(id) ON DELETE SET NULL,
  title TEXT NOT NULL,
  t_start REAL NOT NULL,
  t_end REAL NOT NULL,
  comment TEXT NOT NULL DEFAULT '',
  favorite BOOLEAN NOT NULL DEFAULT 0,
  tags JSON NOT NULL DEFAULT '[]',
  render JSON NOT NULL DEFAULT '{}',            -- {aspect:'source'|'9:16'|'1:1', crop:[{t,cx}], follow, overlays, audio}
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  CHECK (t_end > t_start)
);
CREATE INDEX ix_clips_match ON clips(match_id, t_start);

CREATE TABLE collections (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  kind TEXT NOT NULL DEFAULT 'manual',          -- manual|best|review|pattern|counterexample|assistant
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE TABLE collection_items (
  id TEXT PRIMARY KEY,
  collection_id TEXT NOT NULL REFERENCES collections(id) ON DELETE CASCADE,
  clip_id TEXT NOT NULL REFERENCES clips(id) ON DELETE CASCADE,
  ord REAL NOT NULL,
  comment TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (collection_id, clip_id)
);

CREATE TABLE objectives (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  player_id TEXT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'open',          -- open|improving|achieved|dropped
  origin_match_id TEXT REFERENCES matches(id) ON DELETE SET NULL,
  review_match_id TEXT REFERENCES matches(id) ON DELETE SET NULL,
  clip_ids JSON NOT NULL DEFAULT '[]',
  review_notes TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE rival_patterns (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  team_id TEXT NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  phase TEXT,
  description TEXT NOT NULL DEFAULT '',
  tag TEXT,                                     -- etiqueta que agrupa los ejemplos
  clip_ids JSON NOT NULL DEFAULT '[]',
  counter_clip_ids JSON NOT NULL DEFAULT '[]',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE reports (
  id TEXT PRIMARY KEY,
  series_id TEXT NOT NULL,                      -- mismas versiones de un informe comparten serie
  version INTEGER NOT NULL DEFAULT 1,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  kind TEXT NOT NULL,                           -- individual|team|rival
  title TEXT NOT NULL,
  match_ids JSON NOT NULL DEFAULT '[]',
  player_id TEXT REFERENCES players(id) ON DELETE SET NULL,
  team_id TEXT REFERENCES teams(id) ON DELETE SET NULL,
  params JSON NOT NULL DEFAULT '{}',
  content JSON NOT NULL,                        -- calculado
  edits JSON NOT NULL DEFAULT '{}',             -- texto editado por la persona
  source_revisions JSON NOT NULL DEFAULT '{}',  -- {match_id: revision}
  exported BOOLEAN NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (series_id, version)
);

CREATE TABLE exports (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  match_id TEXT REFERENCES matches(id) ON DELETE CASCADE,
  kind TEXT NOT NULL,                           -- clip|montage|events_csv|events_json|stats_csv|report_html
  title TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'pending',       -- pending|done|error
  job_id TEXT,
  path TEXT,                                    -- relativa a la carpeta de datos
  size_bytes INTEGER,
  sha256 TEXT,
  params JSON NOT NULL DEFAULT '{}',            -- incluye clip_ids / report_id / filtros
  source_revisions JSON NOT NULL DEFAULT '{}',
  result JSON NOT NULL DEFAULT '{}',            -- verificación: {n_frames, first_pts_s, last_pts_s, expected_frames}
  error JSON,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX ix_exports_match ON exports(match_id, created_at);

-- ── Infraestructura ───────────────────────────────────────────────────────────────────────────
CREATE TABLE jobs (
  id TEXT PRIMARY KEY,
  project_id TEXT REFERENCES projects(id) ON DELETE CASCADE,
  match_id TEXT REFERENCES matches(id) ON DELETE CASCADE,
  asset_id TEXT REFERENCES video_assets(id) ON DELETE CASCADE,
  kind TEXT NOT NULL,                           -- ingest|cuts|tracking|proposals|calibration_motion|export_clip|export_montage|…
  payload JSON NOT NULL DEFAULT '{}',
  status TEXT NOT NULL DEFAULT 'queued',        -- queued|running|done|error|canceled
  cancel_requested BOOLEAN NOT NULL DEFAULT 0,
  stage TEXT NOT NULL DEFAULT '',
  stages_done JSON NOT NULL DEFAULT '[]',       -- etapas ya completadas; al reintentar se saltan si su salida existe
  progress REAL NOT NULL DEFAULT 0,             -- 0..1 real
  message TEXT NOT NULL DEFAULT '',
  priority INTEGER NOT NULL DEFAULT 0,
  attempts INTEGER NOT NULL DEFAULT 0,
  max_attempts INTEGER NOT NULL DEFAULT 3,
  depends_on TEXT REFERENCES jobs(id) ON DELETE SET NULL,
  dedupe_key TEXT,
  worker_id TEXT,
  heartbeat_at REAL,                            -- time.time()
  result JSON,
  error JSON,                                   -- {code, message, detail}
  created_at TEXT NOT NULL,
  started_at TEXT,
  finished_at TEXT,
  updated_at TEXT NOT NULL
);
CREATE INDEX ix_jobs_status ON jobs(status, priority, created_at);
CREATE INDEX ix_jobs_match ON jobs(match_id);
CREATE UNIQUE INDEX ux_jobs_dedupe ON jobs(dedupe_key) WHERE dedupe_key IS NOT NULL AND status IN ('queued','running');

-- Diario de cambios: quién cambió qué, con deshacer y rehacer.
CREATE TABLE change_groups (
  id TEXT PRIMARY KEY,
  match_id TEXT NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
  seq INTEGER NOT NULL,
  label TEXT NOT NULL,
  author TEXT NOT NULL DEFAULT 'local',
  created_at TEXT NOT NULL,
  undone BOOLEAN NOT NULL DEFAULT 0,
  UNIQUE (match_id, seq)
);
CREATE TABLE changes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  group_id TEXT NOT NULL REFERENCES change_groups(id) ON DELETE CASCADE,
  entity TEXT NOT NULL,                         -- tabla
  entity_id TEXT NOT NULL,
  before JSON,                                  -- NULL = creación
  after JSON                                    -- NULL = borrado
);
CREATE INDEX ix_changes_group ON changes(group_id);
CREATE INDEX ix_changes_entity ON changes(entity, entity_id);
