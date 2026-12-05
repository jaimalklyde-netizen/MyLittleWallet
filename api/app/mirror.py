"""Copie de secours sur Google Sheets, écrite par le serveur (script Apps Script « écriture seule »).

L'appareil reste la source principale : l'application ne lit jamais cette copie. Elle ne sert qu'en cas de perte
ou de casse de l'appareil. Chaque modification d'un compte planifie une copie ; les modifications proches dans le temps
sont regroupées (au plus une copie par compte et par délai). Rien n'est journalisé avec les données ni l'adresse du script.
"""

from __future__ import annotations

import asyncio
import logging
from collections.abc import Callable
from datetime import datetime, timezone
from typing import Any

import httpx

log = logging.getLogger("mylittlewallet.sheets")

MIRROR_DELAY_SECONDS = 20.0
MIRROR_ATTEMPTS = 3
MIRROR_RETRY_SECONDS = 5.0
MIRROR_TIMEOUT_SECONDS = 30.0
# Réponse attendue du script quand la copie est écrite.
MIRROR_OK = "ok"


def tabs_from_pull(rows: dict[str, Any]) -> dict[str, list[dict[str, Any]]]:
    """Onglets de la copie, à partir de ce que le serveur garde pour le compte (même forme que la reprise)."""
    mashia = [{"kind": item.get("kind"), **(item.get("row") or {})} for item in rows.get("mashia", [])]
    records = [
        {"store": item.get("store"), "id": item.get("id"), "updatedAt": item.get("updatedAt"), "deletedAt": item.get("deletedAt"), **(item.get("payload") or {})}
        for item in rows.get("records", [])
    ]
    profile = rows.get("profile")
    settings: list[dict[str, Any]] = []
    categories: list[dict[str, Any]] = []
    if profile:
        payload = dict(profile.get("payload") or {})
        categories = list(payload.pop("categories", None) or [])
        settings = [{"champ": "mise à jour", "valeur": profile.get("updatedAt")}]
        settings += [{"champ": key, "valeur": value} for key, value in payload.items()]
    return {
        "Mouvements": list(rows.get("transactions", [])),
        "Catégories": categories,
        "Budgets": list(rows.get("budgets", [])),
        "Mashia": mashia,
        "Enregistrements": records,
        "Réglages": settings,
    }


class SheetsMirror:
    """Planifie et envoie les copies. `snapshot(user_id)` renvoie les onglets à écrire, lus au moment de l'envoi.
    Chaque copie porte l'adresse du compte : le script range les onglets par compte."""

    def __init__(
        self,
        url: str,
        token: str,
        client: httpx.AsyncClient,
        snapshot: Callable[[str], dict[str, list[dict[str, Any]]]],
        *,
        delay: float = MIRROR_DELAY_SECONDS,
        retry_delay: float = MIRROR_RETRY_SECONDS,
    ) -> None:
        self._url = url
        self._token = token
        self._client = client
        self._snapshot = snapshot
        self._delay = delay
        self._retry_delay = retry_delay
        self._pending: set[str] = set()
        self._tasks: set[asyncio.Task[None]] = set()

    @property
    def enabled(self) -> bool:
        return bool(self._url and self._token)

    def schedule(self, user_id: str, account: str) -> None:
        """Demande une copie du compte. Sans effet si la copie est désactivée ou déjà prévue pour ce compte."""
        if not self.enabled or user_id in self._pending:
            return
        self._pending.add(user_id)
        task = asyncio.get_running_loop().create_task(self._run(user_id, account))
        self._tasks.add(task)
        task.add_done_callback(self._tasks.discard)

    async def _run(self, user_id: str, account: str) -> None:
        await asyncio.sleep(self._delay)
        # Retiré avant la lecture : une modification arrivée pendant l'envoi planifie une nouvelle copie.
        self._pending.discard(user_id)
        await self.push(user_id, account)

    async def push(self, user_id: str, account: str) -> bool:
        """Envoie une copie complète du compte. Renvoie True si le script a confirmé l'écriture."""
        body = {
            "token": self._token,
            "compte": account,
            "exportedAt": datetime.now(timezone.utc).isoformat(),
            "tabs": self._snapshot(user_id),
        }
        for attempt in range(1, MIRROR_ATTEMPTS + 1):
            try:
                response = await self._client.post(self._url, json=body, timeout=MIRROR_TIMEOUT_SECONDS, follow_redirects=True)
            except httpx.HTTPError:
                log.warning("copie Google Sheets : échec réseau (tentative %s)", attempt)
            else:
                if response.status_code < 300 and response.text.strip() == MIRROR_OK:
                    return True
                # Refus du script (jeton erroné, par exemple) : inutile de réessayer.
                if response.status_code < 500:
                    log.warning("copie Google Sheets refusée (statut %s)", response.status_code)
                    return False
                log.warning("copie Google Sheets : statut %s (tentative %s)", response.status_code, attempt)
            if attempt < MIRROR_ATTEMPTS:
                await asyncio.sleep(self._retry_delay)
        return False
