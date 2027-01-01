# Órdenes de Entre Líneas. `make` sin argumentos las enumera.
.DEFAULT_GOAL := ayuda
UV := uv run --project backend
PY := cd backend && uv run
# En Mac, lo de Homebrew antes que otro Node más viejo que ya hubiera, y aunque el terminal no sepa todavía dónde está.
ifneq ($(wildcard /opt/homebrew/bin),)
export PATH := /opt/homebrew/bin:$(PATH)
endif
INTERFAZ := frontend/dist/index.html
# Con la versión de Node en el nombre: los paquetes que instala un Node viejo quedan incompletos, y al cambiarlo hay que repetirlos.
PAQUETES := frontend/node_modules/.instalado-con-$(shell PATH="$(PATH)" node -v 2>/dev/null)

.PHONY: ayuda comprobar instalar web abrir desarrollo demo modelos prueba prueba-rapida prueba-web e2e e2e-instalar bench medidas copia

ayuda: ## Muestra estas órdenes
	@grep -hE '^[a-z0-9-]+:.*##' $(MAKEFILE_LIST) | awk -F':.*## ' '{printf "  make %-15s %s\n", $$1, $$2}'

comprobar:
	@sh herramientas/comprobar.sh

# La interfaz se compila sola la primera vez y cuando cambia, también después de `git pull`.
$(PAQUETES): frontend/package.json frontend/package-lock.json | comprobar
	cd frontend && npm ci --no-fund --no-audit && touch ../$@

$(INTERFAZ): $(PAQUETES) frontend/index.html frontend/vite.config.ts frontend/tsconfig.json $(shell find frontend/src frontend/public -type f) | comprobar
	@echo "Preparando la interfaz. Solo pasa la primera vez y cuando cambia."
	cd frontend && npm run build

instalar: comprobar $(INTERFAZ) ## Instala dependencias y compila la interfaz
	cd backend && uv sync
	@echo "" && echo "  Instalado. Para abrirla: make abrir"

web: ## Compila la interfaz
	cd frontend && npm run build

abrir: comprobar $(INTERFAZ) ## Abre la aplicación en el navegador (http://127.0.0.1:8765)
	$(PY) entrelineas serve --navegador

desarrollo: ## API con procesos de análisis + interfaz con recarga en http://127.0.0.1:5173
	@trap 'kill 0' INT TERM EXIT; (cd backend && uv run entrelineas serve) & (cd frontend && npx vite) & wait

demo: comprobar ## Crea un partido sintético etiquetado para probar la aplicación
	$(PY) entrelineas demo

modelos: comprobar ## Descarga los pesos del detector (Apache-2.0, unos 55 MB)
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
	node e2e/temporada.mjs

e2e-instalar: ## Navegador para el recorrido (Playwright y Chromium)
	cd e2e && npm install && npx playwright install chromium

bench: ## Benchmark reproducible; resultados en docs/BENCHMARK.md
	$(PY) entrelineas bench

medidas: ## Lo que han tardado los trabajos en este ordenador
	$(PY) entrelineas medidas

copia: ## Copia de seguridad en la carpeta de datos
	$(PY) entrelineas copia
