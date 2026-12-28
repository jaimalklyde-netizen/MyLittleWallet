"""Routes : santé, jeton d'appareil, synchronisation idempotente, statut des envois."""

from __future__ import annotations

import uuid

from fastapi.testclient import TestClient

from app.config import Settings
from app.main import create_app
from tests.conftest import ORIGIN, PEPPER, Harness, build, make_settings, new_token


def tx_event(tx_id: str, *, updated: str = "2026-12-02T10:00:00.000Z", amount: int = 20000, motif: str = "essence") -> dict:
    return {
        "id": str(uuid.uuid4()),
        "entity": "transaction",
        "operation": "create",
        "createdAt": updated,
        "payload": {
            "id": tx_id,
            "type": "depense",
            "amount": amount,
            "motif": motif,
            "categoryId": "cat-essence",
            "date": "2026-12-02",
            "time": "10:00",
            "space": "personnel",
            "createdAt": updated,
            "updatedAt": updated,
            "syncStatus": "pending",
            "receiptSent": False,
        },
    }


def test_health_is_public_and_reports_features_without_values(harness: Harness) -> None:
    body = harness.client.get("/v1/health").json()
    assert body["ok"] is True
    assert body["auth"] is True
    assert (body["apiLevel"], body["minWebLevel"]) == (2, 1)
    assert body["features"] == {"email": False, "ai": False, "sheets": False, "push": False, "login": False}
    assert PEPPER not in str(body)


def test_routes_refuse_without_token(harness: Harness) -> None:
    assert harness.client.post("/v1/sync/events", json={"events": []}).status_code == 401


def test_routes_refuse_malformed_token(harness: Harness) -> None:
    response = harness.client.post("/v1/sync/events", json={"events": []}, headers={"Authorization": "Bearer court"})
    assert response.status_code == 401


def test_unconfigured_server_answers_503() -> None:
    h = build(make_settings(device_token_pepper=""))
    with h.client:
        assert h.client.get("/v1/sync/pull", headers=h.auth(new_token())).status_code == 503


def test_sync_is_idempotent_on_event_id(registered: tuple[Harness, str]) -> None:
    harness, token = registered
    tx_id = str(uuid.uuid4())
    event = tx_event(tx_id)
    first = harness.client.post("/v1/sync/events", json={"events": [event]}, headers=harness.auth(token)).json()
    second = harness.client.post("/v1/sync/events", json={"events": [event]}, headers=harness.auth(token)).json()
    assert first["accepted"] == [event["id"]]
    assert second["accepted"] == [event["id"]]
    status = harness.client.get("/v1/sync/status", headers=harness.auth(token)).json()
    assert status["transactions"] == 1
    assert status["events"] == 1


def test_older_version_does_not_overwrite_newer(registered: tuple[Harness, str]) -> None:
    harness, token = registered
    tx_id = str(uuid.uuid4())
    newer = tx_event(tx_id, updated="2026-12-02T12:00:00.000Z", amount=30000)
    older = tx_event(tx_id, updated="2026-12-02T09:00:00.000Z", amount=5000)
    harness.client.post("/v1/sync/events", json={"events": [newer]}, headers=harness.auth(token))
    harness.client.post("/v1/sync/events", json={"events": [older]}, headers=harness.auth(token))
    from app.db import TransactionCopy
    from sqlalchemy import select

    with harness.client.app.state.session_factory() as session:  # type: ignore[attr-defined]
        row = session.scalar(select(TransactionCopy).where(TransactionCopy.id == tx_id))
        assert row is not None
        assert row.payload["amount"] == 30000


def test_invalid_event_is_rejected_without_blocking_batch(registered: tuple[Harness, str]) -> None:
    harness, token = registered
    good = tx_event(str(uuid.uuid4()))
    bad = {"id": str(uuid.uuid4()), "entity": "transaction", "operation": "create", "createdAt": "x", "payload": {"id": "1"}}
    body = harness.client.post("/v1/sync/events", json={"events": [bad, good]}, headers=harness.auth(token)).json()
    assert body["accepted"] == [good["id"]]
    assert body["rejected"] == [{"id": bad["id"], "reason": "donnees_invalides"}]


def test_batch_size_is_limited(registered: tuple[Harness, str]) -> None:
    harness, token = registered
    events = [tx_event(str(uuid.uuid4())) for _ in range(101)]
    response = harness.client.post("/v1/sync/events", json={"events": events}, headers=harness.auth(token))
    assert response.status_code == 422


def test_budget_upsert_and_delete(registered: tuple[Harness, str]) -> None:
    harness, token = registered
    upsert = {
        "id": str(uuid.uuid4()),
        "entity": "budget",
        "operation": "upsert",
        "createdAt": "2026-12-02T10:00:00.000Z",
        "payload": {"id": "cat:cat-loyer", "categoryId": "cat-loyer", "amount": 300000},
    }
    harness.client.post("/v1/sync/events", json={"events": [upsert]}, headers=harness.auth(token))
    assert harness.client.get("/v1/sync/status", headers=harness.auth(token)).json()["budgets"] == 1
    delete = {**upsert, "id": str(uuid.uuid4()), "operation": "delete"}
    harness.client.post("/v1/sync/events", json={"events": [delete]}, headers=harness.auth(token))
    assert harness.client.get("/v1/sync/status", headers=harness.auth(token)).json()["budgets"] == 0


def test_email_is_disabled_without_brevo_and_status_is_visible(registered: tuple[Harness, str]) -> None:
    harness, token = registered
    job_id = "receipt-" + str(uuid.uuid4())
    event = {
        "id": str(uuid.uuid4()),
        "entity": "email",
        "operation": "send",
        "createdAt": "2026-12-02T10:00:00.000Z",
        "payload": {
            "jobId": job_id,
            "kind": "receipt",
            "to": "vous@exemple.test",
            "receipt": {
                "transactionId": str(uuid.uuid4()),
                "date": "2026-12-02",
                "time": "10:00",
                "label": "riz",
                "category": "Nourriture",
                "paymentMode": "Espèces",
                "amount": 25000,
            },
        },
    }
    harness.client.post("/v1/sync/events", json={"events": [event]}, headers=harness.auth(token))
    job = harness.client.get(f"/v1/email/jobs/{job_id}", headers=harness.auth(token)).json()
    assert job["status"] == "disabled"
    assert job["lastError"] == "non_configure"
    assert job["receiptNumber"].startswith("REC-")
    assert harness.client.get("/v1/email/jobs/inconnu", headers=harness.auth(token)).status_code == 404


def test_cors_allows_only_the_pages_origin(harness: Harness) -> None:
    ok = harness.client.options(
        "/v1/health",
        headers={"Origin": ORIGIN, "Access-Control-Request-Method": "GET"},
    )
    assert ok.headers.get("access-control-allow-origin") == ORIGIN
    other = harness.client.options(
        "/v1/health",
        headers={"Origin": "https://autre.exemple.test", "Access-Control-Request-Method": "GET"},
    )
    assert "access-control-allow-origin" not in other.headers


def test_app_without_origin_sets_no_cors(tmp_path) -> None:  # noqa: ANN001
    cfg = Settings(
        database_url=f"sqlite:///{tmp_path / 'x.db'}",
        allowed_origin="",
        device_token_pepper=PEPPER,
        brevo_api_key="",
        email_from="",
        ai_config_path="",
        ai_keys={},
    )
    with TestClient(create_app(cfg, start_background=False)) as client:
        response = client.get("/v1/health", headers={"Origin": ORIGIN})
        assert "access-control-allow-origin" not in response.headers


def test_quantity_and_unit_are_kept_with_the_transaction(registered: tuple[Harness, str]) -> None:
    harness, token = registered
    tx_id = str(uuid.uuid4())
    event = tx_event(tx_id)
    event["payload"].update({"quantity": 1500, "unit": "g"})
    response = harness.client.post("/v1/sync/events", json={"events": [event]}, headers=harness.auth(token)).json()
    assert response["accepted"] == [event["id"]]
    from app.db import TransactionCopy
    from sqlalchemy import select

    with harness.client.app.state.session_factory() as session:  # type: ignore[attr-defined]
        row = session.scalar(select(TransactionCopy).where(TransactionCopy.id == tx_id))
        assert row is not None
        assert row.payload["quantity"] == 1500
        assert row.payload["unit"] == "g"


def test_unknown_unit_is_rejected(registered: tuple[Harness, str]) -> None:
    harness, token = registered
    event = tx_event(str(uuid.uuid4()))
    event["payload"].update({"quantity": 2, "unit": "kg"})
    response = harness.client.post("/v1/sync/events", json={"events": [event]}, headers=harness.auth(token)).json()
    assert response["accepted"] == []
    assert response["rejected"][0]["id"] == event["id"]


def test_legacy_device_token_gives_no_access(harness: Harness) -> None:
    """L'ancien enregistrement d'appareil donnait le compte propriétaire au premier venu : il n'existe plus."""
    legacy = {"X-Device-Token": new_token()}
    assert harness.client.post("/v1/device/register", headers=legacy).status_code == 404
    assert harness.client.get("/v1/sync/pull", headers=legacy).status_code == 401


def test_recurring_occurrence_id_is_accepted(registered: tuple[Harness, str]) -> None:
    """Identifiant créé par web/src/lib/finance.ts (occurrenceId) : 48 caractères."""
    harness, token = registered
    tx_id = f"rec-{uuid.uuid4()}-2026-12"
    event = tx_event(tx_id)
    body = harness.client.post("/v1/sync/events", json={"events": [event]}, headers=harness.auth(token)).json()
    assert body["accepted"] == [event["id"]] and body["rejected"] == []
    pulled = harness.client.get("/v1/sync/pull", headers=harness.auth(token)).json()
    assert [row["id"] for row in pulled["transactions"]] == [tx_id]
