# Registro del proyecto

Decisiones, órdenes comprobadas, resultados y siguiente hito. Lo que no aparece aquí como comprobado no lo está.

## Decisiones

| Decisión | Por qué | Cómo se revierte |
|---|---|---|
| Todo en local: FastAPI + SQLite + FFmpeg, y React en el navegador | Vídeos privados que no salen del ordenador; se instala sin servicios externos | La API ya separa interfaz y datos; SQLite se cambia en `db.py` |
| Procesos de trabajo aparte, en cuatro carriles (`export`, `media`, `cuts`, `analysis`) | Exportar un clip no espera a un análisis largo ni a que se busquen los planos de un partido entero, y un análisis que falla no cierra la aplicación | `server.Workers` |
| El tiempo de un evento es el del vídeo original, en segundos desde el primer fotograma | Es lo único que no cambia. Minuto y parte se calculan, así que mover el inicio de una parte recoloca todo sin tocar los eventos | — |
| La copia de reproducción conserva los mismos fotogramas y sus tiempos | Permite marcar sobre la copia y cortar del original sin deriva, también con frecuencia variable de móvil | `media/jobs.py` |
| Los clips se cortan recodificando desde el original | Copiar sin recodificar solo corta en fotogramas clave y puede desviarse segundos | — |
| Una acción es un solo evento con atributos | Un pase progresivo completado no cuenta dos veces | — |
| `null` no es 0; el cero observado exige tramo revisado | Evita estadísticas falsas de partes no vistas | — |
| Las propuestas automáticas nunca entran en las cifras hasta confirmarse | Principio del encargo: las conclusiones se comprueban abriendo el vídeo | — |
| Lo confirmado por la persona pertenece a la persona | Un análisis nuevo solo propone donde no hay nada confirmado | — |
| Detector YOLOX (Apache-2.0) y no Ultralytics (AGPL-3.0) | La licencia permite cualquier uso futuro del proyecto | Interfaz `Detector` en `vision/detect.py` |
| Hay un detector básico sin pesos | La aplicación funciona sin descargar nada; sirve además de base de comparación | Perfil `basico` |
| El perfil recomendado es el Rápido, a 1920 de ancho | En vídeo real ve a más del 90 % de los jugadores en los cuatro partidos medidos; el Básico, entre el 2 y el 70 %. El Detallado apenas añade y cuesta varias veces más. A 1280 el balón es demasiado pequeño | `vision/profiles.py` |
| Los modelos se bajan con un botón, además de con `make modelos` | Sin ellos el análisis de un vídeo real sirve de poco, y nadie tendría que abrir un terminal para eso | `jobs`, trabajo `models` |
| El balón es la mejor sucesión de trozos y no la cadena más larga | En vídeo real hay balones de repuesto, botas blancas y líneas: seguir la mancha más constante elegía lo que no se movía | `vision/track.py`, `track_ball` |
| Quien no se mueve del sitio casi no cuenta al buscar los equipos | En Linz, banquillo y público sumaban más gente que el rival y le quitaban el sitio | `vision/teams.py`, `PLANTED_WEIGHT` |
| Los colores declarados deciden qué dos grupos de gente son los equipos, y se avisa si falta alguno | En Radomlje, los suplentes de oscuro pasaban por el equipo amarillo y se perdían todas las jugadas | `vision/teams.py`, `_pair` |
| Sin reconocimiento facial: identidad por partido | Encargo y privacidad | — |
| Una lectura es una sola instantánea de la base, y no puede escribir | Una pantalla se calcula con varias consultas; si entre dos se borraba un partido, fallaba | `api/deps.py`, `Read` |
| Una pista no pasa a alguien con la camiseta del otro equipo | Confundir tu posición con la de un rival es peor que tener que unir dos trozos. Cuesta algo de IDF1 y más trozos que unir | `vision/track.py` |
| Una jugada se propone aunque el balón no se vea hasta 2 s | Se pierde justo cuando está pegado a la bota. Con 0,5 s se encontraba más o menos la mitad. Lleva menos confianza y dice cuánto no se vio | Ajustes, «Hueco máximo del balón» |
| Asistente por reglas, sin modelo de lenguaje | Respuestas con evidencia y sin enviar datos fuera | `reports/assistant.py` explica dónde se conectaría |

### Beta 2: calendario, Veo y temporada

| Decisión | Por qué | Cómo se revierte |
|---|---|---|
| **Fuente federativa conectada: ninguna.** Importación manual disponible; permiso de la FCF pendiente | No se encontró ninguna API ni exportación autorizada. Leer la web por programa sin permiso no es una opción | Un proveedor nuevo en `catalog.PROVIDERS` ([`CALENDARIO.md`](CALENDARIO.md)) |
| Un encuentro y un partido son cosas distintas, unidas por un vínculo | El calendario cambia de fecha, se reimporta o se quita sin tocar vídeo, notas ni jugadas | — |
| Tres marcadores guardados por separado: oficial, anotado y visto en el vídeo | Un 2–1 oficial con un gol en un vídeo a medias no es un error | — |
| Un nombre igual sirve para buscar y para preguntar, nunca para unir, ni equipos ni personas | Hay dos «Juvenil A» en un grupo y dos personas con el mismo nombre en un club | — |
| Lo que el archivo nuevo no trae no borra lo guardado; una casilla vacía de una columna que sí está, la vacía | Un archivo parcial no puede destruir el catálogo, y un dato retirado tiene que poder quitarse | `domain/catalog_import.py` |
| En los juveniles, el catálogo no guarda personas: se descartan las columnas de jugadores, árbitros o contactos, y se dice cuáles | Encargo y privacidad de menores | — |
| No hay adaptador de Veo: el MP4 y, si acaso, un CSV o JSON que la persona explica columna a columna | Veo no publica ningún formato de exportación de datos y no hay muestra | `domain/foreign.py` es donde iría |
| Un vídeo con cortes (Speedrun o clips) cuenta jugadas, pero no da minutos salvo en los tramos a los que se les pone el minuto | Sus segundos no son los del partido: una tasa por 90 minutos sería inventada | `clocks.is_montage` |
| Lo que un jugador fue en un partido (dorsal, rol, equipo) queda en su participación. Cambiar la ficha solo vale para los siguientes | Si no, cambiar de dorsal o de equipo reescribía la temporada pasada | — |
| Unir dos fichas es explícito, enseña lo que se mueve y se puede separar | Encargo: nunca se resuelven dos personas por un nombre igual | `player_merges` |
| Los filtros de temporada los aplica solo el servidor, y van en la dirección | Ficha, equipo, comparador y exportación no pueden dar cifras distintas para lo mismo | `domain/season.py`, `select` |
| Lo que se ve en el vídeo se guarda en trozos de 20 s que no dependen del análisis que los pidió | Cambiar un color, ampliar el rato o corregir a alguien no obliga a mirar otra vez el vídeo | `vision/jobs.py`, `SEEN` |
| El tiempo que falta solo se enseña si ya acabó un trabajo parecido en ese ordenador | Una previsión de otra máquina engaña | `jobs/meter.py` |

## Qué funciona, por fases

«Comprobado» quiere decir que hay una prueba que se puede repetir, casi siempre en un navegador real con la aplicación real (`make e2e`).

| Fase | Prueba de aceptación | Estado |
|---|---|---|
| 0. Arranque | Importar, cerrar y volver a abrir el mismo partido | **Comprobado**, también matando la aplicación a media importación |
| 1. Editor manual | Tres jugadas y tres MP4 con el corte esperado | **Comprobado** leyendo el número de fotograma dibujado en cada MP4 |
| 2. Seguimiento asistido | Corregir una confusión y conservarla al repetir el análisis | **Comprobado en vídeo sintético**. En vídeo real se ha medido a cuántos jugadores ve (96 % con el Rápido), no cuánto cuesta corregir |
| 3. Datos fiables | Abrir cada recuento hasta sus jugadas; nulos, ceros y cobertura | **Comprobado**, con las fórmulas calculadas a mano en las pruebas |
| 4. Eventos asistidos | Comparar con anotaciones y medir el tiempo que ahorra | **A medias, y experimental**: comparado con la verdad sintética y con cuatro partidos reales. En minutos sin usar acierta 6 de 16 propuestas, de 108 jugadas. El tiempo ahorrado necesita a una persona y su partido |
| 5. Analista completo | Dos partidos, el mismo jugador e informe con clips | **Comprobado**. Rival, comparador y colecciones tienen pruebas propias, fuera del recorrido en navegador |
| 6. Avanzado | Cada capacidad con sus pruebas | Hechas: segunda cámara sincronizada, vídeo de entrenamiento o libre, plantillas propias. No hechas: colaboración, despliegue, goles esperados |

## Pruebas ejecutadas

En Linux, CPU de 4 núcleos y 15 GB de memoria, sin tarjeta gráfica. **En un Mac con chip de Apple la aplicación se instala y se abre
en el navegador**; importar, etiquetar y analizar un partido propio allí está por ver. Al principio la interfaz no compilaba porque dos módulos, `receiving.ts` y `Receiving.tsx`, solo se distinguían por la mayúscula y el disco de un Mac
no la distingue. Está corregido y probado en Linux sobre un disco que tampoco la distingue (ciopfs), donde antes daba el mismo error; `nombres.test.ts` evita que se repita. Las pruebas no se han ejecutado en Mac. En Linux se ha probado además, desde una copia limpia, con las versiones que
instala hoy Homebrew: FFmpeg 9.1 y Node 26. De ahí salieron estos arreglos: Python queda fijado en 3.13 (ONNX Runtime no tiene versión para 3.15), el HDR del iPhone se
convierte también sin el filtro `zscale`, que el FFmpeg de Homebrew no trae, y `make instalar` avisa si el Mac es Intel o tiene un macOS anterior al 15.

| Orden | Qué comprueba | Resultado |
|---|---|---|
| `cd backend && uv run ruff check .` | Estilo y errores estáticos | Sin avisos |
| `cd backend && uv run pytest -q` | Backend | 819 pasan, 2 se omiten (las que piden los pesos descargados), en unos 5 minutos |
| `cd frontend && npx tsc --noEmit -p . && npx oxlint` | Tipos y estilo | Sin avisos |
| `cd frontend && npx vitest run` | Interfaz | 325 pasan |
| `make e2e` | Recorrido completo en Chromium, 18 pasos | 18 de 18, en 77 s |
| `make bench` | Medidas | [`BENCHMARK.md`](BENCHMARK.md) |

Además se ha revisado a mano:

- 13 pantallas en escritorio (1440 × 900) y móvil (390 × 844): ninguna se desborda ni da errores en la consola.
- Un partido entero sintético de 95 minutos con unas 3.100 jugadas: la primera consulta de Datos tarda unos 2 s y repetirla, 0,01 s.
- Un `.MTS` entrelazado 1080i como los de una videocámara, generado con FFmpeg: se importa, y un clip de 3 s sale con sus 75 fotogramas.

**El fallo dominante de las propuestas en vídeo sintético**, buscado con el benchmark. El razonamiento acertaba con pistas perfectas, pero con un detector
real apenas salían jugadas. Había dos causas: cualquier hueco del balón de más de 0,5 s cortaba la jugada, y de noche no se reconocían los
equipos porque los colores se apagan. Los umbrales se eligieron con los escenarios de ajuste y los reservados se miraron una vez, al final:

| Escenarios reservados (tolerancia 1 s) | Antes: aciertos / propuestas / jugadas reales | Ahora |
|---|---|---|
| Detector Básico | 13 / 21 / 60 (F1 0,32) | 23 / 33 / 60 (F1 0,49) |
| Detector Rápido | 12 / 12 / 60 (F1 0,33) | 21 / 24 / 60 (F1 0,50) |

Antes de ajustar con vídeo real, el Básico llegaba a 26 / 39 / 60 (F1 0,53): lo que se corrigió para el real le costó algo aquí.

**Con vídeo real mandaban otros fallos**, que el sintético no enseñaba. Cada uno salió de mirar por qué fallaba un partido concreto:

| Fallo visto | Causa | Antes → ahora |
|---|---|---|
| El Básico no ve a casi nadie | Césped artificial, sombras y nieve | Sin arreglo: se recomienda el Rápido y se avisa |
| Cortes de plano que no existen, en Bravo y Ljutomer | Tirones del estabilizador de la cámara | 39 → 0 en unos 9 minutos y medio de cada uno |
| Camisetas sin color | El amarillo y el lima se tomaban por césped | 210 de 297 sin color → 1 |
| El Rápido se dejaba a los del fondo en Linz | La línea de medio campo partía el césped en dos | 78 % → 97,5 % de los jugadores |
| El balón seguido era una bota, una línea o un balón de repuesto | Se elegía la mancha más constante | Pases acertados en Bravo: 10 → 17 de 23 |
| Suplentes o público tomados por un equipo, en Linz y Radomlje | Había más gente parada que rivales a la vista | Con equipo correcto, en los fotogramas anotados: 45 → 66 de 85 en Linz; 0 → 53 de 65 en Radomlje |

**La medida final con vídeo real salió mal, y así se publica.** Se anotó otro minuto de cada partido, se subió la referencia y se midió una vez: 6 aciertos en 16 propuestas, de
108 jugadas, frente a 65 / 94 / 172 en los minutos con los que se había ajustado. Consecuencias:

- «Proponer jugadas» lleva en la aplicación la etiqueta **Experimental** y dice que encuentra pocas.
- Al buscar la causa apareció un fallo más, ya corregido: el programa elegía los dos equipos por el tono declarado, pero al ponerles nombre comparaba el color entero, y un rojo
  lavado por la luz se quedaba sin equipo (`vision/teams.py`, `match_teams`). Está medido aparte y no cambia la cifra publicada.
- La siguiente mejora de visión es **el balón**: solo está seguido en 43 de las 76 parejas de contactos. Detalle en [`MODELOS.md`](MODELOS.md#por-qué-se-le-escapan).

**Probado y descartado**, porque no mejoraba en conjunto: dar menos peso a la claridad al agrupar camisetas (Linz mejoraba, Ljutomer perdía jugadas) y contar
como toque un balón aéreo cerca del cuerpo (Linz seguía en cero).

**Dos revisiones buscando fallos a propósito**, usando la aplicación y no solo leyendo el código. La primera encontró 88 (4 críticos) y la segunda, 31
(ninguno crítico). Casi todos están corregidos; los que quedan están abajo.

**Una tercera, solo de lo que en un Mac va de otra manera**, hecha en Linux imitándolo (disco sin mayúsculas, sin `setpriv`, FFmpeg 9.1, regla de Safari).
Confirmó 26 fallos y todos están corregidos. Los que de verdad estorbaban, casi todos con su prueba en
`tests/test_mac.py` y `tests/test_arranque.py`:

| Fallo | Ahora |
|---|---|
| Un vídeo de iPhone con audio espacial (APAC) no se podía preparar: FFmpeg no lee esa pista y se elegía la primera | Se usa la otra pista de audio, la normal |
| Al cerrar con un trabajo en marcha, FFmpeg seguía solo: macOS no tiene cómo pararlo con su padre | El trabajo lo para, vuelve a la cola y no gasta un intento |
| Con la tapa abierta pero sin tocarlo, el Mac se dormía a mitad de un análisis, y al despertar los trabajos se daban por muertos | No se duerme mientras trabaja, y al despertar se espera a que todos vuelvan a dar señales |
| Con el puerto ocupado, la orden que se enseñaba no valía en la carpeta en la que se está | `make abrir` prueba solo con los siguientes; las órdenes que se enseñan llevan delante su `cd` |
| Tras actualizar sin cerrar, `make abrir` enseñaba la versión anterior sin decirlo | Cierra la anterior, también si quedó en pausa con `Ctrl Z`, y abre la nueva |
| `~/Descargas` o `~/Películas`, como las llama el Finder, «no estaban permitidas» | Se entienden: en el disco son `Downloads` y `Movies` |
| `make demo` con la aplicación abierta dejaba la demostración a medias y decía «Listo» | Espera a los procesos de la aplicación, y repetirlo termina la que quedó a medias |
| ONNX Runtime trae activado el envío de datos de uso a Microsoft (sistema, procesador y memoria; no vídeos) | Desactivado antes de cargarlo: `ORT_DISABLE_TELEMETRY` en `entrelineas/__init__.py` |

## Material de prueba y su origen

- **Vídeo sintético**, generado por `backend/entrelineas/synth/`: jugadores, balón, cámara de grada, cortes y número de
  fotograma dibujado en la imagen. Se conoce la verdad completa. Acredita sincronía, cortes, fórmulas y flujo.
- **Vídeo real de grada**: cuatro partidos del club esloveno NK Nafta 1903, publicados en Wikimedia Commons por «NK Nafta 1903» con licencia
  [CC BY 3.0](https://creativecommons.org/licenses/by/3.0/). Título, enlace y anotaciones, en `backend/entrelineas/bench/reales/`. La cámara sigue el juego desde la
  grada o la banda; no consta cuál es. Se parece a tu caso, pero no son tus vídeos.
- **Las anotaciones de esos partidos las hizo un modelo de visión**, con dos pasadas independientes, y no las ha revisado ninguna persona.
- No se consiguió un quinto partido sin usar: Wikimedia rechazó la descarga automática, porque pide identificarse con un contacto. A mano, desde el navegador, no hay problema.
- Ningún vídeo, peso ni dato personal está en el repositorio.

## Límites conocidos

- **Tus grabaciones: sin medir.** Es lo más importante que falta (ver el siguiente hito).
- **Proponer jugadas en vídeo real falla más de lo que acierta** y se deja la mayoría. Con juego aéreo y campo casi entero en la imagen, como en Linz, apenas propone.
- **No queda ningún partido real sin mirar.** En los dos que se reservaron, la primera medida fue de 0 jugadas propuestas; después se arregló la causa mirando esos
  mismos partidos. La próxima medida limpia necesita un vídeo nuevo.
- El tiempo de análisis varió casi el doble entre dos tandas en la misma clase de máquina. No se sabe por qué.
- Dos jugadores con la misma camiseta se confunden al cruzarse. En la demo, la identidad del jugador seguido acierta alrededor del 90 % del tiempo en la primera parte
  y el 73 % en la segunda antes de corregirla a mano.
- El balón se pierde a menudo. Las propuestas de jugadas dependen de él, y con el detector básico hay que contar con descartar bastantes.
- Un partido analizado con una versión anterior a la primera revisión puede tener los equipos cambiados en parte del vídeo: hay que repetir el análisis entero.
- Al deshacer una recalibración, el movimiento de cámara se calcula otra vez y ese trozo se queda sin posiciones hasta que acaba.
- Traer un vídeo perdido solo lo reconecta dentro de su mismo partido.
- La primera consulta de un partido entero tarda unos 2 s, y comparar dos, unos 3 s.
- En Mac solo se sabe que arranca el servidor. Sin probar: Windows, CoreML y CUDA, archivos reales de una videocámara AVCHD y un lector de pantalla.

## Siguiente hito

**Una sesión real de diez minutos.** Es lo que pide el encargo y lo único que dice si la aplicación ahorra tiempo:

1. Importar la grabación, marcar la parte y señalar al mediocentro.
2. Etiquetar sus recepciones a mano, con el medidor de trabajo del editor a la vista, y exportar el montaje.
3. Repetirlo con ayuda: analizar con el perfil Rápido, revisar propuestas y exportar.
4. Comparar tiempo humano, correcciones y propuestas descartadas. Si con ayuda se tarda más, la automatización se queda como experimental.

### Qué grabación hace falta

- **Diez minutos seguidos** de un partido tuyo, desde la grada, tal como la grabas siempre. Archivo original del móvil o la cámara, sin pasar por WhatsApp.
- Que se vea **el saque de alguna parte**, y saber el minuto.
- Tu **dorsal, el color de tu camiseta** y el del rival, y hacia dónde atacabais.
- **Medidas del campo**, si las sabes. Sin ellas funciona todo menos las distancias y las velocidades.
- Mejor si hay algún **cruce con compañeros** y un rato en que sales de la imagen: ahí es donde falla el seguimiento.
- **Permiso** para usarla: salen otras personas, y si hay menores, el de sus familias. Se queda en tu ordenador; no hace falta mandarla a nadie.

Un segundo partido, de otro campo o de noche, sirve para comprobarlo sin haber ajustado nada con él.
