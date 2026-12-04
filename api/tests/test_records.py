"""Copie par compte des données locales hors transactions : lexique, budgets, alertes, historique de l'assistant.

Règles testées : isolation par compte, dernière version gagnante, suppression = marque (rien n'est effacé),
et les données survivent à une nouvelle exécution des migrations de schéma.
"""

from __future__ import annotations

import json
import re
import uuid
from collections.abc import Iterator
from dataclasses import dataclass, field
from typing import Any

import httpx
import pytest
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.db import Base, RecordCopy, make_engine, migrate_schema
from tests.conftest import Harness, build, make_settings

ADMIN = "admin@example.test"
CODE_RE = re.compile(r">(\d{6})<")
BREVO_ON = dict(brevo_api_key="cle-brevo-de-test", email_from="mlw@example.test", admin_email=ADMIN)


@dataclass
class Mail:
    """Faux Brevo : garde le dernier code de connexion reçu par adresse."""

    codes: dict[str, str] = field(default_factory=dict)

    def __call__(self, request: httpx.Request) -> httpx.Response:
        if request.url.host != "api.brevo.com":
            return httpx.Response(404)
        body = json.loads(request.content)
        match = CODE_RE.search(body["htmlContent"])
        if match and "Code de connexion" in body["htmlContent"]:
            self.codes[body["to"][0]["email"]] = match.group(1)
        return httpx.Response(201, json={"messageId": "<m>"})


@pytest.fixture
def mail() -> Mail:
    return Mail()


@pytest.fixture
def h(mail: Mail) -> Iterator[Harness]:
    harness = build(make_settings(**BREVO_ON), handler=mail)
    with harness.client:
        yield harness


def sign_in(h: Harness, mail: Mail, email: str) -> str:
    assert h.client.post("/v1/auth/otp/request", json={"email": email, "purpose": "login"}).status_code == 200
    response = h.client.post("/v1/auth/otp/verify", json={"email": email, "code": mail.codes[email], "purpose": "login"})
    assert response.status_code == 200, response.text
    return response.json()["token"]


@pytest.fixture
def accounts(h: Harness, mail: Mail) -> dict[str, str]:
    return {name: sign_in(h, mail, f"{name}-records@example.test") for name in ("alice", "bob")}


def bearer(token: str) -> dict[str, str]:
    return {"Authorization": f"Bearer {token}"}


def record_event(store: str, record_id: str, updated: str, payload: dict[str, Any] | None = None, deleted: str | None = None) -> dict[str, Any]:
    return {
        "id": str(uuid.uuid4()),
        "entity": "record",
        "operation": "upsert",
        "createdAt": updated,
        "payload": {
            "store": store,
            "id": record_id,
            "updatedAt": updated,
            "deletedAt": deleted,
            "payload": payload if payload is not None else {"id": record_id},
        },
    }


def push(h: Harness, token: str, *events: dict[str, Any]) -> dict[str, Any]:
    response = h.client.post("/v1/sync/events", json={"events": list(events)}, headers=bearer(token))
    assert response.status_code == 200, response.text
    return response.json()


def pulled_records(h: Harness, token: str) -> list[dict[str, Any]]:
    return h.client.get("/v1/sync/pull", headers=bearer(token)).json()["records"]


def test_a_record_is_kept_for_its_account_and_returned_by_pull(h: Harness, accounts: dict[str, str]) -> None:
    alice = accounts["alice"]
    lexicon = {"key": "riz", "categoryId": "cat-nourriture", "uses": 3, "corrections": 0}
    push(h, alice, record_event("lexicon", "riz", "2026-12-02T10:00:00.000Z", lexicon))
    records = pulled_records(h, alice)
    assert [(r["store"], r["id"], r["payload"]["uses"]) for r in records] == [("lexicon", "riz", 3)]


def test_records_are_isolated_between_accounts(h: Harness, accounts: dict[str, str]) -> None:
    push(h, accounts["alice"], record_event("budget", "global", "2026-12-02T10:00:00.000Z", {"amount": 500000}))
    assert pulled_records(h, accounts["bob"]) == []


def test_the_most_recent_version_wins_and_an_older_one_is_ignored(h: Harness, accounts: dict[str, str]) -> None:
    alice = accounts["alice"]
    push(h, alice, record_event("lexicon", "taxi", "2026-12-03T10:00:00.000Z", {"uses": 5}))
    push(h, alice, record_event("lexicon", "taxi", "2026-12-02T10:00:00.000Z", {"uses": 1}))  # plus ancienne : ignorée
    assert pulled_records(h, alice)[0]["payload"]["uses"] == 5
    push(h, alice, record_event("lexicon", "taxi", "2026-12-04T10:00:00.000Z", {"uses": 6}))
    assert pulled_records(h, alice)[0]["payload"]["uses"] == 6


def test_a_deletion_is_a_mark_and_nothing_is_erased(h: Harness, accounts: dict[str, str]) -> None:
    alice = accounts["alice"]
    push(h, alice, record_event("budget", "cat-essence", "2026-12-02T10:00:00.000Z", {"amount": 300000}))
    stamp = "2026-12-03T10:00:00.000Z"
    push(h, alice, record_event("budget", "cat-essence", stamp, {"id": "cat-essence"}, deleted=stamp))
    records = pulled_records(h, alice)
    assert len(records) == 1
    assert records[0]["deletedAt"] == stamp
    with h.client.app.state.session_factory() as session:  # type: ignore[attr-defined]
        assert session.scalar(select(func.count()).select_from(RecordCopy)) == 1


def test_assistant_message_is_not_duplicated_when_sent_twice(h: Harness, accounts: dict[str, str]) -> None:
    alice = accounts["alice"]
    message = record_event("assistantMessage", "msg-1", "2026-12-02T10:00:00.000Z", {"uid": "msg-1", "text": "bonjour"})
    push(h, alice, message)
    push(h, alice, message)
    assert len(pulled_records(h, alice)) == 1


def test_unknown_store_is_rejected_without_blocking_the_rest(h: Harness, accounts: dict[str, str]) -> None:
    alice = accounts["alice"]
    bad = record_event("inconnu", "x", "2026-12-02T10:00:00.000Z")
    good = record_event("lexicon", "pain", "2026-12-02T10:00:00.000Z", {"uses": 1})
    result = push(h, alice, bad, good)
    assert bad["id"] in {item["id"] for item in result["rejected"]}
    assert good["id"] in result["accepted"]


def test_record_size_is_limited(h: Harness, accounts: dict[str, str]) -> None:
    alice = accounts["alice"]
    big = record_event("assistantMessage", "long", "2026-12-02T10:00:00.000Z", {"text": "x" * 7000})
    result = push(h, alice, big)
    assert big["id"] in {item["id"] for item in result["rejected"]}
    assert pulled_records(h, alice) == []


def test_migrations_keep_existing_records(tmp_path) -> None:
    engine = make_engine(f"sqlite:///{tmp_path / 'copies.db'}")
    migrate_schema(engine)
    with Session(engine) as session:
        session.add(RecordCopy(user_id="u1", store="lexicon", record_id="riz", updated_at="2026-12-02T10:00:00.000Z", payload={"uses": 2}))
        session.commit()
    migrate_schema(engine)  # nouvelle version de l'application : mêmes tables, mêmes données
    migrate_schema(engine)
    with Session(engine) as session:
        rows = session.scalars(select(RecordCopy)).all()
        assert [(row.user_id, row.store, row.record_id, row.payload) for row in rows] == [("u1", "lexicon", "riz", {"uses": 2})]
    assert "records_copy" in Base.metadata.tables
