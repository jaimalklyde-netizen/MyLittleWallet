"""Schémas de sortie de l'IA (cahier, sections 10, 15 et 16).

Toute réponse doit respecter un schéma. Une réponse invalide n'est jamais montrée : le routeur essaie un autre modèle.
Règles : pas d'emoji, montants entiers, recommandation avec un chiffre et une action (section 9).
"""

from __future__ import annotations

import re
from typing import Any

_EMOJI_RE = re.compile("[\U0001f000-\U0001faff☀-➿]")
_DIGIT_RE = re.compile(r"\d")
MAX_AMOUNT = 10**12
ASSIST_KINDS = ("expense", "income", "answer", "unknown")


def has_emoji(text: str) -> bool:
    return _EMOJI_RE.search(text) is not None


def _is_int(value: Any) -> bool:
    return isinstance(value, int) and not isinstance(value, bool)


def _clean_text(value: Any, max_len: int) -> str | None:
    if not isinstance(value, str):
        return None
    text = value.strip()
    if not text or len(text) > max_len or has_emoji(text):
        return None
    return text


def validate_assist(obj: Any) -> dict[str, Any]:
    """Interprétation d'une phrase : une dépense, une entrée, une réponse ou « je ne sais pas »."""
    if not isinstance(obj, dict) or obj.get("kind") not in ASSIST_KINDS:
        raise ValueError("kind")
    kind = obj["kind"]
    if kind in ("expense", "income"):
        amount = obj.get("amount")
        if not _is_int(amount) or not 1 <= amount <= MAX_AMOUNT:
            raise ValueError("amount")
        motif = obj.get("motif", "")
        if motif is None:
            motif = ""
        motif_clean = _clean_text(motif, 80) if motif else ""
        if motif_clean is None:
            raise ValueError("motif")
        return {"kind": kind, "amount": amount, "motif": motif_clean}
    if kind == "answer":
        answer = _clean_text(obj.get("answer"), 600)
        if answer is None:
            raise ValueError("answer")
        return {"kind": kind, "answer": answer}
    return {"kind": "unknown"}


def validate_recommendations(obj: Any) -> list[dict[str, Any]]:
    """Conseils : chaque conseil a un fait chiffré, une économie et une action. Les autres sont écartés."""
    items = obj.get("recommendations") if isinstance(obj, dict) else None
    if not isinstance(items, list):
        raise ValueError("recommendations")
    kept: list[dict[str, Any]] = []
    for item in items[:5]:
        if not isinstance(item, dict):
            continue
        fact = _clean_text(item.get("fact"), 300)
        action = _clean_text(item.get("action"), 300)
        saving = item.get("saving")
        if fact is None or action is None or not _DIGIT_RE.search(fact):
            continue
        if not _is_int(saving) or not 0 <= saving <= MAX_AMOUNT:
            continue
        kept.append({"fact": fact, "saving": saving, "action": action})
    if not kept:
        raise ValueError("vide")
    return kept
