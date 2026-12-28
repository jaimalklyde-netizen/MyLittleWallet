"""Démarrage avec une base injoignable : le serveur doit répondre (incident du 28 décembre 2026, quota Neon dépassé)."""

from __future__ import annotations

import pytest
from fastapi.testclient import TestClient
from sqlalchemy.exc import OperationalError

from app import db
from app.config import load_settings
from app.main import create_app


def test_server_starts_without_database(monkeypatch: pytest.MonkeyPatch) -> None:
    def unreachable(_: object) -> None:
        raise OperationalError("connect", {}, Exception("quota"))

    monkeypatch.setattr(db, "migrate_schema", unreachable)
    app = create_app(load_settings(), start_background=False)
    with TestClient(app) as client:
        assert client.get("/v1/health").json()["ok"] is True
