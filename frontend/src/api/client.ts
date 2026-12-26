/**
 * Cliente de la API. Cada función es un endpoint: el test `backend/tests/test_contrato.py` lee este
 * archivo y comprueba que todas las rutas existen en FastAPI. Escribe siempre `http('MÉTODO', `/ruta`)`.
 */
import type * as T from './types'

export class ApiError extends Error {
  constructor(public status: number, public code: string, message: string, public detail: unknown) { super(message) }
}

type Query = Record<string, unknown>

export function qs(query: object = {}): string {
  const p = new URLSearchParams()
  for (const [k, v] of Object.entries(query as Query)) {
    if (v === undefined || v === null || v === '') continue
    if (Array.isArray(v)) v.forEach((x) => p.append(k, String(x)))
    else p.append(k, String(v))
  }
  const s = p.toString()
  return s ? `?${s}` : ''
}

async function http<R>(method: string, path: string, body?: unknown, query?: object, signal?: AbortSignal): Promise<R> {
  let res: Response
  try {
    res = await fetch(`/api${path}${qs(query)}`, {
      method, signal,
      headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    })
  } catch (e) {
    if ((e as Error).name === 'AbortError') throw e
    throw new ApiError(0, 'sin_conexion', 'No hay conexión con la aplicación. Comprueba que sigue abierta.', null)
  }
  if (res.status === 204) return undefined as R
  const data = await res.json().catch(() => null)
  if (!res.ok) {
    const err = data?.error ?? {}
    throw new ApiError(res.status, err.code ?? 'desconocido', err.message ?? `Error ${res.status}`, err.detail ?? null)
  }
  return data as R
}

/** Sube un vídeo en flujo, con progreso y cancelación. */
export function uploadAsset(matchId: T.Id, file: File, opts: { label?: string; onProgress?: (f: number) => void; signal?: AbortSignal } = {}): Promise<T.VideoAsset> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest()
    xhr.open('POST', `/api/matches/${matchId}/assets${qs({ filename: file.name, label: opts.label })}`)
    xhr.setRequestHeader('Content-Type', 'application/octet-stream')
    xhr.upload.onprogress = (e) => e.lengthComputable && opts.onProgress?.(e.loaded / e.total)
    xhr.onload = () => {
      const data = JSON.parse(xhr.responseText || 'null')
      if (xhr.status < 300) resolve(data as T.VideoAsset)
      else reject(new ApiError(xhr.status, data?.error?.code ?? 'subida', data?.error?.message ?? 'No se pudo subir el vídeo.', data?.error?.detail))
    }
    xhr.onerror = () => reject(new ApiError(0, 'sin_conexion', 'Se cortó la subida del vídeo.', null))
    xhr.onabort = () => reject(new ApiError(0, 'cancelado', 'Subida cancelada.', null))
    opts.signal?.addEventListener('abort', () => xhr.abort())
    xhr.send(file)
  })
}

export const api = {
  // ── Sistema (api/system.py) ──
  health: () => http<T.Health>('GET', `/health`),
  storage: () => http<T.Storage>('GET', `/storage`),
  formats: () => http<T.FormatDef[]>('GET', `/meta/formats`),
  hardware: () => http<T.Hardware>('GET', `/meta/hardware`),
  /** Baja los detectores que falten (`kind: 'models'`): se sigue y se cancela en /jobs. */
  downloadModels: () => http<T.Job>('POST', `/system/models`),
  /** Carpetas de este equipo desde las que se puede enlazar un vídeo por su ruta. */
  importDirs: () => http<T.ImportDirs>('GET', `/system/import-dirs`),
  /** Lista completa de las añadidas desde Ajustes; las fijas (`fixed`) no se mandan ni se quitan. */
  setImportDirs: (paths: string[]) => http<T.ImportDirs>('PUT', `/system/import-dirs`, { paths }),
  backups: () => http<T.Backup[]>('GET', `/backups`),
  createBackup: (include_video: boolean) => http<T.Backup>('POST', `/backups`, { include_video }),
  /** La misma copia como trabajo (`kind: 'backup'`): se sigue y se cancela en /jobs, y al terminar `result` es el Backup. */
  startBackup: (include_video: boolean) => http<T.Job>('POST', `/backups`, { include_video, background: true }),
  job: (id: T.Id) => http<T.Job>('GET', `/jobs/${id}`),
  jobs: (q: { match_id?: T.Id; status?: string[]; limit?: number } = {}) => http<T.Job[]>('GET', `/jobs`, undefined, q),
  cancelJob: (id: T.Id) => http<T.Job>('POST', `/jobs/${id}/cancel`),
  retryJob: (id: T.Id) => http<T.Job>('POST', `/jobs/${id}/retry`),

  // ── Biblioteca (api/library.py) ──
  projects: () => http<T.Project[]>('GET', `/projects`),                       // crea "Mi fútbol" si no hay ninguno
  createProject: (b: { name: string }) => http<T.Project>('POST', `/projects`, b),
  updateProject: (id: T.Id, b: Partial<T.Project>) => http<T.Project>('PATCH', `/projects/${id}`, b),
  deleteProject: (id: T.Id) => http<void>('DELETE', `/projects/${id}`),
  teams: (project_id: T.Id) => http<T.Team[]>('GET', `/teams`, undefined, { project_id }),
  createTeam: (b: Partial<T.Team> & { project_id: T.Id; name: string }) => http<T.Team>('POST', `/teams`, b),
  updateTeam: (id: T.Id, b: Partial<T.Team>) => http<T.Team>('PATCH', `/teams/${id}`, b),
  deleteTeam: (id: T.Id, force = false) => http<void>('DELETE', `/teams/${id}`, undefined, { force }),
  players: (q: { project_id: T.Id; team_id?: T.Id; q?: string }) => http<T.Player[]>('GET', `/players`, undefined, q),
  createPlayer: (b: Partial<T.Player> & { project_id: T.Id; name: string }) => http<T.Player>('POST', `/players`, b),
  updatePlayer: (id: T.Id, b: Partial<T.Player>) => http<T.Player>('PATCH', `/players/${id}`, b),
  deletePlayer: (id: T.Id, force = false) => http<void>('DELETE', `/players/${id}`, undefined, { force }),
  matches: (q: { project_id?: T.Id; season?: string; team_id?: T.Id; rival_id?: T.Id; player_id?: T.Id; tag?: string; status?: string; kind?: string; q?: string } = {}) =>
    http<T.Match[]>('GET', `/matches`, undefined, q),
  createMatch: (b: Partial<T.Match> & { project_id: T.Id; title: string; home_team_name?: string; away_team_name?: string }) => http<T.MatchDetail>('POST', `/matches`, b),
  match: (id: T.Id) => http<T.MatchDetail>('GET', `/matches/${id}`),
  updateMatch: (id: T.Id, b: Partial<T.Match>) => http<T.MatchDetail>('PATCH', `/matches/${id}`, b),
  /** Borra base de datos, originales copiados, proxies, clips y exportaciones. Los vídeos enlazados no se tocan. */
  deleteMatch: (id: T.Id) => http<void>('DELETE', `/matches/${id}`),
  addParticipation: (matchId: T.Id, b: Partial<T.Participation> & { player_id?: T.Id; player_name?: string }) => http<T.Participation>('POST', `/matches/${matchId}/participations`, b),
  updateParticipation: (id: T.Id, b: Partial<T.Participation>) => http<T.Participation>('PATCH', `/participations/${id}`, b),
  deleteParticipation: (id: T.Id) => http<void>('DELETE', `/participations/${id}`),

  // ── Vídeo (api/media.py) ── La subida está en uploadAsset: POST /matches/{id}/assets
  importFromPath: (matchId: T.Id, b: { path: string; storage: 'copied' | 'linked'; label?: string }) => http<T.VideoAsset>('POST', `/matches/${matchId}/assets/from-path`, b),
  asset: (id: T.Id) => http<T.VideoAsset>('GET', `/assets/${id}`),
  updateAsset: (id: T.Id, b: { label?: string; ord?: number; sync_ref_asset_id?: T.Id | null; sync_points?: { t_this: number; t_ref: number }[] }) => http<T.VideoAsset>('PATCH', `/assets/${id}`, b),
  deleteAsset: (id: T.Id) => http<void>('DELETE', `/assets/${id}`),
  reprocessAsset: (id: T.Id) => http<T.Job>('POST', `/assets/${id}/process`),
  // Binarios, se usan por URL: GET /assets/{id}/play · /assets/{id}/poster · /assets/{id}/sprite · /assets/{id}/frames
  /** Fotograma exacto del original en JPEG (para calibrar y para recortes nítidos). */
  frameUrl: (assetId: T.Id, t: number, w?: number) => `/api/assets/${assetId}/frame${qs({ t, w })}`,

  // ── Relojes y tramos (api/timeline.py) ──
  createPeriod: (matchId: T.Id, b: Partial<T.Period> & { kind: string; name: string }) => http<T.Period>('POST', `/matches/${matchId}/periods`, b),
  updatePeriod: (id: T.Id, b: Partial<T.Period>) => http<T.Period>('PATCH', `/periods/${id}`, b),
  deletePeriod: (id: T.Id) => http<void>('DELETE', `/periods/${id}`),
  createSegment: (matchId: T.Id, b: Partial<T.Segment> & { asset_id: T.Id; kind: T.SegmentKind; t_start: number; t_end: number }) => http<T.Segment>('POST', `/matches/${matchId}/segments`, b),
  updateSegment: (id: T.Id, b: Partial<T.Segment>) => http<T.Segment>('PATCH', `/segments/${id}`, b),
  /** Varios tramos a la vez: o entran todos o ninguno, y se deshacen de un solo paso. */
  updateSegments: (matchId: T.Id, items: (Partial<T.Segment> & { id: T.Id })[]) => http<T.Segment[]>('PATCH', `/matches/${matchId}/segments`, { items }),
  deleteSegment: (id: T.Id) => http<void>('DELETE', `/segments/${id}`),
  /** "He revisado este rango entero": convierte la ausencia de eventos en un cero observado. */
  addCoverage: (matchId: T.Id, b: Omit<T.ReviewCoverage, 'id' | 'match_id'>) => http<T.ReviewCoverage>('POST', `/matches/${matchId}/coverage`, b),
  deleteCoverage: (id: T.Id) => http<void>('DELETE', `/coverage/${id}`),
  locate: (matchId: T.Id, asset_id: T.Id, t: number) => http<T.Clock>('GET', `/matches/${matchId}/locate`, undefined, { asset_id, t }),
  /** Con `expected_group_id` solo se toca ese paso: si ya no es el siguiente, 409 `paso_cambiado` y no se mueve nada. */
  undo: (matchId: T.Id, expected_group_id?: T.Id) => http<{ group: T.ChangeGroup | null }>('POST', `/matches/${matchId}/undo`, undefined, { expected_group_id }),
  redo: (matchId: T.Id, expected_group_id?: T.Id) => http<{ group: T.ChangeGroup | null }>('POST', `/matches/${matchId}/redo`, undefined, { expected_group_id }),
  history: (matchId: T.Id, limit = 100) => http<T.ChangeGroup[]>('GET', `/matches/${matchId}/history`, undefined, { limit }),
  control: (matchId: T.Id) => http<T.ControlInterval[]>('GET', `/matches/${matchId}/control`),
  addControl: (matchId: T.Id, b: Partial<T.ControlInterval> & { asset_id: T.Id; t_start: number; t_end: number; state: string }) => http<T.ControlInterval>('POST', `/matches/${matchId}/control`, b),
  updateControl: (id: T.Id, b: Partial<T.ControlInterval>) => http<T.ControlInterval>('PATCH', `/control/${id}`, b),
  /** Confirma o descarta varios intervalos propuestos: todo o nada y un solo paso de deshacer. */
  updateControls: (matchId: T.Id, ids: T.Id[], review_status: 'confirmed' | 'rejected') => http<T.ControlInterval[]>('PATCH', `/matches/${matchId}/control`, { ids, review_status }),
  deleteControl: (id: T.Id) => http<void>('DELETE', `/control/${id}`),
  sequences: (matchId: T.Id) => http<T.Sequence[]>('GET', `/matches/${matchId}/sequences`),
  createSequence: (matchId: T.Id, b: Partial<T.Sequence> & { asset_id: T.Id; phase: T.Phase; t_start: number; t_end: number }) => http<T.Sequence>('POST', `/matches/${matchId}/sequences`, b),
  updateSequence: (id: T.Id, b: Partial<T.Sequence>) => http<T.Sequence>('PATCH', `/sequences/${id}`, b),
  deleteSequence: (id: T.Id) => http<void>('DELETE', `/sequences/${id}`),
  annotations: (matchId: T.Id, asset_id?: T.Id) => http<T.Annotation[]>('GET', `/matches/${matchId}/annotations`, undefined, { asset_id }),
  createAnnotation: (matchId: T.Id, b: Omit<T.Annotation, 'id' | 'match_id'>) => http<T.Annotation>('POST', `/matches/${matchId}/annotations`, b),
  updateAnnotation: (id: T.Id, b: Partial<T.Annotation>) => http<T.Annotation>('PATCH', `/annotations/${id}`, b),
  deleteAnnotation: (id: T.Id) => http<void>('DELETE', `/annotations/${id}`),

  // ── Eventos y taxonomías (api/events.py) ──
  taxonomies: (project_id: T.Id) => http<T.Taxonomy[]>('GET', `/taxonomies`, undefined, { project_id }),   // la base (builtin) va primera
  createTaxonomy: (b: { project_id: T.Id; name: string; definition: T.TaxonomyDef }) => http<T.Taxonomy>('POST', `/taxonomies`, b),
  updateTaxonomy: (id: T.Id, b: { name?: string; definition?: T.TaxonomyDef; archived?: boolean }) => http<T.Taxonomy>('PATCH', `/taxonomies/${id}`, b),
  events: (q: T.EventFilters & { limit?: number; offset?: number }, signal?: AbortSignal) => http<{ total: number; events: T.MatchEvent[] }>('GET', `/events`, undefined, q, signal),
  event: (id: T.Id) => http<T.MatchEvent>('GET', `/events/${id}`),
  createEvent: (matchId: T.Id, b: T.EventInput) => http<T.MatchEvent>('POST', `/matches/${matchId}/events`, b),
  /** `attrs` se fusiona con lo que hay; un null borra ese atributo. */
  updateEvent: (id: T.Id, b: Partial<T.EventInput>) => http<T.MatchEvent>('PATCH', `/events/${id}`, b),
  deleteEvent: (id: T.Id) => http<void>('DELETE', `/events/${id}`),
  bulkEvents: (matchId: T.Id, b: { ids: T.Id[]; action: 'confirm' | 'reject' | 'delete' | 'update'; patch?: Partial<T.EventInput> }) => http<{ n: number }>('POST', `/matches/${matchId}/events/bulk`, b),
  mergeEvents: (matchId: T.Id, b: { keep_id: T.Id; merge_ids: T.Id[] }) => http<T.MatchEvent>('POST', `/matches/${matchId}/events/merge`, b),
  linkEvents: (matchId: T.Id, b: { from_id: T.Id; to_id: T.Id; kind: string }) => http<{ id: T.Id }>('POST', `/matches/${matchId}/links`, b),
  unlinkEvents: (id: T.Id) => http<void>('DELETE', `/links/${id}`),
  importEvents: (matchId: T.Id, b: { format: 'csv' | 'json'; content: string; asset_id?: T.Id; dry_run: boolean; create_players?: boolean }) => http<T.ImportResult>('POST', `/matches/${matchId}/events/import`, b),
  // Descarga directa: GET /matches/{id}/events/export?format=csv|json
  exportEventsUrl: (matchId: T.Id, format: 'csv' | 'json', filters: T.EventFilters = {}) => `/api/matches/${matchId}/events/export${qs({ format, ...filters })}`,
  tags: (project_id: T.Id) => http<{ tag: string; n: number }[]>('GET', `/tags`, undefined, { project_id }),

  // ── Visión (api/vision.py) ──
  startAnalysis: (assetId: T.Id, b: { kind: 'tracking' | 'cuts' | 'proposals'; profile?: string; t_start?: number; t_end?: number; config?: Record<string, unknown>; replace_confirmed?: boolean }) => http<T.Job>('POST', `/assets/${assetId}/analysis`, b),
  runs: (matchId: T.Id) => http<T.AnalysisRun[]>('GET', `/matches/${matchId}/runs`),
  tracks: (assetId: T.Id, q: { t_from?: number; t_to?: number; cls?: string } = {}) => http<T.Track[]>('GET', `/assets/${assetId}/tracks`, undefined, q),
  trackWindow: (assetId: T.Id, q: { t_from: number; t_to: number; max_hz?: number }, signal?: AbortSignal) => http<T.TrackWindow>('GET', `/assets/${assetId}/track-window`, undefined, q, signal),
  /** Clic sobre un jugador: devuelve qué pista hay ahí. */
  pickTrack: (assetId: T.Id, q: { t: number; x: number; y: number }) => http<{ track: T.Track | null; box: { x: number; y: number; w: number; h: number } | null }>('GET', `/assets/${assetId}/pick`, undefined, q),
  playerPath: (matchId: T.Id, playerId: T.Id, asset_id?: T.Id) => http<T.PlayerPath[]>('GET', `/matches/${matchId}/players/${playerId}/path`, undefined, { asset_id }),
  /** Vista previa del intervalo afectado antes de aplicar una asociación amplia. */
  previewLink: (assetId: T.Id, b: { track_id: T.Id; player_id: T.Id; t?: number; t_start?: number; t_end?: number }) => http<{ t_start: number; t_end: number; seconds: number; conflicts: T.IdentityLink[]; affected_events: number }>('POST', `/assets/${assetId}/identity/preview`, b),
  linkTrack: (assetId: T.Id, b: { track_id: T.Id; player_id: T.Id; t_start?: number; t_end?: number; status?: 'confirmed' | 'rejected' }) => http<T.IdentityLink>('POST', `/assets/${assetId}/identity`, b),
  /** Divide una asociación en t. La parte posterior queda sin identidad y va a la bandeja. */
  splitLink: (id: T.Id, b: { t: number; keep: 'before' | 'after' | 'both' }) => http<T.IdentityLink[]>('POST', `/identity/${id}/split`, b),
  updateLink: (id: T.Id, b: Partial<T.IdentityLink>) => http<T.IdentityLink>('PATCH', `/identity/${id}`, b),
  unlinkTrack: (id: T.Id) => http<void>('DELETE', `/identity/${id}`),
  /** Sin detector: la persona marca al jugador en un fotograma y se sigue por apariencia o se guarda como muestra manual. */
  manualBox: (assetId: T.Id, b: { player_id: T.Id; boxes: { t: number; x: number; y: number; w: number; h: number }[] }) => http<T.Track>('POST', `/assets/${assetId}/manual-track`, b),
  updateTrack: (id: T.Id, b: { cls?: string; team_id?: T.Id | null; excluded?: boolean }) => http<T.Track>('PATCH', `/tracks/${id}`, b),
  fieldReferences: (matchId: T.Id) => http<T.FieldReference[]>('GET', `/matches/${matchId}/field-references`),
  calibrations: (assetId: T.Id) => http<T.Calibration[]>('GET', `/assets/${assetId}/calibrations`),
  /** Calcula sin guardar: error de ajuste, de comprobación y líneas proyectadas. */
  previewCalibration: (assetId: T.Id, b: { t_ref: number; points: T.CalibrationPoint[] }) => http<T.Calibration>('POST', `/assets/${assetId}/calibrations/preview`, b),
  createCalibration: (assetId: T.Id, b: { t_ref: number; t_start: number; t_end: number; points: T.CalibrationPoint[]; compensate_motion: boolean; notes?: string }) => http<T.Calibration>('POST', `/assets/${assetId}/calibrations`, b),
  deleteCalibration: (id: T.Id) => http<void>('DELETE', `/calibrations/${id}`),
  positions: (matchId: T.Id, q: { asset_id: T.Id; t_from: number; t_to: number; player_id?: T.Id; hz?: number }) => http<T.FieldPosition[]>('GET', `/matches/${matchId}/positions`, undefined, q),
  reviewItems: (matchId: T.Id, q: { status?: string; kind?: string } = {}) => http<T.ReviewItem[]>('GET', `/matches/${matchId}/review`, undefined, q),
  resolveReview: (id: T.Id, b: { action: T.ReviewAction; track_id?: T.Id; player_id?: T.Id; patch?: Partial<T.EventInput>; keep_id?: T.Id }) => http<T.ReviewItem>('POST', `/review/${id}/resolve`, b),

  // ── Métricas (api/metrics.py) ──
  metricCards: () => http<{ metrics: T.MetricCard[]; criteria: T.CriteriaCard[]; areas: { id: string; label: string }[]; zones: { id: string; label: string }[] }>('GET', `/meta/metrics`),
  metrics: (q: T.MetricQuery) => http<T.MetricsResult>('POST', `/metrics/query`, q),
  heatmap: (q: T.MetricQuery & { basis: 'positions' | 'events'; event_types?: string[] }) => http<T.HeatmapResult>('POST', `/metrics/heatmap`, q),
  pitch: (q: T.MetricQuery & { event_types?: string[] }) => http<T.PitchData>('POST', `/metrics/pitch`, q),
  compare: (b: { columns: { label: string; query: T.MetricQuery }[]; metric_ids?: string[] }) => http<T.CompareResult>('POST', `/metrics/compare`, b),
  playerProfile: (playerId: T.Id, q: { match_id?: T.Id[] } = {}) => http<T.PlayerProfile>('GET', `/players/${playerId}/profile`, undefined, q),
  // Descarga directa: POST no sirve para un enlace, así que GET /matches/{id}/stats.csv?player_id=&team_id=
  statsCsvUrl: (matchId: T.Id, q: { player_id?: T.Id; team_id?: T.Id; period_ids?: T.Id[]; zone?: string; phase?: string; score_state?: string; pressure?: string } = {}) => `/api/matches/${matchId}/stats.csv${qs(q)}`,

  // ── Clips y exportación (api/clips.py) ──
  clips: (q: { match_id?: T.Id; project_id?: T.Id; favorite?: boolean; player_id?: T.Id; event_id?: T.Id; ids?: T.Id[] }) => http<T.Clip[]>('GET', `/clips`, undefined, q),
  createClip: (b: { match_id: T.Id; asset_id: T.Id; t_start: number; t_end: number; title?: string; event_id?: T.Id | null; sequence_id?: T.Id | null; player_id?: T.Id | null; render?: T.ClipRender }) => http<T.Clip>('POST', `/clips`, b),
  /** Un clip por evento con los márgenes vigentes; `merge_overlaps` une los que se pisan. */
  clipsFromEvents: (b: { event_ids: T.Id[]; before_s?: number; after_s?: number; merge_overlaps?: boolean; collection_id?: T.Id; collection_name?: string }) => http<{ clips: T.Clip[]; collection_id: T.Id | null }>('POST', `/clips/from-events`, b),
  updateClip: (id: T.Id, b: Partial<T.Clip>) => http<T.Clip>('PATCH', `/clips/${id}`, b),
  deleteClip: (id: T.Id) => http<void>('DELETE', `/clips/${id}`),
  exportClip: (id: T.Id, b: { render?: T.ClipRender } = {}) => http<T.ExportItem>('POST', `/clips/${id}/export`, b),
  collections: (project_id: T.Id) => http<T.Collection[]>('GET', `/collections`, undefined, { project_id }),
  collection: (id: T.Id) => http<T.CollectionDetail>('GET', `/collections/${id}`),
  createCollection: (b: { project_id: T.Id; name: string; description?: string; kind?: string; clip_ids?: T.Id[] }) => http<T.CollectionDetail>('POST', `/collections`, b),
  updateCollection: (id: T.Id, b: { name?: string; description?: string; kind?: string }) => http<T.CollectionDetail>('PATCH', `/collections/${id}`, b),
  deleteCollection: (id: T.Id) => http<void>('DELETE', `/collections/${id}`),
  /** Orden completo de la colección. Añade, quita y reordena de una vez. Con `expected_updated_at`, 409 `coleccion_cambiada` si otra ventana la cambió. */
  setCollectionItems: (id: T.Id, b: { items: { clip_id: T.Id; comment?: string }[]; expected_updated_at?: T.Iso }) => http<T.CollectionDetail>('PUT', `/collections/${id}/items`, b),
  exportCollection: (id: T.Id, b: { render?: T.ClipRender; titles?: boolean }) => http<T.ExportItem>('POST', `/collections/${id}/export`, b),
  exports: (q: { match_id?: T.Id; project_id?: T.Id }) => http<T.ExportItem[]>('GET', `/exports`, undefined, q),
  exportItem: (id: T.Id) => http<T.ExportItem>('GET', `/exports/${id}`),
  deleteExport: (id: T.Id) => http<void>('DELETE', `/exports/${id}`),
  // Descarga y reproducción: GET /exports/{id}/file

  // ── Informes, objetivos y rivales (api/reports.py) ──
  reports: (q: { project_id: T.Id; match_id?: T.Id; player_id?: T.Id; kind?: string }) => http<T.Report[]>('GET', `/reports`, undefined, q),
  createReport: (b: { project_id: T.Id; kind: 'individual' | 'team' | 'rival'; match_ids: T.Id[]; player_id?: T.Id; team_id?: T.Id; title?: string }) => http<T.Report>('POST', `/reports`, b),
  report: (id: T.Id) => http<T.Report>('GET', `/reports/${id}`),
  updateReport: (id: T.Id, b: { title?: string; edits?: Record<string, unknown> }) => http<T.Report>('PATCH', `/reports/${id}`, b),
  /** Recalcula. Si ya se exportó, crea una versión nueva y deja la anterior intacta. */
  recalcReport: (id: T.Id) => http<T.Report>('POST', `/reports/${id}/recalculate`),
  exportReport: (id: T.Id) => http<T.ExportItem>('POST', `/reports/${id}/export`),
  deleteReport: (id: T.Id) => http<void>('DELETE', `/reports/${id}`),
  objectives: (q: { player_id?: T.Id; project_id?: T.Id }) => http<T.Objective[]>('GET', `/objectives`, undefined, q),
  createObjective: (b: Partial<T.Objective> & { player_id: T.Id; title: string }) => http<T.Objective>('POST', `/objectives`, b),
  updateObjective: (id: T.Id, b: Partial<T.Objective>) => http<T.Objective>('PATCH', `/objectives/${id}`, b),
  deleteObjective: (id: T.Id) => http<void>('DELETE', `/objectives/${id}`),
  rivalPatterns: (teamId: T.Id) => http<T.RivalPattern[]>('GET', `/teams/${teamId}/patterns`),
  createPattern: (teamId: T.Id, b: Partial<T.RivalPattern> & { title: string }) => http<T.RivalPattern>('POST', `/teams/${teamId}/patterns`, b),
  updatePattern: (id: T.Id, b: Partial<T.RivalPattern>) => http<T.RivalPattern>('PATCH', `/patterns/${id}`, b),
  deletePattern: (id: T.Id) => http<void>('DELETE', `/patterns/${id}`),

  // ── Asistente por reglas (api/assistant.py) ──
  /** Con `team_id` y sin jugador, «nosotros» es ese equipo y la respuesta sale de él. */
  ask: (b: { question: string; match_ids: T.Id[]; player_id?: T.Id | null; team_id?: T.Id | null; create_collection?: boolean }) => http<T.AssistantAnswer>('POST', `/assistant/ask`, b),
}
