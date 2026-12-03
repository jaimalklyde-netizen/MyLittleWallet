"""Projet Mashia côté serveur : copies des lignes, dernière version gagnante, suppression logique, refus des lignes invalides."""

from __future__ import annotations

import uuid
from datetime import datetime
from pathlib import Path

from sqlalchemy import select

from app.db import MashiaCopy, make_engine, make_session_factory
from app.sync import apply_events

NOW = datetime(2026, 12, 2, 12, 0, 0)
USER = "compte-test"


def _session(tmp_path: Path):  # noqa: ANN202
    factory = make_session_factory(make_engine(f"sqlite:///{tmp_path / 'mashia.db'}"))
    return factory()


def _event(kind: str, row: dict, operation: str = "upsert") -> dict:
    return {
        "id": str(uuid.uuid4()),
        "entity": "mashia",
        "operation": operation,
        "createdAt": row.get("updatedAt", "2026-12-02T12:00:00.000Z"),
        "payload": {"kind": kind, "row": row},
    }


def _sale(row_id: str, quantity: int, updated: str) -> dict:
    return {
        "id": row_id,
        "date": "2026-12-02",
        "productId": "p-1",
        "productName": "Savon karité",
        "quantity": quantity,
        "unitPrice": 5000,
        "unitCost": 2000,
        "amountPaid": quantity * 5000,
        "createdAt": "2026-12-02T10:00:00.000Z",
        "updatedAt": updated,
    }


def test_newest_version_wins_over_older(tmp_path: Path) -> None:
    row_id = str(uuid.uuid4())
    with _session(tmp_path) as session:
        newer = apply_events(session, [_event("sale", _sale(row_id, 10, "2026-12-02T12:00:00.000Z"))], NOW, USER)
        older = apply_events(session, [_event("sale", _sale(row_id, 1, "2026-12-02T09:00:00.000Z"))], NOW, USER)
        session.commit()
        copy = session.get(MashiaCopy, row_id)
        assert len(newer.accepted) == 1 and len(older.accepted) == 1
        assert copy is not None
        assert copy.payload["quantity"] == 10
        assert copy.updated_at == "2026-12-02T12:00:00.000Z"


def test_deletion_keeps_row_with_deleted_at(tmp_path: Path) -> None:
    row_id = str(uuid.uuid4())
    base = _sale(row_id, 2, "2026-12-02T10:00:00.000Z")
    deleted = {**base, "deletedAt": "2026-12-02T11:00:00.000Z", "updatedAt": "2026-12-02T11:00:00.000Z"}
    with _session(tmp_path) as session:
        apply_events(session, [_event("sale", base)], NOW, USER)
        apply_events(session, [_event("sale", deleted, operation="delete")], NOW, USER)
        session.commit()
        copy = session.get(MashiaCopy, row_id)
        assert copy is not None
        assert copy.payload["deletedAt"] == "2026-12-02T11:00:00.000Z"


def test_invalid_rows_are_refused_without_blocking_the_batch(tmp_path: Path) -> None:
    good_id = str(uuid.uuid4())
    no_id = {"date": "2026-12-02", "updatedAt": "2026-12-02T10:00:00.000Z"}
    oversized = _sale(str(uuid.uuid4()), 1, "2026-12-02T10:00:00.000Z")
    oversized["productName"] = "x" * 5000
    bad_kind = _event("sale", _sale(str(uuid.uuid4()), 1, "2026-12-02T10:00:00.000Z"))
    bad_kind["payload"]["kind"] = "inconnu"
    with _session(tmp_path) as session:
        result = apply_events(
            session,
            [
                _event("product", no_id),
                _event("sale", oversized),
                bad_kind,
                _event("sale", _sale(good_id, 1, "2026-12-02T10:00:00.000Z")),
            ],
            NOW,
            USER,
        )
        session.commit()
        reasons = sorted(item["reason"] for item in result.rejected)
        assert reasons == ["donnees_invalides", "identifiant_invalide", "ligne_trop_grande"]
        assert len(result.accepted) == 1
        assert session.get(MashiaCopy, good_id) is not None
        assert len(session.scalars(select(MashiaCopy.id)).all()) == 1
