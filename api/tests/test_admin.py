"""Tableau de bord : lecture complète par lien personnel, emails (file et Brevo), base injoignable, file d'emails en veille."""

from __future__ import annotations

import asyncio
import json
import uuid
from collections.abc import Iterator
from datetime import timedelta
from typing import Any

import httpx
import pytest
from sqlalchemy.exc import OperationalError

import app.db as db_module
from app.admin import group_brevo_events, is_own_email
from app.db import EmailJob, make_engine, make_resilient_session_factory
from app.main import _utcnow
from tests.conftest import Harness, build, make_settings, new_token

KEY = "cle-de-lecture-" + "k" * 32
OWNER = "admin@example.test"
SETTINGS = dict(admin_email=OWNER, admin_view_key=KEY, brevo_api_key="cle-brevo-de-test", email_from="mlw@example.test")
ROUTES = ("/v1/admin/metrics", "/v1/admin/data", "/v1/admin/emails")


def event(subject: str, name: str = "delivered", *, tag: str | None = None, mid: str = "<1>", to: str = OWNER, date: str = "2026-12-20T10:00:00.000+01:00") -> dict[str, Any]:
    row = {"messageId": mid, "email": to, "subject": subject, "event": name, "date": date, "ip": "203.0.113.9"}
    return row | ({"tag": tag} if tag else {})


EVENTS = [
    event("Rappel : aucune saisie depuis 24 heures", "opened", date="2026-12-20T10:05:00.000+01:00"),
    event("Rappel : aucune saisie depuis 24 heures", "delivered"),
    event("Facture", tag="mylittlewallet", mid="<2>", date="2026-12-21T10:00:00.000+01:00"),
    event("Ton lien de connexion", tag="chat-connexion", mid="<3>", to="tiers@example.test"),
    event("Objet inconnu sans étiquette", mid="<4>", to="tiers@example.test"),
]


def brevo(request: httpx.Request) -> httpx.Response:
    if request.method == "GET":
        return httpx.Response(200, json={"events": EVENTS})
    return httpx.Response(201, json={"messageId": "<m>"})


@pytest.fixture
def h() -> Iterator[Harness]:
    harness = build(make_settings(**SETTINGS), handler=brevo)
    with harness.client:
        yield harness


def viewer(key: str = KEY) -> dict[str, str]:
    return {"X-Admin-Key": key}


def add_entry(h: Harness) -> None:
    token = new_token()
    assert h.client.post("/v1/device/register", headers=h.auth(token)).status_code == 200
    stamp = "2026-12-20T09:00:00.000Z"
    row = {"id": str(uuid.uuid4()), "type": "depense", "amount": 25000, "motif": "riz", "date": "2026-12-20", "space": "personnel", "createdAt": stamp, "updatedAt": stamp}
    body = {"events": [{"id": str(uuid.uuid4()), "entity": "transaction", "operation": "create", "payload": row, "createdAt": stamp}]}
    assert h.client.post("/v1/sync/events", json=body, headers=h.auth(token)).json()["rejected"] == []


@pytest.mark.parametrize("route", ROUTES)
def test_reading_requires_the_personal_key(h: Harness, route: str) -> None:
    assert h.client.get(route).status_code == 401
    assert h.client.get(route, headers=viewer("x" * 47)).status_code == 401
    assert h.client.get(route, headers={b"X-Admin-Key": "clé-accentuée".encode()}).status_code == 401
    assert h.client.get(route, headers=viewer()).status_code == 200


@pytest.mark.parametrize("key", ["", "trop-courte"])
def test_a_missing_or_short_key_never_opens_the_dashboard(key: str) -> None:
    harness = build(make_settings(**(SETTINGS | {"admin_view_key": key})), handler=brevo)
    with harness.client:
        assert harness.client.get("/v1/admin/data", headers=viewer(key)).status_code == 401


def test_data_contains_every_row_and_no_secret(h: Harness) -> None:
    add_entry(h)
    response = h.client.get("/v1/admin/data", headers=viewer())
    body = response.json()
    assert [account["email"] for account in body["comptes"]] == [OWNER]
    assert body["comptes"][0]["donnees"]["transactions"][0]["motif"] == "riz"
    assert body["telemetrie"]["parType"] == {"transaction": 1}
    assert body["telemetrie"]["parJour"][0]["total"] == 1
    assert "hash" not in response.text and "p256dh" not in response.text


def test_emails_keep_only_this_application(h: Harness) -> None:
    body = h.client.get("/v1/admin/emails", headers=viewer()).json()
    assert body["file"] == []
    mails = body["brevo"]["emails"]
    assert [mail["objet"] for mail in mails] == ["Facture", "Rappel : aucune saisie depuis 24 heures"]
    assert sorted(mails[1]["etats"]) == ["delivered", "opened"]
    assert mails[1]["date"].startswith("2026-12-20T10:00")
    assert "tiers@example.test" not in str(body) and "203.0.113.9" not in str(body)


def test_receipt_and_alert_subjects_are_recognised_with_any_space() -> None:
    assert is_own_email(event("Reçu REC-20261220-0001 : 25\u00a0000 GNF"))
    assert is_own_email(event("Alerte de budget (2026-12) : Budget mensuel"))
    for subject in ("Facture FAC-20261202-A1B2C3", "Historique du 02/12/2026", "Analyse du mois : décembre 2026", "Mashia : listes du 01/12/2026 au 31/12/2026"):
        assert is_own_email(event(subject))
    assert not is_own_email(event("Facture 12"))
    assert not is_own_email(event("Reçu de paiement"))
    assert group_brevo_events([]) == []


def broken(*_: Any, **__: Any) -> None:
    raise OperationalError("connexion", {}, Exception("quota dépassé"))


def test_server_starts_and_recovers_when_the_database_is_down(monkeypatch: pytest.MonkeyPatch) -> None:
    with monkeypatch.context() as patch:
        patch.setattr(db_module, "migrate_schema", broken)
        harness = build(make_settings(**SETTINGS), handler=brevo)
        with harness.client:
            assert harness.client.get("/v1/health").status_code == 200
            down = harness.client.get("/v1/admin/data", headers=viewer() | {"Origin": "http://localhost:4190"})
            assert (down.status_code, down.json()["code"]) == (503, "database")
            assert down.headers["access-control-allow-origin"] == "http://localhost:4190"
            # Une session ne doit pas être refusée (401) : le téléphone se croirait déconnecté.
            sync = harness.client.get("/v1/sync/pull", headers={"Authorization": f"Bearer {new_token()}"})
            assert sync.status_code == 503
            emails = harness.client.get("/v1/admin/emails", headers=viewer()).json()
            assert emails["file"] is None and len(emails["brevo"]["emails"]) == 2
    with harness.client:
        assert harness.client.get("/v1/admin/data", headers=viewer()).status_code == 200


def test_the_email_queue_leaves_the_database_asleep(h: Harness) -> None:
    app = h.client.app
    run, clock, real = app.state.run_email_queue, app.state.queue_clock, app.state.session_factory
    asyncio.run(run())  # vérification du démarrage
    assert clock.next_at is None and not clock.is_due(_utcnow())
    later = _utcnow() + timedelta(minutes=5)
    with real() as session:
        session.add(EmailJob(id="u:1", kind="receipt", to_address=OWNER, subject="s", html="h", status="queued", next_attempt_at=later, created_at=_utcnow()))
        session.commit()
        clock.refresh(session)
    assert clock.next_at == later and not clock.is_due(_utcnow())
    with real() as session:
        session.get(EmailJob, "u:1").next_attempt_at = _utcnow()
        session.commit()
        clock.refresh(session)
    asyncio.run(run())
    with real() as session:
        assert session.get(EmailJob, "u:1").status == "sent"
    assert clock.next_at is None


def test_resilient_factory_checks_the_schema_once(monkeypatch: pytest.MonkeyPatch) -> None:
    calls: list[int] = []
    real = db_module.migrate_schema
    monkeypatch.setattr(db_module, "migrate_schema", lambda engine: (calls.append(1), real(engine)))
    factory = make_resilient_session_factory(make_engine("sqlite:///:memory:"))
    factory().close()
    factory().close()
    assert calls == [1]


def test_an_email_is_sent_once_when_the_phone_syncs_during_the_queue() -> None:
    sent: list[str] = []

    async def slow_brevo(request: httpx.Request) -> httpx.Response:
        sent.append(json.loads(request.content)["subject"])
        await asyncio.sleep(0.02)
        return httpx.Response(201, json={"messageId": "<m>"})

    harness = build(make_settings(**SETTINGS), handler=slow_brevo)  # type: ignore[arg-type]
    app, token = harness.client.app, new_token()
    assert harness.client.post("/v1/device/register", headers=harness.auth(token)).status_code == 200
    with app.state.session_factory() as session:
        for index in range(4):
            session.add(EmailJob(id=f"u:{index}", kind="receipt", to_address=OWNER, subject=f"s{index}", html="h", status="queued", next_attempt_at=_utcnow(), created_at=_utcnow()))
        session.commit()

    async def together() -> int:
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test") as phone:
            queue = asyncio.create_task(app.state.run_email_queue())
            await asyncio.sleep(0.03)
            response = await phone.post("/v1/sync/events", json={"events": []}, headers=harness.auth(token))
            await queue
            return response.status_code

    assert asyncio.run(together()) == 200
    assert sorted(sent) == ["s0", "s1", "s2", "s3"]
