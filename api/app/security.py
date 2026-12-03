"""Jeton d'appareil (cahier, section 19) et limites de débit.

Le jeton fait 256 bits, généré sur l'appareil. Le serveur ne garde que son empreinte HMAC,
calculée avec un poivre (DEVICE_TOKEN_PEPPER) qui ne figure jamais dans la base.
"""

from __future__ import annotations

import hashlib
import hmac
import re
import threading
import time
from collections import defaultdict, deque

_TOKEN_RE = re.compile(r"[A-Za-z0-9_-]{43,64}")


def is_valid_token_format(token: str) -> bool:
    """256 bits en base64url sans remplissage font 43 caractères."""
    return _TOKEN_RE.fullmatch(token) is not None


def hash_token(token: str, pepper: str) -> str:
    return hmac.new(pepper.encode("utf-8"), token.encode("utf-8"), hashlib.sha256).hexdigest()


class RateLimiter:
    """Fenêtre glissante par clé (appareil et famille de routes). Mémoire du processus."""

    def __init__(self, clock=time.monotonic) -> None:
        self._clock = clock
        self._hits: dict[str, deque[float]] = defaultdict(deque)
        self._lock = threading.Lock()

    def allow(self, key: str, limit: int, window_seconds: float) -> bool:
        now = self._clock()
        with self._lock:
            hits = self._hits[key]
            while hits and now - hits[0] > window_seconds:
                hits.popleft()
            if len(hits) >= limit:
                return False
            hits.append(now)
            return True
