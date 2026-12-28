"""Emails : rendu (montants, aucun emoji, échappement), envoi Brevo simulé, reprises espacées, idempotence."""

from __future__ import annotations

import asyncio
from datetime import datetime, timedelta

import httpx

from app.config import Settings
from app.db import EmailJob, make_engine, make_session_factory
from app.email_jobs import attempt_job, enqueue, next_receipt_number
from app.mail import budget_alert_sentence, format_gnf, is_valid_address, render_budget_alert, render_receipt
from app.ai.schemas import has_emoji
from tests.conftest import PEPPER

NOW = datetime(2026, 12, 2, 10, 0, 0)
BREVO_ON = Settings(
    database_url="sqlite:///:memory:",
    allowed_origin="",
    device_token_pepper=PEPPER,
    brevo_api_key="cle-brevo-de-test",
    email_from="expediteur@exemple.test",
    ai_config_path="",
    ai_keys={},
)


def memory_session():
    factory = make_session_factory(make_engine("sqlite:///:memory:"))
    return factory()


def brevo_responses(statuses: list[int]) -> httpx.MockTransport:
    queue = list(statuses)
    calls: list[httpx.Request] = []

    def handler(request: httpx.Request) -> httpx.Response:
        calls.append(request)
        status = queue.pop(0) if queue else 201
        if status == 201:
            return httpx.Response(201, json={"messageId": "<test@brevo>"})
        return httpx.Response(status, json={"message": "erreur"})

    transport = httpx.MockTransport(handler)
    transport.calls = calls  # type: ignore[attr-defined]
    return transport


def test_format_gnf_uses_non_breaking_spaces() -> None:
    assert format_gnf(25000) == "25 000 GNF"
    assert format_gnf(1234567) == "1 234 567 GNF"
    assert format_gnf(-500) == "−500 GNF"


def test_receipt_contains_amount_number_and_no_emoji() -> None:
    subject, html = render_receipt(
        number="REC-20261202-0001",
        date="2026-12-02",
        time="10:00",
        label="riz <b>x</b>",
        category="Nourriture",
        payment_mode="Espèces",
        amount=25000,
    )
    assert "REC-20261202-0001" in subject
    assert "25 000 GNF" in html
    assert "&lt;b&gt;x&lt;/b&gt;" in html  # motif échappé
    assert "<b>x</b>" not in html
    assert not has_emoji(subject + html)


def test_budget_alert_sentence_matches_application_wording() -> None:
    assert budget_alert_sentence("Budget mensuel", 80, 200000, 500000) == (
        "Budget mensuel atteint à 80 % : il reste 300 000 GNF."
    )
    assert budget_alert_sentence("Budget Loyer", 100, 420000, 300000) == (
        "Budget Loyer dépassé : 120 000 GNF au-dessus du budget."
    )


def test_budget_alert_email_has_no_emoji() -> None:
    subject, html = render_budget_alert(label="Budget mensuel", threshold=80, spent=400000, budget=500000, month="2026-12")
    assert "2026-12" in subject
    assert not has_emoji(subject + html)


def test_address_validation() -> None:
    assert is_valid_address("vous@exemple.test")
    assert not is_valid_address("pas une adresse")
    assert not is_valid_address("a@b")


def test_receipt_numbers_are_sequential_per_day() -> None:
    session = memory_session()
    numbers = [next_receipt_number(session, datetime(2026, 12, 2).date()) for _ in range(2)]
    numbers.append(next_receipt_number(session, datetime(2026, 12, 3).date()))
    assert numbers == ["REC-20261202-0001", "REC-20261202-0002", "REC-20261203-0001"]


def test_retries_are_spaced_then_marked_failed() -> None:
    session = memory_session()
    job = enqueue(
        session,
        job_id="receipt-retry",
        kind="receipt",
        to_address="vous@exemple.test",
        subject="Reçu",
        html="<p>x</p>",
        receipt_number="REC-20261202-0001",
        now=NOW,
    )
    session.commit()
    transport = brevo_responses([500, 500, 500, 500])
    client = httpx.AsyncClient(transport=transport)

    async def run() -> None:
        await attempt_job(session, client, BREVO_ON, job, NOW)
        assert job.attempts == 1 and job.status == "queued"
        assert job.next_attempt_at == NOW + timedelta(minutes=5)
        await attempt_job(session, client, BREVO_ON, job, job.next_attempt_at)
        assert job.attempts == 2 and job.next_attempt_at == NOW + timedelta(minutes=5) + timedelta(minutes=15)
        await attempt_job(session, client, BREVO_ON, job, job.next_attempt_at)
        assert job.attempts == 3 and job.next_attempt_at is not None
        await attempt_job(session, client, BREVO_ON, job, job.next_attempt_at)
        assert job.attempts == 4
        assert job.status == "failed"
        assert job.next_attempt_at is None
        assert job.last_error == "http_500"
        await client.aclose()

    asyncio.run(run())
    assert len(transport.calls) == 4  # type: ignore[attr-defined]


def test_successful_send_marks_job_sent_and_sends_brevo_payload() -> None:
    session = memory_session()
    job = enqueue(
        session,
        job_id="alert-1",
        kind="budget_alert",
        to_address="vous@exemple.test",
        subject="Alerte",
        html="<p>x</p>",
        receipt_number=None,
        now=NOW,
    )
    session.commit()
    transport = brevo_responses([201])
    client = httpx.AsyncClient(transport=transport)

    async def run() -> None:
        await attempt_job(session, client, BREVO_ON, job, NOW)
        await client.aclose()

    asyncio.run(run())
    assert job.status == "sent" and job.sent_at == NOW and job.attempts == 1
    sent = transport.calls[0]  # type: ignore[attr-defined]
    assert sent.headers["api-key"] == "cle-brevo-de-test"
    assert b'"email":"vous@exemple.test"' in sent.content


def test_duplicate_job_id_is_not_queued_twice() -> None:
    session = memory_session()
    first = enqueue(session, job_id="alert-dup", kind="budget_alert", to_address="a@b.test", subject="s", html="h", receipt_number=None, now=NOW)
    session.commit()
    second = enqueue(session, job_id="alert-dup", kind="budget_alert", to_address="a@b.test", subject="autre", html="h", receipt_number=None, now=NOW)
    session.commit()
    assert first.id == second.id
    assert session.query(EmailJob).count() == 1


def test_income_alert_sentence_uses_expenses_over_income() -> None:
    assert budget_alert_sentence("Dépenses du mois", 80, 400000, 500000, "income") == (
        f"Dépenses atteintes à 80 % des entrées : {format_gnf(400000)} sur {format_gnf(500000)}."
    )
    assert budget_alert_sentence("Dépenses du mois", 80, 520000, 500000, "income") == (
        f"Dépenses supérieures aux entrées du mois : {format_gnf(520000)} sur {format_gnf(500000)}."
    )



def _attempts_until_failed(handler) -> tuple[EmailJob, int]:  # noqa: ANN001
    session = memory_session()
    job = enqueue(session, job_id="receipt-x", kind="receipt", to_address="vous@exemple.test", subject="Reçu", html="<p>x</p>", receipt_number=None, now=NOW)
    session.commit()

    async def run() -> int:
        async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as client:
            for count in range(1, 100):
                await attempt_job(session, client, BREVO_ON, job, job.next_attempt_at)
                if job.status != "queued":
                    return count
        return -1

    return job, asyncio.run(run())


def test_exhausted_quota_is_retried_for_three_days() -> None:
    def refuse(_: httpx.Request) -> httpx.Response:
        return httpx.Response(402, json={"code": "not_enough_credits"})

    job, count = _attempts_until_failed(refuse)
    assert job.status == "failed" and job.last_error == "quota"
    assert count == 16  # 4 tentatives rapprochées, puis une toutes les 6 heures pendant 3 jours


def test_lost_reply_is_retried_once_only() -> None:
    def lost(request: httpx.Request) -> httpx.Response:
        raise httpx.ReadTimeout("lent", request=request)

    job, count = _attempts_until_failed(lost)
    assert job.status == "failed" and job.last_error == "reponse_perdue"
    assert count == 2


def test_first_lost_reply_after_another_failure_is_still_retried() -> None:
    calls: list[int] = []

    def refused_then_lost(request: httpx.Request) -> httpx.Response:
        calls.append(1)
        if len(calls) == 3:
            return httpx.Response(201, json={"messageId": "<m>"})
        raise (httpx.ConnectError if len(calls) == 1 else httpx.ReadTimeout)("x", request=request)

    job, count = _attempts_until_failed(refused_then_lost)
    assert job.status == "sent" and count == 3
