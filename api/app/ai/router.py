"""Routeur d'IA (cahier, section 15).

Ordre de choix d'un modèle :
1. capacité requise (sortie JSON) ;
2. gratuité, si le réglage « gratuit uniquement » est actif (par défaut) ;
3. écarter les modèles sans clé, en panne (disjoncteur ouvert) ou au quota épuisé ;
4. trier par priorité, puis par latence moyenne observée.

Quota dépassé : le modèle est écarté une heure. Trois échecs consécutifs : écarté dix minutes.
Cache : une requête identique (après normalisation) garde sa réponse vingt-quatre heures.
Journal : fournisseur, modèle, statut, durée, tokens. Jamais le contenu de la requête ni de la réponse.
"""

from __future__ import annotations

import hashlib
import json
import logging
import re
import time
from collections import OrderedDict
from collections.abc import Callable
from dataclasses import dataclass
from typing import Any

import httpx

from .adapters import ProviderCall, ProviderError, call_anthropic, call_gemini, call_openai_compatible

logger = logging.getLogger("mlw.ai")

REQUIRED_FIELDS = ("id", "provider", "model", "base_url", "capabilities", "free", "priority", "enabled")
CACHE_TTL_SECONDS = 24 * 3600
QUOTA_COOLDOWN_SECONDS = 3600
BREAKER_THRESHOLD = 3
BREAKER_SECONDS = 600
CACHE_SIZE = 500


@dataclass(frozen=True)
class ModelSpec:
    id: str
    provider: str
    model: str
    base_url: str
    capabilities: tuple[str, ...]
    free: bool
    priority: int
    enabled: bool


def load_models(path: str) -> list[ModelSpec]:
    with open(path, encoding="utf-8") as handle:
        document = json.load(handle)
    models: list[ModelSpec] = []
    for entry in document.get("models", []):
        missing = [name for name in REQUIRED_FIELDS if name not in entry]
        if missing:
            raise ValueError(f"modele_incomplet:{entry.get('id', '?')}:{','.join(missing)}")
        models.append(
            ModelSpec(
                id=str(entry["id"]),
                provider=str(entry["provider"]),
                model=str(entry["model"]),
                base_url=str(entry["base_url"]),
                capabilities=tuple(str(c) for c in entry["capabilities"]),
                free=bool(entry["free"]),
                priority=int(entry["priority"]),
                enabled=bool(entry["enabled"]),
            )
        )
    return models


@dataclass
class _State:
    failures: int = 0
    open_until: float = 0.0
    cooldown_until: float = 0.0
    latency_ms: float | None = None
    last_status: str = "inconnu"


def _parse_json(text: str) -> Any:
    stripped = text.strip()
    if stripped.startswith("```"):
        stripped = re.sub(r"^```(?:json)?\s*|\s*```$", "", stripped)
    return json.loads(stripped)


def _normalize(text: str) -> str:
    return " ".join(text.lower().split())


class AIRouter:
    def __init__(
        self,
        models: list[ModelSpec],
        keys: dict[str, str],
        client: httpx.AsyncClient,
        *,
        free_only: bool = True,
        timeout: float = 20.0,
        clock: Callable[[], float] = time.monotonic,
    ) -> None:
        self._models = [m for m in models if m.enabled]
        self._keys = {provider: key for provider, key in keys.items() if key}
        self._client = client
        self._free_only = free_only
        self._timeout = timeout
        self._clock = clock
        self._state: dict[str, _State] = {m.id: _State() for m in self._models}
        self._cache: OrderedDict[str, tuple[float, Any]] = OrderedDict()

    # ---- sélection -------------------------------------------------------

    def _eligible(self, capability: str) -> list[ModelSpec]:
        return [
            m
            for m in self._models
            if capability in m.capabilities and (m.free or not self._free_only) and m.provider in self._keys
        ]

    def usable(self, capability: str = "json") -> list[ModelSpec]:
        now = self._clock()
        ready = []
        for spec in self._eligible(capability):
            state = self._state[spec.id]
            if now < state.open_until or now < state.cooldown_until:
                continue
            ready.append(spec)
        ready.sort(key=lambda m: (m.priority, self._state[m.id].latency_ms or 0.0))
        return ready

    def is_available(self, capability: str = "json") -> bool:
        return bool(self.usable(capability))

    # ---- appel et bilan --------------------------------------------------

    async def _call(self, spec: ModelSpec, system: str, user: str) -> ProviderCall:
        key = self._keys[spec.provider]
        if spec.provider == "gemini":
            return await call_gemini(self._client, api_key=key, model=spec.model, system=system, user=user, timeout=self._timeout)
        if spec.provider == "anthropic":
            return await call_anthropic(self._client, api_key=key, model=spec.model, system=system, user=user, timeout=self._timeout)
        return await call_openai_compatible(
            self._client,
            base_url=spec.base_url,
            api_key=key,
            model=spec.model,
            system=system,
            user=user,
            timeout=self._timeout,
        )

    def _record_error(self, spec: ModelSpec, kind: str) -> None:
        state = self._state[spec.id]
        now = self._clock()
        state.last_status = kind
        if kind == "quota":
            state.cooldown_until = now + QUOTA_COOLDOWN_SECONDS
            return
        state.failures += 1
        if state.failures >= BREAKER_THRESHOLD:
            state.open_until = now + BREAKER_SECONDS
            state.failures = 0

    def _record_success(self, spec: ModelSpec, elapsed_ms: float) -> None:
        state = self._state[spec.id]
        state.failures = 0
        state.last_status = "ok"
        state.latency_ms = elapsed_ms if state.latency_ms is None else 0.8 * state.latency_ms + 0.2 * elapsed_ms

    def _log(self, spec: ModelSpec, status: str, started: float, tokens: int | None = None) -> None:
        elapsed = int((self._clock() - started) * 1000)
        logger.info("ai provider=%s model=%s status=%s ms=%d tokens=%s", spec.provider, spec.model, status, elapsed, tokens)

    # ---- cache -----------------------------------------------------------

    def _cache_key(self, task: str, user: str) -> str:
        return hashlib.sha256(f"{task}|{_normalize(user)}".encode("utf-8")).hexdigest()

    def _cache_get(self, key: str) -> Any | None:
        entry = self._cache.get(key)
        if entry is None:
            return None
        expires, value = entry
        if self._clock() >= expires:
            self._cache.pop(key, None)
            return None
        return value

    def _cache_put(self, key: str, value: Any) -> None:
        self._cache[key] = (self._clock() + CACHE_TTL_SECONDS, value)
        self._cache.move_to_end(key)
        while len(self._cache) > CACHE_SIZE:
            self._cache.popitem(last=False)

    # ---- API publique ----------------------------------------------------

    async def ask_json(
        self,
        *,
        task: str,
        system: str,
        user: str,
        validator: Callable[[Any], Any],
    ) -> Any | None:
        """Renvoie la valeur validée, ou None si aucun modèle n'a répondu correctement (repli côté appelant)."""
        cache_key = self._cache_key(task, user)
        cached = self._cache_get(cache_key)
        if cached is not None:
            return cached
        for spec in self.usable("json"):
            started = self._clock()
            try:
                call = await self._call(spec, system, user)
            except ProviderError as exc:
                self._record_error(spec, exc.kind)
                self._log(spec, exc.kind if exc.status is None else f"{exc.status}:{exc.kind}", started)
                continue
            try:
                value = validator(_parse_json(call.text))
            except (ValueError, TypeError, json.JSONDecodeError):
                self._record_error(spec, "format")
                self._log(spec, "format_invalide", started, call.tokens)
                continue
            self._record_success(spec, (self._clock() - started) * 1000)
            self._log(spec, "ok", started, call.tokens)
            self._cache_put(cache_key, value)
            return value
        return None

    async def health_check(self) -> dict[str, str]:
        """Appel léger sur les seuls modèles en disjoncteur, pour remettre en service ceux qui répondent.

        Les modèles en service ne sont pas appelés, ni ceux dont le quota est épuisé : le contrôle consommait à lui seul
        le quota gratuit de la journée.
        """
        report: dict[str, str] = {}
        for spec in self._eligible("json"):
            started = self._clock()
            if started >= self._state[spec.id].open_until or started < self._state[spec.id].cooldown_until:
                continue
            try:
                await self._call(spec, "Réponds uniquement en JSON.", '{"ok": true}')
            except ProviderError as exc:
                self._record_error(spec, exc.kind)
                report[spec.id] = exc.kind
                self._log(spec, exc.kind, started)
                continue
            state = self._state[spec.id]
            state.failures = 0
            state.open_until = 0.0
            self._record_success(spec, (self._clock() - started) * 1000)
            report[spec.id] = "ok"
            self._log(spec, "ok", started)
        return report

    def status(self) -> dict[str, Any]:
        """État sans secret, pour le tableau de bord serveur."""
        now = self._clock()
        return {
            spec.id: {
                "provider": spec.provider,
                "available": spec.id in {m.id for m in self.usable("json")},
                "breakerOpen": now < self._state[spec.id].open_until,
                "quotaCooldown": now < self._state[spec.id].cooldown_until,
                "lastStatus": self._state[spec.id].last_status,
            }
            for spec in self._eligible("json")
        }
