# Guía corta del piloto

Para usar Entre Líneas con el juvenil del Cabrils durante cuatro partidos, en un Mac y sin que ningún vídeo salga de él. Qué se mide y cuándo
seguir o parar está en [`COSTES_Y_PILOTO.md`](COSTES_Y_PILOTO.md#propuesta-de-piloto).

## Antes de empezar, una vez

1. **Permiso.** El club autoriza por escrito a usar sus grabaciones y dice cómo informa a las familias: salen menores.
2. **Actualizar la aplicación** y abrirla. La primera vez, en una ventana nueva del Terminal (`Comando + N`); después basta con hacer doble clic en
   **Abrir Entre Lineas**, en la carpeta `Dante-Gayo`:

   ```sh
   cd ~/Dante-Gayo && git pull && make abrir
   ```

3. **Descargar el modelo** en **Ajustes › Modelos y equipo**. Sin él, en vídeo real se escapan muchos jugadores.
4. **Traer el calendario.** En **Equipos › Competiciones**, pulsa **Importar calendario**. Sirve cualquiera de estos:
   - el `.ics` de tu equipo. Abre la ficha de tu equipo en [fcf.cat](https://www.fcf.cat/ca/competicio) y busca **Calendari (.ics)** cerca del nombre;
   - la plantilla de **Descargar plantilla**, rellenada en Numbers y exportada como CSV. Basta con las jornadas que vais a grabar; deja en blanco las demás.

   Después la aplicación pregunta lo que falte. Copia la competición y el grupo **tal como los escribe la federación**, por ejemplo «Juvenil Primera Divisió»
   y «Grup 1», y usa siempre el mismo nombre de fuente: así, al importarlo otra vez, se actualiza en lugar de duplicarse.

   La aplicación **no está conectada a la FCF**, y su web no deja entrar a los asistentes de IA: el archivo lo descargas tú.
5. **Vincular tu equipo.** Búscalo en su grupo y pulsa **Vincular a mi equipo**. Si el club tiene Juvenil A y B, son dos.
6. **Meter la plantilla** en la ficha del equipo. Basta un alias o un dorsal; el nombre completo no hace falta.

## Cada partido

1. **Descargar el vídeo de Veo.** Partido entero, en MP4: «Full recording › Entire video». Si lo dejas en `Películas` o `Descargas`, se puede enlazar sin copiarlo.
2. **Importar.** En el partido de esa jornada, **Añadir vídeo**. Di que viene de Veo y si es el partido entero, un trozo o un vídeo con cortes.
3. **Marcar dónde empieza cada parte.**
4. **Camisetas.** La aplicación enseña los colores que ve: di cuál es el local y cuál el visitante. Si están al revés, **Están al revés**. Si se parecen, señala a varios jugadores de cada equipo.
5. **Alineación.** **Usar la última alineación**, cambia los dorsales que hagan falta y marca **Soy yo** la primera vez.
6. **Etiquetar.** Con el teclado en el editor: es lo que más se acerca a tenerlo todo. El análisis automático es una ayuda y se deja muchas jugadas.
   Para probarlo, analiza antes **diez minutos** y no el partido entero, que son horas.
7. **Revisar** en la bandeja lo que se ha propuesto. Nada cuenta hasta que lo confirmas.
8. **Mi temporada**, en tu ficha de jugador. Cada cifra se abre en sus jornadas y de ahí en el vídeo. **Comparar** usa los mismos filtros con un compañero; «Mismas jornadas» es la comparación justa.

Si el calendario cambia, importa el archivo nuevo de la misma fuente: los partidos ya vinculados conservan su vídeo y sus jugadas.

## Apuntar en cada partido

- Minutos de trabajo a mano (el editor lleva la cuenta) y minutos en la bandeja.
- Veces que hizo falta ayuda y cuánto duró.
- Lo que tardó el ordenador: con la aplicación cerrada o abierta, en otra ventana del Terminal. No dice de qué partido es.

  ```sh
  cd ~/Dante-Gayo && make medidas
  ```

## La primera medida con un vídeo de Veo

Sirve para saber cuánto acierta con tus grabaciones, que **nunca se ha medido**. Son dos ratos: uno de anotar y otro en que trabaja el ordenador.

1. Elige **cinco minutos** de un partido y crea la plantilla. Cambia el nombre del archivo y los minutos:

   ```sh
   cd ~/Dante-Gayo/backend && uv run entrelineas bench --video ~/Movies/partido.mp4 --plantilla veo-1 --tramo "Primeros minutos=12:00-17:00"
   ```

2. Rellena `~/EntreLineas/videos-de-prueba/veo-1.json` con las jugadas que veas: instante, equipo, tipo y resultado. Hay un ejemplo inventado en
   [`ejemplos/anotacion-plantilla.json`](ejemplos/anotacion-plantilla.json).
3. Comprueba que está bien escrito:

   ```sh
   cd ~/Dante-Gayo/backend && uv run entrelineas bench --anotacion ~/EntreLineas/videos-de-prueba/veo-1.json
   ```

4. Mide, con la aplicación cerrada:

   ```sh
   cd ~/Dante-Gayo/backend && uv run entrelineas bench --video ~/Movies/partido.mp4 --anotacion ~/EntreLineas/videos-de-prueba/veo-1.json
   ```

El resultado queda en `~/EntreLineas/videos-de-prueba/resultados`. Lleva cifras, no imágenes ni nombres, así que se puede enseñar. Todos los detalles y lo que
significa cada cifra, en [`BENCHMARK.md`](BENCHMARK.md#mide-tu-propio-vídeo). Anota un segundo partido y no lo mires hasta el final: es el que dice la verdad.

## Lo que no hay que hacer

- Subir vídeos, plantillas o capturas al repositorio o a un chat: el repositorio es público.
- Repartir el calendario de la federación: lo que se ha podido leer solo habla de uso personal y privado.
- Abrir la aplicación a la red: no tiene usuarios ni contraseñas.
- Dar por buena una cifra sin abrir sus jugadas.
