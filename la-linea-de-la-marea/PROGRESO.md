# Progreso — La Línea de la Marea

Punto de reanudación, no documento de diseño.

**Último estado jugable:** hito 2. Salinas, 00:17 se gana y se pierde en el navegador, con tutorial, resultado, autoguardado y móvil.

## Órdenes comprobadas
- `npm run dev` abre el juego en http://localhost:5190
- `npm test` · `npm run typecheck` · `npm run build`
- `npm run e2e` juega en Chromium (necesita Playwright instalado aparte)
- `npm run catalogo` repite las partidas de referencia y señala el primer turno que no cuadre

## Incidentes reales
- Escape abría el menú y el navegador lo cerraba con la misma pulsación. Arreglado en `Desk.tsx`, con caso en `e2e/casos/salinas.mjs`.
- En 360 px la ficha del tren tapaba estaciones y compuertas. Ahora mandan estación, compuerta y tren, por ese orden.

## Siguientes tres tareas
1. Misiones 2 a 6 en la campaña, con sus partidas de referencia y electricidad.
2. Turno libre por semilla y lote de simulación.
3. Repeticiones, archivos y editor.
