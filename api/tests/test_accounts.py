"""Comptes : codes de connexion, sessions, isolation des données, adoption des données d'origine, rappels, administration.

Aucun appel réseau réel : Brevo est simulé ; le code de connexion est lu dans l'email envoyé.
"""

from __future__ import annotations

import json
import re
import uuid
from collections.abc import Iterator
from dataclasses import dataclass, field
from datetime import UTC, datetime, timedelta
from typing import Any

import httpx
import pytest
from sqlalchemy import select

from app.auth import budget_key
from app.db import AuthSession, BudgetCopy, EmailJob, OtpCode, ProfileCopy, TransactionCopy, User
from tests.conftest import Harness, build, make_settings, new_token

ADMIN = "admin@example.test"
CRON = "cron-secret-de-test-" + "y" * 20
BREVO_ON = dict(brevo_api_key="cle-brevo-de-test", email_from="mlw@example.test", admin_email=ADMIN, cron_secret=CRON)
CODE_RE = re.compile(r">(\d{6})<")


@dataclass
class Mail:
    """Faux Brevo : enregistre les envois et garde le dernier code reçu par adresse."""

    sent: list[dict[str, Any]] = field(default_factory=list)
    codes: dict[str, str] = field(default_factory=dict)
    fail: bool = False

    def __call__(self, request: httpx.Request) -> httpx.Response:
        if request.url.host != "api.brevo.com":
            return httpx.Response(404)
        if self.fail:
            return httpx.Response(500, json={"message": "panne simulée"})
        body = json.loads(request.content)
        self.sent.append(body)
        match = CODE_RE.search(body["htmlContent"])
        if match and "Code de connexion" in body["htmlContent"]:
            self.codes[body["to"][0]["email"]] = match.group(1)
        return httpx.Response(201, json={"messageId": f"<m{len(self.sent)}>"})

    def to(self, address: str) -> list[dict[str, Any]]:
        return [mail for mail in self.sent if mail["to"][0]["email"] == address]


@pytest.fixture
def mail() -> Mail:
    return Mail()


@pytest.fixture
def h(mail: Mail) -> Iterator[Harness]:
    harness = build(make_settings(**BREVO_ON), handler=mail)
    with harness.client:
        yield harness


def now_iso() -> str:
    return datetime.now(UTC).isoformat(timespec="milliseconds").replace("+00:00", "Z")


def reminders_to(mail: Mail, address: str) -> list[dict[str, Any]]:
    return [mail_item for mail_item in mail.to(address) if mail_item["subject"].startswith("Rappel")]


def bearer(token: str) -> dict[str, str]:
    return {"Authorization": f"Bearer {token}"}


def request_code(h: Harness, email: str, purpose: str = "login") -> httpx.Response:
    return h.client.post("/v1/auth/otp/request", json={"email": email, "purpose": purpose})


def login(h: Harness, mail: Mail, email: str, purpose: str = "login") -> str:
    assert request_code(h, email, purpose).status_code == 200
    key = email.strip().lower()
    response = h.client.post("/v1/auth/otp/verify", json={"email": email, "code": mail.codes[key], "purpose": purpose})
    assert response.status_code == 200, response.text
    return response.json()["token"]


def tx(tx_id: str, *, amount: int = 1000, updated: str = "2026-12-02T10:00:00.000Z") -> dict[str, Any]:
    return {
        "id": str(uuid.uuid4()),
        "entity": "transaction",
        "operation": "create",
        "createdAt": updated,
        "payload": {
            "id": tx_id, "type": "depense", "amount": amount, "motif": "essence", "categoryId": "cat-essence",
            "date": "2026-12-02", "time": "10:00", "space": "personnel", "createdAt": updated, "updatedAt": updated,
        },
    }


def budget(budget_id: str, amount: int) -> dict[str, Any]:
    return {
        "id": str(uuid.uuid4()),
        "entity": "budget",
        "operation": "upsert",
        "createdAt": "2026-12-02T10:00:00.000Z",
        "payload": {"id": budget_id, "categoryId": None, "amount": amount},
    }


# ---- Connexion par code ----


def test_code_is_sent_by_email_and_opens_a_session(h: Harness, mail: Mail) -> None:
    token = login(h, mail, "Alice@Example.test")
    assert len(mail.to("alice@example.test")) == 1  # adresse normalisée
    me = h.client.get("/v1/auth/me", headers=bearer(token))
    assert me.status_code == 200
    assert me.json() == {"email": "alice@example.test", "isAdmin": False}


def test_tokens_and_codes_are_stored_only_as_digests(h: Harness, mail: Mail) -> None:
    token = login(h, mail, "bob@example.test")
    with h.client.app.state.session_factory() as session:
        stored = session.scalars(select(AuthSession)).all()
        codes = session.scalars(select(OtpCode)).all()
        assert all(row.token_hash != token and len(row.token_hash) == 64 for row in stored)
        assert all(mail.codes["bob@example.test"] not in row.code_hash for row in codes)


def test_code_is_single_use(h: Harness, mail: Mail) -> None:
    request_code(h, "carole@example.test")
    code = mail.codes["carole@example.test"]
    body = {"email": "carole@example.test", "code": code}
    assert h.client.post("/v1/auth/otp/verify", json=body).status_code == 200
    assert h.client.post("/v1/auth/otp/verify", json=body).status_code == 401


def test_a_new_code_replaces_the_previous_one(h: Harness, mail: Mail) -> None:
    request_code(h, "dan@example.test")
    first = mail.codes["dan@example.test"]
    request_code(h, "dan@example.test")
    second = mail.codes["dan@example.test"]
    if first != second:
        assert h.client.post("/v1/auth/otp/verify", json={"email": "dan@example.test", "code": first}).status_code == 401
    assert h.client.post("/v1/auth/otp/verify", json={"email": "dan@example.test", "code": second}).status_code == 200


def test_five_wrong_attempts_block_the_code(h: Harness, mail: Mail) -> None:
    request_code(h, "eve@example.test")
    real = mail.codes["eve@example.test"]
    wrong = "000000" if real != "000000" else "111111"
    for _ in range(5):
        assert h.client.post("/v1/auth/otp/verify", json={"email": "eve@example.test", "code": wrong}).status_code == 401
    assert h.client.post("/v1/auth/otp/verify", json={"email": "eve@example.test", "code": real}).status_code == 429


def test_expired_code_is_refused(h: Harness, mail: Mail) -> None:
    request_code(h, "fanny@example.test")
    with h.client.app.state.session_factory() as session:
        row = session.scalars(select(OtpCode)).one()
        row.expires_at = row.expires_at - timedelta(minutes=30)
        session.commit()
    response = h.client.post("/v1/auth/otp/verify", json={"email": "fanny@example.test", "code": mail.codes["fanny@example.test"]})
    assert response.status_code == 401
    assert "expiré" in response.json()["detail"]


def test_code_requests_are_rate_limited(h: Harness, mail: Mail) -> None:
    for _ in range(5):
        assert request_code(h, "gina@example.test").status_code == 200
    assert request_code(h, "gina@example.test").status_code == 429


def test_invalid_address_is_refused_before_any_send(h: Harness, mail: Mail) -> None:
    assert request_code(h, "pas-une-adresse").status_code == 400
    assert mail.sent == []


def test_failed_send_is_reported_without_leaking_details(mail: Mail) -> None:
    mail.fail = True
    harness = build(make_settings(**BREVO_ON), handler=mail)
    with harness.client:
        response = request_code(harness, "hugo@example.test")
        assert response.status_code == 503
        assert "panne" not in response.text


def test_login_refused_when_no_mail_and_no_dev_echo() -> None:
    harness = build(make_settings())
    with harness.client:
        assert request_code(harness, "ines@example.test").status_code == 503


def test_dev_echo_returns_the_code_only_when_mail_is_off() -> None:
    harness = build(make_settings(dev_otp_echo=True))
    with harness.client:
        code = request_code(harness, "jade@example.test").json()["devCode"]
        token = harness.client.post("/v1/auth/otp/verify", json={"email": "jade@example.test", "code": code}).json()["token"]
        assert harness.client.get("/v1/auth/me", headers=bearer(token)).status_code == 200


def test_logout_revokes_only_that_session(h: Harness, mail: Mail) -> None:
    first = login(h, mail, "kim@example.test")
    second = login(h, mail, "kim@example.test")
    assert h.client.post("/v1/auth/logout", headers=bearer(first)).status_code == 200
    assert h.client.get("/v1/auth/me", headers=bearer(first)).status_code == 401
    assert h.client.get("/v1/auth/me", headers=bearer(second)).status_code == 200


def test_expired_session_is_refused(h: Harness, mail: Mail) -> None:
    token = login(h, mail, "lea@example.test")
    with h.client.app.state.session_factory() as session:
        row = session.scalars(select(AuthSession)).one()
        row.expires_at = row.created_at - timedelta(seconds=1)
        session.commit()
    assert h.client.get("/v1/auth/me", headers=bearer(token)).status_code == 401


def test_malformed_bearer_is_refused(h: Harness) -> None:
    assert h.client.get("/v1/auth/me", headers={"Authorization": "Bearer court"}).status_code == 401


# ---- Compte administrateur ----


def test_admin_code_is_only_sent_to_the_admin_address(h: Harness, mail: Mail) -> None:
    response = request_code(h, "intrus@example.test", purpose="admin")
    assert response.status_code == 200  # même réponse : rien ne révèle le compte
    assert mail.sent == []
    stranger = h.client.post("/v1/auth/otp/verify", json={"email": "intrus@example.test", "code": "123456", "purpose": "admin"})
    admin_idle = h.client.post("/v1/auth/otp/verify", json={"email": ADMIN, "code": "123456", "purpose": "admin"})
    # Même réponse que l'administrateur sans code en cours : un 403 désignerait l'administrateur.
    assert stranger.status_code == admin_idle.status_code == 401
    assert stranger.json() == admin_idle.json()


def test_admin_dashboard_requires_the_admin_session(h: Harness, mail: Mail) -> None:
    user_token = login(h, mail, "visiteur@example.test")
    assert h.client.get("/v1/admin/metrics", headers=bearer(user_token)).status_code == 403
    admin_token = login(h, mail, ADMIN, purpose="admin")
    me = h.client.get("/v1/auth/me", headers=bearer(admin_token)).json()
    assert me["isAdmin"] is True
    metrics = h.client.get("/v1/admin/metrics", headers=bearer(admin_token))
    assert metrics.status_code == 200
    body = metrics.json()
    assert body["comptes"]["total"] == 2
    assert body["emails"]["quotaJournalier"] == 300
    # Aucune donnée personnelle dans les chiffres : pas d'adresse, pas de motif, pas de montant.
    assert "visiteur@example.test" not in metrics.text and ADMIN not in metrics.text


# ---- Isolation des données ----


def test_each_account_sees_only_its_own_transactions(h: Harness, mail: Mail) -> None:
    alice = login(h, mail, "alice2@example.test")
    bob = login(h, mail, "bob2@example.test")
    tx_id = str(uuid.uuid4())
    assert h.client.post("/v1/sync/events", json={"events": [tx(tx_id)]}, headers=bearer(alice)).status_code == 200
    assert len(h.client.get("/v1/sync/pull", headers=bearer(alice)).json()["transactions"]) == 1
    assert h.client.get("/v1/sync/pull", headers=bearer(bob)).json()["transactions"] == []


def test_same_budget_name_in_two_accounts_does_not_collide(h: Harness, mail: Mail) -> None:
    alice = login(h, mail, "budget-a@example.test")
    bob = login(h, mail, "budget-b@example.test")
    h.client.post("/v1/sync/events", json={"events": [budget("global", 500000)]}, headers=bearer(alice))
    h.client.post("/v1/sync/events", json={"events": [budget("global", 900000)]}, headers=bearer(bob))
    alice_budgets = h.client.get("/v1/sync/pull", headers=bearer(alice)).json()["budgets"]
    bob_budgets = h.client.get("/v1/sync/pull", headers=bearer(bob)).json()["budgets"]
    assert [row["amount"] for row in alice_budgets] == [500000]
    assert [row["amount"] for row in bob_budgets] == [900000]


def test_another_account_cannot_overwrite_a_transaction(h: Harness, mail: Mail) -> None:
    alice = login(h, mail, "owner1@example.test")
    bob = login(h, mail, "owner2@example.test")
    tx_id = str(uuid.uuid4())
    h.client.post("/v1/sync/events", json={"events": [tx(tx_id, amount=1000)]}, headers=bearer(alice))
    later = "2026-12-03T10:00:00.000Z"
    h.client.post("/v1/sync/events", json={"events": [tx(tx_id, amount=999999, updated=later)]}, headers=bearer(bob))
    rows = h.client.get("/v1/sync/pull", headers=bearer(alice)).json()["transactions"]
    assert [row["amount"] for row in rows] == [1000]


def test_email_jobs_are_not_visible_to_other_accounts(h: Harness, mail: Mail) -> None:
    alice = login(h, mail, "mail-a@example.test")
    bob = login(h, mail, "mail-b@example.test")
    job_id = "recu-" + str(uuid.uuid4())
    event = {
        "id": str(uuid.uuid4()),
        "entity": "email",
        "operation": "send",
        "createdAt": "2026-12-02T10:00:00.000Z",
        "payload": {
            "jobId": job_id, "kind": "receipt", "to": "mail-a@example.test",
            "receipt": {"transactionId": str(uuid.uuid4()), "date": "2026-12-02", "time": "10:00", "label": "x", "category": "y", "paymentMode": "", "amount": 1000},
        },
    }
    assert h.client.post("/v1/sync/events", json={"events": [event]}, headers=bearer(alice)).json()["accepted"] == [event["id"]]
    assert h.client.get(f"/v1/email/jobs/{job_id}", headers=bearer(alice)).status_code == 200
    assert h.client.get(f"/v1/email/jobs/{job_id}", headers=bearer(bob)).status_code == 404


def test_profile_keeps_the_most_recent_version(h: Harness, mail: Mail) -> None:
    token = login(h, mail, "profil@example.test")
    recent = {"updatedAt": "2026-12-02T12:00:00.000Z", "payload": {"firstName": "Awa"}}
    older = {"updatedAt": "2026-12-01T12:00:00.000Z", "payload": {"firstName": "Ancien"}}
    assert h.client.put("/v1/sync/profile", json=recent, headers=bearer(token)).json() == {"saved": True}
    assert h.client.put("/v1/sync/profile", json=older, headers=bearer(token)).json() == {"saved": False}
    assert h.client.get("/v1/sync/pull", headers=bearer(token)).json()["profile"]["payload"] == {"firstName": "Awa"}


def test_profile_size_is_limited(h: Harness, mail: Mail) -> None:
    token = login(h, mail, "gros-profil@example.test")
    huge = {"updatedAt": "2026-12-02T12:00:00.000Z", "payload": {"texte": "x" * 70000}}
    assert h.client.put("/v1/sync/profile", json=huge, headers=bearer(token)).status_code == 413


def test_space_extension_is_accepted(h: Harness, mail: Mail) -> None:
    token = login(h, mail, "espaces@example.test")
    event = tx(str(uuid.uuid4()))
    event["payload"]["space"] = "epargne"
    assert h.client.post("/v1/sync/events", json={"events": [event]}, headers=bearer(token)).json()["accepted"] == [event["id"]]


# ---- Données d'origine et ancien appareil ----


def test_legacy_rows_belong_to_the_owner_once_the_owner_signs_in(h: Harness, mail: Mail) -> None:
    with h.client.app.state.session_factory() as session:
        session.add(TransactionCopy(id=str(uuid.uuid4()), user_id=None, date="2026-12-02", updated_at="2026-12-02T10:00:00.000Z", payload={"id": "legacy", "amount": 42}))
        session.add(BudgetCopy(id="global", user_id=None, payload={"id": "global", "amount": 700000}))
        session.commit()
    token = login(h, mail, ADMIN, purpose="admin")
    pulled = h.client.get("/v1/sync/pull", headers=bearer(token)).json()
    assert [row["amount"] for row in pulled["transactions"]] == [42]
    assert [row["amount"] for row in pulled["budgets"]] == [700000]
    with h.client.app.state.session_factory() as session:
        assert session.get(BudgetCopy, budget_key(session.scalars(select(User.id).where(User.email == ADMIN)).one(), "global")) is not None


def test_old_device_token_still_reaches_the_owner_account(registered: tuple[Harness, str]) -> None:
    h, token = registered
    event = tx(str(uuid.uuid4()))
    assert h.client.post("/v1/sync/events", json={"events": [event]}, headers=h.auth(token)).status_code == 200
    assert h.client.get("/v1/sync/pull", headers=h.auth(token)).status_code == 200


def test_old_device_is_refused_for_another_device(registered: tuple[Harness, str]) -> None:
    h, _ = registered
    assert h.client.get("/v1/sync/pull", headers=h.auth(new_token())).status_code == 403


# ---- Rappel d'inactivité ----


def _age_user(h: Harness, email: str, days: float) -> None:
    with h.client.app.state.session_factory() as session:
        user = session.scalars(select(User).where(User.email == email)).one()
        user.created_at = user.created_at - timedelta(days=days)
        for row in session.scalars(select(AuthSession).where(AuthSession.user_id == user.id)).all():
            row.last_seen_at = row.last_seen_at - timedelta(days=days)
            row.created_at = row.created_at - timedelta(days=days)
        session.commit()


def test_reminder_needs_the_cron_secret(h: Harness) -> None:
    assert h.client.post("/v1/cron/reminders").status_code == 401
    assert h.client.post("/v1/cron/reminders", headers={"X-Cron-Secret": "faux"}).status_code == 401


def test_reminder_is_sent_even_if_the_app_was_not_opened(h: Harness, mail: Mail) -> None:
    login(h, mail, "rappel@example.test")
    _age_user(h, "rappel@example.test", days=2)
    stats = h.client.post("/v1/cron/reminders", headers={"X-Cron-Secret": CRON}).json()
    assert stats["email"] == 1
    assert len(reminders_to(mail, "rappel@example.test")) == 1


def test_reminder_is_sent_now_when_the_device_was_seen_today(h: Harness, mail: Mail) -> None:
    login(h, mail, "rappel-vu@example.test")
    _age_user(h, "rappel-vu@example.test", days=2)
    with h.client.app.state.session_factory() as session:
        row = session.scalars(select(AuthSession)).one()
        row.last_seen_at = row.last_seen_at + timedelta(days=2)  # vu à l'instant
        session.commit()
    assert h.client.post("/v1/cron/reminders", headers={"X-Cron-Secret": CRON}).json()["email"] == 1
    assert len(reminders_to(mail, "rappel-vu@example.test")) == 1


def test_reminder_is_not_repeated_within_a_day_and_skips_recent_entries(h: Harness, mail: Mail) -> None:
    token = login(h, mail, "actif@example.test")
    _age_user(h, "actif@example.test", days=2)
    h.client.post("/v1/sync/events", json={"events": [tx(str(uuid.uuid4()), updated=now_iso())]}, headers=bearer(token))
    assert h.client.post("/v1/cron/reminders", headers={"X-Cron-Secret": CRON}).json()["comptes"] == 0

    login(h, mail, "silencieux@example.test")
    _age_user(h, "silencieux@example.test", days=2)
    first = h.client.post("/v1/cron/reminders", headers={"X-Cron-Secret": CRON}).json()
    second = h.client.post("/v1/cron/reminders", headers={"X-Cron-Secret": CRON}).json()
    assert first["comptes"] == 1 and second["comptes"] == 0


def test_new_accounts_are_not_reminded(h: Harness, mail: Mail) -> None:
    login(h, mail, "neuf@example.test")
    assert h.client.post("/v1/cron/reminders", headers={"X-Cron-Secret": CRON}).json()["comptes"] == 0


def test_due_reminder_is_sent_the_day_before_once(h: Harness, mail: Mail) -> None:
    login(h, mail, "echeance@example.test")
    tomorrow = (datetime.now(UTC) + timedelta(days=1)).date()
    if tomorrow.day > 28:
        return  # les échéances sont limitées au 28 du mois
    with h.client.app.state.session_factory() as session:
        user = session.scalars(select(User).where(User.email == "echeance@example.test")).one()
        session.add(ProfileCopy(user_id=user.id, updated_at=now_iso(), payload={"finance": {"recurring": [
            {"id": "r1", "type": "depense", "amount": 500000, "motif": "Loyer", "space": "personnel",
             "day": tomorrow.day, "from": "2000-01", "active": True},
            {"id": "r2", "type": "depense", "amount": 1000, "motif": "Pause", "space": "personnel",
             "day": tomorrow.day, "from": "2000-01", "active": False},
        ]}}))
        session.commit()
    first = h.client.post("/v1/cron/reminders", headers={"X-Cron-Secret": CRON}).json()
    second = h.client.post("/v1/cron/reminders", headers={"X-Cron-Secret": CRON}).json()
    assert first["echeances"] == 1 and second["echeances"] == 0
    sent = [m for m in reminders_to(mail, "echeance@example.test") if "échéance" in m["subject"]]
    assert len(sent) == 1 and "Loyer" in sent[0]["htmlContent"] and "Pause" not in sent[0]["htmlContent"]


def test_profile_reminder_is_weekly_and_skips_complete_profiles(h: Harness, mail: Mail) -> None:
    login(h, mail, "profil@example.test")
    login(h, mail, "complet@example.test")
    old = datetime.now(UTC).replace(tzinfo=None) - timedelta(days=3)
    with h.client.app.state.session_factory() as session:
        for email, payload in (("profil@example.test", {"alertPercent": 80}),
                               ("complet@example.test", {"monthlyBudget": 1000000, "alertPercent": 80})):
            user = session.scalars(select(User).where(User.email == email)).one()
            user.created_at = old
            session.add(ProfileCopy(user_id=user.id, updated_at=now_iso(), payload=payload))
        session.commit()
    first = h.client.post("/v1/cron/reminders", headers={"X-Cron-Secret": CRON}).json()
    second = h.client.post("/v1/cron/reminders", headers={"X-Cron-Secret": CRON}).json()
    assert first["profil"] == 1 and second["profil"] == 0
    sent = [m for m in reminders_to(mail, "profil@example.test") if "profil" in m["subject"]]
    assert len(sent) == 1 and "Budget mensuel" in sent[0]["htmlContent"]
    assert not [m for m in reminders_to(mail, "complet@example.test") if "profil" in m["subject"]]


def test_device_registration_still_refuses_a_second_device(registered: tuple[Harness, str]) -> None:
    h, _ = registered
    assert h.client.post("/v1/device/register", headers=h.auth(new_token())).status_code == 403
