# Esquema de eventos para importar y exportar

Versión **1** de `entrelineas-eventos`. El código está en `backend/entrelineas/domain/exchange.py` y, el de los archivos de otros programas, en `foreign.py`.

Un evento es el mismo registro en CSV y en JSON. Exportar y volver a importar no pierde nada: ni el vídeo de origen, ni el reloj,
ni el estado de revisión, ni quién lo hizo.

## Lo mínimo para importar

Un CSV con dos columnas:

```csv
type;t
pass;754.5
reception;12:36
```

O sin tiempo de vídeo, con la parte y el minuto de partido (hacen falta las partes marcadas en el vídeo):

```csv
tipo;parte;minuto;jugador;dorsal;resultado
Pase;H1;12:34;Ada Peña;8;Logrado
Recepción;2ª parte;63:12;;8;
```

## Cómo se lee un archivo

| Aspecto | Qué se admite |
| --- | --- |
| Codificación | UTF-8, con o sin BOM |
| Separador del CSV | `;`, `,` o tabulador. Se deduce de la cabecera |
| Tiempo (`t`, `t_end`, `clip_start`, `clip_end`, `period_time`) | Segundos (`754.5`), `mm:ss` (`12:34`) o `h:mm:ss`, con decimales. Coma o punto decimal |
| Minuto (`minute`) | `63`, `63:12` o `45+2:10`, en el reloj de partido que use ese partido |
| Sí o no | `true/false`, `sí/no`, `1/0`, `x`. En los atributos que lo admiten (giró, entre líneas, a espaldas de la defensa), también `unknown` o `No se ve` |
| Listas (`tags` y atributos de lista) | Separadas con `\|`. Un `\|` dentro de un texto se escribe `\\|` y una barra invertida, `\\` |
| Tipo, resultado y opciones | El identificador (`pass`, `success`, `back`) o el nombre que enseña la aplicación (`Pase`, `Logrado`) |
| Cabeceras en español | `tipo`, `resultado`, `tiempo`, `inicio`, `fin`, `parte`, `minuto`, `jugador`, `dorsal`, `equipo`, `receptor`, `etiquetas`, `notas`, `estado`, `id_externo`, `repeticion`, `confianza`, `origen` |

Las filas válidas se importan y las demás se explican, una a una, con el número de fila, el campo y el motivo. La cabecera es la
fila 1. Un número infinito, un carácter roto o una lista donde va un texto son errores de su fila, no del archivo. El **ensayo** (`dry_run`) hace lo mismo que la importación y lo revierte, así que sus recuentos son los reales.

Toda la importación es **un solo paso de deshacer**. Los jugadores y los tipos propios que cree no se borran al deshacer.

## Campos

En la columna «Al importar»: **obligatorio**, *opcional* o *informativo* (se escribe para leer el archivo, no se usa).

| Campo | Al importar | Significado |
| --- | --- | --- |
| `schema` | opcional | `entrelineas-eventos/1`. Una versión mayor que la que entiende la aplicación se rechaza |
| `type` | **obligatorio** | Tipo de evento. Uno desconocido entra como tipo propio (`custom:…`), con un aviso |
| `type_label` | opcional | Nombre legible. Solo se usa para bautizar un tipo desconocido |
| `outcome` | opcional | Resultado, de los que admite el tipo |
| `video` | opcional | Nombre del archivo de vídeo. Sirve si hay uno solo con ese nombre en el partido |
| `t` | **obligatorio**, salvo con `period` y `minute` o `period_time` | Tiempo de vídeo, en segundos desde el primer fotograma del original |
| `t_end` | opcional | Final, si es un episodio |
| `period` | opcional | Parte: `H1`, `H2`, `ET1`…, su nombre o su número. En un partido con mitades `1` es siempre `H1`: si el partido no la tiene, la fila da error. Con cuartos o bloques, es el orden en que se juegan |
| `minute` | opcional | Minuto de partido. Con `t` presente es informativo |
| `period_time` | opcional | Segundos desde el inicio de la parte. Manda sobre `minute`; con `t` presente es informativo |
| `player`, `player_number` | opcional | Protagonista: por su `player_id`; si no, por nombre (sin distinguir tildes ni mayúsculas) **entre quienes juegan el partido**; si no, por dorsal y equipo del partido, con un aviso. Cuentan también los dorsales apuntados en los ratos de cada uno: si uno lo llevaron dos, es de quien lo tenía en el minuto de la jugada y, si no se sabe, la fila da error. Dorsal de 0 a 999. Al exportar sale el del partido |
| `team` | opcional | Nombre del equipo, o `local`, `visitante`, `propio`, `rival`. Si falta, se pone el del jugador |
| `secondary_player` | opcional | Segundo jugador, por nombre o dorsal. `participants` manda si está |
| `attrs.<id>` | opcional | Un atributo por columna (`attrs.pressure`). En JSON, un objeto `attrs` |
| `tags`, `notes` | opcional | Etiquetas libres y nota |
| `field_x`, `field_y`, `field_end_x`, `field_end_y` | opcional | Posición en el campo, en metros. Origen arriba a la izquierda visto desde la cámara, sin girar por parte |
| `location_source` | opcional | `manual` o `calibrated` |
| `img_x`, `img_y` | opcional | Punto en la imagen, de 0 a 1 |
| `clip_start`, `clip_end` | opcional | Recorte propio. Tiene que incluir `t`. Vacío = los márgenes generales |
| `is_replay` | opcional | Está visto en una repetición y no cuenta |
| `review_status` | opcional | `proposed`, `confirmed`, `corrected`, `rejected`, `deferred`. Por defecto, `confirmed` |
| `source` | opcional | `manual`, `auto`, `import`. Por defecto, `import` |
| `confidence` | opcional | De 0 a 1, solo en propuestas automáticas. No es una probabilidad de acierto |
| `counts` | informativo | Si entra en las estadísticas. Se calcula siempre |
| `participants` | opcional | Lista de `{role, player, player_number, player_id}` |
| `links` | opcional | Lista de `{kind, to}`: evento relacionado, por su `id` o `external_id` |
| `sightings` | opcional | La misma jugada en otro vídeo: `{video, video_id, t, clip_start, clip_end}` |
| `evidence` | opcional | Datos en los que se apoyó una propuesta: un objeto. `merged_external_ids`, si está, es una lista de textos |
| `id` | opcional | Identificador de Entre Líneas. Si ese evento ya está en el partido, se actualiza |
| `external_id` | opcional | Identificador de otro programa, único dentro del partido |
| `video_id`, `player_id`, `team_id`, `period_id`, `run_id`, `calibration_id` | opcional | Referencias internas. Mandan sobre los nombres si existen; si no, se ignoran. `period_id` solo aparece si la parte se fijó a mano |
| `taxonomy_id`, `taxonomy_version` | opcional | Vocabulario con el que se etiquetó. El de base (`futbol-base`) va por la versión 2; lo etiquetado con la 1 sigue valiendo |
| `created_by`, `created_at`, `updated_by`, `updated_at` | opcional | Autoría y fechas. Solo se respetan al crear |

En CSV, `participants`, `links`, `sightings` y `evidence` van como JSON dentro de la celda.

## Volver a importar

- Una fila cuyo `id` o `external_id` ya está en el partido **actualiza** ese evento. Las columnas que no vienen no se tocan; una celda
  vacía borra el valor, salvo en el tipo, el tiempo y el estado de revisión, que se quedan como estaban.
- Si la fila es idéntica a la última vez que se importó, se salta, aunque el evento se haya corregido después en la aplicación:
  **lo corregido a mano manda** hasta que cambie el archivo.
- Un evento que se fusionó con otro no vuelve a aparecer.
- Los jugadores que no existen dan error en su fila. Solo se crean si se pide (`create_players`). Alguien que se llama igual pero no juega
  ese partido puede ser otra persona: la fila da error, también con `create_players`, hasta que lo añadas al partido.
- Si una fila nueva se parece a una acción que ya está, entra igualmente, se cita en `possible_duplicates` y la bandeja pregunta si son la misma. Entre dos
  vídeos sin sincronizar se compara el minuto de la parte, cuando los dos lo tienen. Nada se une solo.

## Archivos de otros programas

Un CSV o un JSON que no declara `entrelineas-eventos` en `schema` se puede importar diciendo qué es cada cosa. Dos pasos: `POST /matches/{id}/events/import/inspect`
mira el archivo y propone, y `import` recibe el mapeo que ha decidido la persona.

```text
Time,Half,Event,Team,Player,Jersey
12:34,1,Pass complete,Rojas,Ada,8
47:10,2,Turnover,Azules,,10
```

**Lo que se decide.**

| Qué | Opciones |
| --- | --- |
| Reloj | Segundos del vídeo, minuto de partido (`63:12`, `45+2:10`) o reloj de cada parte, que necesita una columna de parte. Un desfase en segundos se suma al reloj del archivo |
| Columnas | A `t`, `t_end`, `minute` y `second` (en columnas aparte), `period`, `type`, `outcome`, `player`, `player_number`, `team`, `secondary_player`, `tags`, `notes` o `external_id`. Las demás se ignoran |
| Equipos y jugadores | Cada valor del archivo, a una ficha del partido o sin asignar. **Un nombre igual no asigna a nadie**: quien no se elija entra sin jugador. Si el archivo solo da un dorsal que llevaron dos, elige a uno: las jugadas del rato del otro van al otro, con un aviso |
| Tipos | Cada valor, a un tipo y resultado de la aplicación. Uno sin correspondencia no se importa y se cuenta en `skipped` |

Sin columna de parte, `45+2` es el añadido de la primera y `47:00`, la segunda. Un número suelto en la columna de tiempo se lee como minutos si el reloj es
de partido o de parte, salvo que alguno pase de 130, que ya no puede ser un minuto: entonces son segundos. Se avisa siempre que se ha deducido algo.

**Cómo entra.**

- Todo entra como **propuesta**: no cuenta en ninguna estadística hasta que alguien la confirma.
- Cada evento guarda en `evidence.import` el proveedor, su versión, el identificador de fuera, la huella del archivo y lo que decía de tipo, jugador y equipo. Su
  `external_id` lleva delante el proveedor, para que los de dos programas no choquen. Sin identificador en el archivo, se usa la huella de la fila.
- Si se parece a una acción que ya está (tipo compatible, a dos segundos o menos y sin equipo ni jugador que lo contradiga), la vista previa la cita en
  `possible_duplicates`. Al importar entra igualmente como propuesta y la bandeja pregunta si son la misma.
- Volver a importar el mismo archivo no duplica ni toca lo que ya se ha revisado.
- Un instante fuera del vídeo o de su parte, una celda que no se entiende o una fila con celdas de más son errores de esa fila. La fila 0 es un aviso sobre todo el archivo.

### Veo

**No hay adaptador para los eventos de Veo.** Su guía dice que los datos de Analytics no se descargan, no se ha encontrado un formato de eventos documentado
(consultado en diciembre de 2026) ni hay una muestra con la que comprobarlo. Escribirlo de memoria daría un importador que parece funcionar y coloca mal las jugadas. El vídeo descargado sí se importa como cualquier otro MP4.

Para escribirlo hace falta:

1. Una descripción del formato, o un archivo exportado por un club que autorice su uso, sin nombres.
2. Saber qué cuenta su reloj (el vídeo descargado, la grabación completa o el partido) y desde dónde. Con el vídeo del mismo partido se comprueba en tres jugadas.
3. La lista de tipos y resultados, y qué significa cada uno.
4. Si cada evento trae un identificador que no cambia al exportar otra vez.

Mientras tanto, si consigues un CSV o un JSON con instantes y tipos, el mapeo de arriba sirve.

## CSV

Se escribe con `;`, coma decimal y BOM, que es lo que abre bien una hoja de cálculo en español. Todo texto que empiece por
`=`, `+`, `-`, `@`, tabulador o salto de línea lleva delante un apóstrofo para que no se ejecute como fórmula. Al importar se
quita. Los que ya empezaban por apóstrofo llevan otro.

## JSON

```json
{
 "schema": "entrelineas-eventos",
 "version": 1,
 "exported_at": "2026-03-01T18:20:00.000Z",
 "app_version": "0.1.0",
 "match": {"id": "mat_…", "title": "Local – Visitante", "format": "F11", "field_length_m": 105.0, "clock_convention": "continuous"},
 "videos": [{"id": "vid_…", "filename": "partido.mp4", "sha256": "…", "duration_s": 6600.0}],
 "periods": [{"id": "per_…", "kind": "H1", "clock_start_s": 0.0, "home_attacks": "right"}],
 "segments": [{"asset_id": "vid_…", "period_id": "per_…", "kind": "play", "t_start": 60.0, "t_end": 2760.0, "period_start_s": 0.0}],
 "vocabulary": {"types": [], "attributes": {}, "outcomes": {}},
 "events": [{"type": "pass", "t": 754.5, "outcome": "success", "attrs": {"pressure": "near"}, "tags": []}]
}
```

`match`, `videos`, `periods` y `segments` dan contexto a quien lea el archivo: importar eventos no cambia el partido. `vocabulary`
lleva la definición de los tipos propios que usan los eventos, para que se entiendan en otro proyecto. También se admite una lista
de eventos suelta, sin envoltorio.

## Versiones

Añadir campos opcionales no cambia la versión: los que no se conocen se ignoran, con un aviso en CSV. Cambiar el significado o el formato de
uno existente la sube, y la aplicación seguirá leyendo las anteriores.
