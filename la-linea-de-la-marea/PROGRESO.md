# Progreso — La Línea de la Marea

Punto de reanudación, no documento de diseño.

**Último estado jugable:** hito 6 y las ocho ampliaciones. Campaña de seis misiones, tres retos, Turno libre por semilla, repeticiones, archivos y editor.

## Órdenes comprobadas
- `npm run dev` abre el juego en http://localhost:5190
- `npm test` (483 pruebas) · `npm run typecheck` · `npm run build` · `npm run build:unico`
- `npm run e2e` juega en Chromium 62 casos (necesita Playwright instalado aparte). Admite un filtro: `npm run e2e -- editor`
- `node e2e/fichero.mjs` prueba la versión de un solo fichero, después de `npm run build:unico`
- `npm run catalogo` repite las partidas de referencia y señala el primer turno que no cuadre. Con `-- fijar` guarda las huellas nuevas
- `npm run simular` rehace `docs/SIMULACION.md`

## Incidentes reales
- Mantener Intro sobre «Avanzar turno» gastaba un turno tras otro. Caso en `e2e/casos/mesa.mjs`.
- Dos pestañas con la misma partida se pisaban en silencio. Ahora se pregunta cuál seguir.
- Con el almacenamiento lleno se perdía una misión ganada. Ahora se hace sitio y, si no cabe, vale mientras la página siga abierta.
- Un tren cargado podía quedarse sin salida sin que nada lo dijera. Hay aviso antes, suceso y línea en el resultado. Al dar la orden también se avisa si no habrá vuelta (`docs/RESERVA.md`).
- Un tren varado reservaba para siempre el andén al que iba y cerraba el cruce.
- Con los turnos al instante, la radio repetía el primer mensaje y no pasaba al siguiente.
- El reparto de agua oscilaba si dos compuertas daban a la misma zona.

## Siguientes tres tareas
1. Que juegue alguien que no lo conozca y anotar dónde se para. Hasta ahora solo han probado agentes y guiones.
2. Probarlo en un móvil de verdad, en Firefox y en Safari, y escuchar los sonidos: solo se ha usado Chromium.
3. El solucionador nunca prueba a reabrir una compuerta: comprobar si alguna misión se resuelve mucho mejor así.
