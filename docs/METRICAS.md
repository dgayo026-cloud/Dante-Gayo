# Métricas

Generado por `uv run python -m entrelineas.metrics.registry > ../docs/METRICAS.md` (desde `backend/`). No lo edites a mano:
una prueba comprueba que coincide con el código.

Las fórmulas se prueban con números hechos a mano y con trayectorias sintéticas. Eso acredita el cálculo, no la calidad de lo
que se observe en un vídeo real de grada.

## Reglas comunes

- **Qué cuenta.** Eventos confirmados o corregidos, dentro de una parte y fuera de repeticiones, descansos y tramos excluidos. Las
  propuestas van aparte en `proposed` y nunca se suman.
- **Minutos.** Todo se mide en reloj de periodo: dos cámaras o dos revisiones del mismo minuto cuentan una vez.
- **Ámbito.** Minutos jugados si constan (declarados o por tramos). Si no constan, las partes completas, que son una cota superior.
- **Revisado sin casar.** Si solo consta cuánto jugó y no cuándo, lo revisado de una parte del partido no se puede casar con sus
  minutos: no cuenta como observado y el motivo lo dice. Con los tramos de entrada y salida se resuelve.
- **Tasa.** Por la duración estándar del formato (90 en fútbol 11, 60 en fútbol 7, 40 en sala, 10 en ejercicios). Usa solo lo que
  ocurre dentro de los minutos revisados y se rotula como tasa del tramo observado cuando no cubren todo lo jugado. Si caen ahí
  solo algunas de sus acciones, dice cuántas; si no cae ninguna, no hay tasa: no es un 0. La carga observada (distancia,
  sprints…) va por minuto rastreado: no se extrapola al partido.
- **Porcentajes.** Numerador ÷ denominador de resultado conocido. Lo desconocido se enseña aparte. Con denominador cero no hay valor.
  Con pocas acciones en el denominador (`small_sample_n`) el valor lleva el aviso de muestra pequeña, aunque la cobertura sea completa.
- **Preguntas sin contestar.** «Recepciones bajo presión», «Pases clave» y las demás que salen de contestar algo a mano: una acción
  sin contestar no es un «no». Si falta en todas, no hay dato; si falta en algunas, el valor es parcial y dice en cuántas.
- **Resultado sin apuntar.** En pases completados, tiros a puerta, goles y los demás recuentos que dependen de cómo acaba la acción,
  si ninguna tiene resultado conocido no hay dato, y si solo falta en algunas, un 0 exige haber revisado.
- **Goles y resultado.** Si los goles etiquetados no dan el resultado guardado, goles, asistencias, conversión y goles recibidos se
  quedan en parcial y dicen que faltan goles por etiquetar.
- **Varios partidos.** Se suman numeradores, denominadores y minutos. Nunca se promedian porcentajes. Lo observado se recorta a lo
  jugado en cada partido antes de sumar: lo visto de más en uno no tapa lo que falta en otro. La tasa sale de los partidos en que se
  puede calcular y dice de cuántos («1 de 2 partidos»).
- **Partidos sin vídeo.** No aportan acciones ni ceros. Si constan minutos jugados en ellos, quedan como no observados.
- **Rol.** Al filtrar por rol cuentan los minutos y las acciones de los ratos en ese rol, también si tuvo dos en el mismo partido.
- **Pases, igual en todas partes.** Cuenta cada evento Pase una vez, aunque sea progresivo, clave y al área. Los centros y los saques
  con el pie cuentan; los de banda no (se puede cambiar en criterios). Un pase desviado vale por cómo acaba. Los eventos de balón
  parado (Córner, Falta…) y la distribución del portero no son pases.
- **Sentido de ataque.** Zonas, direcciones y progresión se calculan con el equipo atacando siempre hacia la derecha.

## Estados

| Estado | Significado |
| --- | --- |
| `ok` | Hay valor y se ha revisado al menos la parte del ámbito que fija `coverage_complete`. |
| `zero` | Cero eventos con esa misma cobertura revisada: es un cero observado. |
| `partial` | Hay valor, pero falta revisar parte del ámbito o algún dato no se pudo clasificar. El motivo lo dice. |
| `pending` | No hay eventos que la formen ni tiempo revisado. No es un cero. |
| `unavailable` | Falta un requisito (ubicación, calibración, medidas, un modelo) o el denominador es cero. El motivo dice cuál. |

## Filtros

- **Zona:** Tercio propio (`own_third`), Tercio medio (`middle_third`), Último tercio (`final_third`), Campo propio (`own_half`), Campo rival (`opp_half`), Área propia (`own_box`), Área rival (`opp_box`), Carril: banda izquierda (`lane_left`), Carril: intermedio izquierdo (`lane_half_left`), Carril: centro (`lane_center`), Carril: intermedio derecho (`lane_half_right`), Carril: banda derecha (`lane_right`).
- **Marcador:** Ganando (`winning`), Empatando (`drawing`), Perdiendo (`losing`), reconstruido con los goles y los eventos Marcador.
- **Presión:** Sin presión (`none`), Cercana (`near`), Encima (`tight`), Con presión (`any`).

## Exposición

### Minutos jugados · `played_minutes`

Los que declaraste o, si no, la suma de sus tramos en el campo. Un tramo sin final llega hasta el final de la parte. No se deducen de cuánto se le ve.

- Unidad: min
- Necesita: minutos declarados o tramos de participación
- Fuente: Participación del partido
- Filtros: periodo, fase, marcador, local o visitante, rival, rol
- Versión: 1

### Minutos grabados · `recorded_minutes`

Tiempo de juego que está en el vídeo, sin descansos, repeticiones, primeros planos ni tramos excluidos. Dos cámaras del mismo minuto cuentan una vez.

- Unidad: min
- Necesita: partes marcadas en el vídeo
- Fuente: Partes y tramos del vídeo
- Filtros: periodo, fase, marcador, local o visitante, rival, rol
- Versión: 1

### Minutos visibles · `visible_minutes`

Tiempo en que el jugador está identificado y se le sigue en el vídeo.

- Unidad: min
- Necesita: identidad confirmada en el vídeo
- Fuente: Seguimiento con identidad confirmada
- Filtros: periodo, fase, marcador, local o visitante, rival, rol
- Versión: 1

### Minutos con identidad fiable · `reliable_minutes`

Parte de los visibles sin muestras interpoladas ni de baja calidad.

- Unidad: min
- Necesita: identidad confirmada en el vídeo
- Fuente: Seguimiento con identidad confirmada
- Filtros: periodo, fase, marcador, local o visitante, rival, rol
- Versión: 1

### Minutos calibrados · `calibrated_minutes`

Parte de los fiables en que además hay una calibración válida del campo. Son los que pueden dar posiciones y distancias.

- Unidad: min
- Necesita: identidad confirmada; calibración válida
- Fuente: Seguimiento y calibración
- Filtros: periodo, fase, marcador, local o visitante, rival, rol
- Versión: 1

### Minutos revisados · `reviewed_minutes`

Tiempo que marcaste como revisado para este jugador o equipo, con alguna familia de eventos. El desglose dice cuánto se revisó de cada una: cada métrica usa las suyas.

- Unidad: min
- Necesita: tramos marcados como revisados
- Fuente: Declaración de quien revisa
- Filtros: periodo, fase, marcador, local o visitante, rival, rol
- Versión: 1

## Participación

### Toques confirmados · `touches`

Momentos etiquetados en que el jugador toca el balón (recepción, control, pase, conducción, tiro, recuperación…). Dos etiquetas casi simultáneas son un toque. No es el número real de contactos: solo lo etiquetado.

- Unidad: toques
- Necesita: eventos con balón
- Fuente: Eventos confirmados o corregidos
- Filtros: periodo, fase, marcador, local o visitante, rival, rol, zona, presión
- Criterios: mismo toque (0,4 s)
- Versión: 1

### Intervenciones · `interventions`

Jugadas en que participa con balón: toques seguidos del mismo jugador con una pausa corta entre ellos cuentan como una sola.

- Unidad: intervenciones
- Necesita: eventos con balón
- Fuente: Eventos confirmados o corregidos
- Filtros: periodo, fase, marcador, local o visitante, rival, rol, zona, presión
- Criterios: pausa entre intervenciones (3 s)
- Versión: 1

### Recepciones · `receptions`

Balones recibidos y etiquetados como Recepción, se controlen o no.

- Unidad: recepciones
- Necesita: eventos etiquetados
- Fuente: Eventos confirmados o corregidos
- Filtros: periodo, fase, marcador, local o visitante, rival, rol, zona, presión
- Versión: 1

### Recepciones controladas · `reception_control_pct`

Recepciones logradas entre las que tienen resultado conocido.

- Unidad: %
- Numerador: Recepciones logradas
- Denominador: Recepciones con resultado conocido
- Necesita: eventos con resultado
- Fuente: Eventos confirmados o corregidos
- Filtros: periodo, fase, marcador, local o visitante, rival, rol, zona, presión
- Versión: 1

### Recepciones perfiladas · `receptions_half_turn`

Recepciones con orientación corporal Perfilado, marcada a mano.

- Unidad: recepciones
- Necesita: orientación corporal marcada
- Fuente: Eventos confirmados o corregidos
- Filtros: periodo, fase, marcador, local o visitante, rival, rol, zona, presión
- Versión: 1

### Recepciones bajo presión · `receptions_under_pressure`

Recepciones con presión Cercana o Encima, marcada a mano.

- Unidad: recepciones
- Necesita: presión marcada
- Fuente: Eventos confirmados o corregidos
- Filtros: periodo, fase, marcador, local o visitante, rival, rol, zona, presión
- Versión: 1

### Mira antes de recibir · `scan_pct`

Recepciones en que marcaste que miró por encima del hombro, entre las que se ve si lo hizo. Es revisión de vídeo hecha a mano, no una medición.

- Unidad: %
- Numerador: Recepciones con mirada previa
- Denominador: Recepciones en que se ve
- Necesita: «Miró por encima del hombro» marcado
- Fuente: Eventos confirmados o corregidos
- Filtros: periodo, fase, marcador, local o visitante, rival, rol, zona, presión
- Versión: 1

### Gira al recibir · `turn_pct`

Recepciones en que giró, entre las que tienen contestado si giró. Las que marcaste «No se ve» van aparte.

- Unidad: %
- Numerador: Recepciones con giro
- Denominador: Recepciones en que se sabe si giró
- Necesita: «Giró» contestado
- Fuente: Eventos confirmados o corregidos
- Filtros: periodo, fase, marcador, local o visitante, rival, rol, zona, presión
- Versión: 1

### Conducciones · `carries`

Conducciones etiquetadas.

- Unidad: conducciones
- Necesita: eventos etiquetados
- Fuente: Eventos confirmados o corregidos
- Filtros: periodo, fase, marcador, local o visitante, rival, rol, zona, presión
- Versión: 1

### Giros · `turns`

Giros con balón etiquetados, con su resultado.

- Unidad: giros
- Necesita: eventos etiquetados
- Fuente: Eventos confirmados o corregidos
- Filtros: periodo, fase, marcador, local o visitante, rival, rol, zona, presión
- Versión: 1

### Apoyos · `supports`

Apoyos sin balón etiquetados.

- Unidad: apoyos
- Necesita: eventos etiquetados
- Fuente: Eventos confirmados o corregidos
- Filtros: periodo, fase, marcador, local o visitante, rival, rol, zona, presión
- Versión: 1

### Desmarques · `runs`

Desmarques etiquetados.

- Unidad: desmarques
- Necesita: eventos etiquetados
- Fuente: Eventos confirmados o corregidos
- Filtros: periodo, fase, marcador, local o visitante, rival, rol, zona, presión
- Versión: 1

### Pérdidas · `losses`

Eventos Pérdida. Un pase fallado no suma aquí si no lo marcas también como pérdida.

- Unidad: pérdidas
- Necesita: eventos etiquetados
- Fuente: Eventos confirmados o corregidos
- Filtros: periodo, fase, marcador, local o visitante, rival, rol, zona, presión
- Versión: 1

### Pérdidas peligrosas · `dangerous_losses`

Pérdidas que marcaste como peligrosas.

- Unidad: pérdidas
- Necesita: «Peligrosa» marcado
- Fuente: Eventos confirmados o corregidos
- Filtros: periodo, fase, marcador, local o visitante, rival, rol, zona, presión
- Versión: 1

## Pase

### Pases intentados · `passes`

Cuenta cada evento Pase una vez, tenga los atributos que tenga. Centros y saques con el pie incluidos; saques de banda no, salvo que lo cambies en criterios.

- Unidad: pases
- Necesita: eventos etiquetados
- Fuente: Eventos confirmados o corregidos
- Filtros: periodo, fase, marcador, local o visitante, rival, rol, zona, presión
- Criterios: los centros cuentan como pase (sí sí/no), los saques con el pie cuentan como pase (sí sí/no), los saques de banda cuentan como pase (no sí/no)
- Versión: 1

### Pases completados · `passes_completed`

Pases que llegan a un compañero. Cuenta cada evento Pase una vez, tenga los atributos que tenga. Centros y saques con el pie incluidos; saques de banda no, salvo que lo cambies en criterios.

- Unidad: pases
- Necesita: eventos etiquetados
- Fuente: Eventos confirmados o corregidos
- Filtros: periodo, fase, marcador, local o visitante, rival, rol, zona, presión
- Criterios: los centros cuentan como pase (sí sí/no), los saques con el pie cuentan como pase (sí sí/no), los saques de banda cuentan como pase (no sí/no)
- Versión: 1

### Pases completados % · `pass_pct`

Completados entre intentos con resultado conocido. Un pase desviado vale por cómo acaba. Cuenta cada evento Pase una vez, tenga los atributos que tenga. Centros y saques con el pie incluidos; saques de banda no, salvo que lo cambies en criterios.

- Unidad: %
- Numerador: Pases completados
- Denominador: Pases con resultado conocido
- Necesita: eventos con resultado
- Fuente: Eventos confirmados o corregidos
- Filtros: periodo, fase, marcador, local o visitante, rival, rol, zona, presión
- Criterios: los centros cuentan como pase (sí sí/no), los saques con el pie cuentan como pase (sí sí/no), los saques de banda cuentan como pase (no sí/no)
- Versión: 1

### Pases completados bajo presión % · `pass_pressure_pct`

Lo mismo, solo en pases con presión Cercana o Encima marcada.

- Unidad: %
- Numerador: Pases completados bajo presión
- Denominador: Pases bajo presión con resultado conocido
- Necesita: presión marcada; resultado
- Fuente: Eventos confirmados o corregidos
- Filtros: periodo, fase, marcador, local o visitante, rival, rol, zona, presión
- Criterios: los centros cuentan como pase (sí sí/no), los saques con el pie cuentan como pase (sí sí/no), los saques de banda cuentan como pase (no sí/no)
- Versión: 1

### Pases progresivos · `passes_progressive`

Pases completados que acercan el balón a la portería rival lo que fija el criterio según el tercio de salida. Siguen siendo un solo pase.

- Unidad: acciones
- Necesita: inicio y fin de la acción, o marca a mano; sentido de ataque
- Fuente: Eventos confirmados o corregidos
- Filtros: periodo, fase, marcador, local o visitante, rival, rol, zona, presión
- Criterios: avance mínimo desde el tercio propio (0,24 × largo), avance mínimo desde el tercio medio (0,15 × largo), avance mínimo desde el último tercio (0,1 × largo), parte de la distancia que hay que ganar (0,15 × distancia), los centros cuentan como pase (sí sí/no), los saques con el pie cuentan como pase (sí sí/no), los saques de banda cuentan como pase (no sí/no)
- Versión: 1

### Cambios de orientación · `passes_switch`

Pases completados que cruzan el campo a lo ancho.

- Unidad: acciones
- Necesita: inicio y fin de la acción, o marca a mano; sentido de ataque
- Fuente: Eventos confirmados o corregidos
- Filtros: periodo, fase, marcador, local o visitante, rival, rol, zona, presión
- Criterios: cambio de orientación (0,5 × ancho), los centros cuentan como pase (sí sí/no), los saques con el pie cuentan como pase (sí sí/no), los saques de banda cuentan como pase (no sí/no)
- Versión: 1

### Pases al último tercio · `passes_final_third`

Pases completados que empiezan fuera del último tercio y acaban en él.

- Unidad: acciones
- Necesita: inicio y fin de la acción, o marca a mano; sentido de ataque
- Fuente: Eventos confirmados o corregidos
- Filtros: periodo, fase, marcador, local o visitante, rival, rol, zona, presión
- Criterios: inicio del último tercio (0,667 × largo), los centros cuentan como pase (sí sí/no), los saques con el pie cuentan como pase (sí sí/no), los saques de banda cuentan como pase (no sí/no)
- Versión: 1

### Pases al área · `passes_into_box`

Pases completados que empiezan fuera del área rival y acaban dentro.

- Unidad: acciones
- Necesita: inicio y fin de la acción, o marca a mano; sentido de ataque
- Fuente: Eventos confirmados o corregidos
- Filtros: periodo, fase, marcador, local o visitante, rival, rol, zona, presión
- Criterios: los centros cuentan como pase (sí sí/no), los saques con el pie cuentan como pase (sí sí/no), los saques de banda cuentan como pase (no sí/no)
- Versión: 1

### Pases verticales · `passes_vertical`

Pases completados que marcaste como verticales.

- Unidad: pases
- Necesita: «Pases verticales» marcado a mano
- Fuente: Eventos confirmados o corregidos
- Filtros: periodo, fase, marcador, local o visitante, rival, rol, zona, presión
- Criterios: los centros cuentan como pase (sí sí/no), los saques con el pie cuentan como pase (sí sí/no), los saques de banda cuentan como pase (no sí/no)
- Versión: 1

### Pases que rompen línea · `passes_line_break`

Pases completados que marcaste como «Rompe línea rival». Solo a mano: exige ver la línea rival en el vídeo y que el pase la cruce entre dos jugadores.

- Unidad: pases
- Necesita: «Pases que rompen línea» marcado a mano
- Fuente: Eventos confirmados o corregidos
- Filtros: periodo, fase, marcador, local o visitante, rival, rol, zona, presión
- Criterios: los centros cuentan como pase (sí sí/no), los saques con el pie cuentan como pase (sí sí/no), los saques de banda cuentan como pase (no sí/no)
- Versión: 1

### Pases clave · `passes_key`

Pases completados que marcaste como clave porque la acción acaba en tiro.

- Unidad: pases
- Necesita: «Pases clave» marcado a mano
- Fuente: Eventos confirmados o corregidos
- Filtros: periodo, fase, marcador, local o visitante, rival, rol, zona, presión
- Criterios: los centros cuentan como pase (sí sí/no), los saques con el pie cuentan como pase (sí sí/no), los saques de banda cuentan como pase (no sí/no)
- Versión: 1

### Centros completados % · `cross_pct`

Centros que toca un compañero entre los de resultado conocido.

- Unidad: %
- Numerador: Centros completados
- Denominador: Centros con resultado conocido
- Necesita: «Centro» marcado; resultado
- Fuente: Eventos confirmados o corregidos
- Filtros: periodo, fase, marcador, local o visitante, rival, rol, zona, presión
- Versión: 1

### Pases hacia delante % · `pass_forward_pct`

Pases hacia delante entre los que tienen dirección conocida, se completen o no.

- Unidad: %
- Numerador: Pases hacia delante
- Denominador: Pases con dirección conocida
- Necesita: inicio y fin del pase, o dirección marcada
- Fuente: Eventos confirmados o corregidos
- Filtros: periodo, fase, marcador, local o visitante, rival, rol, zona, presión
- Criterios: ángulo de adelante y atrás (45 °), los centros cuentan como pase (sí sí/no), los saques con el pie cuentan como pase (sí sí/no), los saques de banda cuentan como pase (no sí/no)
- Versión: 1

### Longitud de pase · `pass_length`

Mediana de la longitud de los pases con inicio y fin marcados. Solo con las medidas reales del campo.

- Unidad: m
- Necesita: inicio y fin del pase; largo y ancho reales del campo
- Fuente: Eventos confirmados o corregidos
- Filtros: periodo, fase, marcador, local o visitante, rival, rol, zona, presión
- Criterios: pase o saque corto (0,14 × largo), pase o saque largo (0,3 × largo), los centros cuentan como pase (sí sí/no), los saques con el pie cuentan como pase (sí sí/no), los saques de banda cuentan como pase (no sí/no)
- Versión: 1

### Destino de los pases · `pass_destinations`

Pases con final conocido, según el tercio y el carril donde acaban.

- Unidad: pases
- Necesita: fin del pase; sentido de ataque
- Fuente: Eventos confirmados o corregidos
- Filtros: periodo, fase, marcador, local o visitante, rival, rol, zona, presión
- Criterios: fin del tercio propio (0,333 × largo), inicio del último tercio (0,667 × largo), ancho del carril de banda (0,2 × ancho), fin del carril intermedio (0,365 × ancho), los centros cuentan como pase (sí sí/no), los saques con el pie cuentan como pase (sí sí/no), los saques de banda cuentan como pase (no sí/no)
- Versión: 1

### Receptores frecuentes · `pass_receivers`

Compañeros distintos que recibieron sus pases completados, y cuántos cada uno.

- Unidad: receptores
- Necesita: receptor marcado en el pase
- Fuente: Eventos confirmados o corregidos
- Filtros: periodo, fase, marcador, local o visitante, rival, rol, zona, presión
- Criterios: los centros cuentan como pase (sí sí/no), los saques con el pie cuentan como pase (sí sí/no), los saques de banda cuentan como pase (no sí/no)
- Versión: 1

## Ataque

### Tiros · `shots`

Tiros sin contar penaltis, que van aparte.

- Unidad: tiros
- Necesita: eventos etiquetados
- Fuente: Eventos confirmados o corregidos
- Filtros: periodo, fase, marcador, local o visitante, rival, rol, zona, presión
- Versión: 1

### Tiros a puerta · `shots_on_target`

Tiros que acaban en gol o en parada. Poste y bloqueado no son a puerta. Sin penaltis.

- Unidad: tiros
- Necesita: eventos etiquetados
- Fuente: Eventos confirmados o corregidos
- Filtros: periodo, fase, marcador, local o visitante, rival, rol, zona, presión
- Versión: 1

### Tiros bloqueados · `shots_blocked`

Tiros que tapa un rival de campo.

- Unidad: tiros
- Necesita: eventos etiquetados
- Fuente: Eventos confirmados o corregidos
- Filtros: periodo, fase, marcador, local o visitante, rival, rol, zona, presión
- Versión: 1

### Goles · `goals`

Tiros y penaltis con resultado Gol. El mismo penalti etiquetado como Tiro y como Penalti cuenta una vez. Los goles en propia puerta se registran con un evento Marcador y no suman aquí.

- Unidad: goles
- Necesita: tiros con resultado
- Fuente: Eventos confirmados o corregidos
- Filtros: periodo, fase, marcador, local o visitante, rival, rol, zona, presión
- Versión: 1

### Penaltis lanzados · `penalties`

Penaltis etiquetados como Penalti o como Tiro con saque de penalti. Van fuera de tiros, puntería y conversión.

- Unidad: penaltis
- Necesita: eventos etiquetados
- Fuente: Eventos confirmados o corregidos
- Filtros: periodo, fase, marcador, local o visitante, rival, rol, zona, presión
- Versión: 1

### Asistencias · `assists`

Pases marcados como asistencia, más los goles en que figura como asistente si su pase no está marcado.

- Unidad: asistencias
- Necesita: «Asistencia» en el pase o asistente en el gol
- Fuente: Eventos confirmados o corregidos
- Filtros: periodo, fase, marcador, local o visitante, rival, rol, zona, presión
- Criterios: ventana de asistencia (10 s)
- Versión: 1

### Regates · `dribbles`

Regates intentados.

- Unidad: regates
- Necesita: eventos etiquetados
- Fuente: Eventos confirmados o corregidos
- Filtros: periodo, fase, marcador, local o visitante, rival, rol, zona, presión
- Versión: 1

### Regates logrados % · `dribble_pct`

Regates logrados entre los de resultado conocido.

- Unidad: %
- Numerador: Regates logrados
- Denominador: Regates con resultado conocido
- Necesita: eventos con resultado
- Fuente: Eventos confirmados o corregidos
- Filtros: periodo, fase, marcador, local o visitante, rival, rol, zona, presión
- Versión: 1

### Entradas al área con balón · `box_entries`

Conducciones que acaban dentro del área rival empezando fuera y eventos Llegada al área. Los pases al área se cuentan en su propia métrica.

- Unidad: entradas
- Necesita: fin de la conducción o evento Llegada al área
- Fuente: Eventos confirmados o corregidos
- Filtros: periodo, fase, marcador, local o visitante, rival, rol, zona, presión
- Criterios: pausa entre intervenciones (3 s)
- Versión: 1

### Ocasiones · `chances`

Ocasiones etiquetadas a criterio de quien revisa.

- Unidad: ocasiones
- Necesita: eventos etiquetados
- Fuente: Eventos confirmados o corregidos
- Filtros: periodo, fase, marcador, local o visitante, rival, rol, zona, presión
- Versión: 1

### Segundas jugadas · `second_balls`

Segundas jugadas etiquetadas, con su resultado.

- Unidad: jugadas
- Necesita: eventos etiquetados
- Fuente: Eventos confirmados o corregidos
- Filtros: periodo, fase, marcador, local o visitante, rival, rol, zona, presión
- Versión: 1

## Defensa

### Recuperaciones · `recoveries`

Eventos Recuperación. Una intercepción va aparte: si también recuperó el balón, etiqueta las dos cosas.

- Unidad: recuperaciones
- Necesita: eventos etiquetados
- Fuente: Eventos confirmados o corregidos
- Filtros: periodo, fase, marcador, local o visitante, rival, rol, zona, presión
- Versión: 1

### Recuperaciones en campo rival · `recoveries_opp_half`

Recuperaciones más allá de la línea de medio campo, según el sentido de ataque.

- Unidad: recuperaciones
- Necesita: ubicación; sentido de ataque
- Fuente: Eventos confirmados o corregidos
- Filtros: periodo, fase, marcador, local o visitante, rival, rol, zona, presión
- Versión: 1

### Intercepciones · `interceptions`

Pases rivales que corta.

- Unidad: intercepciones
- Necesita: eventos etiquetados
- Fuente: Eventos confirmados o corregidos
- Filtros: periodo, fase, marcador, local o visitante, rival, rol, zona, presión
- Versión: 1

### Entradas · `tackles`

Entradas etiquetadas.

- Unidad: entradas
- Necesita: eventos etiquetados
- Fuente: Eventos confirmados o corregidos
- Filtros: periodo, fase, marcador, local o visitante, rival, rol, zona, presión
- Versión: 1

### Entradas ganadas % · `tackle_pct`

Entradas logradas entre las de resultado conocido.

- Unidad: %
- Numerador: Entradas logradas
- Denominador: Entradas con resultado conocido
- Necesita: eventos con resultado
- Fuente: Eventos confirmados o corregidos
- Filtros: periodo, fase, marcador, local o visitante, rival, rol, zona, presión
- Versión: 1

### Duelos disputados · `duels`

Duelos etiquetados a nombre del jugador. Los que figuran a nombre del rival no se duplican.

- Unidad: duelos
- Necesita: eventos etiquetados
- Fuente: Eventos confirmados o corregidos
- Filtros: periodo, fase, marcador, local o visitante, rival, rol, zona, presión
- Versión: 1

### Duelos ganados % · `duel_pct`

Duelos ganados entre los de resultado conocido.

- Unidad: %
- Numerador: Duelos ganados
- Denominador: Duelos con resultado conocido
- Necesita: eventos con resultado
- Fuente: Eventos confirmados o corregidos
- Filtros: periodo, fase, marcador, local o visitante, rival, rol, zona, presión
- Versión: 1

### Presiones observadas · `pressures`

Presiones etiquetadas, con su resultado.

- Unidad: presiones
- Necesita: eventos etiquetados
- Fuente: Eventos confirmados o corregidos
- Filtros: periodo, fase, marcador, local o visitante, rival, rol, zona, presión
- Versión: 1

### Pérdidas forzadas · `forced_losses`

Eventos Pérdida forzada y presiones con resultado Forzó pérdida. Si etiquetas las dos en la misma acción, cuenta una.

- Unidad: pérdidas
- Necesita: eventos etiquetados
- Fuente: Eventos confirmados o corregidos
- Filtros: periodo, fase, marcador, local o visitante, rival, rol, zona, presión
- Criterios: pausa entre intervenciones (3 s)
- Versión: 1

### Despejes · `clearances`

Despejes etiquetados.

- Unidad: despejes
- Necesita: eventos etiquetados
- Fuente: Eventos confirmados o corregidos
- Filtros: periodo, fase, marcador, local o visitante, rival, rol, zona, presión
- Versión: 1

### Bloqueos · `blocks`

Tiros o centros rivales que tapa.

- Unidad: bloqueos
- Necesita: eventos etiquetados
- Fuente: Eventos confirmados o corregidos
- Filtros: periodo, fase, marcador, local o visitante, rival, rol, zona, presión
- Versión: 1

### Coberturas · `covers`

Coberturas etiquetadas.

- Unidad: coberturas
- Necesita: eventos etiquetados
- Fuente: Eventos confirmados o corregidos
- Filtros: periodo, fase, marcador, local o visitante, rival, rol, zona, presión
- Versión: 1

### Faltas cometidas · `fouls`

Faltas cometidas, con la tarjeta si se marcó.

- Unidad: faltas
- Necesita: eventos etiquetados
- Fuente: Eventos confirmados o corregidos
- Filtros: periodo, fase, marcador, local o visitante, rival, rol, zona, presión
- Versión: 1

### Faltas recibidas · `fouls_won`

Faltas que le hacen.

- Unidad: faltas
- Necesita: eventos etiquetados
- Fuente: Eventos confirmados o corregidos
- Filtros: periodo, fase, marcador, local o visitante, rival, rol, zona, presión
- Versión: 1

## Portería

### Tiros a puerta recibidos · `shots_faced`

Tiros y penaltis del rival que acaban en gol o parada mientras está en el campo. Hay que etiquetar los tiros del rival.

- Unidad: tiros
- Necesita: tiros del rival con resultado
- Fuente: Eventos confirmados o corregidos
- Filtros: periodo, fase, marcador, local o visitante, rival
- Versión: 1

### Paradas · `saves`

Paradas etiquetadas. Las que no tienen resultado cuentan como parada; las falladas no.

- Unidad: paradas
- Necesita: eventos etiquetados
- Fuente: Eventos confirmados o corregidos
- Filtros: periodo, fase, marcador, local o visitante, rival, rol, zona, presión
- Versión: 1

### Paradas % · `save_pct`

Paradas entre paradas más goles recibidos mientras está en el campo. Incluye penaltis.

- Unidad: %
- Numerador: Paradas
- Denominador: Paradas + goles recibidos
- Necesita: paradas; goles del rival
- Fuente: Eventos confirmados o corregidos
- Filtros: periodo, fase, marcador, local o visitante, rival
- Versión: 1

### Centros interceptados · `claims`

Centros que atrapa o despeja el portero.

- Unidad: acciones
- Necesita: eventos etiquetados
- Fuente: Eventos confirmados o corregidos
- Filtros: periodo, fase, marcador, local o visitante, rival, rol, zona, presión
- Versión: 1

### Salidas · `sweeps`

Salidas del portero fuera de su portería.

- Unidad: salidas
- Necesita: eventos etiquetados
- Fuente: Eventos confirmados o corregidos
- Filtros: periodo, fase, marcador, local o visitante, rival, rol, zona, presión
- Versión: 1

### Distribuciones · `gk_distribution`

Saques y pases etiquetados como Distribución del portero. No suman en pases.

- Unidad: acciones
- Necesita: eventos etiquetados
- Fuente: Eventos confirmados o corregidos
- Filtros: periodo, fase, marcador, local o visitante, rival, rol, zona, presión
- Criterios: pase o saque corto (0,14 × largo), pase o saque largo (0,3 × largo)
- Versión: 1

### Distribución completada % · `gk_distribution_pct`

Distribuciones que llegan a un compañero entre las de resultado conocido.

- Unidad: %
- Numerador: Distribuciones completadas
- Denominador: Distribuciones con resultado conocido
- Necesita: eventos con resultado
- Fuente: Eventos confirmados o corregidos
- Filtros: periodo, fase, marcador, local o visitante, rival, rol, zona, presión
- Versión: 1

## Espacio

### Zonas de recepción · `reception_zones`

Recepciones con zona conocida, por tercio y por carril.

- Unidad: recepciones
- Necesita: ubicación o zona marcada; sentido de ataque
- Fuente: Eventos confirmados o corregidos
- Filtros: periodo, fase, marcador, local o visitante, rival, rol, zona, presión
- Criterios: fin del tercio propio (0,333 × largo), inicio del último tercio (0,667 × largo), ancho del carril de banda (0,2 × ancho), fin del carril intermedio (0,365 × ancho)
- Versión: 1

### Posición observada típica · `typical_position`

Altura mediana en el campo durante los minutos calibrados: 0 es su portería y 100 la rival. El desglose da también la mediana a lo ancho (0 banda izquierda, 100 derecha).

- Unidad: % del campo
- Necesita: identidad confirmada; calibración válida; sentido de ataque
- Fuente: Seguimiento proyectado al campo
- Filtros: periodo, fase, marcador, local o visitante, rival, rol
- Versión: 1

### Ocupación por tercios · `occupancy_thirds`

Parte del tiempo calibrado que pasa en el último tercio. El desglose reparte los minutos por tercio.

- Unidad: %
- Numerador: Minutos en esa zona
- Denominador: Minutos calibrados con sentido de ataque
- Necesita: identidad confirmada; calibración válida; sentido de ataque
- Fuente: Seguimiento proyectado al campo
- Filtros: periodo, fase, marcador, local o visitante, rival, rol
- Criterios: fin del tercio propio (0,333 × largo), inicio del último tercio (0,667 × largo)
- Versión: 1

### Ocupación por carriles · `occupancy_lanes`

Parte del tiempo calibrado que pasa en el carril central. El desglose reparte los minutos por carril.

- Unidad: %
- Numerador: Minutos en esa zona
- Denominador: Minutos calibrados con sentido de ataque
- Necesita: identidad confirmada; calibración válida; sentido de ataque
- Fuente: Seguimiento proyectado al campo
- Filtros: periodo, fase, marcador, local o visitante, rival, rol
- Criterios: ancho del carril de banda (0,2 × ancho), fin del carril intermedio (0,365 × ancho)
- Versión: 1

### Altura con y sin posesión · `position_by_possession`

Diferencia entre su altura mediana cuando su equipo tiene control confirmado y cuando lo tiene el rival. Positiva: se adelanta con balón.

- Unidad: puntos del % del campo
- Necesita: identidad confirmada; calibración válida; sentido de ataque; tramos de control del balón
- Fuente: Seguimiento proyectado al campo
- Filtros: periodo, fase, marcador, local o visitante, rival, rol
- Versión: 1

## Carga observada

### Distancia rastreada · `distance`

Metros recorridos en los tramos en que se le puede seguir. Solo en tramos continuos con identidad confirmada y calibración válida: no une huecos, cortes ni saltos imposibles, y no se extrapola al partido. Trayectoria a 10 Hz sobre los instantes reales, con filtro de Savitzky-Golay de orden 2. Estimación sin contrastar: falta compararla con un recorrido real medido en vídeo de grada.

- Unidad: m
- Necesita: identidad confirmada; calibración válida; largo y ancho reales del campo
- Fuente: Seguimiento proyectado al campo
- Filtros: periodo, fase, marcador, local o visitante, rival, rol
- Criterios: ventana de suavizado (1 s), hueco máximo dentro de un tramo (0,6 s), duración mínima de un tramo (2 s), velocidad imposible (11 m/s), tolerancia de salto (1 m), velocidad de parado (0,3 m/s)
- Versión: 1

### Velocidad media del tramo válido · `average_speed`

Distancia rastreada entre la duración de esos mismos tramos. Solo en tramos continuos con identidad confirmada y calibración válida: no une huecos, cortes ni saltos imposibles, y no se extrapola al partido. Trayectoria a 10 Hz sobre los instantes reales, con filtro de Savitzky-Golay de orden 2. Estimación sin contrastar: falta compararla con un recorrido real medido en vídeo de grada.

- Unidad: km/h
- Necesita: identidad confirmada; calibración válida; largo y ancho reales del campo
- Fuente: Seguimiento proyectado al campo
- Filtros: periodo, fase, marcador, local o visitante, rival, rol
- Criterios: ventana de suavizado (1 s), hueco máximo dentro de un tramo (0,6 s), duración mínima de un tramo (2 s), velocidad imposible (11 m/s), tolerancia de salto (1 m), velocidad de parado (0,3 m/s)
- Versión: 1

### Pico de velocidad · `peak_speed`

Mayor velocidad media mantenida durante la ventana fijada, para que una muestra suelta no cree un récord. Solo en tramos continuos con identidad confirmada y calibración válida: no une huecos, cortes ni saltos imposibles, y no se extrapola al partido. Trayectoria a 10 Hz sobre los instantes reales, con filtro de Savitzky-Golay de orden 2. Estimación sin contrastar: falta compararla con un recorrido real medido en vídeo de grada.

- Unidad: km/h
- Necesita: identidad confirmada; calibración válida; largo y ancho reales del campo
- Fuente: Seguimiento proyectado al campo
- Filtros: periodo, fase, marcador, local o visitante, rival, rol
- Criterios: ventana de suavizado (1 s), hueco máximo dentro de un tramo (0,6 s), duración mínima de un tramo (2 s), velocidad imposible (11 m/s), tolerancia de salto (1 m), ventana del pico de velocidad (1 s)
- Versión: 1

### Distancia a alta velocidad · `speed_bands`

Metros por encima del inicio de carrera rápida. El desglose reparte toda la distancia por bandas; su tamaño de muestra son segundos. Solo en tramos continuos con identidad confirmada y calibración válida: no une huecos, cortes ni saltos imposibles, y no se extrapola al partido. Trayectoria a 10 Hz sobre los instantes reales, con filtro de Savitzky-Golay de orden 2. Estimación sin contrastar: falta compararla con un recorrido real medido en vídeo de grada.

- Unidad: m
- Necesita: identidad confirmada; calibración válida; largo y ancho reales del campo
- Fuente: Seguimiento proyectado al campo
- Filtros: periodo, fase, marcador, local o visitante, rival, rol
- Criterios: ventana de suavizado (1 s), hueco máximo dentro de un tramo (0,6 s), duración mínima de un tramo (2 s), velocidad imposible (11 m/s), tolerancia de salto (1 m), inicio de trote (2 m/s), inicio de carrera (4 m/s), inicio de carrera rápida (5,5 m/s), inicio de sprint (7 m/s), velocidad de parado (0,3 m/s)
- Versión: 1

### Carreras rápidas · `fast_runs`

Veces que mantiene al menos la velocidad de carrera rápida el tiempo mínimo. Incluye los sprints. Solo en tramos continuos con identidad confirmada y calibración válida: no une huecos, cortes ni saltos imposibles, y no se extrapola al partido. Trayectoria a 10 Hz sobre los instantes reales, con filtro de Savitzky-Golay de orden 2. Estimación sin contrastar: falta compararla con un recorrido real medido en vídeo de grada.

- Unidad: carreras
- Necesita: identidad confirmada; calibración válida; largo y ancho reales del campo
- Fuente: Seguimiento proyectado al campo
- Filtros: periodo, fase, marcador, local o visitante, rival, rol
- Criterios: ventana de suavizado (1 s), hueco máximo dentro de un tramo (0,6 s), duración mínima de un tramo (2 s), velocidad imposible (11 m/s), tolerancia de salto (1 m), inicio de carrera rápida (5,5 m/s), duración mínima de carrera o sprint (1 s)
- Versión: 1

### Sprints · `sprints`

Veces que mantiene al menos la velocidad de sprint el tiempo mínimo. El umbral es un criterio de la aplicación. Solo en tramos continuos con identidad confirmada y calibración válida: no une huecos, cortes ni saltos imposibles, y no se extrapola al partido. Trayectoria a 10 Hz sobre los instantes reales, con filtro de Savitzky-Golay de orden 2. Estimación sin contrastar: falta compararla con un recorrido real medido en vídeo de grada.

- Unidad: sprints
- Necesita: identidad confirmada; calibración válida; largo y ancho reales del campo
- Fuente: Seguimiento proyectado al campo
- Filtros: periodo, fase, marcador, local o visitante, rival, rol
- Criterios: ventana de suavizado (1 s), hueco máximo dentro de un tramo (0,6 s), duración mínima de un tramo (2 s), velocidad imposible (11 m/s), tolerancia de salto (1 m), inicio de sprint (7 m/s), duración mínima de carrera o sprint (1 s)
- Versión: 1

### Aceleraciones · `accelerations`

Veces que acelera por encima del umbral el tiempo mínimo. Solo en tramos continuos con identidad confirmada y calibración válida: no une huecos, cortes ni saltos imposibles, y no se extrapola al partido. Trayectoria a 10 Hz sobre los instantes reales, con filtro de Savitzky-Golay de orden 2. Estimación sin contrastar: falta compararla con un recorrido real medido en vídeo de grada.

- Unidad: acciones
- Necesita: identidad confirmada; calibración válida; largo y ancho reales del campo
- Fuente: Seguimiento proyectado al campo
- Filtros: periodo, fase, marcador, local o visitante, rival, rol
- Criterios: ventana de suavizado (1 s), hueco máximo dentro de un tramo (0,6 s), duración mínima de un tramo (2 s), velocidad imposible (11 m/s), tolerancia de salto (1 m), aceleración destacable (2 m/s²), duración mínima de aceleración (0,5 s)
- Versión: 1

### Desaceleraciones · `decelerations`

Veces que frena por encima del umbral el tiempo mínimo. Solo en tramos continuos con identidad confirmada y calibración válida: no une huecos, cortes ni saltos imposibles, y no se extrapola al partido. Trayectoria a 10 Hz sobre los instantes reales, con filtro de Savitzky-Golay de orden 2. Estimación sin contrastar: falta compararla con un recorrido real medido en vídeo de grada.

- Unidad: acciones
- Necesita: identidad confirmada; calibración válida; largo y ancho reales del campo
- Fuente: Seguimiento proyectado al campo
- Filtros: periodo, fase, marcador, local o visitante, rival, rol
- Criterios: ventana de suavizado (1 s), hueco máximo dentro de un tramo (0,6 s), duración mínima de un tramo (2 s), velocidad imposible (11 m/s), tolerancia de salto (1 m), aceleración destacable (2 m/s²), duración mínima de aceleración (0,5 s)
- Versión: 1

## Equipo

### Posesión observada · `possession_pct`

Tiempo con control confirmado del equipo entre el tiempo con control atribuido a cualquiera de los dos. Lo disputado, fuera, no grabado y desconocido queda fuera del cálculo y se enseña en el desglose.

- Unidad: %
- Numerador: Minutos con control del equipo
- Denominador: Minutos con control de uno u otro equipo
- Necesita: tramos de control del balón
- Fuente: Tramos de control confirmados
- Filtros: periodo, fase, marcador, local o visitante, rival, rol
- Versión: 1

### Secuencias · `sequences`

Tramos del equipo que marcas en el editor con «Crear secuencia» o con un evento Fase con inicio y fin, repartidos por tipo. Los que no tienen equipo cuentan como de tu equipo.

- Unidad: secuencias
- Necesita: secuencias o eventos Fase con inicio y fin
- Fuente: Secuencias confirmadas
- Filtros: periodo, fase, marcador, local o visitante, rival, rol
- Versión: 1

### Duración de las secuencias · `sequence_duration`

Mediana de la duración de las secuencias.

- Unidad: s
- Necesita: secuencias o eventos Fase con inicio y fin
- Fuente: Secuencias confirmadas
- Filtros: periodo, fase, marcador, local o visitante, rival, rol
- Versión: 1

### Secuencias que acaban en tiro · `sequence_shot_pct`

Secuencias de salida, ataque, transición ofensiva o balón parado con al menos un tiro o penalti del equipo dentro, o en las que indicaste que acaban en tiro o en gol.

- Unidad: %
- Numerador: Secuencias con tiro
- Denominador: Secuencias con balón
- Necesita: secuencias o eventos Fase con inicio y fin; tiros etiquetados
- Fuente: Secuencias y tiros confirmados
- Filtros: periodo, fase, marcador, local o visitante, rival, rol
- Versión: 1

### Ataques que llegan al área · `attacks_into_box_pct`

Secuencias de ataque o transición ofensiva con un pase completado o conducción al área, una llegada al área o una acción dentro de ella. Si ninguna acción de la secuencia tiene ubicación, no se sabe y va aparte.

- Unidad: %
- Numerador: Ataques que llegan al área
- Denominador: Ataques en que se sabe
- Necesita: secuencias o eventos Fase con inicio y fin; ubicación de las acciones
- Fuente: Secuencias y eventos confirmados
- Filtros: periodo, fase, marcador, local o visitante, rival, rol
- Versión: 1

### Recuperación tras pérdida · `loss_recovered_pct`

Pérdidas tras las que el equipo recupera o intercepta dentro de la ventana, en la misma parte. Donde no se ha revisado la defensa del equipo, la falta de recuperación no se da por hecha.

- Unidad: %
- Numerador: Pérdidas con recuperación a tiempo
- Denominador: Pérdidas en que se sabe qué pasó
- Necesita: pérdidas; recuperaciones del equipo
- Fuente: Eventos confirmados o corregidos
- Filtros: periodo, fase, marcador, local o visitante, rival, rol, zona, presión
- Criterios: recuperación tras pérdida (5 s)
- Versión: 1

### Tiempo entre pérdida y recuperación · `loss_to_recovery`

Mediana de los segundos entre una pérdida y la siguiente recuperación o intercepción del equipo, solo cuando llega dentro de la ventana.

- Unidad: s
- Necesita: las dos acciones etiquetadas
- Fuente: Eventos confirmados o corregidos
- Filtros: periodo, fase, marcador, local o visitante, rival, rol, zona, presión
- Criterios: recuperación tras pérdida (5 s)
- Versión: 1

### Tiempo entre recuperación y tiro · `recovery_to_shot`

Mediana de los segundos entre una recuperación o intercepción y el siguiente tiro del equipo, solo cuando llega dentro de la ventana.

- Unidad: s
- Necesita: las dos acciones etiquetadas
- Fuente: Eventos confirmados o corregidos
- Filtros: periodo, fase, marcador, local o visitante, rival, rol, zona, presión
- Criterios: tiro tras recuperación (20 s)
- Versión: 1

### Conexiones de pase · `pass_connections`

Parejas de jugadores con al menos un pase completado entre ellos, contando los dos sentidos juntos. El desglose enseña las diez más frecuentes.

- Unidad: parejas
- Necesita: autor y receptor del pase
- Fuente: Eventos confirmados o corregidos
- Filtros: periodo, fase, marcador, local o visitante, rival, rol, zona, presión
- Versión: 1

### Pases rivales por acción defensiva (PPDA) · `ppda`

Pases intentados por el rival lejos de la portería que defiendes, divididos entre entradas, intercepciones y faltas del equipo en esa misma zona. Menos es más presión. Solo cuenta minutos en que se revisaron los pases del rival y la defensa propia, y exige un mínimo de minutos y de acciones con ubicación.

- Unidad: pases por acción
- Numerador: Pases del rival en la zona
- Denominador: Entradas + intercepciones + faltas del equipo en la zona
- Necesita: pases del rival; acciones defensivas; ubicación; sentido de ataque
- Fuente: Eventos confirmados o corregidos
- Filtros: periodo, fase, marcador, local o visitante, rival, rol
- Criterios: zona de ppda (0,6 × largo), minutos mínimos para ppda y dominio territorial (15 min), eventos con ubicación para ppda y dominio territorial (0,8 × eventos), los centros cuentan como pase (sí sí/no), los saques con el pie cuentan como pase (sí sí/no), los saques de banda cuentan como pase (no sí/no)
- Formatos: F11, F7
- Versión: 1

### Dominio territorial · `field_tilt`

Toques del equipo en su último tercio entre los de los dos equipos en los suyos. Solo cuenta minutos en que se revisó a los dos.

- Unidad: %
- Numerador: Toques del equipo en el último tercio
- Denominador: Toques de ambos en su último tercio
- Necesita: toques de los dos equipos; ubicación; sentido de ataque
- Fuente: Eventos confirmados o corregidos
- Filtros: periodo, fase, marcador, local o visitante, rival, rol
- Criterios: inicio del último tercio (0,667 × largo), minutos mínimos para ppda y dominio territorial (15 min), eventos con ubicación para ppda y dominio territorial (0,8 × eventos)
- Versión: 1

### Amplitud · `team_width`

Distancia entre los dos jugadores de campo más abiertos. Mediana de un valor por segundo, solo en los segundos calibrados en que se ve a suficientes jugadores del equipo; si no se llega al tiempo mínimo, no hay dato. Quien no se ve no cuenta, así que el valor es de los visibles.

- Unidad: m
- Necesita: seguimiento con equipo asignado; calibración válida; sentido de ataque; medidas reales del campo
- Fuente: Seguimiento proyectado al campo
- Filtros: periodo, fase, marcador, local o visitante, rival, rol
- Criterios: jugadores visibles para medir estructura (0,7 × plantilla), tiempo mínimo de estructura (60 s), separación para reconocer al portero (8 m)
- Formatos: F11, F7, sala
- Versión: 1

### Profundidad · `team_depth`

Distancia entre el jugador de campo más retrasado y el más adelantado. Mediana de un valor por segundo, solo en los segundos calibrados en que se ve a suficientes jugadores del equipo; si no se llega al tiempo mínimo, no hay dato. Quien no se ve no cuenta, así que el valor es de los visibles.

- Unidad: m
- Necesita: seguimiento con equipo asignado; calibración válida; sentido de ataque; medidas reales del campo
- Fuente: Seguimiento proyectado al campo
- Filtros: periodo, fase, marcador, local o visitante, rival, rol
- Criterios: jugadores visibles para medir estructura (0,7 × plantilla), tiempo mínimo de estructura (60 s), separación para reconocer al portero (8 m)
- Formatos: F11, F7, sala
- Versión: 1

### Compactación · `team_compactness`

Superficie del polígono que encierra a los jugadores de campo. Menos es más junto. Mediana de un valor por segundo, solo en los segundos calibrados en que se ve a suficientes jugadores del equipo; si no se llega al tiempo mínimo, no hay dato. Quien no se ve no cuenta, así que el valor es de los visibles.

- Unidad: m²
- Necesita: seguimiento con equipo asignado; calibración válida; sentido de ataque; medidas reales del campo
- Fuente: Seguimiento proyectado al campo
- Filtros: periodo, fase, marcador, local o visitante, rival, rol
- Criterios: jugadores visibles para medir estructura (0,7 × plantilla), tiempo mínimo de estructura (60 s), separación para reconocer al portero (8 m)
- Formatos: F11, F7, sala
- Versión: 1

### Altura de la línea defensiva · `line_height`

Distancia desde la portería propia a la media de los jugadores de campo más retrasados. Mediana de un valor por segundo, solo en los segundos calibrados en que se ve a suficientes jugadores del equipo; si no se llega al tiempo mínimo, no hay dato. Quien no se ve no cuenta, así que el valor es de los visibles.

- Unidad: m
- Necesita: seguimiento con equipo asignado; calibración válida; sentido de ataque; medidas reales del campo
- Fuente: Seguimiento proyectado al campo
- Filtros: periodo, fase, marcador, local o visitante, rival, rol
- Criterios: jugadores visibles para medir estructura (0,7 × plantilla), tiempo mínimo de estructura (60 s), separación para reconocer al portero (8 m), jugadores de la línea defensiva (0,4 × jugadores de campo)
- Formatos: F11, F7, sala
- Versión: 1

### Distancia entre líneas · `line_distance`

Metros entre la media de los más retrasados y la media de los más adelantados. Mediana de un valor por segundo, solo en los segundos calibrados en que se ve a suficientes jugadores del equipo; si no se llega al tiempo mínimo, no hay dato. Quien no se ve no cuenta, así que el valor es de los visibles.

- Unidad: m
- Necesita: seguimiento con equipo asignado; calibración válida; sentido de ataque; medidas reales del campo
- Fuente: Seguimiento proyectado al campo
- Filtros: periodo, fase, marcador, local o visitante, rival, rol
- Criterios: jugadores visibles para medir estructura (0,7 × plantilla), tiempo mínimo de estructura (60 s), separación para reconocer al portero (8 m), jugadores de la línea defensiva (0,4 × jugadores de campo), jugadores de la línea de ataque (0,2 × jugadores de campo)
- Formatos: F11, F7, sala
- Versión: 1

### Centro de posición · `team_centroid`

Distancia desde la portería propia al centro del equipo. Mediana de un valor por segundo, solo en los segundos calibrados en que se ve a suficientes jugadores del equipo; si no se llega al tiempo mínimo, no hay dato. Quien no se ve no cuenta, así que el valor es de los visibles.

- Unidad: m
- Necesita: seguimiento con equipo asignado; calibración válida; sentido de ataque; medidas reales del campo
- Fuente: Seguimiento proyectado al campo
- Filtros: periodo, fase, marcador, local o visitante, rival, rol
- Criterios: jugadores visibles para medir estructura (0,7 × plantilla), tiempo mínimo de estructura (60 s), separación para reconocer al portero (8 m)
- Formatos: F11, F7, sala
- Versión: 1

## Contexto

### Eventos por tipo · `events_by_type`

Todo lo etiquetado, incluidas tus etiquetas propias, por tipo.

- Unidad: eventos
- Necesita: eventos etiquetados
- Fuente: Eventos confirmados o corregidos
- Filtros: periodo, fase, marcador, local o visitante, rival, rol, zona, presión
- Versión: 1

### Toques por parte · `by_period`

Los mismos toques de «Toques confirmados» repartidos por parte, con el tamaño de cada muestra. Para comparar otras métricas usa el filtro equivalente.

- Unidad: toques
- Necesita: partes marcadas
- Fuente: Eventos confirmados o corregidos
- Filtros: periodo, fase, marcador, local o visitante, rival, rol, zona, presión
- Criterios: mismo toque (0,4 s)
- Versión: 1

### Toques por marcador · `by_score`

Los mismos toques de «Toques confirmados» repartidos por marcador en ese momento, con el tamaño de cada muestra. Para comparar otras métricas usa el filtro equivalente.

- Unidad: toques
- Necesita: goles etiquetados; resultado
- Fuente: Eventos confirmados o corregidos
- Filtros: periodo, fase, marcador, local o visitante, rival, rol, zona, presión
- Criterios: mismo toque (0,4 s)
- Versión: 1

### Toques por fase · `by_phase`

Los mismos toques de «Toques confirmados» repartidos por fase del juego, con el tamaño de cada muestra. Para comparar otras métricas usa el filtro equivalente.

- Unidad: toques
- Necesita: eventos Fase con inicio y fin
- Fuente: Eventos confirmados o corregidos
- Filtros: periodo, fase, marcador, local o visitante, rival, rol, zona, presión
- Criterios: mismo toque (0,4 s)
- Versión: 1

### Toques por zona · `by_zone`

Los mismos toques de «Toques confirmados» repartidos por tercio, con el tamaño de cada muestra. Para comparar otras métricas usa el filtro equivalente.

- Unidad: toques
- Necesita: ubicación o zona; sentido de ataque
- Fuente: Eventos confirmados o corregidos
- Filtros: periodo, fase, marcador, local o visitante, rival, rol, zona, presión
- Criterios: mismo toque (0,4 s)
- Versión: 1

### Toques por presión · `by_pressure`

Los mismos toques de «Toques confirmados» repartidos por tipo de presión, con el tamaño de cada muestra. Para comparar otras métricas usa el filtro equivalente.

- Unidad: toques
- Necesita: presión marcada
- Fuente: Eventos confirmados o corregidos
- Filtros: periodo, fase, marcador, local o visitante, rival, rol, zona, presión
- Criterios: mismo toque (0,4 s)
- Versión: 1

### Toques en casa y fuera · `by_venue`

Los mismos toques de «Toques confirmados» repartidos por sede, con el tamaño de cada muestra. Para comparar otras métricas usa el filtro equivalente.

- Unidad: toques
- Necesita: equipos del partido
- Fuente: Eventos confirmados o corregidos
- Filtros: periodo, fase, marcador, local o visitante, rival, rol, zona, presión
- Criterios: mismo toque (0,4 s)
- Versión: 1

### Toques por rol · `by_role`

Los mismos toques de «Toques confirmados» repartidos por rol en el partido, con el tamaño de cada muestra. Para comparar otras métricas usa el filtro equivalente.

- Unidad: toques
- Necesita: rol en la participación o en la ficha
- Fuente: Eventos confirmados o corregidos
- Filtros: periodo, fase, marcador, local o visitante, rival, rol, zona, presión
- Criterios: mismo toque (0,4 s)
- Versión: 1

### Toques por rival · `by_rival`

Los mismos toques de «Toques confirmados» repartidos por rival, con el tamaño de cada muestra. Para comparar otras métricas usa el filtro equivalente.

- Unidad: toques
- Necesita: equipos del partido
- Fuente: Eventos confirmados o corregidos
- Filtros: periodo, fase, marcador, local o visitante, rival, rol, zona, presión
- Criterios: mismo toque (0,4 s)
- Versión: 1

## Avanzadas

### Recepciones entre líneas · `receptions_between_lines`

Recepciones que marcaste entre líneas. Solo a mano: hay que ver las dos líneas rivales.

- Unidad: recepciones
- Necesita: «Entre líneas» marcado
- Fuente: Eventos confirmados o corregidos
- Filtros: periodo, fase, marcador, local o visitante, rival, rol, zona, presión
- Versión: 1

### Recepciones a espaldas de la defensa · `receptions_behind_defence`

Recepciones que marcaste a espaldas de la defensa. Solo a mano: hay que ver la última línea rival.

- Unidad: recepciones
- Necesita: «A espaldas de la defensa» marcado
- Fuente: Eventos confirmados o corregidos
- Filtros: periodo, fase, marcador, local o visitante, rival, rol, zona, presión
- Versión: 1

### Conducciones progresivas · `carries_progressive`

Conducciones logradas que acercan el balón a la portería rival lo que fija el criterio de progresión.

- Unidad: acciones
- Necesita: inicio y fin de la acción, o marca a mano; sentido de ataque
- Fuente: Eventos confirmados o corregidos
- Filtros: periodo, fase, marcador, local o visitante, rival, rol, zona, presión
- Criterios: avance mínimo desde el tercio propio (0,24 × largo), avance mínimo desde el tercio medio (0,15 × largo), avance mínimo desde el último tercio (0,1 × largo), parte de la distancia que hay que ganar (0,15 × distancia)
- Versión: 1

### Pases al pie y al espacio · `passes_target`

Pases según el destino marcado a mano.

- Unidad: pases
- Necesita: destino marcado
- Fuente: Eventos confirmados o corregidos
- Filtros: periodo, fase, marcador, local o visitante, rival, rol, zona, presión
- Criterios: los centros cuentan como pase (sí sí/no), los saques con el pie cuentan como pase (sí sí/no), los saques de banda cuentan como pase (no sí/no)
- Versión: 1

### Pases que cambian de carril · `lane_changes`

Pases completados que empiezan y acaban en carriles distintos.

- Unidad: pases
- Necesita: inicio y fin del pase; sentido de ataque
- Fuente: Eventos confirmados o corregidos
- Filtros: periodo, fase, marcador, local o visitante, rival, rol, zona, presión
- Criterios: ancho del carril de banda (0,2 × ancho), fin del carril intermedio (0,365 × ancho), los centros cuentan como pase (sí sí/no), los saques con el pie cuentan como pase (sí sí/no), los saques de banda cuentan como pase (no sí/no)
- Versión: 1

### Segundas asistencias · `second_assists`

Pases completados a quien da después la asistencia, dentro de la ventana de asistencia.

- Unidad: pases
- Necesita: receptor del pase; asistencia marcada en el pase siguiente
- Fuente: Eventos confirmados o corregidos
- Filtros: periodo, fase, marcador, local o visitante, rival, rol, zona, presión
- Criterios: ventana de asistencia (10 s), los centros cuentan como pase (sí sí/no), los saques con el pie cuentan como pase (sí sí/no), los saques de banda cuentan como pase (no sí/no)
- Versión: 1

### Presencia en el último tercio · `final_third_share`

Parte de sus toques con zona conocida que ocurre en el último tercio.

- Unidad: %
- Numerador: Toques en el último tercio
- Denominador: Toques con zona conocida
- Necesita: zona o ubicación
- Fuente: Eventos confirmados o corregidos
- Filtros: periodo, fase, marcador, local o visitante, rival, rol, zona, presión
- Criterios: inicio del último tercio (0,667 × largo), mismo toque (0,4 s)
- Versión: 1

### Puntería · `shot_accuracy`

Tiros a puerta entre tiros con resultado conocido, sin penaltis.

- Unidad: %
- Numerador: Tiros a puerta
- Denominador: Tiros con resultado conocido
- Necesita: eventos con resultado
- Fuente: Eventos confirmados o corregidos
- Filtros: periodo, fase, marcador, local o visitante, rival, rol, zona, presión
- Versión: 1

### Conversión · `shot_conversion`

Goles entre tiros con resultado conocido, sin penaltis.

- Unidad: %
- Numerador: Goles
- Denominador: Tiros con resultado conocido
- Necesita: eventos con resultado
- Fuente: Eventos confirmados o corregidos
- Filtros: periodo, fase, marcador, local o visitante, rival, rol, zona, presión
- Versión: 1

### Origen de los tiros · `shot_origin`

Tiros con el origen marcado, en juego abierto o a balón parado. Penaltis aparte.

- Unidad: tiros
- Necesita: «Saque» marcado en el tiro
- Fuente: Eventos confirmados o corregidos
- Filtros: periodo, fase, marcador, local o visitante, rival, rol, zona, presión
- Versión: 1

### Tiros por superficie · `shot_body_part`

Tiros en que se ve con qué remata.

- Unidad: tiros
- Necesita: superficie marcada
- Fuente: Eventos confirmados o corregidos
- Filtros: periodo, fase, marcador, local o visitante, rival, rol, zona, presión
- Versión: 1

### Distancia de tiro · `shot_distance`

Mediana de la distancia al centro de la portería, sin penaltis.

- Unidad: m
- Necesita: ubicación del tiro; sentido de ataque; medidas reales del campo
- Fuente: Eventos confirmados o corregidos
- Filtros: periodo, fase, marcador, local o visitante, rival, rol, zona, presión
- Versión: 1

### Ángulo de tiro · `shot_angle`

Mediana del ángulo que forman los dos postes vistos desde el tiro, sin penaltis. Más ángulo, más portería a la vista.

- Unidad: °
- Necesita: ubicación del tiro; sentido de ataque; medidas reales del campo
- Fuente: Eventos confirmados o corregidos
- Filtros: periodo, fase, marcador, local o visitante, rival, rol, zona, presión
- Versión: 1

### Duelos aéreos ganados % · `duel_aerial_pct`

Duelos aéreos ganados entre los de resultado conocido, según el tipo marcado.

- Unidad: %
- Numerador: Duelos ganados
- Denominador: Duelos de ese tipo con resultado conocido
- Necesita: tipo de duelo; resultado
- Fuente: Eventos confirmados o corregidos
- Filtros: periodo, fase, marcador, local o visitante, rival, rol, zona, presión
- Versión: 1

### Duelos por bajo ganados % · `duel_ground_pct`

Duelos por bajo ganados entre los de resultado conocido, según el tipo marcado.

- Unidad: %
- Numerador: Duelos ganados
- Denominador: Duelos de ese tipo con resultado conocido
- Necesita: tipo de duelo; resultado
- Fuente: Eventos confirmados o corregidos
- Filtros: periodo, fase, marcador, local o visitante, rival, rol, zona, presión
- Versión: 1

### Zona de presión · `first_pressure_zone`

Presiones con zona conocida, por tercio y por carril: dónde empieza a apretar.

- Unidad: presiones
- Necesita: ubicación o zona marcada; sentido de ataque
- Fuente: Eventos confirmados o corregidos
- Filtros: periodo, fase, marcador, local o visitante, rival, rol, zona, presión
- Criterios: fin del tercio propio (0,333 × largo), inicio del último tercio (0,667 × largo), ancho del carril de banda (0,2 × ancho), fin del carril intermedio (0,365 × ancho)
- Versión: 1

### Progresión concedida tras pérdida · `loss_response`

Pérdidas tras las que el rival progresó o tiró, entre las que tienen marcado qué hizo el equipo después.

- Unidad: %
- Numerador: Pérdidas con progresión o tiro concedido
- Denominador: Pérdidas con la respuesta marcada
- Necesita: «Qué hizo el equipo después» marcado
- Fuente: Eventos confirmados o corregidos
- Filtros: periodo, fase, marcador, local o visitante, rival, rol, zona, presión
- Versión: 1

### Origen de las secuencias de tiro · `shot_sequence_origin`

Secuencias del equipo con tiro, según el tercio de su primera acción con zona conocida.

- Unidad: secuencias
- Necesita: secuencias o eventos Fase con inicio y fin; tiros; ubicación
- Fuente: Secuencias y eventos confirmados
- Filtros: periodo, fase, marcador, local o visitante, rival, rol
- Versión: 1

### Goles esperados (xG) · `xg`

Probabilidad de gol de cada tiro según un modelo. No se calcula: la aplicación no inventa probabilidades.

- Unidad: goles esperados
- Necesita: modelo con procedencia, versión y validación documentadas
- Fuente: Ninguna
- Filtros: periodo, fase, marcador, local o visitante, rival, rol, zona, presión
- Versión: 1

### Asistencias esperadas (xA) · `xa`

Probabilidad de que un pase acabe en gol según un modelo. No se calcula: la aplicación no inventa probabilidades.

- Unidad: asistencias esperadas
- Necesita: modelo con procedencia, versión y validación documentadas
- Fuente: Ninguna
- Filtros: periodo, fase, marcador, local o visitante, rival, rol, zona, presión
- Versión: 1

### Amenaza esperada (xT) · `xt`

Aumento de la probabilidad de marcar al mover el balón de una zona a otra según un modelo. No se calcula: la aplicación no inventa probabilidades.

- Unidad: probabilidad de gol
- Necesita: modelo con procedencia, versión y validación documentadas
- Fuente: Ninguna
- Filtros: periodo, fase, marcador, local o visitante, rival, rol, zona, presión
- Versión: 1

### Rival visible más cercano al recibir · `nearest_opponent`

Mediana de la distancia al rival visible más próximo en cada recepción con calibración válida. Un rival fuera de plano o tapado no se ve, así que la distancia real puede ser menor.

- Unidad: m
- Necesita: recepciones; seguimiento de los dos equipos; calibración válida; medidas reales del campo
- Fuente: Eventos y seguimiento proyectado al campo
- Filtros: periodo, fase, marcador, local o visitante, rival, rol, zona, presión
- Versión: 1
