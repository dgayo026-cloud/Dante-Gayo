-- Beta 2 · calendario de competición, vínculo con los partidos, origen de la grabación y consolidación de fichas.
--
-- Cuatro cosas distintas, cada una en su tabla:
--   club → inscripción (equipo de un club en una temporada y un grupo) → encuentro del calendario → partido local.
-- El catálogo es de la instalación; los vínculos (catalog_team_links, catalog_match_links) son de cada proyecto.
-- Aquí no hay columnas para jugadores, técnicos ni árbitros: el catálogo solo guarda clubes, equipos y encuentros.

-- De dónde sale un catálogo. `provider` + `external_id` es la identidad de todo lo que cuelga de él.
CREATE TABLE catalog_sources (
  id TEXT PRIMARY KEY,
  provider TEXT NOT NULL UNIQUE,                -- clave estable que trae el archivo: "fcf-manual", "sintetico-cabrils"…
  name TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'file',            -- file (se importa a mano) | clave de un proveedor con refresco
  is_synthetic BOOLEAN NOT NULL DEFAULT 0,
  reference_url TEXT NOT NULL DEFAULT '',
  permission_note TEXT NOT NULL DEFAULT '',     -- con qué permiso se usan estos datos
  last_attempt_at TEXT,                         -- último intento de actualizar, saliera bien o mal
  last_error JSON,                              -- {code, message}; NULL si el último intento fue bien
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

-- Cada archivo importado es una foto fija. No se edita ni se borra: es la procedencia de cada registro.
CREATE TABLE catalog_snapshots (
  id TEXT PRIMARY KEY,
  source_id TEXT NOT NULL REFERENCES catalog_sources(id) ON DELETE CASCADE,
  version TEXT NOT NULL,
  consulted_at TEXT NOT NULL,                   -- cuándo se consultó la fuente (lo dice el archivo o la persona), YYYY-MM-DD
  reference_url TEXT NOT NULL DEFAULT '',
  filename TEXT NOT NULL DEFAULT '',
  format TEXT NOT NULL,                         -- csv|json|ics
  sha256 TEXT NOT NULL,
  defaults JSON NOT NULL DEFAULT '{}',          -- lo que completó la persona porque el archivo no lo decía
  stats JSON NOT NULL DEFAULT '{}',             -- {rows, new, updated, unchanged, missing, skipped}
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX ix_catalog_snapshots_source ON catalog_snapshots(source_id, created_at);

CREATE TABLE catalog_clubs (
  id TEXT PRIMARY KEY,
  source_id TEXT NOT NULL REFERENCES catalog_sources(id) ON DELETE CASCADE,
  external_id TEXT NOT NULL,
  name TEXT NOT NULL,                           -- nombre oficial, tal como lo escribe la fuente
  aliases JSON NOT NULL DEFAULT '[]',           -- ayudan a buscar; nunca deciden una identidad
  snapshot_id TEXT NOT NULL REFERENCES catalog_snapshots(id),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (source_id, external_id)
);

-- Un grupo de una competición en una temporada. `competition` es la etiqueta original; categoría y división solo si se saben.
CREATE TABLE catalog_groups (
  id TEXT PRIMARY KEY,
  source_id TEXT NOT NULL REFERENCES catalog_sources(id) ON DELETE CASCADE,
  external_id TEXT NOT NULL,
  season TEXT NOT NULL,                         -- normalizada: 2026-27
  branch TEXT NOT NULL DEFAULT '',              -- mixt|femeni|''
  discipline TEXT NOT NULL DEFAULT '',          -- F11|F7|F5|sala|platja|''
  competition TEXT NOT NULL,                    -- «Juvenil Primera Divisió», en su idioma
  competition_kind TEXT NOT NULL DEFAULT '',    -- league|cup|friendly|''
  category TEXT NOT NULL DEFAULT '',
  division TEXT NOT NULL DEFAULT '',
  name TEXT NOT NULL,                           -- «Grup 7»
  reference_url TEXT NOT NULL DEFAULT '',
  standings JSON NOT NULL DEFAULT '[]',         -- clasificación tal como venía: [{entry_id, position, played, …}]
  standings_on TEXT,                            -- de qué día es
  snapshot_id TEXT NOT NULL REFERENCES catalog_snapshots(id),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (source_id, season, external_id)        -- muchas fuentes vuelven a numerar cada temporada
);
CREATE INDEX ix_catalog_groups_filters ON catalog_groups(season, branch, discipline, competition, name);

-- Inscripción: un equipo de un club en un grupo. El nombre es el de esa temporada y ya no cambia con los años.
CREATE TABLE catalog_entries (
  id TEXT PRIMARY KEY,
  source_id TEXT NOT NULL REFERENCES catalog_sources(id) ON DELETE CASCADE,
  external_id TEXT NOT NULL,                    -- id del equipo en la fuente; único dentro del grupo
  group_id TEXT NOT NULL REFERENCES catalog_groups(id) ON DELETE CASCADE,
  club_id TEXT NOT NULL REFERENCES catalog_clubs(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  letter TEXT NOT NULL DEFAULT '',              -- A, B…
  aliases JSON NOT NULL DEFAULT '[]',
  reference_url TEXT NOT NULL DEFAULT '',
  snapshot_id TEXT NOT NULL REFERENCES catalog_snapshots(id),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (group_id, external_id)
);
CREATE INDEX ix_catalog_entries_club ON catalog_entries(club_id);

CREATE TABLE catalog_fixtures (
  id TEXT PRIMARY KEY,
  source_id TEXT NOT NULL REFERENCES catalog_sources(id) ON DELETE CASCADE,
  external_id TEXT NOT NULL,                    -- id del encuentro en la fuente, o uno derivado que no depende de la fecha
  group_id TEXT NOT NULL REFERENCES catalog_groups(id) ON DELETE CASCADE,
  matchday INTEGER,                             -- jornada
  date TEXT,                                    -- YYYY-MM-DD; NULL = por fijar
  time TEXT,                                    -- HH:MM, hora local del campo
  status TEXT NOT NULL DEFAULT 'scheduled',     -- scheduled|played|postponed|canceled|suspended|unknown
  home_entry_id TEXT NOT NULL REFERENCES catalog_entries(id) ON DELETE CASCADE,
  away_entry_id TEXT NOT NULL REFERENCES catalog_entries(id) ON DELETE CASCADE,
  venue TEXT NOT NULL DEFAULT '',
  score_home INTEGER,                           -- resultado oficial. El marcador anotado vive en matches y no se toca desde aquí
  score_away INTEGER,
  reference_url TEXT NOT NULL DEFAULT '',
  history JSON NOT NULL DEFAULT '[]',           -- [{snapshot_id, on, changes: {date: [antes, después]}}]
  missing_since TEXT REFERENCES catalog_snapshots(id), -- la primera foto de su grupo en la que ya no estaba; NULL = sigue
  snapshot_id TEXT NOT NULL REFERENCES catalog_snapshots(id), -- la última foto en la que se vio
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (group_id, external_id)
);
CREATE INDEX ix_catalog_fixtures_group ON catalog_fixtures(group_id, matchday, date);
CREATE INDEX ix_catalog_fixtures_home ON catalog_fixtures(home_entry_id, date);
CREATE INDEX ix_catalog_fixtures_away ON catalog_fixtures(away_entry_id, date);

-- «Esta inscripción es mi equipo»: siempre lo dice la persona. Un equipo local tiene una por temporada y competición.
CREATE TABLE catalog_team_links (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  team_id TEXT NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
  entry_id TEXT NOT NULL REFERENCES catalog_entries(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (project_id, entry_id)
);
CREATE INDEX ix_catalog_team_links_team ON catalog_team_links(team_id);

-- Un encuentro, un partido por proyecto; y un partido, un encuentro.
CREATE TABLE catalog_match_links (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  fixture_id TEXT NOT NULL REFERENCES catalog_fixtures(id) ON DELETE CASCADE,
  match_id TEXT NOT NULL UNIQUE REFERENCES matches(id) ON DELETE CASCADE,
  filled JSON NOT NULL DEFAULT '{}',            -- lo que se copió del calendario al partido, para saber qué ha cambiado la persona
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (project_id, fixture_id)
);

-- ── Partido ───────────────────────────────────────────────────────────────────────────────────
ALTER TABLE matches ADD COLUMN competition_kind TEXT NOT NULL DEFAULT '';   -- league|cup|friendly|''
ALTER TABLE matches ADD COLUMN group_name TEXT NOT NULL DEFAULT '';
ALTER TABLE matches ADD COLUMN matchday INTEGER;
ALTER TABLE matches ADD COLUMN reference_url TEXT NOT NULL DEFAULT '';      -- enlace de Veo u otra plataforma: solo se abre en el navegador
-- Camisetas de ese día, por lado: {"home": {"shirt": "#d22", "keeper": "#222"}, "away": {…}}. Sin dato, valen los colores del equipo.
ALTER TABLE matches ADD COLUMN kits JSON NOT NULL DEFAULT '{}';
CREATE INDEX ix_matches_season ON matches(project_id, season, competition, group_name);

-- ── Grabación ─────────────────────────────────────────────────────────────────────────────────
-- `origin` (personal|synthetic|licensed) sigue diciendo si el material es real; esto dice con qué se grabó y qué contiene.
ALTER TABLE video_assets ADD COLUMN recorded_with TEXT NOT NULL DEFAULT ''; -- veo|fixed|phone|other|''
ALTER TABLE video_assets ADD COLUMN material TEXT NOT NULL DEFAULT '';      -- full|part|speedrun|clips|''
-- El reloj de un tramo cuando no lo dijo la persona: la parte empieza en 0 o sigue donde iba. Si el vídeo resulta ser un montaje
-- (speedrun, clips), eso no vale: `period_start_s` pasa a NULL y aquí queda lo que había, por si deja de serlo.
ALTER TABLE segments ADD COLUMN auto_start_s REAL;

-- ── Alineación ────────────────────────────────────────────────────────────────────────────────
-- Convocado que no llegó a jugar = 0. NULL = no consta. No resta ni suma minutos por sí solo.
ALTER TABLE participations ADD COLUMN played BOOLEAN;

-- ── Fichas duplicadas ─────────────────────────────────────────────────────────────────────────
-- La ficha que desaparece se guarda entera, con los registros que cambiaron de dueño: así se puede separar otra vez.
CREATE TABLE player_merges (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  kept_player_id TEXT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  merged_player JSON NOT NULL,                  -- la ficha que se integró, completa y con su id
  moved JSON NOT NULL,                          -- {tabla: [ids]}
  undone_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX ix_player_merges_kept ON player_merges(kept_player_id);

-- ── Medidas de cada trabajo ───────────────────────────────────────────────────────────────────
-- {stages: [{name, s, reused}], wall_s, video_s, profile, detector, provider, resolution, peak_rss_mb, bytes_in, bytes_out}
ALTER TABLE jobs ADD COLUMN metrics JSON NOT NULL DEFAULT '{}';

-- Lo visto en cada trozo de vídeo pasa a guardarse junto al vídeo y vale para cualquier análisis posterior (vision/jobs.py).
-- Aquí solo servía para reanudar uno a medias.
DROP TABLE detection_chunks;
