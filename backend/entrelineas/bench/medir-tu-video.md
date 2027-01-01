## Mide tu propio vídeo

Los resultados de arriba no dicen cómo irá en tu campo, con tu cámara. Para saberlo hace falta que una persona anote unos minutos de un vídeo tuyo
y comparar. **La precisión con grabaciones de Veo está pendiente de validar**: no se ha medido ninguna.

### Dónde va cada cosa

El vídeo, la anotación y los resultados llevan a personas, muchas veces menores: **nunca en el repositorio**, que es público. Van en `videos-de-prueba`,
dentro de tu carpeta de datos (`~/EntreLineas/videos-de-prueba` si no la has cambiado), o en la carpeta que diga `ENTRELINEAS_VIDEOS_REALES`. La
orden se niega a escribir dentro del repositorio. El vídeo se lee donde esté y no se copia.

### Pasos

Desde `backend`:

```sh
# 1. Plantilla vacía, con cuatro imágenes por tramo para anotar cajas
uv run entrelineas bench --video ~/Movies/partido.mp4 --plantilla mi-partido \
  --tramo "Salida desde atrás=12:00-17:00" --tramo "Transición=31:00-36:00" --tramo "Contraataque=70:30-75:30"
# 2. Rellénala. Esto dice qué falta o qué no cuadra
uv run entrelineas bench --anotacion ~/EntreLineas/videos-de-prueba/mi-partido.json
# 3. Mide
uv run entrelineas bench --video ~/Movies/partido.mp4 --anotacion ~/EntreLineas/videos-de-prueba/mi-partido.json
```

Tres tramos de cinco minutos con situaciones distintas dicen más que quince minutos seguidos. Se mide con el perfil que usa la aplicación si no
eliges; añade `--perfil basico --perfil detallado` para comparar varios, `--tolerancia 0.5` para ser más exigente con el instante (1 s si no se
dice) y `--fotogramas 0` si no vas a anotar cajas. `--perfil rapido --perfil rapido+ventanas` compara, con tus mismas etiquetas, si buscar el balón
otra vez de cerca da más jugadas buenas; con los vídeos públicos no las dio y por eso la aplicación no lo hace ([MODELOS](MODELOS.md)). Lo que tarda sale en la tabla, en minutos de cálculo por minuto de vídeo. Los resultados quedan
en `resultados`, en la carpeta privada, en un `.md` para leer y un `.json` completo.

### Qué va en la anotación

Hay un ejemplo con datos inventados en [`ejemplos/anotacion-plantilla.json`](ejemplos/anotacion-plantilla.json). Los instantes son segundos del archivo de
vídeo (`724.5`) o minutos y segundos entre comillas (`"12:04,5"`), no el reloj del partido.

| Campo | Qué es |
|---|---|
| `esquema`, `version` | Los pone la plantilla. No los cambies |
| `nota`, `anotado_por` | Texto libre para ti. No se usa |
| `video` | `archivo`, `sha256` (la huella, para no medir contra otro vídeo; `null` si no la sabes), `duracion_s` y `tamano` en píxeles |
| `reparto` | `desarrollo` si el vídeo se ha usado para ajustar o depurar algo; `reservado` si no. Un resultado de desarrollo no vale como prueba de cómo irá en otro partido |
| `equipos` | `local` y `visitante`, cada uno con `nombre` (opcional) y `color` de camiseta en ese partido (`#c62828`) |
| `tramos` | Lo que se mide: `nombre`, `desde`, `hasta`. No se pueden pisar; si uno empieza donde acaba otro, lo que caiga en ese instante es del segundo. **Anota todas las jugadas de los cinco tipos que haya dentro**: la que falte contará como propuesta falsa |
| `no_observable` | Ratos de un tramo que no se pueden juzgar: `desde`, `hasta` y `motivo`. Ahí no cuenta ni lo anotado ni lo propuesto |
| `eventos` | Las jugadas: `t`, `tipo` (Recepción, Pase, Pérdida, Recuperación o Tiro) y, si se sabe, `resultado`, `equipo` (`local` o `visitante`) y `dorsal`. O el nombre de un archivo: ver abajo |
| `fotogramas` | Imágenes de referencia: `t`, `imagen`, `personas`, `no_cuentan` y `balon` |
| `personas` | Cada persona del partido que se ve: `caja` `[x, y, ancho, alto]` en píxeles, `equipo` (también `arbitro`) y `dorsal`. Si no se lee el dorsal pero sabes que es la misma de otro fotograma, ponle un nombre tuyo en `persona`. Con `null`, el fotograma está sin anotar y no cuenta; con `[]` dices que no se ve a nadie |
| `no_cuentan` | Cajas de banquillo, público o dudas: ni acierto ni fallo |
| `balon` | `estado` (`visto`, `no_visible` o `dudoso`) y, si se ve, su `centro` `[x, y]` |
| `cambios_identidad` | Opcional: saltos que has visto tú en la aplicación, cuando el contorno de una persona pasa a otra. `t` y `perfil` del análisis (`basico`, `rapido` o `detallado`) |
| `trabajo` | Opcional: el tiempo a mano y el asistido. Ver más abajo |

**Las jugadas se etiquetan antes en la aplicación.** Hazlo en un partido aparte, sin mirar las propuestas, exporta los eventos en JSON, deja el archivo junto
a la anotación y pon su nombre: `"eventos": "etiquetas.json"`. Solo cuentan las acciones confirmadas; un Control vale como Recepción y una Intercepción
como Recuperación. El criterio es el de la aplicación: un pase que corta el rival es un Pase interceptado, una Pérdida y una Recuperación.

No muevas los instantes de los fotogramas de la plantilla: son imágenes que el análisis mira. Con otra, entre tu caja y la pista habría hasta media
décima de movimiento.

### Qué significa cada cifra

Todo se cuenta solo dentro de lo observable y con su recuento al lado. Con menos de cinco casos se avisa: ahí un acierto más cambia el porcentaje
en veinte puntos o más.

| Cifra | Cómo se cuenta |
|---|---|
| aciertos | Propuestas emparejadas una a una con una jugada anotada del mismo tipo, a no más de la tolerancia. Se busca el reparto con más parejas y, entre esos, el de menor error de tiempo. El equipo no decide la pareja: se cuenta aparte |
| falsas, sin proponer | Propuestas sin pareja y jugadas anotadas sin pareja |
| duplicadas | Falsas que caen junto a una jugada que ya tenía su propuesta |
| precisión, exhaustividad, F1 | Aciertos entre propuestas, aciertos entre reales, y su media armónica |
| error mediano, error p90 | Segundos entre la propuesta y la jugada en los aciertos: la mitad está por debajo del primero y nueve de cada diez, del segundo |
| equipo, dorsal, resultado | De los aciertos en que los dos lados lo dicen, cuántos coinciden. El dorsal se mide en una segunda pasada con las personas de los fotogramas de referencia ya señaladas, porque sin señalar a nadie la aplicación no pone jugador |
| vistas, otras cajas | Personas anotadas que el detector encuentra (la mitad de la caja en común) y cajas que no son de nadie anotado |
| balón seguido | Rato en que se sigue algo que se toma por el balón. Si es de verdad el balón lo dice «balón bien situado», en los fotogramas de referencia; «balón inventado» son los fotogramas en que no se ve y aun así se sigue uno |
| % bien asociado | De las veces que alguien identificado sale en un fotograma de referencia, cuántas lo sigue la pista que le corresponde, con una sola pista por persona |
| IDF1 | Lo mismo, contando también las pistas que no siguen a nadie. 1 es perfecto |
| saltos a otra persona | Veces que una pista pasa de una persona a otra entre dos fotogramas de referencia. Es un mínimo: lo que se deshace antes del siguiente no se ve |
| cortes de pista | Veces que a la misma persona la sigue otra pista. No ensucia los datos, pero hay que volver a señalarla |

### A mano frente a asistido

¿Ahorra tiempo revisar propuestas en vez de etiquetar? Solo si al final hay las mismas acciones válidas. Para medirlo:

1. Crea dos partidos con el mismo vídeo. En uno etiqueta un tramo a mano; en el otro, analiza, revisa las propuestas y añade las que falten.
2. Apunta los minutos activos de cada pasada. El editor los enseña en «Trabajo», sin contar pausas de más de un minuto; ponlo a cero antes de
   empezar. En la bandeja de revisión no hay medidor: usa un cronómetro.
3. Exporta los eventos de cada partido en JSON y añade las dos pasadas a `trabajo`: `modo` (`manual` o `asistido`), `tramo`, `orden` (1 la que hiciste
   antes), `minutos`, `clics` si los has contado (`null` si no), `minutos_calculo` del análisis y `eventos`, el nombre del archivo.
4. Repite con otro tramo **en el orden contrario**: en la segunda pasada ya conoces el vídeo y vas más rápido.

Las dos se comparan con los `eventos` de la anotación, que deben ser una tercera revisión, hecha con calma: si son los de la pasada a mano, esa saldrá
perfecta por definición. Si la asistida tarda menos pero deja más jugadas sin etiquetar o más falsas, el informe lo dice y no lo cuenta como ahorro.
Para ver solo esta comparación, sin volver a analizar, no pongas `--video`.
