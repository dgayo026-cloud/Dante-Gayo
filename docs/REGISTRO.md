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
| El perfil recomendado es el Rápido, a 1920 de ancho | En vídeo real ve a más del 90 % de los jugadores en los cuatro partidos medidos; el Básico, entre el 2 y el 60 %. El Detallado apenas añade y cuesta varias veces más. A 1280 el balón es demasiado pequeño | `vision/profiles.py` |
| Los modelos se bajan con un botón, además de con `make modelos` | Sin ellos el análisis de un vídeo real sirve de poco, y nadie tendría que abrir un terminal para eso | `jobs`, trabajo `models` |
| El balón es la mejor sucesión de trozos y no la cadena más larga | En vídeo real hay balones de repuesto, botas blancas y líneas: seguir la mancha más constante elegía lo que no se movía | `vision/track.py`, `track_ball` |
| Quien no se mueve del sitio casi no cuenta al buscar los equipos | En Linz, banquillo y público sumaban más gente que el rival y le quitaban el sitio | `vision/teams.py`, `PLANTED_WEIGHT` |
| Sin reconocimiento facial: identidad por partido | Encargo y privacidad | — |
| Una lectura es una sola instantánea de la base, y no puede escribir | Una pantalla se calcula con varias consultas; si entre dos se borraba un partido, fallaba | `api/deps.py`, `Read` |
| Una pista no pasa a alguien con la camiseta del otro equipo | Confundir tu posición con la de un rival es peor que tener que unir dos trozos. Cuesta algo de IDF1 y más trozos que unir | `vision/track.py` |
| Una jugada se propone aunque el balón no se vea hasta 2 s | Se pierde justo cuando está pegado a la bota. Con 0,5 s se encontraba más o menos la mitad. Lleva menos confianza y dice cuánto no se vio | Ajustes, «Hueco máximo del balón» |
| Asistente por reglas, sin modelo de lenguaje | Respuestas con evidencia y sin enviar datos fuera | `reports/assistant.py` explica dónde se conectaría |

## Qué funciona, por fases

«Comprobado» quiere decir que hay una prueba que se puede repetir, casi siempre en un navegador real con la aplicación real (`make e2e`).

| Fase | Prueba de aceptación | Estado |
|---|---|---|
| 0. Arranque | Importar, cerrar y volver a abrir el mismo partido | **Comprobado**, también matando la aplicación a media importación |
| 1. Editor manual | Tres jugadas y tres MP4 con el corte esperado | **Comprobado** leyendo el número de fotograma dibujado en cada MP4 |
| 2. Seguimiento asistido | Corregir una confusión y conservarla al repetir el análisis | **Comprobado en vídeo sintético** |
| 3. Datos fiables | Abrir cada recuento hasta sus jugadas; nulos, ceros y cobertura | **Comprobado**, con las fórmulas calculadas a mano en las pruebas |
| 4. Eventos asistidos | Comparar con anotaciones y medir el tiempo que ahorra | **A medias**: comparado con la verdad sintética. El tiempo ahorrado necesita a una persona y un partido real |
| 5. Analista completo | Dos partidos, el mismo jugador e informe con clips | **Comprobado**. Rival, comparador y colecciones tienen pruebas propias, fuera del recorrido en navegador |
| 6. Avanzado | Cada capacidad con sus pruebas | Hechas: segunda cámara sincronizada, vídeo de entrenamiento o libre, plantillas propias. No hechas: colaboración, despliegue, goles esperados |

## Pruebas ejecutadas

En Linux, CPU de 4 núcleos y 15 GB de memoria, sin tarjeta gráfica. En Mac no se ha ejecutado.

| Orden | Qué comprueba | Resultado |
|---|---|---|
| `cd backend && uv run ruff check .` | Estilo y errores estáticos | Sin avisos |
| `cd backend && uv run pytest -q` | Backend | 754 pasan, 2 se omiten (las que piden los pesos descargados) en 304 s |
| `cd frontend && npx tsc --noEmit -p . && npx oxlint` | Tipos y estilo | Sin avisos |
| `cd frontend && npx vitest run` | Interfaz | 316 pasan |
| `make e2e` | Recorrido completo en Chromium, 18 pasos | 18 de 18, en 96 s |
| `make bench` | Medidas | [`BENCHMARK.md`](BENCHMARK.md) |

Además se ha revisado a mano:

- 13 pantallas en escritorio (1440 × 900) y móvil (390 × 844): ninguna se desborda ni da errores en la consola.
- Un partido entero sintético de 95 minutos con unas 3.100 jugadas: la primera consulta de Datos tarda unos 2 s y repetirla, 0,01 s.
- Un `.MTS` entrelazado 1080i como los de una videocámara, generado con FFmpeg: se importa, y un clip de 3 s sale con sus 75 fotogramas.

**El fallo dominante de las propuestas**, buscado con el benchmark. El razonamiento acertaba con pistas perfectas, pero con un detector
real apenas salían jugadas. Había dos causas: cualquier hueco del balón de más de 0,5 s cortaba la jugada, y de noche no se reconocían los
equipos porque los colores se apagan. Los umbrales se eligieron con los escenarios de ajuste y los reservados se miraron una vez, al final:

| Escenarios reservados (tolerancia 1 s) | Antes: aciertos / propuestas / jugadas reales | Ahora |
|---|---|---|
| Detector Básico | 13 / 21 / 60 (F1 0,32) | 26 / 39 / 60 (F1 0,53) |
| Detector Rápido | 12 / 12 / 60 (F1 0,33) | 20 / 24 / 60 (F1 0,48) |

**Dos revisiones buscando fallos a propósito**, usando la aplicación y no solo leyendo el código. La primera encontró 88 (4 críticos) y la segunda, 31
(ninguno crítico). Casi todos están corregidos; los que quedan están abajo.

## Material de prueba y su origen

- **Vídeo sintético**, generado por `backend/entrelineas/synth/`: jugadores, balón, cámara de grada, cortes y número de
  fotograma dibujado en la imagen. Se conoce la verdad completa. Acredita sincronía, cortes, fórmulas y flujo.
- **No hay vídeo real de grada.** Los sitios con vídeo de licencia libre no son accesibles desde el entorno donde se
  construyó. Por eso la calidad del seguimiento en un partido amateur está **sin medir**.
- Ningún vídeo, peso ni dato personal está en el repositorio.

## Límites conocidos

- **Vídeo de grada: sin medir.** Es lo más importante que falta (ver el siguiente hito).
- Dos jugadores con la misma camiseta se confunden al cruzarse. En la demo, la identidad del jugador seguido acierta alrededor del 90 % del tiempo en la primera parte
  y el 73 % en la segunda antes de corregirla a mano.
- El balón se pierde a menudo. Las propuestas de jugadas dependen de él, y con el detector básico hay que contar con descartar bastantes.
- Un partido analizado con una versión anterior a la primera revisión puede tener los equipos cambiados en parte del vídeo: hay que repetir el análisis entero.
- Al deshacer una recalibración, el movimiento de cámara se calcula otra vez y ese trozo se queda sin posiciones hasta que acaba.
- Traer un vídeo perdido solo lo reconecta dentro de su mismo partido.
- La primera consulta de un partido entero tarda unos 2 s, y comparar dos, unos 3 s.
- Sin probar: macOS y Windows, CoreML y CUDA, archivos reales de una videocámara AVCHD y un lector de pantalla.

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
