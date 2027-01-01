# Modelos, detección y seguimiento

Qué usa Entre Líneas para encontrar jugadores y balón, de dónde sale, qué se ha medido y qué no. El código está en
`backend/entrelineas/vision/`.

> **Hay dos clases de medidas.** Las de vídeo sintético, figuras dibujadas con verdad conocida, sirven para comprobar fórmulas y comparar
> configuraciones. Las de [vídeo real de grada](#vídeo-real-de-grada) son las que dicen qué esperar, y son pocas: cuatro partidos del mismo
> club. **Con tu vídeo no se ha medido.** Por eso todo lo automático entra como propuesta y pasa por la bandeja de revisión.

## Perfiles

| Perfil | Detector | Fotogramas/s | Ancho máximo | Descarga | Cálculo por minuto de vídeo |
|---|---|---|---|---|---|
| Básico (sin modelo) | Color sobre el césped | 10 | 1280 | nada | 0,4–0,8 min |
| **Rápido** (recomendado) | YOLOX-tiny por mosaicos | 8 | 1920 | 20 MB | 1,8–4,2 min |
| Detallado | YOLOX-s por mosaicos | 10 | 1920 | 36 MB | 4,5–8,6 min |

El coste se midió en dos tandas con partidos reales a 1920 × 1080, en CPU de 4 núcleos: en la segunda, tras reiniciarse la máquina, tardó casi el doble sin que se sepa
por qué. Un partido entero de 90 minutos con el Rápido son **entre tres y seis horas**: empieza por los minutos que te interesen. En cuanto analices algo, la aplicación enseña el coste medido en tu equipo.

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
modelo mínimo). Medido: solo CPU, en Linux. **CoreML (Mac) y CUDA (NVIDIA) están sin probar en un equipo real.** Por eso, al cargar
el modelo, la aplicación le da la misma imagen a la aceleradora y a la CPU, y solo usa la aceleradora si el resultado es el mismo y no tarda más. Cada análisis guarda con cuál se
hizo.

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
| basico | ajuste | 9 | sort | 0,49 | 0,84 | 40 | 173 |
| basico | ajuste | 9 | dos_etapas | 0,70 | 0,93 | 18 | 70 |
| basico | evaluacion | 2 | sort | 0,57 | 0,88 | 47 | 187 |
| basico | evaluacion | 2 | dos_etapas | 0,79 | 0,95 | 11 | 71 |
| rapido | ajuste | 2 | sort | 0,73 | 0,85 | 42 | 145 |
| rapido | ajuste | 2 | dos_etapas | 0,90 | 0,95 | 19 | 34 |
| rapido | evaluacion | 1 | sort | 0,80 | 0,75 | 23 | 61 |
| rapido | evaluacion | 1 | dos_etapas | 0,96 | 0,98 | 0 | 23 |
| detallado | ajuste | 2 | sort | 0,72 | 0,90 | 30 | 144 |
| detallado | ajuste | 2 | dos_etapas | 0,90 | 0,95 | 4 | 42 |
| detallado | evaluacion | 1 | sort | 0,80 | 0,92 | 53 | 91 |
| detallado | evaluacion | 1 | dos_etapas | 0,98 | 0,99 | 0 | 15 |

**Por defecto: `dos_etapas`**. Gana en las cuatro medidas en todas las filas. Con el Básico la ventaja viene del color, de descontar la
cámara y de ensanchar las cajas al compararlas, no de la segunda etapa: ese detector no da detecciones dudosas. Los tramos de YOLOX son
de 8 s, muy poco para comparar Rápido y Detallado entre sí. `entrelineas bench --caso seguimiento` lo mide otra vez.

**Una pista no pasa a alguien con otra camiseta** (`color_gate`), por cerca que esté. Sin eso, en los cruces tus metros acaban en la cuenta
de un rival. `sin_barrera` es lo mismo sin ese límite, para ver qué aporta. Con el Básico:

| | Ajuste, sin | Ajuste, con | Evaluación, sin | Evaluación, con |
|---|---|---|---|---|
| Saltos a un rival o al árbitro, por minuto | 16 | 11 | 17 | 4 |
| Muestras de una pista sobre otra persona | 2,7 % | 1,1 % | 1,5 % | 0,5 % |
| IDF1 | 0,71 | 0,70 | 0,81 | 0,79 |
| Cortes de pista por minuto | 59 | 70 | 60 | 71 |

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

Color de la camiseta, agrupado. **Los colores que pones en el partido deciden**: los equipos son los dos grupos que encajan con ellos. Sin colores, o si
no hay un grupo para cada uno, son los dos con más gente a la vez, y si se parecen demasiado no se asigna ninguno. Un color declarado encaja si
conserva el tono, aunque se vea más apagado; un blanco, gris o negro, si la claridad se parece. Tres reglas más salieron de mirar partidos reales:

- Una camiseta amarilla o verde lima tiene el tono del césped: solo se descarta como césped si además se parece al que hay justo al lado.
- Quien no se mueve del sitio, descontada la cámara, casi no cuenta. Si no, un banquillo lleno abulta más que un equipo y le quita el sitio.
- La misma camiseta al sol, a contraluz y lejos da varios grupos. Se juntan si son del mismo tono y hay más de una persona a la vez.

Si no hay colores declarados, qué grupo es cada equipo se queda pendiente hasta que lo digas en una pista. `team_conf` es 1 cuando lo ha dicho
una persona. En sintético el equipo asignado acierta el 99,9 % del tiempo o más, porque las camisetas son colores lisos: en vídeo real es menos (ver [Vídeo real de grada](#vídeo-real-de-grada)). El árbitro es un solo grupo; los porteros que salen poco se quedan como «persona».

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

Recepciones, pases, pérdidas y recuperaciones, comparadas con las verdaderas a menos de 1 s. Suma de los escenarios **sintéticos**:

| Entrada | Reparto | Aciertos / propuestas / jugadas reales | Precisión | Encontradas | F1 |
|---|---|---|---|---|---|
| Pistas perfectas | ajuste | 123 / 139 / 129 | 0,88 | 0,95 | 0,92 |
| Pistas perfectas | evaluación | 59 / 59 / 60 | 1,00 | 0,98 | 0,99 |
| Detector Básico | ajuste | 56 / 64 / 129 | 0,88 | 0,43 | 0,58 |
| Detector Básico | evaluación | 23 / 33 / 60 | 0,70 | 0,38 | 0,49 |
| Detector Rápido | ajuste | 41 / 45 / 129 | 0,91 | 0,32 | 0,47 |
| Detector Rápido | evaluación | 21 / 24 / 60 | 0,88 | 0,35 | 0,50 |

Se lee así: el razonamiento acierta si ve el balón, y **lo que limita es verlo**. Con un detector y vídeo sintético se propone entre el 32 y el 43 % de las
jugadas; en vídeo real, bastante menos (ver abajo). Es una ayuda para no empezar de cero, no un sustituto de etiquetar. Que el Rápido encuentre menos que el Básico
no dice nada de un vídeo real: aquí busca un balón dibujado.

El balón se pierde sobre todo pegado a la bota. Por eso una jugada se propone aunque no se vea hasta 2 s (criterio «Hueco máximo del balón» en
Ajustes), con menos confianza y diciendo cuánto no se vio. La posesión de ese rato queda sin saber.

## Vídeo real de grada

Cuatro partidos reales del club esloveno NK Nafta 1903, publicados por «NK Nafta 1903» en Wikimedia Commons con licencia
[CC BY 3.0](https://creativecommons.org/licenses/by/3.0/). La cámara sigue el juego; no consta cuál es. Se usó la versión de 1920 × 1080.

| Partido | Archivo | Cámara |
|---|---|---|
| [NK Bravo – Nafta](https://commons.wikimedia.org/wiki/File:NK_Bravo_-_NK_Nafta_1903_2-1_-_1._polčas.webm) | `bravo.webm` | Grada baja, a ras de banda |
| [Nafta – NK Ljutomer](https://commons.wikimedia.org/wiki/File:NK_Nafta_1903_-_NK_Ljutomer_6-1_-_1._polčas.webm) | `ljutomer.webm` | A ras de suelo, en una esquina y con valla delante |
| [Nafta – Blau-Weiß Linz](https://commons.wikimedia.org/wiki/File:NK_Nafta_1903_-_Blau-Weiß_Linz_3-1_-_1._polčas.webm) | `linz.webm` | Grada alta, campo casi entero |
| [Radomlje – Nafta](https://commons.wikimedia.org/wiki/File:Radomlje_-_Nafta_1903_0-0_%281._polčas%29.webm) | `radomlje.webm` | Grada media, hierba artificial |

**Quién lo anotó.** Un modelo de visión, mirando los fotogramas. **Ninguna persona lo ha revisado.** Las jugadas salen de dos pasadas independientes, hechas sin ver lo que
proponía el programa. Las cajas de jugadores parten de candidatos de YOLOX-s, así que favorecen algo a los perfiles que usan YOLOX.

### Qué se ve

20 fotogramas por partido. Cuentan los jugadores, porteros y árbitro; «otras cajas» son sobre todo banquillo y público.

| Partido | Jugadores, Básico | Jugadores, Rápido | Jugadores, Detallado | Otras cajas por fotograma, Rápido | Balón: Básico / Rápido / Detallado |
|---|---|---|---|---|---|
| NK Bravo – Nafta | 206 de 345 (60 %) | 338 de 345 (98 %) | 340 de 345 (99 %) | 2,8 | 8 / 13 / 12 de 19 |
| Nafta – NK Ljutomer | 29 de 322 (9 %) | 307 de 322 (95 %) | 308 de 322 (96 %) | 3,4 | 2 / 8 / 8 de 20 |
| Nafta – Blau-Weiß Linz | 222 de 315 (70 %) | 307 de 315 (98 %) | 310 de 315 (98 %) | 11,8 | 5 / 9 / 9 de 19 |
| Radomlje – Nafta | 6 de 277 (2 %) | 251 de 277 (91 %) | 256 de 277 (92 %) | 6,3 | 1 / 4 / 5 de 17 |
| **Total** | 463 de 1259 (37 %) | 1203 de 1259 (96 %) | 1214 de 1259 (96 %) | | 16 / 34 / 34 de 75 |

El Básico depende del campo: en Radomlje, con hierba artificial y nieve, y en Ljutomer, a ras de suelo, casi no sirve. El Rápido ve a casi todos, y el Detallado solo un poco más. El
balón, en cambio, se ve en menos de la mitad de los fotogramas.

### Qué jugadas propone

Aciertos / propuestas / jugadas reales, con 1 s de margen, el mismo equipo y sin corregir nada:

| Partido | Usados para corregir (0:00–2:00), Básico | Rápido | **Sin usar (2:00–3:00)**, Básico | Rápido |
|---|---|---|---|---|
| NK Bravo – Nafta | 21 / 30 / 60 | 41 / 56 / 60 | 3 / 6 / 26 | 6 / 16 / 26 |
| Nafta – NK Ljutomer | 4 / 6 / 42 | 11 / 20 / 42 | 0 / 0 / 46 | 0 / 0 / 46 |
| Nafta – Blau-Weiß Linz | 0 / 0 / 36 | 0 / 0 / 36 | 0 / 0 / 26 | 0 / 0 / 26 |
| Radomlje – Nafta | 0 / 0 / 34 | 13 / 18 / 34 | 0 / 0 / 10 | 0 / 0 / 10 |
| **Los cuatro** | **25 / 36 / 172** | **65 / 94 / 172** | **3 / 6 / 108** | **6 / 16 / 108** |

**La cifra que cuenta es la de los minutos sin usar: 6 aciertos en 16 propuestas, de 108 jugadas.** La referencia se cerró y se subió antes de medir, y esa es la primera
medida, sin repetir. La diferencia con los otros minutos dice cuánto se había amoldado el programa a lo que ya se había mirado. Son los mismos partidos, así que un partido
nuevo puede ir igual o peor.

El Detallado solo se midió en Radomlje: 12 / 12 / 34 en los minutos usados y 0 / 0 / 10 en los otros. Es muy lento, y al ver ese resultado se dejó fuera de los otros tres partidos. Si
allí propone más o menos que el Rápido, no se sabe.

**Por eso las propuestas de jugadas se presentan en la aplicación como experimentales.** Encontrar a los jugadores aguanta en vídeo real; las jugadas, de momento, hay que
etiquetarlas a mano.

### Por qué se le escapan

Mirado después, en los minutos 2:00–3:00 y con el Rápido. Una jugada necesita dos contactos seguidos, el balón seguido entre ellos y el equipo de quien lo toca:

| Partido | Fotogramas con balón seguido | Parejas de contactos con balón | Toques que ve el programa | De ellos, con equipo | Qué falla |
|---|---|---|---|---|---|
| NK Bravo – Nafta | 65 % | 15 de 17 | 14 | 13 | Se equivoca de jugador o de momento |
| Nafta – Blau-Weiß Linz | 48 % | 14 de 19 | 11 | 0 | El rojo salía rosa pálido y no se asociaba al equipo |
| Nafta – NK Ljutomer | 46 % | 12 de 28 | 8 | 4 | El balón y, además, toques sin equipo |
| Radomlje – Nafta | 17 % | 2 de 12 | 3 | 1 | El balón casi no se ve |

En conjunto, el balón está seguido en 43 de las 76 parejas de contactos: aunque lo demás fuera perfecto, casi la mitad de las jugadas se perdería. Es lo
siguiente que hay que mejorar.

El fallo del rojo de Linz está corregido **después de medir**. Repetido por la misma vía, ese minuto pasa de 0 a 2 aciertos en 2 propuestas, y sus dos minutos anteriores siguen en 0. Las
tablas de arriba y `BENCHMARK.md` conservan la medida original.

### Dos mejoras del balón, comparadas

Las dos buscan que el balón se vea más veces. Se midieron con el Rápido sobre **las mismas etiquetas** y con el mismo razonamiento detrás, en los 12 minutos de los cuatro partidos:

- **Más permisivo.** Los mosaicos aceptan balones con menos confianza (0,05 en vez de 0,12).
- **Ventanas.** Tras cada fotograma se mira otra vez de cerca, a tamaño natural, donde debería estar el balón según lo último visto (`vision/focus.py`). Cuesta entre un 5 y un 10 %
  más de tiempo.

| | Contactos con el balón seguido | Tiempo con balón seguido, 0:00–2:00 / 2:00–3:00 | Jugadas 0:00–2:00 | Jugadas 2:00–3:00 | Las 280: aciertan de lo propuesto / encuentran / F1 |
|---|---|---|---|---|---|
| Como está | 106 de 206 | 51 % / 44 % | 65 / 92 / 172 | 8 / 18 / 108 | 66 % / 26 % / 0,37 |
| Más permisivo | 112 de 206 | 52 % / 49 % | 56 / 84 / 172 | 10 / 28 / 108 | 59 % / 24 % / 0,34 |
| Ventanas | 110 de 206 | 55 % / 51 % | 59 / 74 / 172 | 10 / 18 / 108 | 75 % / 25 % / 0,37 |
| Las dos | 119 de 206 | 57 % / 52 % | 58 / 92 / 172 | 12 / 24 / 108 | 60 % / 25 % / 0,35 |

Jugadas: aciertos / propuestas / reales, con 1 s de margen. «Como está» lleva ya el arreglo del rojo de Linz, y por eso no coincide con la tabla de más arriba.

**Ninguna se ha activado.** Las dos siguen mejor el balón y ninguna encuentra más jugadas en conjunto: ver el balón un poco más no basta, porque una jugada necesita dos contactos
seguidos y saber de quién son. Ser más permisivo, además, propone peor. Las ventanas proponen menos y se equivocan menos, pero la diferencia son unas pocas jugadas en cuatro partidos que
ya se habían mirado: no llega para decidir. Con umbrales más bajos (0,02) tampoco cambia.

Las ventanas quedan en el banco para probarlas con un vídeo nuevo, sobre tus etiquetas: `--perfil rapido --perfil rapido+ventanas` ([`BENCHMARK.md`](BENCHMARK.md#mide-tu-propio-vídeo)).
Solo si ahí encuentran más, o igual con menos errores, tiene sentido activarlas.

### Lo que salió en la primera medida

Dos partidos se reservaron: su referencia se cerró y se subió al repositorio antes de ejecutar nada. **En los dos, la primera medida fue de cero propuestas**:

| Partido reservado | Jugadores vistos, Rápido | Jugadas propuestas | Qué fallaba |
|---|---|---|---|
| Nafta – Blau-Weiß Linz | 246 de 315 (78 %) | 0 de 36 | La línea de medio campo partía el césped en dos, y el banquillo pasaba por equipo |
| Radomlje – Nafta | 251 de 277 (91 %) | 0 de 34 | Los suplentes, de oscuro, pasaban por el equipo amarillo |

Las dos causas están corregidas, pero mirando esos mismos partidos, y en Linz se siguió sin proponer nada en esos dos minutos. Desde entonces **no queda ningún partido sin
usar**. Los minutos de 2:00 a 3:00 eran lo más parecido a una medida limpia, y ya se han mirado por dentro: para la próxima hace falta un vídeo nuevo. Lo razonable con un partido nuevo es esperar que algo falle de una manera que aquí no se ha visto.

Tras las correcciones, con el Rápido y en los fotogramas anotados, de 263 jugadores vistos 229 llevan el equipo correcto, 2 el contrario y el resto ninguno. Es una comprobación
aparte, que no repite `make bench`.

## Repetir las medidas

```sh
uv run entrelineas bench --caso seguimiento            # vídeo sintético, unos 10 minutos en 4 núcleos
uv run entrelineas bench --caso seguimiento --rapido   # comprobación corta
uv run entrelineas bench --caso real_deteccion --caso real_jugadas      # vídeo real: entre tres y cuatro horas
uv run pytest -m modelo                                # las pruebas que necesitan los pesos descargados
```

Los vídeos reales no están en el repositorio. Abre en el navegador la página de cada uno (tabla de «Vídeo real de grada»), baja la versión de 1080p y guárdala como
`bravo.webm`, `ljutomer.webm`, `linz.webm` o `radomlje.webm` en `videos-de-prueba`, dentro de tu carpeta de datos, o donde diga `ENTRELINEAS_VIDEOS_REALES`. Los que
falten se saltan. **Para medir con un partido tuyo**, sigue [`docs/BENCHMARK.md`](BENCHMARK.md#mide-tu-propio-vídeo).
