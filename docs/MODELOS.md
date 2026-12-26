# Modelos, detección y seguimiento

Qué usa Entre Líneas para encontrar jugadores y balón, de dónde sale, qué se ha medido y qué no. El código está en
`backend/entrelineas/vision/`.

> **Hay dos clases de medidas.** Las de vídeo sintético, figuras dibujadas con verdad conocida, sirven para comprobar fórmulas y comparar
> configuraciones. Las de [vídeo real de grada](#vídeo-real-de-grada) son las que dicen qué esperar, y son pocas: cuatro partidos del mismo club,
> grabados con mejor cámara que un móvil. **Con tu vídeo no se ha medido.** Por eso todo lo automático entra como propuesta y pasa por la bandeja de revisión.

## Perfiles

| Perfil | Detector | Fotogramas/s | Ancho máximo | Descarga | Cálculo por minuto de vídeo |
|---|---|---|---|---|---|
| Básico (sin modelo) | Color sobre el césped | 10 | 1280 | nada | 0,4 min |
| **Rápido** (recomendado) | YOLOX-tiny por mosaicos | 8 | 1920 | 20 MB | 1,8 min |
| Detallado | YOLOX-s por mosaicos | 10 | 1920 | 36 MB | 4,5 min |

El coste se midió en una CPU de 4 núcleos con un partido real a 1920 × 1080. Un partido entero de 90 minutos con el Rápido son unas dos horas y
tres cuartos. En cuanto analices algo, la aplicación enseña el coste medido en tu equipo.

Se puede analizar solo un rato, cancelar y seguir después: cada trozo de unos 20 s queda guardado.

## Modelos

Los pesos **no van en el repositorio y no se bajan solos**: se bajan con el botón de **Ajustes › Modelos y equipo**, con `make modelos` o,
dentro de `backend`, con:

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

Se busca y se sigue aparte de las personas, con sus propios umbrales:

1. Las detecciones se unen en cadenas, y cada cadena se parte donde da un tirón: un golpeo, o un salto a otra mancha.
2. De todos los trozos se elige la sucesión sin solapes que más suma: detecciones seguras, que se mueven, y donde el balón pudo ir de un
   trozo al siguiente.
3. Lo que nunca se mueve respecto al campo (un balón de repuesto, una marca, una hoja) no es el balón, por bien que se vea.

Donde ninguna sucesión convence **no hay pista, y no se rellena**. El seguimiento no dice quién lo tiene.

## Seguimiento

Dos configuraciones, las dos con Kalman (con el tiempo real entre fotogramas) y asignación húngara:

* `sort`: una etapa, solo solape de cajas.
* `dos_etapas`: primero las detecciones seguras y después las dudosas (como ByteTrack), descontando el movimiento de la cámara y
  con el color de la camiseta como pista.

Con las mismas detecciones para las dos. Todos los parámetros se eligieron con los escenarios de ajuste. Los de evaluación se han visto en
cada pasada, pero no se ha cambiado nada por ellos:

| Detector | Reparto | Escenarios | Seguimiento | IDF1 | Tiempo bien seguido | Saltos a otro/min | Cortes de pista/min |
|---|---|---|---|---|---|---|---|
| basico | ajuste | 9 | sort | 0,50 | 0,84 | 40 | 170 |
| basico | ajuste | 9 | dos_etapas | 0,70 | 0,93 | 18 | 71 |
| basico | evaluacion | 2 | sort | 0,59 | 0,88 | 47 | 179 |
| basico | evaluacion | 2 | dos_etapas | 0,80 | 0,95 | 12 | 72 |
| rapido | ajuste | 2 | sort | 0,73 | 0,85 | 42 | 145 |
| rapido | ajuste | 2 | dos_etapas | 0,90 | 0,95 | 15 | 42 |
| rapido | evaluacion | 1 | sort | 0,80 | 0,75 | 23 | 61 |
| rapido | evaluacion | 1 | dos_etapas | 0,97 | 0,98 | 0 | 23 |
| detallado | ajuste | 2 | sort | 0,72 | 0,90 | 30 | 144 |
| detallado | ajuste | 2 | dos_etapas | 0,89 | 0,95 | 8 | 49 |
| detallado | evaluacion | 1 | sort | 0,80 | 0,92 | 53 | 91 |
| detallado | evaluacion | 1 | dos_etapas | 0,98 | 0,99 | 0 | 15 |

**Por defecto: `dos_etapas`**. Gana en las cuatro medidas en todas las filas. Con el Básico la ventaja viene del color, de descontar la
cámara y de ensanchar las cajas al compararlas, no de la segunda etapa: ese detector no da detecciones dudosas. Los tramos de YOLOX son
de 8 s, muy poco para comparar Rápido y Detallado entre sí. `entrelineas bench --caso seguimiento` lo mide otra vez.

**Una pista no pasa a alguien con otra camiseta** (`color_gate`), por cerca que esté. Sin eso, en los cruces tus metros acaban en la cuenta
de un rival. `sin_barrera` es lo mismo sin ese límite, para ver qué aporta. Con el Básico:

| | Ajuste, sin | Ajuste, con | Evaluación, sin | Evaluación, con |
|---|---|---|---|---|
| Saltos a un rival o al árbitro, por minuto | 16 | 10 | 18 | 8 |
| Muestras de una pista sobre otra persona | 2,9 % | 1,5 % | 1,7 % | 0,4 % |
| IDF1 | 0,70 | 0,70 | 0,81 | 0,80 |
| Cortes de pista por minuto | 61 | 71 | 60 | 72 |

El precio son más trozos que unir. Se prefiere porque unir dos trozos es un clic, y un dato que es de otro no se nota.

* *IDF1*: de 0 a 1, cuánto coincide la identidad de principio a fin.
* *Tiempo bien seguido*: parte del tiempo visible en que cada persona lleva encima la caja de alguna pista, sea la misma o no.
* *Saltos a otro*: veces por minuto, sumando a todos los que se ven (entre 10 y 20), en que una pista pasa de una persona a otra.
  Son los errores que ensucian los datos y que hay que cortar a mano: con el Básico, alrededor de uno por persona y minuto.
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
Sin descontar la cámara, a 0,6 s fallaba hasta un 12 %. Para el balón el límite es el mismo, 0,6 s.

### Equipos

Color de la camiseta, agrupado. Los dos grupos más presentes son los equipos; si se parecen demasiado no se asigna ninguno. Tres reglas
salieron de mirar partidos reales:

- Una camiseta amarilla o verde lima tiene el tono del césped: solo se descarta como césped si además se parece al que hay justo al lado.
- Quien no se mueve del sitio, descontada la cámara, casi no cuenta. Si no, un banquillo lleno abulta más que un equipo y le quita el sitio.
- La misma camiseta al sol, a contraluz y lejos da varios grupos. Se juntan si son del mismo tono y hay más de una persona a la vez.

Qué grupo
es cada equipo sale del color declarado en el partido; si no hay, se queda pendiente hasta que lo digas en una pista. `team_conf`
es 1 cuando lo ha dicho una persona. En sintético el equipo asignado acierta el 99,9 % del tiempo o más, porque las camisetas son colores lisos: en
vídeo real es menos (ver [Vídeo real de grada](#vídeo-real-de-grada)). El árbitro es un solo grupo; los porteros que salen poco se quedan como «persona».

## Planos y movimiento de cámara

Los cortes se buscan comparando histogramas y lo que queda después de descontar el movimiento de cámara, y se confirman fotograma a
fotograma. En los vídeos sintéticos con insertos se encuentran todos en su fotograma, y ninguno de más en los demás. **Los fundidos no
se detectan.** Primeros planos, ratos sin campo y posibles repeticiones se proponen como tramos y no descuentan nada hasta que los
aceptas; las repeticiones llevan confianza baja, porque no se distinguen de otra cámara.

El movimiento de cámara es una homografía entre fotogramas seguidos, con los jugadores tapados, y una calidad por paso. Donde la calidad
cae, se corta: no se arrastra una calibración a través de un barrido borroso.

## Resultados por escenario

Lo que sigue hasta «Propuestas de jugadas» es vídeo sintético. Están en [`BENCHMARK.md`](BENCHMARK.md), que se genera solo. Cuenta como encontrada una persona con IoU ≥ 0,5 y al menos un 40 % del cuerpo a la
vista. Para leerlos:

- En `cortes` el IDF1 es bajo por fuerza: cada corte cierra todas las pistas.
- En `noche` el árbitro, de negro, se pierde a menudo. En `sin_balon` no hay balón visible: lo correcto es no dar ninguno.
- YOLOX son redes entrenadas con fotos mirando dibujos: sus cifras no miden su calidad real, ni para bien ni para mal.

## Propuestas de jugadas

Recepciones, pases, pérdidas y recuperaciones, comparadas con las verdaderas a menos de 1 s. Suma de los escenarios:

| Entrada | Reparto | Aciertos / propuestas / jugadas reales | Precisión | Encontradas | F1 |
|---|---|---|---|---|---|
| Pistas perfectas | ajuste | 123 / 137 / 129 | 0,90 | 0,95 | 0,92 |
| Pistas perfectas | evaluación | 59 / 59 / 60 | 1,00 | 0,98 | 0,99 |
| Detector Básico | ajuste | 42 / 44 / 129 | 0,95 | 0,33 | 0,49 |
| Detector Básico | evaluación | 26 / 39 / 60 | 0,67 | 0,43 | 0,53 |
| Detector Rápido | ajuste | 31 / 39 / 129 | 0,79 | 0,24 | 0,37 |
| Detector Rápido | evaluación | 20 / 24 / 60 | 0,83 | 0,33 | 0,48 |

Se lee así: el razonamiento acierta si ve el balón, y **lo que limita es verlo**. Con un detector real se propone entre una cuarta parte y algo
menos de la mitad de las jugadas. Es una ayuda para no empezar de cero, no un sustituto de etiquetar. Que el Rápido encuentre menos que el Básico
no dice nada de un vídeo real: aquí busca un balón dibujado.

El balón se pierde sobre todo pegado a la bota. Por eso una jugada se propone aunque no se vea hasta 2 s (criterio «Hueco máximo del balón» en
Ajustes), con menos confianza y diciendo cuánto no se vio. La posesión de ese rato queda sin saber.

## Repetir las medidas

```sh
uv run entrelineas bench --caso seguimiento            # todo, unos 10 minutos en 4 núcleos
uv run entrelineas bench --caso seguimiento --rapido   # comprobación corta
uv run pytest -m modelo                                # las pruebas que necesitan los pesos descargados
```
