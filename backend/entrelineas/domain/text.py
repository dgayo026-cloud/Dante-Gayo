"""Comparar textos escritos a mano, sin tildes, mayúsculas ni espacios de más, y comprobar los que llegan de fuera."""

from __future__ import annotations

import math
import re
import unicodedata
from typing import Any


def fold(value: object) -> str:
    plain = "".join(c for c in unicodedata.normalize("NFKD", str(value or "")) if not unicodedata.combining(c))
    return " ".join(plain.casefold().split())


def slug(value: object) -> str:
    return re.sub(r"[^a-z0-9]+", "_", fold(value)).strip("_")


def matches_words(query: str, *haystack: object) -> bool:
    """Todas las palabras de la búsqueda aparecen en alguno de los textos."""
    text = fold(" ".join(str(h) for h in haystack if h))
    return all(word in text for word in fold(query).split())


def storable(value: Any) -> bool:
    """¿Se puede guardar y volver a enviar? Un infinito o medio carácter en un solo dato dejaría sin leer la lista entera."""
    if isinstance(value, str):
        return value.isascii() or not any("\ud800" <= c <= "\udfff" for c in value)
    if isinstance(value, float):
        return math.isfinite(value)
    if isinstance(value, dict):
        return all(storable(k) and storable(v) for k, v in value.items())
    return all(map(storable, value)) if isinstance(value, list | tuple) else True
