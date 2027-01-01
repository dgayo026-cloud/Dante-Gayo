# Calendario de competición

De dónde salen los encuentros, qué formato se acepta y qué pasa al importar otra vez. Código: `domain/catalog_files.py` (leer),
`domain/catalog_import.py` (guardar), `domain/catalog.py` (consultar y vincular). Tablas: `migrations/0003_calendario_y_temporada.sql`.

## Qué fuente hay conectada

**Ninguna.** La aplicación no se conecta a la FCF ni a ningún otro sitio. El calendario entra eligiendo un archivo, y el botón de
actualizar de una fuente de archivo explica que hay que importar uno nuevo. Lo único que viene con la aplicación es un calendario
**sintético** (`docs/ejemplos/calendario-sintetico.csv` y `.json`): clubes, fechas y resultados inventados, marcados como tales en el
nombre del proveedor, en la nota y en `sintetico`. «C.E. Cabrils» aparece como nombre de ejemplo; sus equipos, rivales y resultados no son reales.

El código deja un sitio para una fuente que se pueda consultar sola: `catalog.PROVIDERS`, vacío. Un proveedor es un objeto con
`fetch(source) -> (nombre, contenido)`, y lo que devuelva pasa por la misma importación que un archivo.

## Rellenarlo a mano

`docs/ejemplos/calendario-para-rellenar.csv` es la plantilla que se baja desde **Importar calendario**: ocho columnas y las jornadas numeradas del 1 al 30.
Basta con las que se vayan a grabar. Una fila que solo lleva el número de jornada no se importa y se dice cuántas son; una a medias es un error de esa fila.
La fuente, la temporada, la competición y el grupo se preguntan al importar. No rellenes el calendario sintético: todo lo que salga de él se guarda como dato de prueba.

## Formato

Un encuentro por fila. Se aceptan CSV (`;`, `,` o tabulador, con o sin BOM), JSON e ICS. Hasta 5 MB y 30.000 encuentros.

```csv
proveedor;version_foto;consultado_el;temporada;rama;disciplina;competicion_original;categoria;division;grupo;id_partido;jornada;fecha;hora;estado;club_local;equipo_local;club_visitante;equipo_visitante;campo;goles_local;goles_visitante
mi-club;2026-12-20;2026-12-20;2026-2027;Mixt;F11;Juvenil Primera Divisió;Juvenil;Primera Divisió;Grup 1;P-0012;5;2026-11-07;18:00;jugado;C.E. Cabrils;Juvenil A;C.F. Vallserena;Juvenil A;Camp Municipal;2;1
```

| Columna | Obligatoria | Notas |
| --- | --- | --- |
| `temporada` | sí | `2026-27`, `2026-2027`, `2026/27`… Se guarda `2026-27` |
| `competicion_original` | sí | Tal como la escribe la fuente. Vale `competicion` |
| `grupo` | sí | |
| `jornada` | sí, salvo en `.ics` | Número entero |
| `equipo_local`, `equipo_visitante` | sí | «Juvenil A», o el nombre completo |
| `proveedor`, `consultado_el` | sí | Del archivo entero. Si faltan, se piden al importar |
| `version_foto` | no | Si falta, se usa `consultado_el` |
| `club_local`, `letra_local` y las de visitante | no | Sin club, es el nombre del equipo sin la letra final |
| `rama`, `disciplina`, `categoria`, `division` | no | **Nunca se deducen** del nombre de la competición ni de la dirección web. `rama`: Mixt o Femení. `disciplina`: F11, F7, F5, sala o platja |
| `tipo_competicion` | no | Liga, copa o amistoso |
| `fecha`, `hora`, `campo` | no | `AAAA-MM-DD` o `día/mes/año`; `HH:MM`. Una fecha fuera de su temporada (julio a julio) es un aviso |
| `estado` | no | Programado, jugado, aplazado, cancelado, suspendido. Otro texto se guarda como desconocido y se avisa. Vacío: jugado si hay resultado, y si no, programado |
| `goles_local`, `goles_visitante` | no | Los dos o ninguno. También `resultado` como `2-1` |
| `id_partido`, `id_grupo`, `id_local`, `id_visitante`, `id_club_local`, `id_club_visitante` | no | Los de la fuente. Ver «Identificadores» |
| `url_partido`, `url_grupo`, `url_origen` | no | Solo `http://` o `https://` |
| `nombre_proveedor`, `permiso`, `sintetico` | no | Cómo se enseña la fuente, con qué permiso se usa y si los datos son inventados |

Las cabeceras no distinguen mayúsculas, tildes ni espacios, y muchas valen en catalán o inglés: la lista está en `catalog_files.NAMES`.
Una columna que no se conoce se nombra en un aviso y se ignora; entre ellas `nota`, que no se toma por permiso de uso. Una fila con más o menos casillas que
la cabecera es un error, y no se enseña su contenido: con las columnas corridas podría ser el nombre de alguien.

**JSON.** Las mismas claves. Lo común va en la cabecera y los partidos, en `encuentros`:

```json
{
  "esquema": "entrelineas-calendario/1", "proveedor": "mi-club", "version_foto": "2026-12-20", "consultado_el": "2026-12-20",
  "encuentros": [{"temporada": "2026-27", "competicion_original": "Juvenil Primera Divisió", "grupo": "Grup 1", "jornada": 5,
                  "club_local": "C.E. Cabrils", "equipo_local": "Juvenil A", "club_visitante": "C.F. Vallserena", "equipo_visitante": "Juvenil A"}],
  "clasificacion": [{"grupo": "Grup 1", "posicion": 1, "club": "C.E. Cabrils", "equipo": "Juvenil A", "jugados": 5, "puntos": 13}],
  "clubes": [{"nombre": "C.E. Cabrils", "alias": ["Club Esportiu Cabrils"]}]
}
```

`clasificacion` y `clubes` son opcionales. Una línea de la clasificación que no cuadra con ningún equipo del grupo se deja fuera con un aviso.

**ICS.** Se lee el formato general (RFC 5545): líneas partidas, horas en UTC o con zona (se pasan a la de Madrid), días sin hora, títulos «A - B»,
«A vs B» o «A 2-1 B», «Jornada 5» o «J5», y `STATUS:CANCELLED`. **No se ha probado con ningún `.ics` real de la FCF**, porque no
tenemos ninguno: no sabemos si trae la jornada, el campo, el resultado o un `UID` estable. La vista previa lo avisa. Un `.ics` es
de un solo equipo y no dice temporada, competición ni grupo: se piden. Un título del que no salen dos equipos sin duda es un error de esa fila.

**Personas.** El calendario no necesita ninguna. Las columnas de jugadores, árbitros, entrenadores, delegados, goleadores, teléfonos, correos
y similares se descartan al leer: su contenido no se guarda ni se devuelve, y `dropped_columns` solo dice cómo se llamaban.
Se reconocen por el nombre de la columna; un nombre escrito dentro de `campo`, por ejemplo, no se detecta.

## Identificadores

Si la fuente trae los suyos, se usan. Si no, se derivan de los nombres y empiezan por `~`:

| Qué | Dónde es única | Clave derivada |
| --- | --- | --- |
| Grupo | en su fuente y temporada | temporada, competición y grupo |
| Equipo inscrito | en su grupo | club, nombre y letra. Dos «Juvenil A» de clubes distintos son dos equipos |
| Club | en su fuente | nombre |
| Encuentro | en su fuente y temporada | grupo, jornada, local y visitante. **Sin la fecha**: un aplazamiento es el mismo partido |

Una fuente puede volver a usar sus números cada temporada: el grupo `101` de 2025-26 y el de 2026-27 son dos grupos. Dentro de la misma temporada, un
identificador que aparece con **otra competición, otro grupo u otro club** es un error de esa fila: seguir adelante mezclaría dos cosas. Si solo cambia
el nombre o la categoría, se acepta y se avisa.

El `UID` de un `.ics` no se usa: no hemos podido comprobar que no cambie entre dos descargas. Si un archivo no trae la jornada o el `id_partido` y otro sí, se reconoce
el encuentro cuando solo hay uno guardado entre esos dos equipos en ese campo; si hay varios, la fila es un error. Dos `id_partido` distintos son
siempre dos encuentros. Si uno ya no sale y aparece otro entre los mismos equipos, se avisa: puede ser el mismo partido con otro número.

Con claves derivadas, un equipo que cambia de nombre en la fuente parece otro. Y un grupo o un equipo importado sin identificador
no es el mismo que uno con él: se avisa antes de guardar. Usa siempre archivos del mismo tipo para la misma fuente.

El mismo equipo en otra temporada, o en la copa, es otra inscripción. Se une todo al vincular cada una con el equipo de tu biblioteca.

## Importar y volver a importar

1. **La vista previa no escribe nada.** Dice qué filas son nuevas, cuáles cambian y en qué, cuáles siguen igual y cuáles tienen errores. Los
   recuentos son de todo el archivo; `rows` y `errors` traen como mucho 1.000, primero los errores y los cambios.
2. **Importar es todo o nada.** Con una fila mala no se guarda ninguna, salvo que se pida saltarlas. Si se corta a medias, queda lo que había.
3. **El mismo archivo otra vez no hace nada** (`already_imported`). Otro archivo con lo mismo dentro solo cambia la procedencia.
4. **Lo que el archivo no trae no borra lo guardado.** Sin columna `campo`, el campo se queda. Con la columna y la casilla vacía, se vacía.
5. **Un cambio** de jornada, fecha, hora, estado, campo o resultado queda en la historia del encuentro.
6. **Un encuentro que ya no sale** en su grupo se conserva y se señala. Si vuelve, deja de señalarse. Un `.ics` solo señala partidos de su equipo, y
   si se han saltado filas no se señala ninguno.
7. **Un partido vinculado sigue vinculado**, con su vídeo, sus jugadas y sus cifras. Si todavía no tiene vídeo y su fecha era la que
   se copió del calendario, la fecha sigue al calendario. Si ya tiene vídeo o la has cambiado tú, se queda como está y la diferencia se enseña.
8. Datos sintéticos y reales no pueden compartir proveedor.

## Vincular

- **Equipos.** Un nombre igual sirve para buscar, nunca para vincular. Al abrir un partido desde un encuentro se crean los equipos que no estén
  vinculados, aunque ya haya otro con ese nombre. Para no acabar con dos, vincula antes tu equipo. Si lo haces después, el elegido ocupa el lugar del
  que se creó solo, siempre que ese no tenga jugadores ni otros partidos.
- **Un equipo no puede estar dos veces en el mismo grupo**, y una inscripción es de un solo equipo en cada proyecto.
- **Partidos.** Vincular uno que ya existe rellena lo que tenía en blanco y no pisa nada. Lo que no coincide sale como diferencia y se aplica campo a campo.
  Un encuentro tiene un solo partido en cada proyecto.
- **Tres marcadores, ninguno corrige a otro:** el oficial del calendario, el que has anotado y los goles confirmados que se ven en el vídeo. Un 2–1
  oficial con un gol visto en un vídeo a medias es normal, y se dice así.

## Condiciones de uso

Del sitio de la FCF solo se ha leído en origen su [`robots.txt`](https://www.fcf.cat/robots.txt), el 1 de enero de 2027. Dice dos cosas:

- **Los asistentes y rastreadores de IA no pueden leer el sitio**, tampoco cuando actúan a petición de alguien. El aviso legal, pedido desde un programa, respondió 403.
  Por eso este calendario no lo puede ir a buscar ningún asistente: **lo descarga una persona desde su navegador.**
- **`/api/` está cerrado a cualquier programa.** La aplicación no lo usa ni debe usarlo sin permiso escrito.

**Lo demás no se ha leído en origen:** viene de extractos de un buscador y hay que cotejarlo antes de citarlo. No es asesoría legal.

- No encontramos ninguna API documentada, exportación masiva ni datos abiertos de competiciones de la FCF. Eso no prueba que no existan.
- Las fichas públicas de equipo parecen ofrecer «Calendari (.ics)». No lo vimos en una ficha juvenil.
- Según esos extractos, el [aviso legal](https://www.fcf.cat/ca/avis-legal) permite guardar copias para «ús personal i privat», no cederlas a terceros
  ni ponerlas en servidores conectados a una red, y pide autorización del titular para reproducir. No vimos ninguna cláusula sobre automatización, pero no leímos el texto entero.
- El artículo 133 de la [Ley de Propiedad Intelectual](https://www.boe.es/buscar/doc.php?id=BOE-A-1996-8930) protege las bases de datos frente a la extracción repetida o sistemática.
- Hay servicios de terceros que generan calendarios con datos de la FCF. No consta que tengan permiso, así que no se usan.

Lo prudente mientras no haya permiso: descargar a mano el archivo del propio equipo, usarlo en tu ordenador y no repartir los datos.

## Qué pedir para tener el calendario real

**Al club o a la familia, para empezar ya:**

1. El `.ics` del equipo, descargado de su ficha pública, y la dirección de esa ficha. Si no lo ofrece, la plantilla de arriba.
2. La categoría, la división y el grupo exactos, y si hay equipo B.
3. Si la intranet del club puede exportar el calendario del grupo.

**A la FCF, mejor desde el club** (por la intranet, al departamento de competición de fútbol base, o en su delegación):

- Calendario, resultados y clasificación de un grupo, **sin datos de personas**.
- En CSV UTF-8, JSON o una API documentada, con identificadores estables de partido, equipo, club y grupo.
- Permiso escrito para guardar copia en uso local y privado, con qué frecuencia se puede actualizar, cómo citar la fuente y hasta cuándo.

Con ese archivo no hay que programar nada si usa las columnas de arriba. Para actualizar solo haría falta la interfaz documentada y escribir su proveedor.

## Antes de un servicio compartido entre clubes

La aplicación es de una persona en su ordenador. Para compartirla quedaría por resolver, como mínimo:

- **Permiso de la fuente** para redistribuir: el de uso privado no sirve.
- **Permisos por club:** el catálogo es de la instalación y lo ve cualquiera que entre. Los vínculos ya son de cada proyecto, pero no hay cuentas.
- **Base para usar las grabaciones:** salen menores. Hace falta saber quién graba, con qué autorización y para qué, también de los del equipo contrario.
- **Acceso según el papel** de cada uno (entrenador, jugador, familia, rival) y registro de quién ve qué.
- **Cuánto se guarda y cómo se borra**, incluidas las copias de seguridad y los clips ya descargados.
