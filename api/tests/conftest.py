"""Fixtures : serveur en mémoire, transport HTTP simulé (aucun appel réseau réel)."""

from __future__ import annotations

import secrets
from collections.abc import Callable, Iterator
from dataclasses import dataclass

import httpx
import pytest
from fastapi.testclient import TestClient

from app.config import Settings
from app.main import create_app

PEPPER = "pepper-de-test-" + "x" * 24
ORIGIN = "http://localhost:4190"


def new_token() -> str:
    """256 bits en base64url, comme le téléphone."""
    return secrets.token_urlsafe(32)


@dataclass
class Harness:
    client: TestClient
    settings: Settings

    def auth(self, token: str) -> dict[str, str]:
        return {"X-Device-Token": token}


def make_settings(**overrides: str) -> Settings:
    base = dict(
        database_url="sqlite:///:memory:",
        allowed_origin=ORIGIN,
        device_token_pepper=PEPPER,
        brevo_api_key="",
        email_from="",
        ai_config_path="",
        ai_keys={},
    )
    base.update(overrides)
    return Settings(**base)  # type: ignore[arg-type]


def build(
    settings: Settings | None = None,
    handler: Callable[[httpx.Request], httpx.Response] | None = None,
) -> Harness:
    transport = httpx.MockTransport(handler) if handler else None
    cfg = settings or make_settings()
    app = create_app(cfg, transport=transport, start_background=False)
    return Harness(client=TestClient(app), settings=cfg)


@pytest.fixture
def harness() -> Iterator[Harness]:
    h = build()
    with h.client:
        yield h


@pytest.fixture
def registered(harness: Harness) -> tuple[Harness, str]:
    token = new_token()
    response = harness.client.post("/v1/device/register", headers=harness.auth(token))
    assert response.status_code == 200
    return harness, token
