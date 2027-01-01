# Costes y propuesta de piloto

Cuánto cuesta analizar un partido en tu ordenador, cuánto costaría en servidores y con cuántos equipos se sostendría cada forma de cobrarlo. **No hay nada en la nube ni nada que cobrar**: es una hipótesis para decidir después del piloto. Importes en euros, **sin IVA**.

## Lo que sale de las cuentas

- **En tu ordenador el coste es tiempo y disco**, no dinero: unas horas de cálculo por partido y varios GB.
- **En servidores, un partido entero costaría del orden de 1 a 2 €** con el perfil Rápido. Con el Detallado y repitiendo, cerca de 6 €.
- **Lo que decide si un servicio se sostiene es el soporte**, no el cálculo. Con una hora de ayuda por equipo al mes, dos de las tres ofertas pierden dinero.
- **Un plan mensual tiene que dejar fuera el uso intensivo.** Cuatro partidos en Detallado y repetidos cuestan casi lo mismo que la cuota.
- **Abrir un informe o corregir una acción no cuesta cálculo.** Solo se paga la primera vez que se mira el vídeo.

Casi todo depende de cifras aún **supuestas**: el tamaño de un MP4 de Veo, las horas en un Mac y los minutos de soporte. La columna «Origen» de la última tabla dice cuáles.

## Cómo cambiar los números

Los valores están en `docs/costes/variables.json`. Cámbialos y ejecuta:

```bash
python3 docs/costes/calcular.py
```

Fórmula por partido en nube: horas de cálculo × rendimiento de la máquina × tarifa, más GB guardados × meses, más GB descargados, más servicios opcionales (hoy ninguno). El fijo mensual, el soporte y la comisión de cobro van aparte.

<!-- tablas: generadas por docs/costes/calcular.py -->

### Un partido en nube, según cómo se use

| Carga | Qué incluye | Horas de cálculo | Cálculo | Guardar | Descargar | Total por partido |
| --- | --- | --- | --- | --- | --- | --- |
| Ligera | solo los minutos que interesan, perfil Rápido | 1,9 | 0,39 € | 0,36 € | 0,02 € | **0,77 €** |
| Habitual | partido entero, perfil Rápido | 6 | 1,20 € | 0,36 € | 0,02 € | **1,58 €** |
| Intensiva | partido entero, perfil Detallado, y otra vez entero con otro perfil o vídeo | 26,5 | 5,36 € | 0,36 € | 0,02 € | **5,73 €** |

### Un equipo al mes

| Carga | 1 partido | 4 partidos | 12 partidos |
| --- | --- | --- | --- |
| Ligera | 0,77 € | 3,06 € | 9,19 € |
| Habitual | 1,58 € | 6,32 € | 18,96 € |
| Intensiva | 5,73 € | 22,92 € | 68,77 € |

Es solo el coste variable. Faltan el fijo, el soporte y la comisión de cobro, que van en la tabla de ofertas.

### Primera vez, repetir y solo mirar

| Qué se hace | Horas de cálculo | Coste en nube | Por qué |
| --- | --- | --- | --- |
| Importar y analizar por primera vez | 6 | 1,20 € | Se mira el vídeo entero |
| Analizar otra vez con otro perfil | 5,5 | 1,11 € | Otro detector ve cosas distintas; no se vuelve a importar |
| Cambiar camisetas o el seguimiento | 0,05 | 0,010 € | Se reaprovecha lo ya visto |
| Confirmar un dorsal o corregir una acción | 0 | 0,00 € | Solo cambian datos |
| Abrir cinco veces un informe | 0 | 0,0001 € | Se descarga lo ya hecho |

### En tu ordenador

| Por partido entero | Valor |
| --- | --- |
| Tiempo de cálculo, Rápido | 6 h (equipo medido, no un Mac) |
| Tiempo de cálculo, Detallado | 13,5 h (equipo medido, no un Mac) |
| Espacio del original | 6 GB |
| Espacio de lo derivado | 1,5 GB |
| Coste en servidores | 0 € |

### Las tres ofertas, con cuatro partidos al mes

| Oferta | Precio | Ingreso por equipo | Comisión | Nube | Soporte | Queda por equipo | Margen | Fijo al mes | Equipos mínimos |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Licencia local | 6,00 € por equipo y mes (72 € al año, un cobro) | 6,00 € | 0,11 € | 0,00 € | 4,50 € | 1,39 € | 23 % | 25,00 € | 18 |
| Pago por partido en nube | 7,00 € por partido entero | 28,00 € | 1,42 € | 6,32 € | 4,50 € | 15,76 € | 56 % | 105,00 € | 7 |
| Plan mensual por equipo | 24,00 € por equipo y mes, con cuatro partidos | 24,00 € | 0,61 € | 6,32 € | 4,50 € | 12,57 € | 52 % | 105,00 € | 9 |

- **Licencia local.** El análisis corre en el ordenador del equipo. Solo paga web de descarga, avisos y soporte. En el piloto es gratis.
- **Pago por partido en nube.** Un cobro por partido: la parte fija de la comisión se paga cada vez.
- **Plan mensual por equipo.** Cupo de cuatro partidos o 440 minutos. Lo que pase del cupo, al precio por partido.

### Qué pasa si el soporte cuesta más

| Soporte por equipo al mes | Licencia local | Pago por partido en nube | Plan mensual por equipo |
| --- | --- | --- | --- |
| 6 min | 7 equipos | 6 equipos | 7 equipos |
| 15 min | 18 equipos | 7 equipos | 9 equipos |
| 30 min | no se sostiene | 10 equipos | 14 equipos |
| 60 min | no se sostiene | 47 equipos | no se sostiene |

### Variables usadas

| Variable | Valor | Origen | Nota |
| --- | --- | --- | --- |
| `grabacion_min` | 110 | supuesto | Dos partes de 45, descanso y colas |
| `juego_min` | 94 | supuesto | Lo que se analiza de un partido entero, sin el descanso |
| `tramo_min` | 25 | supuesto | Lo que se analiza cuando solo interesan unos minutos |
| `original_gb` | 6 | supuesto | Falta un MP4 de Veo real. Otras webs dicen de 5 a 22 GB |
| `derivados_mb_por_min` | 14,0 | medido | Copia de reproducción, índice y miniaturas. Vídeo sintético de 1280 × 720 |
| `informe_mb` | 1 | supuesto | Informe y datos, sin clips |
| `clips_mb` | 60 | supuesto | Diez clips de 10 s |
| `veces_que_se_abre` | 5 | supuesto | Aperturas de un informe ya generado, por partido |
| `video_visto_gb` | 1,5 | supuesto | Copia de reproducción vista al revisar, por partido |
| `importar_s_por_min` | 15,5 | medido | Linux, 4 núcleos, vídeo sintético de 1280 × 720 (docs/BENCHMARK.md) |
| `rapido_min_por_min` | 3,5 | medido | Linux, 4 núcleos, partidos reales a 1080p: de 2,7 a 4,2 |
| `detallado_min_por_min` | 8,3 | medido | Linux, 4 núcleos, partidos reales a 1080p: de 8,0 a 8,6 |
| `reetiquetar_min` | 3 | medido | Un minuto de un partido real: unos 2 s, frente a 391 la primera vez, con el ordenador ocupado en otras cosas. Llevado a 94 minutos; con un partido entero no se ha medido. Si al importar no dio tiempo a buscar los cortes de plano, se buscan ahora: otro medio minuto por minuto |
| `factor_nube` | 1,5 | supuesto | Un vCPU alquilado no rinde como un núcleo propio |
| `holgura` | 1,15 | supuesto | Arrancar la máquina, subir el vídeo y repetir lo que falla |
| `cpu_eur_hora` | 0,117249 | publicado | Scaleway PRO2-XS, 4 vCPU y 16 GB, desde el 1-1-2027 |
| `almacen_eur_gb_mes` | 0,0168 | publicado | Scaleway, objetos en varias zonas, desde el 1-1-2027 |
| `salida_eur_gb` | 0,01 | publicado | Scaleway, tras 75 GB gratis al mes que aquí no se descuentan |
| `servicios_opcionales_eur` | 0 | supuesto | No se usa ninguno: ni modelos de lenguaje ni mapas |
| `cobro_porcentaje` | 1,5 | publicado | Stripe, tarjeta europea estándar |
| `cobro_fijo_eur` | 0,25 | publicado | Stripe, por cobro. Pesa mucho en importes pequeños |
| `original_meses` | 1 | supuesto | Después se borra el original y queda la copia de reproducción |
| `derivados_meses` | 10 | supuesto | Una temporada |
| `servidor_eur_mes` | 45 | supuesto | Web, base de datos y copias siempre encendidas |
| `legal_y_seguridad_eur_mes` | 60 | supuesto | Contrato de encargado con cada club, revisión de protección de datos y avisos, repartido en el año |
| `soporte_horas_equipo_mes` | 0,25 | supuesto | Dudas y partidos atascados. Es lo que más mueve el resultado |
| `soporte_eur_hora` | 18 | supuesto |  |

<!-- fin de las tablas -->

## Qué obliga a calcular otra vez y qué no

| Cambias | Se vuelve a mirar el vídeo | Se rehace |
| --- | --- | --- |
| Nada (vuelves a pedir lo mismo) | No | Nada: se recupera el análisis hecho |
| Minutos: de 10 a una parte entera | Solo los minutos nuevos | Pistas, equipos y propuestas |
| Color de una camiseta | No | Equipos y propuestas |
| Tramos de descanso o repeticiones | Solo lo que no se había visto | Pistas, equipos y propuestas |
| Perfil, o un modelo nuevo del detector | Sí | Todo |
| El archivo de vídeo | Sí | Todo |
| Un dorsal, «soy yo», una acción | No | Solo las cifras del partido |
| Abrir estadísticas o un informe | No | Nada |

Lo ya visto se guarda junto al vídeo, unos 0,3 MB por minuto, y se borra con él. Cada trabajo apunta lo que tardó por etapas, los minutos de vídeo, el perfil, la resolución, el equipo, la memoria y el disco. Con eso se estima lo que falta, y **solo** si en ese mismo ordenador ya acabó antes un trabajo parecido.

## Frente a lo que el club ya paga

El club ya tiene Veo. Su producto Analytics 2 incluye estadísticas por jugador y comparar a dos jugadores en varios partidos, así que **comparar compañeros no es motivo suficiente para pagar otra cosa**. No se ha podido abrir la web de precios de Veo: otras webs hablan de 45 a 165 € al mes por el plan, más unas 600 libras al año por Analytics 2. Hay que mirarlo en la factura del club.

Lo que Entre Líneas añade, y lo que el piloto tiene que medir:

| Posible motivo para pagar | Cómo se comprueba en el piloto |
| --- | --- |
| El partido va unido a su jornada y a su grupo | Partidos vinculados sin ayuda, de los jugados |
| El vídeo no sale del ordenador | Si el club o las familias lo piden, y si alguien elige por eso |
| Cada cifra lleva a su clip y se puede corregir | Cuántas cifras se abren y cuántas se corrigen |
| Sirve con vídeos que no son de Veo | Partidos analizados de otra cámara |
| Los partidos no caducan | Veo los guarda de 6 a 12 meses según el plan |

## Propuesta de piloto

**Con quién.** El juvenil del Cabrils: un jugador y, si puede ser, una persona del cuerpo técnico. Gratis y en el ordenador de cada uno.

**Cuánto.** Cuatro partidos. El primero sirve para aprender y no cuenta en las medias.

**Antes de empezar.**
1. Permiso del club por escrito para usar sus grabaciones en el piloto. Al ser juveniles, el club tiene que decir también cómo informa a las familias.
2. Comprobar en Veo quién puede descargar «Full recording › Entire video».
3. Confirmar la categoría y el grupo de esta temporada y rellenar el archivo de calendario.

**Qué se apunta en cada partido.**

| Medida | Cómo |
| --- | --- |
| Horas de análisis y disco | Lo guarda la aplicación en cada trabajo. `make medidas` lo enseña en una tabla, sin decir de qué partido es |
| Minutos de trabajo a mano | El medidor del editor, y un reloj para la bandeja |
| Aciertos de las propuestas | `entrelineas bench` con 10 minutos anotados a mano |
| Veces que hizo falta ayuda, y cuántos minutos | A mano: es la cifra que más mueve las cuentas |
| Si se volvió a abrir el partido a los siete días | Preguntar |

**Cuándo seguir adelante.** Son umbrales propuestos, para acordar antes de empezar:
- Revisar un partido con ayuda cuesta como mucho la mitad que anotarlo entero a mano, sobre los mismos minutos.
- El análisis de un partido acaba de un día para otro en el ordenador de quien lo usa.
- Quien lo prueba lo usa en tres de los cuatro partidos sin que se lo recuerden.
- El soporte baja de 15 minutos por partido en los dos últimos.

**Cuándo parar.** Si la revisión asistida no ahorra tiempo, el siguiente paso es mejorar la detección del balón. No es momento de montar servidores.

## Si algún día hay un servicio compartido

Antes de habilitarlo hacen falta, como mínimo:
- Contrato de encargado del tratamiento con cada club, que es quien decide sobre las grabaciones.
- Cuentas con permisos por club y por equipo. Un jugador ve lo suyo; el cuerpo técnico, su equipo.
- Plazos de borrado: el original al mes y el resto al acabar la temporada, salvo que el club pida otra cosa.
- Borrado completo de una persona y de un partido, también en las copias.
- Registro de quién abre cada informe, y enlaces que caduquen.

La versión actual no tiene cuentas ni permisos porque solo la usa quien está delante del ordenador. No se debe abrir a la red tal como está.
