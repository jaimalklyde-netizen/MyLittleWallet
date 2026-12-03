"""Documents PDF envoyés par email : pièce jointe, contrôles du serveur, limite quotidienne. Brevo est simulé."""

from __future__ import annotations

import base64
from collections.abc import Iterator
from typing import Any

import httpx
import pytest

from app.mail import safe_filename
from tests.conftest import Harness, build, make_settings
from tests.test_accounts import BREVO_ON, Mail, bearer, login

PDF = b"%PDF-1.4\n% document de test\n%%EOF\n"
PDF_B64 = base64.b64encode(PDF).decode("ascii")


@pytest.fixture
def mail() -> Mail:
    return Mail()


@pytest.fixture
def h(mail: Mail) -> Iterator[Harness]:
    harness = build(make_settings(**BREVO_ON), handler=mail)
    with harness.client:
        yield harness


def document(**overrides: Any) -> dict[str, Any]:
    body: dict[str, Any] = {
        "to": "client@example.test",
        "subject": "Facture INV-1",
        "filename": "facture 1.pdf",
        "message": "Bonjour",
        "pdfBase64": PDF_B64,
    }
    body.update(overrides)
    return body


def send(h: Harness, token: str, **overrides: Any) -> httpx.Response:
    return h.client.post("/v1/documents/email", json=document(**overrides), headers=bearer(token))


def test_sends_the_pdf_as_attachment_to_the_given_address(h: Harness, mail: Mail) -> None:
    token = login(h, mail, "awa@example.test")

    response = send(h, token)

    assert response.status_code == 200, response.text
    assert response.json()["sent"] is True
    [sent] = mail.to("client@example.test")
    assert sent["subject"] == "Facture INV-1"
    assert sent["attachment"] == [{"name": "facture-1.pdf", "content": PDF_B64}]
    assert "Bonjour" in sent["htmlContent"]


def test_escapes_the_free_message_in_the_email_body(h: Harness, mail: Mail) -> None:
    token = login(h, mail, "awa@example.test")

    assert send(h, token, message="<script>alert(1)</script>").status_code == 200

    [sent] = mail.to("client@example.test")
    assert "<script>" not in sent["htmlContent"]
    assert "&lt;script&gt;" in sent["htmlContent"]


def test_refuses_what_is_not_a_pdf_or_is_too_large_or_unreadable(h: Harness, mail: Mail) -> None:
    token = login(h, mail, "awa@example.test")
    html_bytes = base64.b64encode(b"<html>pas un PDF</html>").decode("ascii")
    too_large = base64.b64encode(PDF + b"0" * 2_000_000).decode("ascii")

    assert send(h, token, pdfBase64=html_bytes).status_code == 400
    assert send(h, token, pdfBase64=too_large).status_code == 400
    assert send(h, token, pdfBase64="%%%%%%%%").status_code == 400
    assert mail.to("client@example.test") == []


def test_refuses_an_invalid_address_before_any_send(h: Harness, mail: Mail) -> None:
    token = login(h, mail, "awa@example.test")

    assert send(h, token, to="pas-une-adresse").status_code == 400
    assert mail.to("pas-une-adresse") == []


def test_requires_a_session(h: Harness) -> None:
    response = h.client.post("/v1/documents/email", json=document())

    assert response.status_code == 401


def test_reports_a_brevo_failure_without_pretending_the_email_left(h: Harness, mail: Mail) -> None:
    token = login(h, mail, "awa@example.test")
    mail.fail = True

    response = send(h, token)

    assert response.status_code == 503
    assert mail.to("client@example.test") == []


def test_refuses_when_email_is_not_configured(mail: Mail) -> None:
    harness = build(make_settings(dev_otp_echo=True), handler=mail)
    with harness.client:
        code = harness.client.post("/v1/auth/otp/request", json={"email": "awa@example.test", "purpose": "login"}).json()["devCode"]
        token = harness.client.post(
            "/v1/auth/otp/verify", json={"email": "awa@example.test", "code": code, "purpose": "login"}
        ).json()["token"]

        response = harness.client.post("/v1/documents/email", json=document(), headers=bearer(token))

    assert response.status_code == 503
    assert mail.sent == []


def test_limits_documents_to_twenty_a_day(h: Harness, mail: Mail) -> None:
    token = login(h, mail, "awa@example.test")

    statuses = [send(h, token).status_code for _ in range(21)]

    assert statuses[:20] == [200] * 20
    assert statuses[20] == 429


def test_safe_filename_keeps_only_plain_characters_and_the_pdf_extension() -> None:
    assert safe_filename("../../etc passwd") == "etc-passwd.pdf"
    assert safe_filename("facture 1.pdf") == "facture-1.pdf"
    assert safe_filename("") == "document.pdf"
