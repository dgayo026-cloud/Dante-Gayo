# La Línea de la Marea

Juego de estrategia por turnos para el navegador. El mar entra en una ciudad de la costa y tú diriges su red de metro: unos pocos trenes, compuertas, bombas y menos de una hora para llevar a la gente a los refugios.

Todo se ejecuta en tu ordenador. No hay servidor, cuentas ni conexiones externas.

## Abrir el juego

Hace falta Node 20.19 o posterior.

```bash
npm install
```
```bash
npm run dev
```

Se abre en http://localhost:5190. Si ese puerto está ocupado, usa el que indique la terminal.

**Sin servidor:** `npm run build:unico` deja el juego entero en `dist-unico/index.html`, que se abre con doble clic.

## Cómo se juega

1. Elige un tren abajo (o con su número) y pulsa en el plano la estación a la que quieres mandarlo. Al llegar recoge a quien espera, o descarga si es un refugio.
2. Mira la previsión: dice qué pasará este turno y los próximos si no cambias nada.
3. Si hace falta, da órdenes de campo: cerrar una compuerta, arrancar una bomba o ceder corriente a otro sector. Las intervenciones por turno son limitadas.
4. Pulsa **Avanzar turno** (o `A`). El agua sube, los trenes se mueven y la partida se guarda sola.

El plano es una ciudad en 3D que se maneja como un mapa: arrastra para moverla, rueda o pellizco para acercar, botón derecho (o dos dedos) para girar e inclinar, `0` para encuadrarla entera. En **Ajustes** se cambian la sensibilidad de la cámara y, si el equipo va justo, el paso al plano en 2D. Sin WebGL 2 se usa el de 2D.

Ganas si salvas a las personas que pide la misión antes del último turno. En **Cómo se juega** están las reglas y los atajos de teclado.

## Qué hay

- **Campaña:** seis misiones que se abren en orden, con dos dificultades y mejores marcas.
- **Retos:** tres problemas cortos de cinco a ocho turnos.
- **Turno libre:** una ciudad por semilla, con código para compartirla y un reto por fecha.
- **Repeticiones:** ver, exportar e importar partidas, y probar otra decisión desde cualquier turno.
- **Editor:** duplicar una misión, cambiarla, validarla, probarla y exportarla. Hay un ejemplo en `ejemplos/`.

## Comprobaciones

| Orden | Qué hace |
|---|---|
| `npm test` | Pruebas del motor, el guardado, la validación, los niveles y el editor |
| `npm run catalogo` | Valida cada nivel, repite sus partidas de referencia y señala el primer turno que no cuadre |
| `npm run simular` | Juega un lote de mapas de Turno libre con varias estrategias, sin interfaz |
| `npm run e2e` | Juega en Chromium. Necesita Playwright instalado aparte |
| `npm run build` | Comprueba los tipos y compila en `dist/` |

## Dónde está cada cosa

- `src/engine/`: reglas, sin nada de pantalla. `resolveTurn` resuelve un turno a partir del estado y las órdenes.
- `src/scenarios/`: misiones, partidas de referencia, validación y generador.
- `src/persistence/`: formato de los ficheros y guardado en el navegador.
- `src/ui/`: pantallas. `src/text/es.ts` reúne los textos que salen del motor.
- `src/ui/map/`: el plano. `stage.ts` une la cámara (`view3d/rig.ts`), los gestos (`view3d/gestures.ts`) y el dibujo, en 3D (`view3d/scene.ts`, WebGL 2 sin librerías) o en 2D (`flat.ts`). Estaciones, trenes y compuertas son botones HTML colocados encima.
- `docs/`: qué enseñan las simulaciones de Turno libre.
- `PROGRESO.md`: por dónde seguir.
