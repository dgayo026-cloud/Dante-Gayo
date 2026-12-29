# Progreso — La Línea de la Marea

Punto de reanudación, no documento de diseño.

**Último estado jugable:** hito 5. Campaña con cinco misiones, Turno libre por semilla, repeticiones, archivos y editor. En curso el hito 6 (revisión y acabado) y las ampliaciones.

## Órdenes comprobadas
- `npm run dev` abre el juego en http://localhost:5190
- `npm test` · `npm run typecheck` · `npm run build` · `npm run build:unico`
- `npm run e2e` juega en Chromium (necesita Playwright instalado aparte). Admite un filtro: `npm run e2e -- editor`
- `npm run catalogo` repite las partidas de referencia y señala el primer turno que no cuadre. Con `-- fijar` guarda las huellas nuevas

## Incidentes reales
- Escape abría el menú y el navegador lo cerraba con la misma pulsación. Arreglado en `Desk.tsx`, con caso en `e2e/casos/salinas.mjs`.
- En 360 px la ficha del tren tapaba estaciones y compuertas. Ahora mandan estación, compuerta y tren, por ese orden.
- Con ocho trenes las fichas de la consola se pisaban. Ahora la tira se desplaza y la ficha elegida queda a la vista (`e2e/casos/editor.mjs`).
- Colocar los rótulos era lo más lento al abrir un mapa grande: de 240 a 29 ms con 28 estaciones, mismas posiciones en las cinco misiones.
- Una partida importada con una misión cambiada se guardaba como campaña. Ahora se abre como práctica.

## Siguientes tres tareas
1. Meter la misión 4 (`barrera-de-hierro.ts`) en `campaign.ts` y fijar huellas.
2. Meter los tres retos en `PUZZLES` y comprobarlos con `npm run e2e -- campana`.
3. Cerrar los fallos de la revisión y repetir la simulación.
