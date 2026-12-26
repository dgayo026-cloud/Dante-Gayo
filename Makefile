# Órdenes de Entre Líneas. `make` sin argumentos las enumera.
.DEFAULT_GOAL := ayuda
UV := uv run --project backend
PY := cd backend && uv run

.PHONY: ayuda instalar web abrir desarrollo demo modelos prueba prueba-rapida prueba-web e2e e2e-instalar bench copia

ayuda: ## Muestra estas órdenes
	@grep -hE '^[a-z0-9-]+:.*##' $(MAKEFILE_LIST) | awk -F':.*## ' '{printf "  make %-15s %s\n", $$1, $$2}'

instalar: ## Instala dependencias y compila la interfaz
	@command -v ffmpeg >/dev/null || { echo "Falta FFmpeg. En Mac: brew install ffmpeg · En Ubuntu: sudo apt install ffmpeg"; exit 1; }
	@command -v uv >/dev/null || { echo "Falta uv. Instálalo desde https://docs.astral.sh/uv/"; exit 1; }
	cd backend && uv sync
	cd frontend && npm ci && npm run build

web: ## Compila la interfaz
	cd frontend && npm run build

abrir: ## Abre la aplicación en http://127.0.0.1:8765
	$(PY) entrelineas serve

desarrollo: ## API con procesos de análisis + interfaz con recarga en http://127.0.0.1:5173
	@trap 'kill 0' INT TERM EXIT; (cd backend && uv run entrelineas serve) & (cd frontend && npx vite) & wait

demo: ## Crea un partido sintético etiquetado para probar la aplicación
	$(PY) entrelineas demo

modelos: ## Descarga los pesos del detector (Apache-2.0, unos 55 MB)
	$(PY) entrelineas modelos descargar

prueba: ## Todas las pruebas de backend e interfaz
	$(PY) pytest -q
	cd frontend && npx tsc --noEmit && npx vitest run

prueba-rapida: ## Pruebas sin las marcadas como lentas
	$(PY) pytest -q -m "not lento"

prueba-web: ## Tipos y pruebas de la interfaz
	cd frontend && npx tsc --noEmit && npx vitest run

e2e: ## Recorrido completo en un navegador real (la primera vez, antes: make e2e-instalar)
	node e2e/recorrido.mjs

e2e-instalar: ## Navegador para el recorrido (Playwright y Chromium)
	cd e2e && npm install && npx playwright install chromium

bench: ## Benchmark reproducible; resultados en docs/BENCHMARK.md
	$(PY) entrelineas bench

copia: ## Copia de seguridad en la carpeta de datos
	$(PY) entrelineas copia
