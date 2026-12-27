"""Catálogo de modelos, descarga verificada y qué hay disponible en este equipo.

Los pesos no van en el repositorio ni se bajan solos: `entrelineas modelos descargar` los trae cuando la persona lo pide,
comprueba tamaño y sha256 y los publica en `settings.models_dir` de una vez. Ver docs/MODELOS.md.
"""

from __future__ import annotations

import hashlib
import os
import platform
import sqlite3
import time
import urllib.error
import urllib.request
from collections.abc import Callable
from dataclasses import dataclass
from functools import lru_cache
from pathlib import Path
from typing import Any

import numpy as np
import onnxruntime as ort

from ..config import Settings, get_settings
from ..errors import AppError, Unavailable

_RELEASE = "https://github.com/Megvii-BaseDetection/YOLOX/releases/download/0.1.1rc0/"


@dataclass(frozen=True)
class ModelSpec:
    id: str
    name: str
    version: str
    filename: str
    url: str
    sha256: str
    size_bytes: int
    license: str
    source: str
    input_px: int
    note: str

    def as_run_model(self) -> dict[str, Any]:
        """Forma de AnalysisRun.model."""
        return {"name": self.name, "version": self.version, "source": self.source, "license": self.license, "sha256": self.sha256}


_COCO = "Entrenado con COCO (fotos generales): reconoce personas y balones, no equipos ni dorsales. Medido en cuatro partidos reales de grada: docs/MODELOS.md."
MODELS: dict[str, ModelSpec] = {m.id: m for m in (
    ModelSpec("yolox_tiny", "YOLOX-tiny", "0.1.1rc0", "yolox_tiny.onnx", _RELEASE + "yolox_tiny.onnx",
              "427cc366d34e27ff7a03e2899b5e3671425c262ea2291f88bb942bc1cc70b0f7", 20219662, "Apache-2.0",
              "Megvii-BaseDetection/YOLOX", 416, _COCO),
    ModelSpec("yolox_s", "YOLOX-s", "0.1.1rc0", "yolox_s.onnx", _RELEASE + "yolox_s.onnx",
              "c5c2d13e59ae883e6af3b45daea64af4833a4951c92d116ec270d9ddbe998063", 35858002, "Apache-2.0",
              "Megvii-BaseDetection/YOLOX", 640, _COCO),
)}
BASIC_MODEL = {"name": "Básico (sin modelo)", "version": "1", "source": "Entre Líneas", "license": "La del proyecto", "sha256": ""}


def path_of(model_id: str, settings: Settings) -> Path:
    return settings.models_dir / MODELS[model_id].filename


def is_installed(model_id: str, settings: Settings) -> bool:
    """Comprobación rápida por tamaño. El sha256 se verifica al descargar y al cargar."""
    p = path_of(model_id, settings)
    return p.is_file() and p.stat().st_size == MODELS[model_id].size_bytes


def _sha256(path: Path) -> str:
    with path.open("rb") as f:
        return hashlib.file_digest(f, "sha256").hexdigest()


def manual_instructions(spec: ModelSpec, settings: Settings) -> str:
    return (f"Puedes bajarlo a mano desde {spec.url} y guardarlo como «{spec.filename}» en la carpeta de modelos "
            f"({settings.models_dir}).")


def download(model_id: str, settings: Settings | None = None, *, on_progress: Callable[[float], None] | None = None,
             check: Callable[[], None] | None = None) -> Path:
    """Descarga, verifica y publica un modelo. Si ya está bien, no vuelve a bajarlo."""
    settings = settings or get_settings()
    spec, target = MODELS[model_id], path_of(model_id, settings)
    if is_installed(model_id, settings) and _sha256(target) == spec.sha256:
        return target
    settings.models_dir.mkdir(parents=True, exist_ok=True)
    partial, digest, size = target.with_name(f".{spec.filename}.{os.getpid()}.parcial"), hashlib.sha256(), 0
    try:
        with urllib.request.urlopen(spec.url, timeout=30) as res, partial.open("wb") as out:  # noqa: S310 - URL fija del catálogo
            while block := res.read(1 << 18):
                size += len(block)
                if size > spec.size_bytes:
                    break
                digest.update(block)
                out.write(block)
                if check:
                    check()
                if on_progress:
                    on_progress(size / spec.size_bytes)
        if size != spec.size_bytes or digest.hexdigest() != spec.sha256:
            raise AppError("modelo_alterado", f"El archivo de {spec.name} no coincide con el esperado, así que no se ha instalado. "
                           "Vuelve a intentarlo.", {"bytes": size, "esperados": spec.size_bytes})
        os.replace(partial, target)
    except (urllib.error.URLError, TimeoutError, ConnectionError) as exc:
        raise Unavailable("sin_descarga", f"No se pudo descargar {spec.name}: no hay conexión con el servidor. {manual_instructions(spec, settings)}",
                          type(exc).__name__) from exc
    finally:
        partial.unlink(missing_ok=True)
    return target


# Modelo ONNX mínimo (una operación Identity sobre un float), escrito a mano para comprobar un proveedor sin pesos.
_PROBE_MODEL = (b'\x08\x08:7\n\x10\n\x01x\x12\x01y"\x08Identity\x12\x01pZ\x0f\n\x01x\x12\n\n\x08\x08\x01\x12\x04\n\x02\x08\x01'
                b'b\x0f\n\x01y\x12\n\n\x08\x08\x01\x12\x04\n\x02\x08\x01B\x04\n\x00\x10\r')
_CPU = "CPUExecutionProvider"
_PREFERENCE = ("CoreMLExecutionProvider", "CUDAExecutionProvider", _CPU)
_SAME_OUTPUT = .05           # en celdas de 8 a 32 px para las cajas, y sobre 1 para la confianza


@lru_cache(maxsize=1)
def providers() -> tuple[str, ...]:
    """Proveedores que de verdad arrancan aquí, el preferido primero. ONNX Runtime anuncia algunos que luego no cargan."""
    options = ort.SessionOptions()
    options.log_severity_level = 4
    ok = []
    for name in _PREFERENCE:
        if name not in ort.get_available_providers():
            continue
        try:
            if name in ort.InferenceSession(_PROBE_MODEL, options, providers=[name]).get_providers():
                ok.append(name)
        except Exception:  # noqa: BLE001 - un controlador roto puede lanzar cualquier cosa; ese proveedor no sirve
            continue
    return tuple(ok)


def load_session(model_id: str, settings: Settings | None = None) -> ort.InferenceSession:
    settings = settings or get_settings()
    spec, path = MODELS[model_id], path_of(model_id, settings)
    if not path.is_file():
        raise Unavailable("falta_modelo", f"Falta el modelo {spec.name}. Descárgalo en Ajustes, en Modelos y equipo, "
                          "o usa el perfil Básico, que no lo necesita.", {"model": model_id})
    if _sha256(path) != spec.sha256:
        raise AppError("modelo_alterado", f"El archivo de {spec.name} está dañado o no es el original. Bórralo y descárgalo otra vez.",
                       {"model": model_id})
    return _best_session(path, spec.input_px)


def _session(path: Path, *names: str) -> ort.InferenceSession:
    options = ort.SessionOptions()
    options.log_severity_level = 3
    return ort.InferenceSession(str(path), options, providers=list(names))


def _best_session(path: Path, px: int) -> ort.InferenceSession:
    """La aceleradora, solo si con este modelo da lo mismo que la CPU y no tarda más. Las medidas del proyecto son en CPU."""
    cpu = _session(path, _CPU)
    image = np.random.default_rng(0).uniform(0, 255, (1, 3, px, px)).astype(np.float32)
    expected = None
    for name in (n for n in providers() if n != _CPU):
        try:
            if expected is None:
                expected, base = _timed(cpu, image)
            other = _session(path, name, _CPU)
            got, took = _timed(other, image)
            if got.shape == expected.shape and np.abs(got - expected).max() <= _SAME_OUTPUT and took <= base:
                return other
        except Exception:  # noqa: BLE001 - como en `providers`: si la aceleradora falla de cualquier forma, queda la CPU
            continue
    return cpu


def _timed(session: ort.InferenceSession, image: np.ndarray) -> tuple[np.ndarray, float]:
    """Resultado y segundos de la mejor de tres; la primera, que compila, no cuenta."""
    name, best = session.get_inputs()[0].name, float("inf")
    session.run(None, {name: image})
    for _ in range(3):
        t0 = time.perf_counter()
        out = session.run(None, {name: image})[0]
        best = min(best, time.perf_counter() - t0)
    return out, best


def _memory_gb() -> float | None:
    try:
        return round(os.sysconf("SC_PAGE_SIZE") * os.sysconf("SC_PHYS_PAGES") / 1024**3, 1)
    except (ValueError, OSError, AttributeError):
        return None


def hardware_info(settings: Settings | None = None, conn: sqlite3.Connection | None = None) -> dict[str, Any]:
    """Forma `Hardware` de types.ts. Con `conn`, el coste de cada perfil sale de los análisis hechos en este equipo."""
    from . import profiles

    settings = settings or get_settings()
    return {
        "providers": list(providers()), "cpu_count": os.cpu_count() or 1, "memory_gb": _memory_gb(),
        "platform": f"{platform.system()} {platform.machine()}",
        "models": [{"id": m.id, "name": m.name, "license": m.license, "source": m.source, "installed": is_installed(m.id, settings),
                    "size_mb": round(m.size_bytes / 1e6, 1), "note": m.note} for m in MODELS.values()],
        "profiles": profiles.available(settings, conn),
    }


def cli(action: str, settings: Settings | None = None) -> int:
    settings = settings or get_settings()
    failed = False
    for spec in MODELS.values():
        size = f"{spec.size_bytes / 1e6:.0f} MB, {spec.license}"
        if action == "descargar":
            try:
                download(spec.id, settings, on_progress=lambda f, n=spec.name: print(f"\r{n}: {f:.0%}", end="", flush=True))
                print(f"\r{spec.name}: listo y verificado ({size})")
            except AppError as exc:
                failed = True
                print(f"\r{spec.name}: {exc.message}")
        else:
            print(f"{spec.name}: {'instalado' if is_installed(spec.id, settings) else 'sin descargar'} ({size})")
    if action == "estado":
        print("Proveedores de cálculo que funcionan aquí: " + ", ".join(p.removesuffix("ExecutionProvider") for p in providers()))
        print("Sin modelos se puede usar el perfil «Básico (sin modelo)».")
    return 1 if failed else 0
