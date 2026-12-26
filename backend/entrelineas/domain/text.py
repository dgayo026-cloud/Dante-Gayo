"""Comparar textos escritos a mano: sin tildes, sin mayúsculas y sin espacios de más."""

from __future__ import annotations

import re
import unicodedata


def fold(value: object) -> str:
    plain = "".join(c for c in unicodedata.normalize("NFKD", str(value or "")) if not unicodedata.combining(c))
    return " ".join(plain.casefold().split())


def slug(value: object) -> str:
    return re.sub(r"[^a-z0-9]+", "_", fold(value)).strip("_")


def matches_words(query: str, *haystack: object) -> bool:
    """Todas las palabras de la búsqueda aparecen en alguno de los textos."""
    text = fold(" ".join(str(h) for h in haystack if h))
    return all(word in text for word in fold(query).split())
