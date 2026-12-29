# Simulación de Turno libre

Lo escribe `npm run simular`; los datos de cada mapa están en `simulacion.json`. Último lote: 90 mapas, semillas «control 1» a «control 90», versión 1 del generador, 29 segundos.

## Resultado por estrategia

| Estrategia | Gana | Puntuación | Estaciones aisladas por mapa | Turnos de tren esperando |
|---|--:|--:|--:|--:|
| Refugio más cercano | 9 % | 0 a 3150, mediana 1560 | 3,4 | 4 % |
| Primero lo que se inunda | 3 % | 0 a 2970, mediana 1120 | 3,5 | 5 % |
| Cierre preventivo | 14 % | 0 a 3050, mediana 1470 | 3 | 6 % |
| Reservar plazas para la más amenazada | 9 % | 0 a 2840, mediana 1200 | 4 | 5 % |
| Mejor partida encontrada | 100 % | 1230 a 4180, mediana 2440 | 2,1 | 3 % |

Las cuatro primeras son reglas sencillas que miran la previsión del juego. La mejor partida encontrada sale de dos búsquedas y de la referencia con la que el generador fija el objetivo; esa referencia salva el 99 % de lo mejor que se ha encontrado con más tiempo. El solucionador general, con pocos estados, se queda en el 71 %.

## Por tamaño y dificultad

| Grupo | Mapas | Ganan las reglas (cercano / inunda / cierre / reserva) | Objetivo sobre lo mejor | Gente que se puede salvar | Mejora por cerrar |
|---|--:|--:|--:|--:|--:|
| Todos | 90 | 9 / 3 / 14 / 9 % | 81 % | 76 % | +21 % |
| Pequeño | 30 | 17 / 7 / 20 / 17 % | 82 % | 84 % | +16 % |
| Mediano | 30 | 7 / 0 / 13 / 10 % | 82 % | 74 % | +18 % |
| Grande | 30 | 3 / 3 / 10 / 0 % | 80 % | 73 % | +28 % |
| Tranquila | 30 | 27 / 10 / 27 / 23 % | 73 % | 78 % | +21 % |
| Dura | 30 | 0 / 0 / 7 / 3 % | 82 % | 77 % | +18 % |
| Temible | 30 | 0 / 0 / 10 / 0 % | 89 % | 72 % | +26 % |

## Reservar plazas frente a ir a lo más cercano

La regla «reserva» manda cada tren a la estación que antes se va a cortar y no gasta sus plazas por el camino. Salva a más gente que ir al refugio más cercano en 23 mapas, a la misma en 4 y a menos en 63. En conjunto salva a 10353 personas y la otra, a 13023.

| Mapa | Reserva | Más cercano | La mejor encontrada |
|---|--:|--:|--:|
| `MAREA1-P-X-control.7` | 108 | 32 | 146 |
| `MAREA1-G-T-control.66` | 165 | 105 | 286 |
| `MAREA1-M-D-control.77` | 212 | 156 | 243 |
| `MAREA1-M-X-control.44` | 60 | 180 | 247 |
| `MAREA1-G-X-control.63` | 84 | 219 | 302 |
| `MAREA1-M-X-control.80` | 0 | 152 | 236 |

Lo que se aprende de los mapas donde sale al revés de lo esperado está en `RESERVA.md`.

## Compuertas

De 117 compuertas, 105 se cierran en la mejor partida, 8 sirven como plan alternativo, 1 dan lo mismo y en 3 cerrar sale peor que no cerrar ninguna. En 7 da igual o compensa cerrar en el primer turno. Mapas en los que cerrar no sirve de nada: 0.

## Mapas extremos

- Se ganan hagas lo que hagas: ninguna.
- Casi imposibles, con menos de un 4 % de margen: ninguna.
- Han acabado en el mapa de respaldo: ninguna.

El generador prueba 1 a 16, mediana 3 candidatos por mapa y gasta 352 ms de procesador de mediana y 2010 ms como máximo en este lote.

## Qué se ha cambiado con estos datos

| Lote | Mapas | Ganan las reglas | Compuertas útil / alternativa / igual / peor | Mejor en el turno 1 | Extremos (solas / casi imposibles / respaldo) | Esperas | CPU mediana / máx |
|---|--:|--:|--:|--:|--:|--:|--:|
| Primera versión completa | 45 | 13 / 4 / 9 / — % | 52 / 6 / 9 / 7 | 10 | 0 / 0 / 0 | 3 % | 380 / 1566 ms |
| Se quitan las compuertas que no aportan y se descartan los mapas donde compensa cerrar en el turno 1; sin zonas en serie en los grandes; objetivo de Tranquila del 70 al 74 % | 45 | 11 / 7 / 9 / — % | 47 / 4 / 2 / 3 | 4 | 0 / 0 / 0 | 3 % | 273 / 1255 ms |
| Cerrar tiene que ganar un 4 % a no cerrar y a cerrar en el turno 1, también con más estados; en Temible siempre hay un suceso incierto | 45 | 11 / 4 / 11 / — % | 49 / 2 / 0 / 3 | 2 | 0 / 0 / 0 | 3 % | 437 / 2036 ms |
| Un candidato que falla por las compuertas se cambia por otro en vez de mover sus cotas; mínimo de gente por tamaño | 45 | 7 / 2 / 16 / — % | 48 / 2 / 2 / 3 | 2 | 0 / 0 / 0 | 3 % | 370 / 1401 ms |
| Control con otras semillas, sin cambios | 90 | 10 / 2 / 14 / — % | 103 / 6 / 3 / 4 | 6 | 0 / 0 / 1 | 4 % | 325 / 1905 ms |
| Reglas del motor revisadas (trenes varados, agua por varios pasos) y estrategia de reserva | 90 | 9 / 3 / 14 / 9 % | 105 / 8 / 1 / 3 | 7 | 0 / 0 / 0 | 3 % | 352 / 2010 ms |

## Límites

- Nadie ha jugado estos mapas para este informe. Los porcentajes son de programas, no de personas.
- La búsqueda conoce desde el primer turno todos los sucesos, también los que aún no se han anunciado, y sabe si los inciertos se van a cumplir. Quien juega no, así que «se puede ganar» no quiere decir «se gana a la primera».
- Las reglas sencillas no usan bombas y solo miran los dos a cuatro turnos que enseña la previsión. Una persona atenta debería hacerlo mejor que ellas y peor que la búsqueda; el objetivo se coloca entre las dos.
- La búsqueda por destinos cierra compuertas, pero no usa bombas ni vuelve a abrir. El solucionador general sí, solo en mapas de dos trenes. Quien juega tiene ahí un margen que estas cifras no recogen.
- La búsqueda guarda pocos estados por turno. Lo que encuentra es un mínimo garantizado, porque la partida se vuelve a jugar entera en el motor, pero puede haber partidas mejores.
- «Peor» o «da lo mismo» en una compuerta se mide en cinco momentos de cierre y en el de la partida de referencia, no en todos.
- El tiempo de procesador depende de la máquina y de lo ocupada que esté. No sirve para comparar lotes de días distintos.
