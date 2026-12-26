# Modelos, detección y seguimiento

Qué usa Entre Líneas para encontrar jugadores y balón, de dónde sale, qué se ha medido y qué no. El código está en
`backend/entrelineas/vision/`.

> **Todo lo medido aquí es sobre vídeo sintético**: figuras dibujadas sobre un campo, con verdad conocida. Sirve para comprobar
> fórmulas y flujo y para comparar configuraciones entre sí. **No dice qué tal irá con tu vídeo de grada**: eso está sin medir.
> Por eso todo lo automático entra como propuesta y pasa por la bandeja de revisión.

## Perfiles

| Perfil | Detector | Fotogramas/s | Ancho máximo | Descarga | Cálculo por minuto de vídeo |
|---|---|---|---|---|---|
| Básico (sin modelo) | Color sobre el césped | 10 | 1280 | nada | 0,6 min |
| Rápido | YOLOX-tiny por mosaicos | 8 | 1280 | 20 MB | 2,0 min |
| Detallado | YOLOX-s por mosaicos | 10 | 1920 | 36 MB | 6,0 min |

El coste es la media medida en una CPU de 4 núcleos con vídeo de 1280 × 720. El Detallado trabaja hasta 1920 de ancho: con un
original más grande hace más mosaicos y tarda más. En cuanto analices algo, la aplicación enseña el coste medido en tu equipo.
Pico de memoria de todo el banco de pruebas: 372 MB.

Se puede analizar solo un rato, cancelar y seguir después: cada trozo de unos 20 s queda guardado.

## Modelos

Los pesos **no van en el repositorio y no se bajan solos**. Dentro de `backend`:

```sh
uv run entrelineas modelos estado
uv run entrelineas modelos descargar
```

La descarga comprueba tamaño y sha256 antes de dar el archivo por bueno, y el sha256 se vuelve a comprobar cada vez que se carga.

| Modelo | Versión | Licencia | Bytes | sha256 |
|---|---|---|---|---|
| YOLOX-tiny | 0.1.1rc0 | Apache-2.0 | 20 219 662 | `427cc366d34e27ff7a03e2899b5e3671425c262ea2291f88bb942bc1cc70b0f7` |
| YOLOX-s | 0.1.1rc0 | Apache-2.0 | 35 858 002 | `c5c2d13e59ae883e6af3b45daea64af4833a4951c92d116ec270d9ddbe998063` |

Fuente: [Megvii-BaseDetection/YOLOX](https://github.com/Megvii-BaseDetection/YOLOX), publicación
[0.1.1rc0](https://github.com/Megvii-BaseDetection/YOLOX/releases/tag/0.1.1rc0). Están entrenados con COCO, que son fotos
generales: conocen «persona» y «balón», no equipos, dorsales ni árbitros.

**Sin conexión**: baja a mano `yolox_tiny.onnx` y `yolox_s.onnx` de esa página y déjalos, con ese nombre, en la carpeta `modelos` de
tus datos (`~/EntreLineas/modelos`, o la que indique `ENTRELINEAS_DATOS`). `uv run entrelineas modelos descargar` comprobará que son
los correctos.

### Descartados

* **Ultralytics YOLO (v5, v8, v11…)**: licencia AGPL-3.0 o de pago. La AGPL obligaría a publicar con esa misma
  licencia la aplicación que se reparta con ellos.
* **Pesos sueltos «de fútbol»** que circulan por repositorios: suelen heredar la licencia de los anteriores o no decir con qué vídeos
  se entrenaron. No se han revisado uno a uno. Si se añade alguno, tiene que traer licencia, origen y sha256 en `vision/models.py`.
* **Reconocimiento facial**: no se usa ni se va a usar. La identidad es por partido y la confirma una persona.

### Equipo

`uv run entrelineas modelos estado` dice qué proveedores de cálculo **arrancan de verdad** en tu ordenador (se prueba cada uno con un
modelo mínimo). Medido: solo CPU, en Linux. **CoreML (Mac) y CUDA (NVIDIA) están previstos pero sin probar**: si arrancan se usan los
primeros.

## Bibliotecas y licencias

Para usar la aplicación en tu ordenador, ninguna de estas licencias pide nada. Importan si algún día la **repartes** a otras personas.

Comprobado en lo instalado, no de memoria: los metadatos de cada paquete de Python y el campo `license` de cada `package.json` de
`node_modules`. Los metadatos de scipy solo traen el aviso de derechos: se ha abierto su archivo de licencia.

| Biblioteca | Versión | Licencia | Para qué |
|---|---|---|---|
| FastAPI | 0.168.5 | MIT | API |
| Uvicorn | 0.58.0 | BSD-3-Clause | Servidor |
| Pydantic | 2.14.4 | MIT | Comprobar lo que entra |
| PyAV | 19.1.0 | BSD-3-Clause (lleva FFmpeg dentro: ver abajo) | Leer vídeo fotograma a fotograma |
| NumPy | 2.5.5 | BSD-3-Clause; partes 0BSD, MIT, Zlib y CC0-1.0 | Cálculo |
| SciPy | 1.18.1 | BSD-3-Clause | Unir pistas, ajustar la calibración y suavizar trayectorias |
| OpenCV (`opencv-python-headless`) | 5.1.0.95 | Apache-2.0 (lleva FFmpeg dentro, LGPL) | Imagen y movimiento de cámara |
| ONNX Runtime | 1.32.0 | MIT | Ejecutar el detector |
| Pillow | 13.0.0 | MIT-CMU | Rótulos e imágenes |
| React y React DOM | 19.3.1 | MIT | Interfaz |
| React Router | 8.5.5 | MIT | Páginas |
| TanStack Query | 5.108.10 | MIT | Datos en pantalla |
| Zustand | 5.1.1 | MIT | Estado de la interfaz |
| Lucide | 1.96.0 | ISC | Iconos |
| Barlow y Barlow Semi Condensed | 6.0.0 | OFL-1.1 | Letra |

Las dependencias de estas son MIT, BSD, Apache-2.0 o PSF-2.0. NumPy y SciPy incluyen además OpenBLAS y LAPACK (BSD), y la biblioteca de ejecución de GCC
(GPL-3.0 con la excepción que permite usarla en cualquier programa); SciPy, también libquadmath (LGPL-2.1). Las herramientas de desarrollo
(pytest, Ruff, Vite, Vitest, TypeScript, Oxlint…) no forman parte de la aplicación.

### FFmpeg, x264 y x265

La aplicación escribe sus vídeos en H.264 con **libx264**, por dos caminos: el programa `ffmpeg` que tengas instalado y el FFmpeg que
trae PyAV. El paquete de PyAV incluye los archivos de **libx264 y libx265, que son GPL-2.0 o posterior**, aunque PyAV sea BSD y su FFmpeg se
declare LGPL-3.0. Muchos `ffmpeg` de sistema también están compilados como GPL: `ffmpeg -L` lo dice.

- **Uso personal**: sin consecuencias. La GPL no limita el uso ni lo que haces con los vídeos que salen.
- **Repartir la aplicación** con esos archivos dentro (un instalador, por ejemplo): habría que cumplir la GPL en el conjunto, código
  incluido, o quitarlos. Alternativas: pedir que cada persona instale su FFmpeg, o usar uno compilado sin x264 ni x265 con otro codificador.
  Repartir solo el código, como ahora, no incluye ninguno de los dos.
- H.264 y H.265 tienen además patentes en algunos países, que son un asunto distinto de la licencia del código.

Esto es una lectura de las licencias, no un consejo legal: antes de repartirla, que lo mire alguien que se dedique a ello.

## Detector Básico

Aprende el color del césped de cada fotograma, busca lo que destaca con proporción de persona, y aprende a qué altura en píxeles se ve
un jugador en cada fila para descartar líneas, sombras y rótulos. El balón es una mancha clara, redonda, del tamaño que toca y con
césped alrededor.

Límites conocidos:

* Decide con un solo fotograma, por color. El movimiento se usa después, al unir pistas y al elegir el balón.
* Camisetas verdes, campos de tierra o muy gastados, sombras duras de la grada, vallas y gente dentro del campo.
* Los grupos apretados se parten a ojo por anchura y altura.
* Un balón pegado a una bota blanca, sobre una línea o en el aire contra la grada no se ve.

## Balón

Se busca y se sigue aparte de las personas, con sus propios umbrales. Solo se aceptan recorridos que se mueven como un balón; donde
ninguno convence **no hay pista, y no se rellena**. El seguimiento no dice quién lo tiene.

## Seguimiento

Dos configuraciones, las dos con Kalman (con el tiempo real entre fotogramas) y asignación húngara:

* `sort`: una etapa, solo solape de cajas.
* `dos_etapas`: primero las detecciones seguras y después las dudosas (como ByteTrack), descontando el movimiento de la cámara y
  con el color de la camiseta como pista.

Con las mismas detecciones para las dos. Todos los parámetros se eligieron con los escenarios de ajuste. Los de evaluación se han visto en
cada pasada, pero no se ha cambiado nada por ellos:

| Detector | Reparto | Escenarios | Seguimiento | IDF1 | Tiempo bien seguido | Saltos a otro/min | Cortes de pista/min |
|---|---|---|---|---|---|---|---|
| basico | ajuste | 9 | sort | 0,49 | 0,84 | 40 | 170 |
| basico | ajuste | 9 | dos_etapas | 0,70 | 0,93 | 26 | 61 |
| basico | evaluacion | 2 | sort | 0,59 | 0,88 | 47 | 179 |
| basico | evaluacion | 2 | dos_etapas | 0,81 | 0,95 | 27 | 60 |
| rapido | ajuste | 2 | sort | 0,73 | 0,85 | 42 | 145 |
| rapido | ajuste | 2 | dos_etapas | 0,89 | 0,94 | 15 | 38 |
| rapido | evaluacion | 1 | sort | 0,80 | 0,75 | 23 | 61 |
| rapido | evaluacion | 1 | dos_etapas | 0,97 | 0,98 | 61 | 46 |
| detallado | ajuste | 2 | sort | 0,72 | 0,90 | 30 | 144 |
| detallado | ajuste | 2 | dos_etapas | 0,89 | 0,95 | 11 | 49 |
| detallado | evaluacion | 1 | sort | 0,80 | 0,92 | 53 | 91 |
| detallado | evaluacion | 1 | dos_etapas | 0,98 | 0,99 | 0 | 8 |

**Por defecto: `dos_etapas`**. Gana en IDF1 y en tiempo bien seguido en todas las filas, y corta menos las pistas. Hay una excepción que
no conviene esconder: con el perfil Rápido, en el tramo de evaluación, salta más de una persona a otra que `sort`. Son 8 s de vídeo
(cada salto cuenta 7,5 por minuto), muy poco para sacar conclusiones, pero está sin explicar. Con el Básico la ventaja viene
del color, de descontar la cámara y de ensanchar las cajas al compararlas, no de la segunda etapa: ese detector no da detecciones
dudosas. `entrelineas bench --caso seguimiento` las vuelve a comparar; el
archivo de resultados dice cuál gana en `mejor_en_ajuste`.

* *IDF1*: de 0 a 1, cuánto coincide la identidad de principio a fin.
* *Tiempo bien seguido*: parte del tiempo visible en que cada persona lleva encima la caja de alguna pista, sea la misma o no.
* *Saltos a otro*: veces por minuto, sumando a todos los que se ven (entre 10 y 20), en que una pista pasa de una persona a otra.
  Son los errores que ensucian los datos y que hay que cortar a mano: con el Básico, más o menos uno o dos por persona y minuto.
* *Cortes de pista*: veces por minuto en que alguien visible pierde su pista y empieza otra. Se arreglan uniendo pistas.

### Huecos

Un hueco se rellena, marcado como interpolado, solo dentro de la misma pista y hasta **0,6 s**. Si dura más, la pista se cierra con su
motivo (tapado, salida, corte o perdida) y la siguiente es otra pista. Los extremos se llevan al mismo encuadre antes de unirlos. Se
eligió borrando trozos de trayectorias verdaderas y comparando lo rellenado (escenario `paneo`; en cámara fija y móvil en mano sale
parecido):

| Hueco | Casos | Cajas con IoU ≥ 0,5 | IoU del peor 5 % |
|---|---|---|---|
| 0,2 s | 1028 | 100,0 % | 0,95 |
| 0,4 s | 2982 | 100,0 % | 0,83 |
| 0,6 s | 4870 | 99,8 % | 0,67 |
| 0,8 s | 6587 | 95,1 % | 0,50 |
| 1,0 s | 8172 | 76,8 % | 0,33 |
| 1,5 s | 11956 | 49,2 % | 0,00 |

Con 0,6 s casi todas las cajas rellenadas siguen encima del jugador; desde 0,8 s empieza a fallar y con 1 s falla una de cada cuatro.
Sin descontar la cámara, a 0,6 s fallaba hasta un 12 %. Para el balón el límite es 0,4 s.

### Equipos

Color de la camiseta, agrupado. Los dos grupos más presentes son los equipos; si se parecen demasiado no se asigna ninguno. Qué grupo
es cada equipo sale del color declarado en el partido; si no hay, se queda pendiente hasta que lo digas en una pista. `team_conf`
es 1 cuando lo ha dicho una persona. En sintético el equipo asignado acierta el 99,9 % del tiempo o más, porque las camisetas son colores lisos: en
vídeo real hay que esperar menos. El árbitro es un solo grupo; los porteros que salen poco se quedan como «persona».

## Planos y movimiento de cámara

Los cortes se buscan comparando histogramas y lo que queda después de descontar el movimiento de cámara, y se confirman fotograma a
fotograma. En los vídeos sintéticos con insertos se encuentran todos en su fotograma, y ninguno de más en los demás. **Los fundidos no
se detectan.** Primeros planos, ratos sin campo y posibles repeticiones se proponen como tramos y no descuentan nada hasta que los
aceptas; las repeticiones llevan confianza baja, porque no se distinguen de otra cámara.

El movimiento de cámara es una homografía entre fotogramas seguidos, con los jugadores tapados, y una calidad por paso. Donde la calidad
cae, se corta: no se arrastra una calibración a través de un barrido borroso.

## Resultados por escenario

Personas con IoU ≥ 0,5 y al menos un 40 % del cuerpo a la vista. Tramos de 20 s (Básico; `cortes`, 40 s) y 8 s (YOLOX). `dos_etapas`.
En `cortes` el IDF1 es bajo por fuerza: cada corte cierra todas las pistas.

### Básico (sin modelo)

| Escenario | Precisión personas | Sensib. jugador | Sensib. árbitro | Error del pie (alturas) | IDF1 | Tiempo bien seguido | Saltos a otro/min | Cortes de pista/min | Precisión balón | Sensib. balón | s por min de vídeo |
|---|---|---|---|---|---|---|---|---|---|---|---|
| fijo | 0,97 | 0,93 | 0,96 | 0,055 | 0,81 | 0,94 | 33 | 72 | 0,92 | 0,48 | 40 |
| paneo | 0,94 | 0,90 | 0,96 | 0,045 | 0,67 | 0,92 | 30 | 57 | 0,93 | 0,74 | 43 |
| movil | 0,93 | 0,94 | 0,89 | 0,052 | 0,82 | 0,95 | 21 | 54 | 0,83 | 0,46 | 40 |
| lejano | 0,95 | 0,94 | 0,90 | 0,063 | 0,89 | 0,95 | 9 | 18 | 0,71 | 0,48 | 26 |
| cortes | 0,93 | 0,93 | 0,92 | 0,046 | 0,34 | 0,94 | 10 | 69 | 0,89 | 0,58 | 32 |
| colores | 0,94 | 0,92 | 0,97 | 0,045 | 0,74 | 0,93 | 45 | 60 | 0,92 | 0,83 | 40 |
| noche | 0,95 | 0,91 | 0,33 | 0,035 | 0,79 | 0,89 | 27 | 51 | 0,73 | 0,57 | 47 |
| sin_balon | 0,96 | 0,92 | 0,87 | 0,043 | 0,66 | 0,94 | 27 | 84 | — | — | 41 |
| reservado (evaluación) | 0,94 | 0,92 | 0,90 | 0,048 | 0,77 | 0,94 | 24 | 66 | 0,78 | 0,38 | 40 |
| reservado_fijo (evaluación) | 0,96 | 0,95 | 0,94 | 0,054 | 0,85 | 0,96 | 30 | 54 | 0,82 | 0,47 | 37 |
| f7 | 0,92 | 0,87 | 0,88 | 0,043 | 0,63 | 0,88 | 30 | 84 | 0,79 | 0,34 | 39 |

En `noche` el árbitro, de negro, se pierde a menudo. En `sin_balon` no hay balón visible: lo correcto es no dar ninguno.

### YOLOX (solo como dato)

Son redes entrenadas con fotos mirando dibujos: estas cifras **no miden su calidad real**, ni para bien ni para mal.

Rápido:

| Escenario | Precisión personas | Sensib. jugador | Sensib. árbitro | Error del pie (alturas) | IDF1 | Tiempo bien seguido | Saltos a otro/min | Cortes de pista/min | Precisión balón | Sensib. balón | s por min de vídeo |
|---|---|---|---|---|---|---|---|---|---|---|---|
| paneo | 0,99 | 0,98 | 0,94 | 0,057 | 0,90 | 0,98 | 15 | 38 | 0,98 | 0,92 | 119 |
| lejano | 0,95 | 0,91 | 0,86 | 0,081 | 0,88 | 0,91 | 15 | 38 | 0,00 | 0,00 | 116 |
| reservado (evaluación) | 0,98 | 0,97 | 0,94 | 0,061 | 0,97 | 0,98 | 61 | 46 | 1,00 | 0,95 | 122 |

Detallado:

| Escenario | Precisión personas | Sensib. jugador | Sensib. árbitro | Error del pie (alturas) | IDF1 | Tiempo bien seguido | Saltos a otro/min | Cortes de pista/min | Precisión balón | Sensib. balón | s por min de vídeo |
|---|---|---|---|---|---|---|---|---|---|---|---|
| paneo | 0,99 | 0,98 | 0,96 | 0,056 | 0,92 | 0,99 | 8 | 38 | 0,96 | 0,96 | 358 |
| lejano | 0,95 | 0,89 | 0,88 | 0,079 | 0,85 | 0,90 | 15 | 61 | — | 0,00 | 354 |
| reservado (evaluación) | 0,99 | 0,98 | 0,96 | 0,057 | 0,98 | 0,99 | 0 | 8 | 1,00 | 0,65 | 369 |

## Repetir las medidas

```sh
uv run entrelineas bench --caso seguimiento            # todo, unos 10 minutos en 4 núcleos
uv run entrelineas bench --caso seguimiento --rapido   # comprobación corta
uv run pytest -m modelo                                # las pruebas que necesitan los pesos descargados
```
