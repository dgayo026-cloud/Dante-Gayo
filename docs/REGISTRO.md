# Registro del proyecto

Decisiones, órdenes comprobadas, resultados y siguiente hito. Lo que no aparece aquí como comprobado no lo está.

## Decisiones

| Decisión | Por qué | Cómo se revierte |
|---|---|---|
| Todo en local: FastAPI + SQLite + FFmpeg, y React en el navegador | Vídeos privados que no salen del ordenador; se instala sin servicios externos | La API ya separa interfaz y datos; SQLite se cambia en `db.py` |
| Procesos de trabajo aparte, en cuatro carriles (`export`, `media`, `cuts`, `analysis`) | Exportar un clip no espera a un análisis largo ni a que se busquen los planos de un partido entero, y un análisis que falla no cierra la aplicación | `server.Workers` |
| El tiempo de un evento es el del vídeo original, en segundos desde el primer fotograma | Es lo único que no cambia. Minuto y parte se calculan, así que mover el inicio de una parte recoloca todo sin tocar los eventos | — |
| La copia de reproducción conserva los mismos fotogramas y sus tiempos | Permite marcar sobre la copia y cortar del original sin deriva, también con frecuencia variable de móvil | `media/jobs.py` |
| Los clips se cortan recodificando desde el original | Copiar sin recodificar solo corta en fotogramas clave y puede desviarse segundos | — |
| Una acción es un solo evento con atributos | Un pase progresivo completado no cuenta dos veces | — |
| `null` no es 0; el cero observado exige tramo revisado | Evita estadísticas falsas de partes no vistas | — |
| Las propuestas automáticas nunca entran en las cifras hasta confirmarse | Principio del encargo: las conclusiones se comprueban abriendo el vídeo | — |
| Lo confirmado por la persona pertenece a la persona | Un análisis nuevo solo propone donde no hay nada confirmado | — |
| Detector YOLOX (Apache-2.0) y no Ultralytics (AGPL-3.0) | La licencia permite cualquier uso futuro del proyecto | Interfaz `Detector` en `vision/detect.py` |
| Hay un detector básico sin pesos | La aplicación funciona sin descargar nada; sirve además de base de comparación | Perfil `basico` |
| Sin reconocimiento facial: identidad por partido | Encargo y privacidad | — |
| Asistente por reglas, sin modelo de lenguaje | Respuestas con evidencia y sin enviar datos fuera | `reports/assistant.py` explica dónde se conectaría |

## Material de prueba y su origen

- **Vídeo sintético**, generado por `backend/entrelineas/synth/`: jugadores, balón, cámara de grada, cortes y número de
  fotograma dibujado en la imagen. Se conoce la verdad completa. Acredita sincronía, cortes, fórmulas y flujo.
- **No hay vídeo real de grada.** Los sitios con vídeo de licencia libre no son accesibles desde el entorno donde se
  construyó. Por eso la calidad del seguimiento en un partido amateur está **sin medir**.
- Ningún vídeo, peso ni dato personal está en el repositorio.
