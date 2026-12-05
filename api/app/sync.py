"""Application des événements de la file de synchronisation (cahier, section 14).

- Compte : chaque écriture est rattachée au compte de la session ; une ligne d'un autre compte n'est jamais modifiée.
- Idempotence : chaque événement porte un UUID ; un événement déjà reçu est accepté sans effet.
- Transactions : la version la plus récente (updatedAt) gagne, sans écraser une version plus récente.
- Minimisation : seuls les champs utiles sont gardés ; le HTML des emails est fabriqué ici, jamais reçu.
- Un événement invalide est refusé, sans bloquer le reste de la file.
"""

from __future__ import annotations

import json
from dataclasses import dataclass, field
from datetime import datetime
from typing import Any, Literal

from pydantic import BaseModel, Field, ValidationError
from sqlalchemy import select
from sqlalchemy.orm import Session

from .auth import budget_key
from .db import BudgetCopy, EmailJob, MashiaCopy, ProfileCopy, RecordCopy, SyncEvent, TransactionCopy
from .email_jobs import enqueue, next_receipt_number
from .mail import is_valid_address, render_budget_alert, render_receipt

MAX_EVENTS_PER_BATCH = 100
MAX_PROFILE_CHARS = 60_000
DATE_PATTERN = r"^\d{4}-\d{2}-\d{2}$"
MONTH_PATTERN = r"^\d{4}-\d{2}$"
MAX_AMOUNT = 10**12
SPACES = Literal["personnel", "investissement", "epargne", "dette", "mashia"]


class EventEnvelope(BaseModel):
    id: str = Field(min_length=1, max_length=36)
    entity: Literal["transaction", "budget", "email", "mashia", "record"]
    operation: Literal["create", "update", "delete", "upsert", "send"]
    payload: dict[str, Any]
    createdAt: str = Field(max_length=40)


class TransactionPayload(BaseModel):
    id: str = Field(min_length=1, max_length=36)
    type: Literal["depense", "entree", "transfert"]
    amount: int = Field(ge=0, le=MAX_AMOUNT)
    motif: str = Field(default="", max_length=200)
    categoryId: str | None = Field(default=None, max_length=64)
    date: str = Field(pattern=DATE_PATTERN)
    time: str = Field(default="00:00", max_length=5)
    paymentMode: str | None = Field(default=None, max_length=40)
    note: str | None = Field(default=None, max_length=500)
    space: SPACES
    createdAt: str = Field(max_length=40)
    updatedAt: str = Field(max_length=40)
    deletedAt: str | None = Field(default=None, max_length=40)
    # Position au moment de la saisie (facultative, avec le consentement de l'utilisateur).
    lat: float | None = Field(default=None, ge=-90, le=90)
    lon: float | None = Field(default=None, ge=-180, le=180)
    geoAccuracy: int | None = Field(default=None, ge=0, le=100_000)
    # Quantité entière (pièces ou grammes) et unité, facultatives.
    quantity: int | None = Field(default=None, ge=0, le=MAX_AMOUNT)
    unit: Literal["unite", "g"] | None = None


class BudgetPayload(BaseModel):
    id: str = Field(min_length=1, max_length=64)
    categoryId: str | None = Field(default=None, max_length=64)
    amount: int = Field(ge=0, le=MAX_AMOUNT)


class ReceiptData(BaseModel):
    transactionId: str = Field(min_length=1, max_length=36)
    date: str = Field(pattern=DATE_PATTERN)
    time: str = Field(default="00:00", max_length=5)
    label: str = Field(default="", max_length=200)
    category: str = Field(default="", max_length=80)
    paymentMode: str = Field(default="", max_length=40)
    amount: int = Field(ge=0, le=MAX_AMOUNT)


class AlertData(BaseModel):
    label: str = Field(min_length=1, max_length=120)
    threshold: int = Field(ge=1, le=200)
    spent: int = Field(ge=0, le=MAX_AMOUNT)
    budget: int = Field(gt=0, le=MAX_AMOUNT)
    month: str = Field(pattern=MONTH_PATTERN)
    basis: Literal["income", "budget"] = "budget"


class EmailPayload(BaseModel):
    jobId: str = Field(min_length=1, max_length=120)
    kind: Literal["receipt", "budget_alert"]
    to: str = Field(min_length=3, max_length=254)
    receipt: ReceiptData | None = None
    alert: AlertData | None = None


class MashiaPayload(BaseModel):
    kind: Literal["product", "sale", "purchase", "charge", "withdrawal"]
    row: dict[str, Any]


MASHIA_MAX_ROW_CHARS = 4000
# Données locales hors transactions : lexique, budgets, alertes, historique de l'assistant (copie par compte).
RECORD_STORES = ("lexicon", "budget", "budgetAlert", "alertState", "assistantMessage")
MAX_RECORD_CHARS = 6000


class RecordPayload(BaseModel):
    store: Literal["lexicon", "budget", "budgetAlert", "alertState", "assistantMessage"]
    id: str = Field(min_length=1, max_length=160)
    updatedAt: str = Field(min_length=1, max_length=40)
    deletedAt: str | None = Field(default=None, max_length=40)
    payload: dict[str, Any] = Field(default_factory=dict)


@dataclass
class ApplyResult:
    accepted: list[str] = field(default_factory=list)
    rejected: list[dict[str, str]] = field(default_factory=list)


def _reject(result: ApplyResult, event_id: str, reason: str) -> None:
    result.rejected.append({"id": event_id, "reason": reason})


def _apply_transaction(session: Session, event: EventEnvelope, user_id: str) -> None:
    data = TransactionPayload.model_validate(event.payload)
    incoming = data.model_dump()
    row = session.get(TransactionCopy, data.id)
    if row is not None and row.user_id != user_id:
        return  # identifiant déjà utilisé par un autre compte : rien n'est écrasé
    if row is not None and row.updated_at > data.updatedAt:
        return
    if row is None:
        session.add(TransactionCopy(id=data.id, user_id=user_id, date=data.date, updated_at=data.updatedAt, payload=incoming))
    else:
        row.date = data.date
        row.updated_at = data.updatedAt
        row.payload = incoming


def _apply_mashia(session: Session, event: EventEnvelope, user_id: str) -> None:
    data = MashiaPayload.model_validate(event.payload)
    row_id = data.row.get("id")
    updated = data.row.get("updatedAt")
    if not isinstance(row_id, str) or not 0 < len(row_id) <= 36:
        raise ValueError("identifiant_invalide")
    if not isinstance(updated, str) or len(updated) > 40:
        raise ValueError("date_modification_invalide")
    if len(json.dumps(data.row, ensure_ascii=False)) > MASHIA_MAX_ROW_CHARS:
        raise ValueError("ligne_trop_grande")
    copy = session.get(MashiaCopy, row_id)
    if copy is not None and copy.user_id != user_id:
        return
    if copy is not None and copy.updated_at > updated:
        return  # version plus récente déjà reçue : on ne l'écrase pas
    if copy is None:
        session.add(MashiaCopy(id=row_id, user_id=user_id, kind=data.kind, updated_at=updated, payload=data.row))
    else:
        copy.kind = data.kind
        copy.updated_at = updated
        copy.payload = data.row


def _apply_budget(session: Session, event: EventEnvelope, user_id: str) -> None:
    data = BudgetPayload.model_validate(event.payload)
    key = budget_key(user_id, data.id)
    row = session.get(BudgetCopy, key)
    if event.operation == "delete":
        if row is not None:
            session.delete(row)
        return
    if row is None:
        session.add(BudgetCopy(id=key, user_id=user_id, payload=data.model_dump()))
    else:
        row.payload = data.model_dump()


def _apply_record(session: Session, event: EventEnvelope, user_id: str) -> None:
    """Enregistrement du compte : la version la plus récente gagne ; une suppression reste une marque, jamais un effacement."""
    data = RecordPayload.model_validate(event.payload)
    if len(json.dumps(data.payload, ensure_ascii=False)) > MAX_RECORD_CHARS:
        raise ValueError("enregistrement_trop_grand")
    row = session.get(RecordCopy, (user_id, data.store, data.id))
    if row is not None and row.updated_at >= data.updatedAt:
        return  # version identique ou plus récente déjà reçue
    if row is None:
        session.add(
            RecordCopy(
                user_id=user_id, store=data.store, record_id=data.id, updated_at=data.updatedAt,
                deleted_at=data.deletedAt, payload=data.payload,
            )
        )
    else:
        row.updated_at = data.updatedAt
        row.deleted_at = data.deletedAt
        row.payload = data.payload


def _apply_email(session: Session, event: EventEnvelope, now: datetime, user_id: str) -> None:
    data = EmailPayload.model_validate(event.payload)
    if not is_valid_address(data.to):
        raise ValueError("adresse_invalide")
    key = budget_key(user_id, data.jobId)
    if session.get(EmailJob, key) is not None:
        return  # déjà en file : idempotence
    if data.kind == "receipt":
        if data.receipt is None:
            raise ValueError("donnees_manquantes")
        number = next_receipt_number(session, now.date())
        r = data.receipt
        subject, html = render_receipt(
            number=number,
            date=r.date,
            time=r.time,
            label=r.label,
            category=r.category,
            payment_mode=r.paymentMode,
            amount=r.amount,
        )
        enqueue(
            session, job_id=key, kind="receipt", to_address=data.to, subject=subject, html=html,
            receipt_number=number, now=now, user_id=user_id,
        )
        return
    if data.alert is None:
        raise ValueError("donnees_manquantes")
    a = data.alert
    subject, html = render_budget_alert(
        label=a.label, threshold=a.threshold, spent=a.spent, budget=a.budget, month=a.month, basis=a.basis
    )
    enqueue(
        session, job_id=key, kind="budget_alert", to_address=data.to, subject=subject, html=html,
        receipt_number=None, now=now, user_id=user_id,
    )


def apply_events(session: Session, raw_events: list[dict[str, Any]], now: datetime, user_id: str) -> ApplyResult:
    result = ApplyResult()
    if len(raw_events) > MAX_EVENTS_PER_BATCH:
        raise ValueError("lot_trop_grand")
    for raw in raw_events:
        try:
            event = EventEnvelope.model_validate(raw)
        except ValidationError:
            _reject(result, str(raw.get("id", ""))[:36], "format")
            continue
        if session.get(SyncEvent, event.id) is not None:
            result.accepted.append(event.id)  # déjà reçu : idempotent
            continue
        try:
            if event.entity == "transaction":
                _apply_transaction(session, event, user_id)
            elif event.entity == "budget":
                _apply_budget(session, event, user_id)
            elif event.entity == "mashia":
                _apply_mashia(session, event, user_id)
            elif event.entity == "record":
                _apply_record(session, event, user_id)
            else:
                _apply_email(session, event, now, user_id)
        except ValidationError:
            _reject(result, event.id, "donnees_invalides")
            continue
        except ValueError as exc:
            _reject(result, event.id, (str(exc) or "donnees_invalides")[:40])
            continue
        session.add(SyncEvent(id=event.id, entity=event.entity, operation=event.operation, received_at=now))
        result.accepted.append(event.id)
    session.flush()
    return result


def save_profile(session: Session, user_id: str, updated_at: str, payload: dict[str, Any]) -> bool:
    """Réglages du compte : la version la plus récente gagne. Renvoie False si une version plus récente existe déjà."""
    if len(json.dumps(payload, ensure_ascii=False)) > MAX_PROFILE_CHARS:
        raise ValueError("profil_trop_grand")
    row = session.get(ProfileCopy, user_id)
    if row is not None and row.updated_at > updated_at:
        return False
    if row is None:
        session.add(ProfileCopy(user_id=user_id, updated_at=updated_at, payload=payload))
    else:
        row.updated_at = updated_at
        row.payload = payload
    session.flush()
    return True


def pull_rows(session: Session, user_id: str) -> dict[str, Any]:
    """Tout ce que le serveur garde pour le compte : sert à remplir un nouvel appareil."""
    transactions = session.scalars(select(TransactionCopy).where(TransactionCopy.user_id == user_id)).all()
    budgets = session.scalars(select(BudgetCopy).where(BudgetCopy.user_id == user_id)).all()
    mashia = session.scalars(select(MashiaCopy).where(MashiaCopy.user_id == user_id)).all()
    records = session.scalars(select(RecordCopy).where(RecordCopy.user_id == user_id)).all()
    profile = session.get(ProfileCopy, user_id)
    return {
        "transactions": [row.payload for row in transactions],
        "budgets": [row.payload for row in budgets],
        "mashia": [{"kind": row.kind, "row": row.payload} for row in mashia],
        "records": [
            {"store": row.store, "id": row.record_id, "updatedAt": row.updated_at, "deletedAt": row.deleted_at, "payload": row.payload}
            for row in records
        ],
        "profile": {"updatedAt": profile.updated_at, "payload": profile.payload} if profile is not None else None,
    }


def transaction_count(session: Session) -> int:
    return len(session.scalars(select(TransactionCopy.id)).all())
