# Contrato entre módulos

Referencia corta para quien toque el código. Las fuentes de verdad son tres archivos:

| Qué | Dónde |
| --- | --- |
| Tablas y convenciones de datos | `backend/entrelineas/migrations/*.sql` |
| Endpoints y formas de respuesta | `frontend/src/api/client.ts` y `frontend/src/api/types.ts` |
| Tipos de evento, atributos y atajos | `backend/entrelineas/domain/taxonomy_base.json` |

`backend/tests/test_contrato.py` comprueba que todas las rutas de `client.ts` existen en FastAPI.

## Reglas que no se rompen

1. **Tiempo.** `t` es tiempo de vídeo del original: `(pts − start_pts) · time_base`, en segundos. El proxy tiene los mismos
   fotogramas y timestamps. Un clip `[t_start, t_end)` contiene los fotogramas con `t_start ≤ pts < t_end`. El recorte propio de un
   evento incluye siempre su `t`: si la jugada se mueve, el recorte se mueve con ella.
2. **Relojes calculados.** El reloj de periodo y el de partido no se guardan en eventos: salen de `clocks.Timeline` al leer.
3. **`null` no es cero.** Falta de datos = `null` más un motivo. Cero observado exige cobertura revisada (`review_coverage`).
   Tampoco es «No se ve»: un atributo sin valor está sin contestar; `"unknown"` es que se miró y el vídeo no lo enseña.
4. **Qué cuenta.** `review_status` en (`confirmed`, `corrected`), fuera de repetición (`is_replay` o tramo `replay`) y dentro de
   juego. Las propuestas se enseñan aparte, nunca sumadas.
5. **Un pase es un pase.** Progresivo, vertical, al área… son atributos del mismo evento, no eventos nuevos.
6. **Toda edición humana pasa por `journal.change`.** Así se deshace, se sabe quién la hizo y sube `matches.revision`.
7. **Lo confirmado por la persona manda.** Un análisis nuevo no borra ni pisa asociaciones, eventos o tramos confirmados.
8. **Campo.** Origen en la esquina superior izquierda vista desde la cámara: x = 0..largo hacia la derecha, y = 0 en la banda
   lejana, y = ancho en la banda de la cámara. Se guarda sin girar. `geometry.to_attack` gira 180° al leer.
9. **Metros.** Sin `field_source` declarado o medido, las posiciones sirven para dibujar y clasificar zonas; las distancias y
   velocidades quedan `unavailable`.
10. **Archivos.** Se escriben en `ctx.tmp()`, se verifican y se publican con `os.replace`. FFmpeg siempre con lista de argumentos.
11. **Registro.** Los logs llevan IDs, etapas y códigos de error. Nunca nombres de archivo, títulos ni personas.
12. **Texto.** Interfaz y mensajes de error en español claro. En la web, siempre con `t('zona.clave')`.

## Interfaces internas del backend

Firmas que otros módulos usan. Se pueden ampliar con parámetros opcionales; no cambiar lo que hay.

```python
# domain/events.py
load(conn, *, match_ids=None, ids=None, filters: dict | None = None) -> list[dict]
    # Eventos con la forma de MatchEvent (types.ts): clock, clip, counts, attack_*, derived, links, nombres.
    # filters admite las claves de EventFilters. Orden: partido, vídeo, t.
create(conn, match_id, data, *, author="local", label=None, change=None) -> dict      # valida contra la taxonomía
update(conn, event_id, patch, *, author="local", label=None, change=None) -> dict     # confirmado + cambio de contenido -> corrected si venía de auto
delete(conn, event_id, *, author="local", change=None) -> None
clip_range(event, criteria, asset) -> tuple[float, float]
# domain/taxonomy.py
base() -> dict; for_project(conn, project_id) -> list[dict]; find_type(definitions, type_id) -> dict | None
# domain/sharing.py  (borrado de archivos de un partido, uso de disco)

# metrics/criteria.py
DEFAULTS: dict[str, CriteriaDef]; for_project(conn, project_id) -> dict    # valores vigentes + "version"
# metrics/engine.py
compute(conn, query: dict) -> dict            # MetricsResult
exposure(conn, match_id, player_id=None, period_ids=None, team_id=None) -> dict      # Exposure
heatmap(conn, query) -> dict; pitch(conn, query) -> dict; compare(conn, body) -> dict
# metrics/derived.py
derive(event, match, timeline, criteria) -> dict     # progressive, switch, final_third, into_box, direction, zone…

# media/clip.py
cut(src: Path, dst: Path, t_start, t_end, asset: dict, *, audio=True, on_progress=None, check=None) -> dict   # ExportItem.result
# media/jobs.py · media/export_jobs.py · vision/jobs.py registran trabajos con @job
# media/service.py
register_asset(conn, settings, match_id, path, *, filename, storage, origin="personal", origin_note="", label="") -> dict  # y encola ingest
asset_view(asset_row) -> dict                 # VideoAsset con URLs

# vision/samples.py   empaquetado de muestras (dtype SAMPLE, DETECTION)
# vision/paths.py
player_paths(conn, match_id, player_id, asset_id=None) -> list[dict]        # PlayerPath + "samples": np.ndarray opcional
positions(conn, match_id, asset_id, t_from, t_to, player_id=None, hz=None) -> list[dict]   # FieldPosition, solo con calibración válida
player_track_metric(conn, match_id, player_id) -> list[dict]
    # tramos continuos válidos para distancia: [{asset_id, t: np.ndarray, x: np.ndarray, y: np.ndarray, interpolated: np.ndarray}]
# vision/calibration.py
field_at(conn, asset_id, t, img_points) -> list[tuple[float, float] | None]
# vision/review.py
rebuild(conn, match_id) -> int                # regenera la bandeja respetando lo resuelto

# reports/build.py
build(conn, kind, match_ids, player_id=None, team_id=None) -> dict          # content de Report
# reports/render.py
to_html(conn, report) -> str                  # imprimible y autocontenido
```

`synth/` genera vídeo con verdad conocida: `coded.py` (número de fotograma escrito en la imagen), `world.py` (simulación),
`render.py` (cámara de grada), `scenarios.py` (escenarios con nombre). Úsalo en las pruebas.

## Trabajos

`jobs/core.py`. Carriles `media` (importar, cortar, planos) y `analysis` (seguimiento, propuestas), un proceso cada uno, para
que exportar un clip no espere a un análisis largo. Etapas persistidas, latido, recuperación y cancelación. Al arrancar se quitan
los restos de procesos que murieron a medias (`core.sweep`).

La copia de seguridad también es un trabajo: `POST /backups` con `background: true` responde 202 con el `Job` (`kind: "backup"`,
`result` con la forma de `Backup`). Sin `background` espera a que termine y devuelve la copia.

## Situaciones que la API nombra

| Código | Cuándo | Qué hacer |
| --- | --- | --- |
| 409 `no_se_puede_deshacer` | El paso depende de algo que se borró (jugador, vídeo, equipo) | Queda apartado (`stuck`) y `undo_label` ya dice el anterior: se puede volver a pulsar |
| 409 `original_no_encontrado` | El vídeo enlazado no está en su ruta | Volver a importarlo: si es el mismo archivo se conecta con el vídeo que ya había, sin duplicarlo |
| 409 `original_cambiado` | En la ruta del vídeo enlazado hay ahora otro archivo | No se corta ni se analiza: saldrían imágenes de otra cosa |
| 507 `sin_espacio`, 503 `ocupado` | Disco lleno o base ocupada | Lo último no se ha guardado; se dice así |

Los dos avisos del vídeo enlazado salen también en `VideoAsset.notices`, sin esperar a que falle una exportación.

## Pruebas

`uv run pytest` en `backend/`. `tests/conftest.py` da `settings`, `conn`, `client`, `make` (crear partidos, jugadores, vídeos
de base de datos sin archivo) y `synth_dir` (carpeta compartida de vídeos sintéticos). Marca `@pytest.mark.lento` lo que
pase de unos segundos.
