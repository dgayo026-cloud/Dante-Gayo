# Reservar plazas: qué enseña esta estrategia

`src/sim/reserva.ts` manda cada tren a la estación que antes se va a cortar y pasa de largo por el camino para llegar vacío. Suena bien. En 90 mapas gana el 9 %, lo mismo que ir siempre a lo más cercano (`SIMULACION.md`).

## Semillas donde sale al revés

| Mapa | Reserva | Más cercano | Qué pasa |
|---|--:|--:|---|
| `MAREA1-M-X-lote.7` | 0 | 108 | Los dos trenes llegan a tiempo a las estaciones amenazadas, cargan 102 personas y ya no pueden volver |
| `MAREA1-M-X-control.80` | 0 | 152 | El tren que recoge a 68 se queda varado un tramo antes del refugio |
| `MAREA1-G-X-control.63` | 84 | 219 | Pasa de largo por 30 personas tres veces y dos trenes acaban aislados con 120 |
| `MAREA1-P-X-control.7` | 108 | 32 | Aquí sí: red corta, da tiempo a ir y volver |

Están en `src/sim/seeds.ts` y las pruebas comprueban que siguen saliendo así.

## Qué faltaba en el juego

El destino elegido salía como bueno porque el tren llegaba a tiempo. Que luego no podría volver no se decía hasta dos turnos antes de que pasara, de mediana.

Ahora la lista de destinos y la ficha del tren calculan también la vuelta:

- «Al ritmo de ahora, desde Almadraba ya no dará tiempo a volver a un refugio.»
- «Para volver a un refugio tiene que salir de Mercado como muy tarde en el turno 8.»

En esos 90 mapas la estrategia pierde 111 trenes con gente dentro. Al dar la orden, el juego avisaba en 29 casos; ahora avisa en 96. Los 15 restantes dependen de cosas que todavía no se saben en ese momento, como un suceso sin anunciar o la orden de otro tren.
