"""Entre Líneas: análisis de vídeo de fútbol en local."""

import os

__version__ = "0.1.0"

# ONNX Runtime manda datos de uso a Microsoft si no se le dice que no antes de cargarlo. Aquí todo es local; los procesos hijos lo heredan.
os.environ.setdefault("ORT_DISABLE_TELEMETRY", "1")
