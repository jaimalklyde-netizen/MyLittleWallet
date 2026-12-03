"""Notifications push : abonnement, envoi et retrait des abonnements expirés (aucun appel réseau réel)."""

from __future__ import annotations

from typing import Any

import pytest

from app import main as main_module
from tests.conftest import Harness, make_settings, build, new_token

VAPID = {"vapid_private_key": "cle-privee-de-test", "vapid_public_key": "cle-publique-de-test", "vapid_subject": "mailto:test@example.com"}
ENDPOINT = "https://push.example.test/abonnement/1"
KEYS = {"p256dh": "p" * 40, "auth": "a" * 12}


@pytest.fixture
def pushed() -> Any:
    h = build(make_settings(**VAPID))
    token = new_token()
    with h.client:
        assert h.client.post("/v1/device/register", headers=h.auth(token)).status_code == 200
        yield h, token


def test_push_refused_when_not_configured(registered: tuple[Harness, str]) -> None:
    h, token = registered
    body = {"endpoint": ENDPOINT, "keys": KEYS}
    assert h.client.post("/v1/push/subscribe", json=body, headers=h.auth(token)).status_code == 503


def test_subscribe_then_alert_sends_to_each_subscription(pushed: tuple[Harness, str], monkeypatch: pytest.MonkeyPatch) -> None:
    h, token = pushed
    sent: list[tuple[str, dict[str, Any]]] = []

    def fake_send(subscription: dict[str, Any], payload: dict[str, Any], private_key: str, subject: str) -> int:
        assert private_key == VAPID["vapid_private_key"] and subject == VAPID["vapid_subject"]
        sent.append((subscription["endpoint"], payload))
        return 201

    monkeypatch.setattr(main_module, "send_web_push", fake_send)
    assert h.client.post("/v1/push/subscribe", json={"endpoint": ENDPOINT, "keys": KEYS}, headers=h.auth(token)).status_code == 200
    # Même abonnement envoyé deux fois : une seule ligne.
    assert h.client.post("/v1/push/subscribe", json={"endpoint": ENDPOINT, "keys": KEYS}, headers=h.auth(token)).status_code == 200

    alert = {"title": "MyLittleWallet", "body": "Dépenses atteintes à 80 % des entrées.", "tag": "income|2026-12|80"}
    response = h.client.post("/v1/push/alert", json=alert, headers=h.auth(token))
    assert response.status_code == 200
    assert response.json() == {"sent": 1, "removed": 0}
    assert sent == [(ENDPOINT, alert)]


def test_expired_subscription_is_removed(pushed: tuple[Harness, str], monkeypatch: pytest.MonkeyPatch) -> None:
    h, token = pushed
    h.client.post("/v1/push/subscribe", json={"endpoint": ENDPOINT, "keys": KEYS}, headers=h.auth(token))
    monkeypatch.setattr(main_module, "send_web_push", lambda *args, **kwargs: 410)
    alert = {"title": "MyLittleWallet", "body": "Test.", "tag": "t"}
    assert h.client.post("/v1/push/alert", json=alert, headers=h.auth(token)).json() == {"sent": 0, "removed": 1}
    assert h.client.post("/v1/push/alert", json=alert, headers=h.auth(token)).json() == {"sent": 0, "removed": 0}


def test_rejects_non_https_endpoint(pushed: tuple[Harness, str]) -> None:
    h, token = pushed
    response = h.client.post("/v1/push/subscribe", json={"endpoint": "http://insecure.example.test/x", "keys": KEYS}, headers=h.auth(token))
    assert response.status_code == 400


def test_push_requires_device_token(pushed: tuple[Harness, str]) -> None:
    h, _ = pushed
    assert h.client.post("/v1/push/alert", json={"title": "a", "body": "b", "tag": "c"}).status_code == 401
