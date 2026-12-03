"""Migration : une base créée avec l'ancien schéma reçoit les nouvelles colonnes sans perte de données."""

from __future__ import annotations

from pathlib import Path

from sqlalchemy import create_engine, inspect, text
from sqlalchemy.orm import Session

from app.db import TransactionCopy, make_session_factory
from tests.conftest import build, make_settings


def _old_schema(path: Path) -> None:
    engine = create_engine(f"sqlite:///{path}")
    with engine.begin() as conn:
        conn.execute(text("CREATE TABLE transactions_copy (id VARCHAR(36) PRIMARY KEY, date VARCHAR(10), updated_at VARCHAR(40), payload JSON)"))
        conn.execute(text("CREATE TABLE budgets_copy (id VARCHAR(64) PRIMARY KEY, payload JSON)"))
        conn.execute(text("CREATE TABLE devices (id INTEGER PRIMARY KEY, token_hash VARCHAR(128) UNIQUE, created_at DATETIME)"))
        conn.execute(text("INSERT INTO transactions_copy VALUES ('t-1', '2026-12-02', '2026-12-02T10:00:00.000Z', '{\"id\": \"t-1\", \"amount\": 5}')"))
        conn.execute(text("CREATE TABLE email_jobs (id VARCHAR(120) PRIMARY KEY, kind VARCHAR(24), to_address VARCHAR(254), subject VARCHAR(200), html TEXT, receipt_number VARCHAR(32), status VARCHAR(16), attempts INTEGER, next_attempt_at DATETIME, created_at DATETIME, sent_at DATETIME, last_error VARCHAR(64))"))
    engine.dispose()


def test_old_database_gains_the_new_columns_and_keeps_its_rows(tmp_path: Path) -> None:
    path = tmp_path / "ancienne.db"
    _old_schema(path)
    factory = make_session_factory(create_engine(f"sqlite:///{path}"))
    engine = factory.kw["bind"]
    columns = {column["name"] for column in inspect(engine).get_columns("transactions_copy")}
    assert "user_id" in columns
    assert {"users", "otp_codes", "auth_sessions", "profile_copy"} <= set(inspect(engine).get_table_names())
    with Session(engine) as session:
        row = session.get(TransactionCopy, "t-1")
        assert row is not None and row.payload == {"id": "t-1", "amount": 5} and row.user_id is None


def test_migration_is_idempotent(tmp_path: Path) -> None:
    path = tmp_path / "deux-fois.db"
    _old_schema(path)
    make_session_factory(create_engine(f"sqlite:///{path}"))
    make_session_factory(create_engine(f"sqlite:///{path}"))  # second démarrage : aucune erreur


def test_several_origins_are_allowed_for_cors() -> None:
    settings = make_settings(allowed_origin="https://a.example.test, https://b.example.test/")
    assert settings.origins == ["https://a.example.test", "https://b.example.test"]
    harness = build(settings)
    with harness.client:
        response = harness.client.options(
            "/v1/health",
            headers={"Origin": "https://b.example.test", "Access-Control-Request-Method": "GET"},
        )
        assert response.headers.get("access-control-allow-origin") == "https://b.example.test"
        refused = harness.client.options(
            "/v1/health",
            headers={"Origin": "https://intrus.example.test", "Access-Control-Request-Method": "GET"},
        )
        assert "access-control-allow-origin" not in refused.headers
