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
   Tampoco es «No se ve»: un atributo sin valor está sin contestar; `"unknown"` es que se miró y el vídeo no lo enseña. En las
   cifras ninguno de los dos es un sí ni un no: suben `unknown` y rebajan el dato a parcial, y no entran en el denominador.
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
    # filters admite las claves de EventFilters, también ids. Orden: partido, vídeo, t.
create(conn, match_id, data, *, author="local", label=None, change=None) -> dict      # valida contra la taxonomía
update(conn, event_id, patch, *, author="local", label=None, change=None) -> dict     # confirmado + cambio de contenido -> corrected si venía de auto
delete(conn, event_id, *, author="local", change=None) -> None
clip_range(event, criteria, asset) -> tuple[float, float]
# domain/taxonomy.py
base() -> dict; for_project(conn, project_id) -> list[dict]; find_type(definitions, type_id) -> dict | None
# domain/sharing.py  (borrado de archivos de un partido, uso de disco)
# domain/catalog.py
fixture_view(conn, project_id, rows) -> list[dict]      # Fixture de filas de catalog_fixtures, en su orden y con un número fijo de consultas
fixtures_of_team(conn, team_id, season=None, group=None, *, competition=None, kind=None, date_from=None, date_to=None) -> list[dict]
    # Fixture de todas las inscripciones vinculadas con el equipo, por fecha y los sin fecha al final. group: nombre o id
entries(conn, project_id, chosen: dict, *, q=None, team_id=None, limit=100) -> dict      # {total, entries}; chosen: niveles de CatalogFilterQuery
group(conn, group_id, project_id) -> dict               # CatalogGroup
match_fixture(conn, match) -> dict | None               # MatchFixture; None sin vincular
differences(conn, match, fixture, filled) -> list[dict]      # FixtureDifference; filled es el de catalog_match_links. La usa también domain/season.py
PROVIDERS: dict[str, Provider]                          # vacío; fetch(source) -> (nombre, contenido)
# domain/season.py
select(conn, *, project_id, team_id=None, player_id=None, filters=None) -> Selection
    # La única que convierte SeasonFilters en partidos: .matches (del más antiguo al más reciente), .ids y .excluded (LeftOut: match_id, title, reason, asked)
# domain/people.py
matches_of(player_sql) -> str; acted_in(conn, player_id) -> set[str]; players_in(conn, match_ids) -> dict[str, list[str]]      # «sus partidos», una sola definición
team_in(match, participation, player); role_in(participation, player); roles_in(…); did_play(participation) -> bool | None      # cómo estuvo en ese partido
# domain/catalog_import.py
preview(conn, filename, content, defaults=None) -> dict; run(conn, filename, content, defaults=None, *, skip_invalid=False, provider=None) -> dict

# metrics/criteria.py
DEFAULTS: dict[str, CriteriaDef]; for_project(conn, project_id) -> dict    # valores vigentes + "version"
# metrics/engine.py
compute(conn, query: dict) -> dict            # MetricsResult
value(metric_id, scope) -> dict               # MetricValue sobre un Scope ya leído: varias métricas del mismo sujeto, una sola lectura
stats_csv(conn, match_id, *, player_id=None, team_id=None, period_ids=None, zone=None, phase=None, score_state=None, pressure=None) -> str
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
original_path(settings, asset) -> Path        # la única forma de abrir un original: comprueba que está y que sigue siendo el mismo
# media/folders.py
allowed(settings, text) -> Path               # ruta real de un vídeo que se puede enlazar; si no, 403 o 404 con su motivo

# vision/samples.py   empaquetado de muestras (dtype SAMPLE, DETECTION)
# vision/paths.py
Ground(conn, match_id)                        # calibraciones, reloj y equipos leídos una vez: para llamar muchas veces a las tres de abajo
player_paths(conn, match_id, player_id, asset_id=None, ground=None) -> list[dict]          # PlayerPath + "samples": np.ndarray opcional
positions(conn, match_id, asset_id, t_from, t_to, player_id=None, hz=None, ground=None) -> list[dict]   # FieldPosition, solo con calibración válida
player_track_metric(conn, match_id, player_id, ground=None) -> list[dict]
    # tramos continuos válidos para distancia: [{asset_id, t: np.ndarray, x: np.ndarray, y: np.ndarray, interpolated: np.ndarray}]
# vision/calibration.py
field_at(conn, asset_id, t, img_points) -> list[tuple[float, float] | None]
# vision/review.py
rebuild(conn, match_id) -> int                # regenera la bandeja respetando lo resuelto
# vision/summary.py
summary(conn, settings, match_id, player_id=None) -> dict      # ReviewSummary
ball_seen(conn, run_id, max_gap) -> list[Interval]             # ratos en que un análisis ve el balón
# domain/foreign.py   eventos de otros programas; reglas en docs/ESQUEMA_EVENTOS.md
inspect(conn, match_id, fmt, content, columns=None) -> dict    # ImportInspection

# reports/build.py
build(conn, kind, match_ids, player_id=None, team_id=None) -> dict          # content de Report
# reports/render.py
to_html(conn, report) -> str                  # imprimible y autocontenido
```

`synth/` genera vídeo con verdad conocida: `coded.py` (número de fotograma escrito en la imagen), `world.py` (simulación),
`render.py` (cámara de grada), `scenarios.py` (escenarios con nombre). Úsalo en las pruebas.

## Trabajos

`jobs/core.py`. Un proceso por carril y, dentro de cada uno, por orden: `export` (clips y montajes), `media` (importar, copias de
seguridad y `models`, que baja los modelos de detección), `cuts` (buscar planos, que empieza solo al importar) y `analysis` (seguimiento, propuestas, camisetas (`shirts`), movimiento de la calibración). Así
exportar un clip no espera a nada que dure lo que un partido. `Health.workers` trae uno por carril. Etapas persistidas, latido, recuperación y cancelación. Al arrancar se quitan
los restos de procesos que murieron a medias (`core.sweep`).

La copia de seguridad también es un trabajo: `POST /backups` con `background: true` responde 202 con el `Job` (`kind: "backup"`,
`result` con la forma de `Backup`). Sin `background` espera a que termine y devuelve la copia.

`POST /system/models` responde 202 con el `Job` que baja los modelos que falten y comprueba su sha256; si ya hay uno en marcha, devuelve ese. Es
la única descarga que hace la aplicación, y solo cuando la persona la pide. `AnalysisProfile.recommended` marca el perfil que se
propone por defecto en cuanto su modelo está instalado; `POST /assets/{id}/analysis` sin `profile` usa ese, o el Básico si falta.

## Lo que no se ve en las firmas

**Deshacer lo que se ve.** `POST /matches/{id}/undo` y `/redo` admiten `expected_group_id`: el paso que la persona tiene delante. Si
entretanto otro cambio se ha puesto por medio, 409 `paso_cambiado` y no se toca nada. `ChangeGroup.id` es ese identificador.

**Cambiar los equipos de un partido.** Es un paso de deshacer. Lo etiquetado va con su equipo: si los dos se intercambian, cada uno conserva
lo suyo; si uno se sustituye por otro, lo suyo pasa al que entra. Con el equipo que cambia de lado van también `own_side`, el marcador
y hacia dónde ataca en cada parte, salvo que vengan en la misma petición. Para intercambiarlos hay que mandar los dos lados en un solo
`PATCH /matches/{id}`: de uno en uno, el primero dejaría al mismo equipo en los dos.

**Varios a la vez.** `PATCH /matches/{id}/segments` (`{items: [{id, …campos de un tramo}]}`) y `PATCH /matches/{id}/control`
(`{ids, review_status: "confirmed" | "rejected"}`) son todo o nada y un solo paso de deshacer. Los límites se comprueban contra cómo quedan
los demás de la lista, no contra cómo estaban: dos tramos vecinos pueden mover su frontera común en la misma petición. Una lista
vacía devuelve `[]` y no gasta un paso.

**Importar eventos de fuera.** `POST /matches/{id}/events/import/inspect` admite además `columns` (`{columna: campo | null}`): con él, `values` se recalcula
para las columnas que ha elegido la persona. Los campos posibles son `t`, `t_end`, `minute`, `second`, `period`, `type`, `outcome`, `player`, `player_number`,
`team`, `secondary_player`, `tags`, `notes` y `external_id`. `import` con `mapping` crea propuestas; con un archivo nuestro (`ours`) lo ignora. En `errors` y
`warnings`, la fila 0 es el archivo entero. `possible_duplicates` viene siempre, aunque sea vacía.

**Resumen de revisión.** `GET /matches/{id}/review/summary` cuenta solo dentro de lo analizado y, con las partes marcadas, del juego observado. Un dato que no
se guardó es `null` con `reason`; `reason` con cifra es una salvedad. `gaps` trae los 80 intervalos más largos de cada asunto, en orden de vídeo, y `gaps_left_out`
dice cuántos faltan; `n` y `seconds` los cuentan todos. En `no_ball` y `player_lost`, los ratos de menos de 2 y 1 s suman en `seconds` pero no en `n`. En `cut`, `n`
son cortes y `seconds`, repeticiones, primeros planos y ratos sin campo.

**Colecciones.** `PUT /collections/{id}/items` manda el orden completo, así que podría borrar lo que otra ventana acaba de añadir. Con
`expected_updated_at` responde 409 `coleccion_cambiada` si la colección es más nueva. Cambiar sus elementos mueve su `updated_at`.

**Asistente.** `team_id` sin `player_id`: «nosotros» es ese equipo, «el rival» es el otro, los dorsales son los suyos y una pregunta sin
sujeto habla de él; si nombra a uno de los dos equipos, habla del que nombra. «Mis» sigue siendo la persona solo si juega en ese equipo. Con `player_id`, `team_id` no cuenta. `filters` son los de
la lista de eventos y dan las mismas jugadas que la respuesta. Cuando esa lista no sabe repetir la condición (quién recibe, en qué
medio campo, lo que cuenta una métrica), llevan `match_id` e `ids`: las jugadas una a una, que pueden ser muchas.

**Muestra pequeña.** `MetricValue.small_sample` es verdadero en porcentajes y cocientes con menos de `small_sample_n` acciones en el
denominador (o `small_sample_min` minutos, si se mide en minutos). El valor se da igual y `reason` lo avisa; no cambia `status`, que habla de
cuánto se ha revisado.

**Estadísticas en CSV.** `GET /matches/{id}/stats.csv` admite `player_id`, `team_id`, `period_ids`, `zone`, `phase`, `score_state` y
`pressure`, y da las mismas cifras que la pantalla con esos filtros. Está hecho para una hoja de cálculo en español: UTF-8 con BOM,
separador `;`, coma decimal y CRLF. Un texto que empieza por `=`, `+`, `-` o `@` lleva delante un apóstrofo, para que no se ejecute
como fórmula. Una casilla vacía es que no hay dato; `status` y `reason` dicen por qué. Cada fila repite partido, sujeto, partes, filtros
y versiones: suelta, sigue diciendo de qué es.

**Carpetas de vídeos.** Un vídeo se enlaza por su ruta solo desde las carpetas de `GET /system/import-dirs`. Las `fixed` vienen de
`ENTRELINEAS_CARPETAS_IMPORTACION`; las demás se guardan con `PUT` (la lista completa de las añadidas) en `carpetas.json`, en la carpeta de
datos. Son de este equipo: no van en la copia de seguridad y restaurar no las cambia. No se admite el disco entero, la carpeta de
datos ni un archivo. Una que ya estaba se conserva aunque ahora no se vea (`exists: false`): puede ser un disco sin enchufar.

**Traer otra vez un vídeo.** Al enlazar o subir un archivo a su partido, si hay un vídeo al que le falta el original y es el mismo (tamaño
y huella), se reconecta: mismo `VideoAsset`, mismas etiquetas. Si además faltan la copia de reproducción o las miniaturas, vuelve
a `pending` y se preparan. Es lo que pasa tras restaurar una copia sin vídeos. Solo mira en ese partido.

**Calendario.** Formato, claves y reglas en `docs/CALENDARIO.md`. En `CatalogPreview`, `stats` cuenta todo el archivo, pero `rows`, `errors` y
`warnings` traen como mucho 1.000. `GET /catalog/entries` y `/fixtures` rechazan con 422 un filtro que no conocen. `POST /catalog/fixtures/{id}/match`
se puede repetir: devuelve el mismo partido. `POST /matches/{id}/fixture/apply` solo aplica campos que salgan en `differences`; un hueco del calendario no borra nada.

**Temporada.** «Sus partidos» son aquellos en los que está en la lista, tiene una acción confirmada o es el jugador principal; una propuesta sin
confirmar no cuenta y un entrenamiento no es un partido de temporada. Equipo, dorsal, rol, sede y rival son los de aquel día: al cambiar la
ficha, lo que los partidos anteriores tenían en blanco se queda con el valor que venían usando; donde no estaba en la lista queda apuntado con
`Participation.implied`, que se quita solo cuando ya no tiene nada en ese partido. Los filtros se llaman como en `SeasonFilters` y uno
desconocido da 422, también en `/matches` (allí el tipo de competición es `competition_kind`, porque `kind` es partido o entrenamiento). Lo que el
partido no dice (temporada, competición, grupo, jornada, fecha) se toma del encuentro vinculado. En `/matches`, `season` sigue esta misma regla y
vale escrita de otra forma («2026/2027» es «2026-27»).

- `Coverage.reviewed_min`: minutos con Participación, Pase, Ataque y Defensa revisados **a la vez**; `explanation` dice qué hay por separado.
- `counts.reviewed` lo marca la persona; `counts.partial` son los demás con algún minuto revisado. `called` y `starts` son `null` si no se apuntan.
- `SeasonCompare.used[].minutes`: minutos observados de los que sale la comparación; `null`, no hay ninguno.
- El total de un equipo sale de sus acciones, no de sumar jugadores. Lo que no es de nadie está en `attribution`.

**Unir fichas.** Mueve todo lo de una ficha a otra en una transacción, también lo guardado para deshacer, y sube la revisión de los partidos
afectados. `POST /player-merges/{id}/undo` la recupera con lo suyo; lo añadido después en los partidos que trajo se va con ella, y lo que allí
no constaba y se rellenó con los datos de la otra vuelve a no constar. Una vez separadas, la unión solo guarda su `id`. Añadir a alguien por
nombre crea siempre una ficha nueva: para usar una que existe hay que mandar `player_id`.

**Antes de importar.** `POST /media/inspect` (`{path}`) y `GET /assets/{id}/inspection` leen la cabecera y los primeros paquetes, sin copiar ni preparar
nada. Lo que no se puede saber es `null`. `warnings` no impide importar.

**Montajes.** Con `VideoAsset.material` en `speedrun` o `clips`, el tiempo del vídeo no es el del partido: un tramo de juego solo da minuto si la
persona ha escrito con cuál empieza (`period_start_s`). Sin él, el reloj de sus jugadas es `null` y su `label`, el tiempo de vídeo. `segments.auto_start_s` es el
inicio que puso la aplicación: es lo que se quita al pasar a montaje y lo que vuelve al dejar de serlo. `Timeline.clocked` son los tramos con minuto.

**Camisetas del partido.** `Match.kits` es de ese partido: no sale del club ni lo cambia. Qué grupo de color es cada equipo se decide, por este orden, con las
camisetas dichas para el partido, con los jugadores confirmados y con el color del club, que no cuenta si ese día lo llevaba el otro. Si nada lo aclara,
queda sin equipo. `POST …/shirts/sample` mira 16 fotogramas y se puede pedir antes de analizar. `PUT`, `POST …/swap` y cambiar `kits` con `PATCH /matches/{id}` son un paso de
deshacer. Si un equipo pasa de local a visitante, su camiseta va con él en el mismo paso. Los tres recolocan lo analizado: pistas y propuestas cambian de equipo (`proposals_changed` dice cuántas propuestas), lo confirmado y los equipos puestos a mano no. Si cambia
quién va con quién, y no solo el lado, las propuestas se vuelven a buscar en segundo plano. Si las dos se parecen (`similar`), hacen falta al menos dos
`examples` de cada una. Un portero solo tiene equipo si se dice su color; el árbitro y los demás grupos, nunca. Si va del
color del rival y no tiene grupo propio, cuenta como jugador del rival y `reason` lo avisa.

**Alineación.** `PUT /matches/{id}/lineup` manda la lista entera de un equipo y es todo o nada. Un campo que no viene se queda como está, y los ratos en el
campo no se tocan. Si alguien de la lista es «yo» y el partido no tiene jugador principal, pasa a serlo. `GET …/lineup/suggestion` no guarda nada. `POST …/substitutions` cierra el rato de quien sale y abre el de quien entra, también en las
partes siguientes; a un titular sin ratos se le suponen las partes enteras. `stints[].number` es el dorsal de ese rato, si no es el del partido.

**Recalibrar.** Volver a marcar un fotograma sustituye a su calibración solo en el tramo nuevo. Lo que queda fuera sigue con la anterior,
partida en dos si hace falta, así que `t_ref` puede caer fuera de `[t_start, t_end)`.

## Situaciones que la API nombra

| Código | Cuándo | Qué hacer |
| --- | --- | --- |
| 409 `no_se_puede_deshacer` | El paso depende de algo que se borró (jugador, vídeo, equipo) | Queda apartado (`stuck`) y `undo_label` ya dice el anterior: se puede volver a pulsar |
| 409 `paso_cambiado` | El paso que tocaría deshacer o rehacer ya no es `expected_group_id` | `detail` trae `group_id` y `label` del que toca ahora: enseñarlo y dejar que la persona decida |
| 409 `equipo_con_datos` | Se quita del partido un equipo con jugadas o jugadores sin poner otro, o el que entra ya tiene cosas suyas en este partido | Nada cambia. `detail.team_id` es el equipo: elegir otro en su lugar, o mover antes lo suyo |
| 422 `mismo_equipo` | El equipo elegido ya es el otro del partido | Si están al revés, mandar los dos lados en la misma petición |
| 409 `coleccion_cambiada` | La colección se ha guardado en otra ventana después de `expected_updated_at` | Volver a cargarla y repetir el cambio; `detail.updated_at` es la fecha actual |
| 409 `control_solapado` | Una posesión pisaría a otra ya aceptada | No se ha guardado ninguna de la lista |
| 403 `ruta_no_permitida` | El vídeo está en una carpeta que no es de las permitidas | `detail.suggested` es la carpeta que habría que añadir en Ajustes, o `null` si no se puede añadir |
| 422 `carpeta_no_valida` | La carpeta que se quiere añadir no sirve | `message` dice por qué y `detail.path`, cuál era |
| 422 `equipo_no_valido` | Se pregunta al asistente por un equipo que no juega esos partidos | Elegir uno de los dos |
| 409 `original_no_encontrado` | El vídeo enlazado no está en su ruta | Volver a importarlo: si es el mismo archivo se conecta con el vídeo que ya había, sin duplicarlo |
| 409 `original_cambiado` | En la ruta del vídeo enlazado hay ahora otro archivo | No se corta ni se analiza: saldrían imágenes de otra cosa |
| 422 `filas_no_validas` | El calendario trae filas con errores | No se ha guardado nada. `detail.errors` las cita; repetir con `skip_invalid` guarda las demás |
| 422 `faltan_datos` | El archivo no dice algo obligatorio | `detail.needs` son claves de `CatalogDefaults` |
| 409 `fuente_mezclada` | Datos de prueba y reales con el mismo proveedor | Cambiar el proveedor de uno de los dos |
| 409 `fuente_de_archivo` | Se pide actualizar una fuente que es un archivo | Importar el archivo nuevo |
| 502 al actualizar una fuente | No responde, o lo que manda no vale | El calendario sigue como estaba; `CatalogSource.last_error` lo recuerda |
| 409 `fuente_en_uso` | La fuente que se quita tiene vínculos | `detail` trae `teams` y `matches`; con `force` se pierden los vínculos, no los partidos |
| 409 `equipo_ya_vinculado` | La inscripción ya es de otro equipo con jugadores o más partidos (`detail.team_id`) | Desvincularlo antes |
| 409 `equipo_en_el_grupo` | Ese equipo ya es otra inscripción del mismo grupo | Elegir otro |
| 409 `encuentro_ya_vinculado`, `partido_ya_vinculado` | Uno de los dos ya tiene pareja (`detail.match_id`) | Desvincular antes |
| 409 `fichas_en_el_mismo_partido` | Las dos fichas coinciden en algún partido: pueden ser dos personas | No se une nada. `GET /players/{id}/merge` dice en cuáles (`in_both`) |
| 409 `ya_separadas` | La unión que se quiere deshacer ya se deshizo | Volver a cargar la ficha |
| 422 `montaje_sin_sincronizar` | Se pide sincronizar un montaje con otro vídeo | Escribir en sus tramos el minuto en que empiezan |
| 409 `video_no_listo` | Se piden las camisetas sin ningún vídeo preparado | Esperar a que termine |
| 409 `camisetas_cambiadas` | Los colores se han vuelto a mirar y el grupo elegido ya no existe | Volver a cargar y elegir |
| 409 `sin_camisetas` | Se intercambian sin saber cuál lleva cada uno | Elegirlas primero |
| 422 `misma_camiseta`, `nadie_ahi` | El mismo grupo para los dos, o no se ve a nadie donde se ha señalado | Señalar jugadores de cada equipo; otro momento |
| 409 `jugador_con_datos` | Se quita de la lista a quien tiene jugadas, recorrido o minutos | No se ha guardado nada. `detail.players` dice quién y qué tiene |
| 409 `en_el_otro_equipo` | Ese jugador ya está con el otro equipo del partido | Quitarlo de allí primero |
| 422 `dorsal_repetido`, `jugador_repetido`, `no_jugo_con_minutos` | La lista se contradice | El mensaje dice con quién |
| 422 `ya_esta_en_el_campo`, `no_esta_en_el_campo`, `ya_entra_despues`, `minuto_fuera`, `no_esta_en_la_lista`, `equipos_distintos` | Un cambio imposible | No se ha apuntado |
| 507 `sin_espacio`, 503 `ocupado` | Disco lleno o base ocupada | Lo último no se ha guardado; se dice así |

Los dos avisos del vídeo enlazado salen también en `VideoAsset.notices`, sin esperar a que falle una exportación.

## Pruebas

`uv run pytest` en `backend/`. `tests/conftest.py` da `settings`, `conn`, `client`, `make` (crear partidos, jugadores, vídeos
de base de datos sin archivo) y `synth_dir` (carpeta compartida de vídeos sintéticos). Marca `@pytest.mark.lento` lo que
pase de unos segundos.
