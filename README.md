# Entre Líneas

Análisis de vídeo de fútbol en tu ordenador. Importas el partido que alguien grabó desde la grada, marcas tus jugadas mientras lo
ves y sacas los clips, los datos y un informe. Cada número se abre en el vídeo del que sale.

Está pensada primero para un mediocentro aficionado que quiere ver **qué hizo antes de recibir**; sirve también para compañeros,
rivales y equipos enteros.

Todo ocurre en local: los vídeos no salen de tu ordenador, no hay cuenta ni reconocimiento facial.

## Instalar

### En un Mac, desde cero

Hace falta un Mac con chip de Apple (M1 o posterior) y macOS 15 o posterior: míralo en el menú de la manzana, **Acerca de este Mac**. Abre **Terminal** y pega estas órdenes de
una en una, esperando a que cada una acabe: ha acabado cuando vuelve a salir la línea que termina en `%`.

**1. Homebrew**, el programa que instala los demás. Pide la contraseña del Mac (al escribirla no se ve nada, es normal) y pulsar Intro:

```sh
/bin/bash -c "$(curl -fsSL https://raw.githubusercontent.com/Homebrew/install/HEAD/install.sh)"
```

**2. Que el terminal lo encuentre**, ahora y las próximas veces:

```sh
(echo; echo 'eval "$(/opt/homebrew/bin/brew shellenv zsh)"') >> ~/.zprofile && eval "$(/opt/homebrew/bin/brew shellenv zsh)"
```

**3. Los tres programas que usa la aplicación:**

```sh
HOMEBREW_NO_ASK=1 brew install ffmpeg uv node
```

**4. Descargar el proyecto** en tu carpeta personal y entrar en él:

```sh
git clone https://github.com/dgayo026-cloud/Dante-Gayo.git ~/Dante-Gayo && cd ~/Dante-Gayo
```

**5. Instalarlo:**

```sh
make instalar
```

### En Linux

Instala [FFmpeg](https://ffmpeg.org) 6 o posterior, [uv](https://docs.astral.sh/uv/) y [Node.js](https://nodejs.org) 22.22 o posterior, descarga el proyecto y ejecuta
`make instalar` en su carpeta. De Python se encarga uv.

## Abrir

**En un Mac, con doble clic.** En el Finder, abre la carpeta `Dante-Gayo` y haz doble clic en **Abrir Entre Lineas**: busca una versión nueva y abre la aplicación.
Sin conexión, abre la que ya tienes. Para tenerlo a mano, arrástralo al Dock, a la derecha de la línea. Para ver la carpeta, pega `open ~/Dante-Gayo` en el Terminal.

**Desde el Terminal:**

```sh
cd ~/Dante-Gayo && make abrir
```

Se abre sola en el navegador, en <http://127.0.0.1:8765>. La primera vez, y cuando se actualiza, prepara antes la interfaz y tarda un poco más. Deja el terminal abierto mientras la uses. Para cerrar, `Ctrl C` en el terminal; al volver a abrir está todo como
lo dejaste.

Para actualizarla desde el Terminal, pega esto **en una ventana nueva** (`Comando + N`): en la que tiene abierta la aplicación no se ejecuta nada. Si estaba
abierta, la cierra y abre la nueva:

```sh
cd ~/Dante-Gayo && git pull && make abrir
```

**Probar sin vídeo propio.** Crea un partido sintético de tres minutos, ya etiquetado y analizado. Tarda unos cuatro minutos. Si la
aplicación está abierta, hazlo en otra ventana del Terminal (`Comando + N`):

```sh
cd ~/Dante-Gayo && make demo
```

**Detectar jugadores mejor.** Hazlo antes del primer análisis: en vídeo real el detector básico se deja a muchos jugadores. Pulsa
**Descargar** en **Ajustes › Modelos y equipo** (56 MB, una sola vez) o, en el terminal:

```sh
cd ~/Dante-Gayo && make modelos
```

## Una temporada con tu equipo

1. **Calendario.** En **Equipos › Competiciones**, importa el calendario de tu grupo en CSV, JSON o `.ics`, busca tu equipo y vincúlalo. La aplicación **no se conecta a
   ninguna federación**: el archivo lo traes tú ([formato y plantilla](docs/CALENDARIO.md)).
2. **Cada jornada**, pulsa **Añadir vídeo** en su fila. Vale el MP4 que se descarga de Veo, el del móvil o el de una cámara: se dice de dónde sale y si es el partido entero, un trozo o
   un vídeo con cortes.
3. **Camisetas y alineación.** Se enseñan los colores que se ven y dices cuál es cada equipo. La alineación de la última vez se reutiliza con un botón.
4. **Mi temporada**, en tu ficha de jugador: totales, evolución y comparación con compañeros con los mismos filtros. Cada cifra se abre en sus jornadas y de ahí en el vídeo.

Para empezar con un equipo de verdad, sigue la [guía corta del piloto](docs/GUIA_PILOTO.md).

## Un partido, paso a paso

1. **Importar** el vídeo (MP4, MOV, MKV, AVI o MTS; varios archivos si la grabación se cortó). Si está en `Películas` o `Descargas` se
   puede enlazar sin copiarlo (en el Finder, Opción + Comando + C copia su ruta); otra carpeta o un disco externo se permiten al importar, o en **Ajustes › Carpetas de tus vídeos**.
2. **Configurar**: dónde empieza cada parte, equipos y quién eres. Todo lo demás es opcional.
3. **Editor**: reproduce y pulsa una tecla en cada jugada (`R` recepción, `P` pase, `X` pérdida…; `?` enseña todas). Con el
   resultado basta; los detalles se añaden después.
4. **Antes de recibir**: ve seguidas tus recepciones y anota lo que miraste, cómo te orientaste y qué decidiste.
5. **Datos, Clips e Informes**: cifras con sus jugadas, clips sueltos o en montaje y un informe que se abre en cualquier navegador.

El análisis automático es una ayuda aparte: sigue a los jugadores y **propone** jugadas. Nada entra en tus datos hasta que lo confirmas,
y lo que confirmas o corriges no lo cambia ningún análisis posterior.

## Qué esperar y qué no

- **El análisis automático se ha medido con cuatro partidos reales** grabados desde la grada o la banda. El perfil Rápido ve a
  más del 90 % de los jugadores; el Básico, que no descarga nada, a entre el 2 y el 70 %, según el campo.
- **Con un MP4 de Veo no se ha probado nada todavía.** Lo que se ha comprobado es con vídeo inventado que tiene sus mismas rarezas. Para medir cuánto acierta con una grabación tuya:
  [`docs/BENCHMARK.md`](docs/BENCHMARK.md#mide-tu-propio-vídeo).
- **Proponer jugadas es experimental.** En minutos de esos partidos que no se habían usado para ajustar nada, acertó 6 de las 16 que propuso, y había 108: el
  balón es pequeño y se pierde. Para tener todas tus jugadas, etiquétalas a mano.
  El etiquetado a mano, los clips y los datos no dependen de ello.
- Pon el color de las dos camisetas antes de analizar: con él se sabe qué grupos de gente son los equipos.
- Entre jugadores con la misma camiseta, el seguimiento se confunde al cruzarse. Se corrige señalando «es él solo hasta aquí».
- Distancias y velocidades necesitan situar el campo en la imagen y las medidas reales. Son estimaciones y así aparecen.
- «No disponible» no es cero: significa que falta algo para calcularlo, y se dice qué.
- Los modelos funcionan en el procesador. No hace falta tarjeta gráfica, pero un partido entero son horas: entre tres y seis con el
  Rápido en un ordenador de cuatro núcleos. Empieza por los diez minutos que más te interesen, y para algo largo deja el Mac enchufado y con la
  tapa abierta: cerrada, se duerme y el análisis espera.

Resultados medidos: [`docs/BENCHMARK.md`](docs/BENCHMARK.md) · Modelos y licencias: [`docs/MODELOS.md`](docs/MODELOS.md)

## Tus datos

Están en una sola carpeta, `~/EntreLineas`. Para cambiarla, copia `.env.example` como `.env`. Nunca está dentro del proyecto, y
`.gitignore` impide subir vídeos, bases de datos o pesos por error. Copias de seguridad: [`docs/COPIAS.md`](docs/COPIAS.md).

La aplicación solo atiende a tu propio ordenador. No la abras a la red: no tiene usuarios ni contraseñas.

## Desarrollo

| Orden | Para qué |
|---|---|
| `make desarrollo` | API, procesos de análisis e interfaz con recarga, en <http://127.0.0.1:5173> |
| `make prueba` | Todas las pruebas de backend e interfaz |
| `make prueba-rapida` | Las de backend que no son lentas |
| `make e2e-instalar` y `make e2e` | Dos recorridos en un navegador real, con la aplicación real: un partido y un fin de semana con el equipo |
| `make bench` | Benchmark reproducible; escribe `docs/BENCHMARK.md` |
| `make medidas` | Lo que ha tardado cada trabajo en este ordenador |

```
backend/entrelineas/   api · domain · media · metrics · reports · vision · jobs · synth · bench
frontend/src/          pages · features · ui · i18n
e2e/                   recorridos de punta a punta: recorrido.mjs (un partido) y temporada.mjs (calendario, dos jornadas y temporada)
docs/                  guía del piloto, calendario, contrato, métricas, eventos, modelos, copias, costes, benchmark y registro
```

Decisiones, órdenes comprobadas y siguiente hito: [`docs/REGISTRO.md`](docs/REGISTRO.md). Cómo se define cada cifra:
[`docs/METRICAS.md`](docs/METRICAS.md). Importar y exportar eventos: [`docs/ESQUEMA_EVENTOS.md`](docs/ESQUEMA_EVENTOS.md).
Cuánto cuesta cada partido y propuesta de piloto: [`docs/COSTES_Y_PILOTO.md`](docs/COSTES_Y_PILOTO.md).
