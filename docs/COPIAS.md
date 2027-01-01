# Copias de seguridad y restauración

Todo lo que haces está en una sola carpeta de datos (`~/EntreLineas`, o la que indique `ENTRELINEAS_DATOS`). Ajustes › Espacio en disco
dice cuál es. El código está en `backend/entrelineas/backup.py`.

## Hacer una copia

Desde Ajustes › Copias de seguridad, o en un terminal. Con los vídeos, en la carpeta `copias` de los datos:

```sh
cd ~/Dante-Gayo/backend && uv run entrelineas copia
```

En otra carpeta:

```sh
cd ~/Dante-Gayo/backend && uv run entrelineas copia ~/Desktop
```

Sin los vídeos y con el nombre que quieras:

```sh
cd ~/Dante-Gayo/backend && uv run entrelineas copia ~/Desktop/liga.zip --sin-video
```

Se puede hacer con la aplicación abierta: es una tarea más, con su progreso, y se puede cancelar. Guarda el archivo **en otro disco**: una copia en el mismo ordenador no protege de perderlo.

| Dentro del .zip | Con vídeos | Sin vídeos |
| --- | --- | --- |
| Base de datos: partidos, eventos, correcciones, historial, informes, ajustes | sí | sí |
| Informes y tablas exportados | sí | sí |
| Vídeos copiados dentro de la aplicación, copias de reproducción y miniaturas | sí | no |
| Clips y montajes exportados | sí | no |
| Vídeos **enlazados** (los que siguen en su carpeta original) | no | no |
| Modelos descargados, temporales y otras copias | no | no |
| Carpetas de vídeos añadidas en Ajustes (son de cada ordenador) | no | no |

Antes de dar por buena una copia, la aplicación la vuelve a leer entera y compara cada archivo con su huella sha256. Mientras se
escribe se llama `….zip.parcial`; si se interrumpe, ese resto se quita solo la siguiente vez que abras la aplicación.

Lo que has borrado no va en las copias que hagas después: ni nombres, ni notas, ni jugadas. En las de antes sigue estando.

Una base que ya ha abierto una versión nueva no se abre con una anterior: la aplicación se niega y pide actualizar. La **primera beta** no lo comprueba. Si alguna vez
vuelves a ella, usa la copia `base-antes-de-migrar-….sqlite` que se guarda sola al actualizar, no la base actual.

## Restaurar

1. Cierra Entre Líneas. Con ella abierta, restaurar se niega y no toca nada.
2. En un terminal:

```sh
cd ~/Dante-Gayo/backend && uv run entrelineas restaurar ~/Desktop/liga.zip
```

Si la copia está en la carpeta `copias` de los datos, basta el nombre que sale en Ajustes, y allí está la orden ya escrita.

Si ya hay partidos en la carpeta de datos, se detiene. Para poner los de la copia en su lugar:

```sh
cd ~/Dante-Gayo/backend && uv run entrelineas restaurar ~/Desktop/liga.zip --forzar
```

**Restaurar nunca borra.** Lo que había se aparta en una carpeta al lado, `EntreLineas-anterior-<fecha>`, y el comando dice cuál es.
Bórrala cuando hayas comprobado que todo está bien. Las copias, los modelos descargados y las
carpetas de vídeos que añadiste en Ajustes se quedan como estaban.

Antes de tocar nada se comprueba que el archivo es una copia de Entre Líneas, que sus rutas no salen de la carpeta de datos, que
cada archivo coincide con su huella y que la base está sana. Si algo falla, los datos actuales siguen igual. Una copia hecha con una
versión anterior se actualiza al restaurarla; una hecha con una versión más nueva se rechaza.

### Después de restaurar

- **Copia sin vídeos.** Los eventos, relojes, informes y tablas están; las imágenes no. Para volver a verlas, trae cada archivo a su
  partido, como la primera vez: se reconoce que es el mismo, conserva todo lo etiquetado y se vuelve a preparar para reproducirlo. Tiene que ser
  el archivo original, sin recortar ni convertir. Si guardas la carpeta `media` de los datos de entonces, también vale copiarla dentro de
  la carpeta de datos nueva.
- **Vídeos enlazados.** La base recuerda la ruta donde estaban. En otro ordenador, o si los has movido, no se encontrarán ahí. Vuelve
  a importar el archivo en su partido: se reconoce que es el mismo y se conecta con lo que ya tenías etiquetado.

## Copias automáticas antes de actualizar

Cuando una versión nueva cambia la estructura de la base, al arrancar se guarda primero `copias/base-antes-de-migrar-<fecha>.sqlite`.
Es solo la base, sin archivos. Para volver a ella: cierra la aplicación, aparta `entrelineas.sqlite` (y `entrelineas.sqlite-wal` y
`entrelineas.sqlite-shm`, si existen), copia ese archivo con el nombre `entrelineas.sqlite` y abre con la versión anterior.

## Formato

Un `.zip` con `manifiesto.json` y los archivos con la misma ruta que en la carpeta de datos. El manifiesto lleva `format`
(`entrelineas-copia`), `version` (1), `app_version`, `schema` (última migración), `created_at`, `includes_video`, `files`
(`path`, `size`, `sha256`) y `linked_videos` (`id`, `size_bytes`, `sha256`, sin rutas).

La base se copia con `VACUUM INTO`: es una foto coherente aunque se esté escribiendo, y sin las páginas de lo borrado. Los archivos se copian a
continuación; si uno se borra justo en ese momento, la copia sigue siendo válida y ese archivo falta. Los `.zip` no van cifrados: contienen nombres y vídeo de personas, así que guárdalos como guardarías el propio vídeo.
