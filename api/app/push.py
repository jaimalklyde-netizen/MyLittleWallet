"""Notifications push (Web Push, clés VAPID). Un envoi par abonnement ; un abonnement expiré est renvoyé à l'appelant pour suppression."""

from __future__ import annotations

import json
from typing import Any

from pywebpush import WebPushException, webpush

PUSH_TTL_SECONDS = 86400


def normalize_private_key(raw: str) -> str:
    """La clé privée peut arriver sur une seule ligne, avec « \\n » à la place des retours à la ligne."""
    return raw.replace("\\n", "\n")


def send_web_push(subscription: dict[str, Any], payload: dict[str, Any], private_key: str, subject: str) -> int:
    """Renvoie le code HTTP du service de push (201 = accepté). Ne lève pas : une erreur renvoie son code."""
    try:
        response = webpush(
            subscription_info=subscription,
            data=json.dumps(payload),
            vapid_private_key=normalize_private_key(private_key),
            vapid_claims={"sub": subject},
            ttl=PUSH_TTL_SECONDS,
        )
        return response.status_code
    except WebPushException as exc:
        return exc.response.status_code if exc.response is not None else 0
