"""Base de données serveur : copie des données, file d'envoi d'emails, jetons d'appareil.

Pilote : PostgreSQL externe en production (DATABASE_URL), SQLite pour le développement et les tests.
Le disque d'un Space gratuit est temporaire : le fichier SQLite par défaut ne doit pas servir en production.
"""

from __future__ import annotations

import os
from datetime import datetime

from sqlalchemy import JSON, Boolean, DateTime, Integer, String, Text, create_engine
from sqlalchemy.engine import Engine
from sqlalchemy.orm import DeclarativeBase, Mapped, Session, mapped_column, sessionmaker
from sqlalchemy.pool import StaticPool


class Base(DeclarativeBase):
    pass


class Device(Base):
    """Un seul appareil principal en v1. Seule l'empreinte du jeton est stockée."""

    __tablename__ = "devices"
    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    token_hash: Mapped[str] = mapped_column(String(128), unique=True)
    created_at: Mapped[datetime] = mapped_column(DateTime)


class SyncEvent(Base):
    """Événements déjà reçus : une relance du téléphone ne crée jamais de doublon."""

    __tablename__ = "sync_events"
    id: Mapped[str] = mapped_column(String(36), primary_key=True)
    entity: Mapped[str] = mapped_column(String(32))
    operation: Mapped[str] = mapped_column(String(16))
    received_at: Mapped[datetime] = mapped_column(DateTime)


class TransactionCopy(Base):
    __tablename__ = "transactions_copy"
    id: Mapped[str] = mapped_column(String(36), primary_key=True)
    date: Mapped[str] = mapped_column(String(10), index=True)
    updated_at: Mapped[str] = mapped_column(String(40))
    payload: Mapped[dict] = mapped_column(JSON)


class BudgetCopy(Base):
    __tablename__ = "budgets_copy"
    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    payload: Mapped[dict] = mapped_column(JSON)


class MashiaCopy(Base):
    """Copie d'une ligne du projet Mashia (produit, vente, achat, charge, prélèvement). Suppression logique : deletedAt."""

    __tablename__ = "mashia_copy"
    id: Mapped[str] = mapped_column(String(36), primary_key=True)
    kind: Mapped[str] = mapped_column(String(16), index=True)
    updated_at: Mapped[str] = mapped_column(String(40))
    payload: Mapped[dict] = mapped_column(JSON)


class EmailJob(Base):
    """Un email en file. L'identifiant vient du client : un même reçu ou une même alerte ne part qu'une fois."""

    __tablename__ = "email_jobs"
    id: Mapped[str] = mapped_column(String(120), primary_key=True)
    kind: Mapped[str] = mapped_column(String(24))
    to_address: Mapped[str] = mapped_column(String(254))
    subject: Mapped[str] = mapped_column(String(200))
    html: Mapped[str] = mapped_column(Text)
    receipt_number: Mapped[str | None] = mapped_column(String(32), nullable=True)
    # queued, sent, failed (épuisé), disabled (email non configuré)
    status: Mapped[str] = mapped_column(String(16), index=True)
    attempts: Mapped[int] = mapped_column(Integer, default=0)
    next_attempt_at: Mapped[datetime | None] = mapped_column(DateTime, nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime)
    sent_at: Mapped[datetime | None] = mapped_column(DateTime, nullable=True)
    last_error: Mapped[str | None] = mapped_column(String(64), nullable=True)


class ReceiptCounter(Base):
    """Numéro de reçu séquentiel par jour : REC-AAAAMMJJ-NNNN."""

    __tablename__ = "receipt_counters"
    day: Mapped[str] = mapped_column(String(8), primary_key=True)
    seq: Mapped[int] = mapped_column(Integer)


def make_engine(url: str) -> Engine:
    if url.startswith("sqlite"):
        if ":memory:" in url:
            return create_engine(url, connect_args={"check_same_thread": False}, poolclass=StaticPool)
        path = url.split("///", 1)[-1]
        if path:
            os.makedirs(os.path.dirname(os.path.abspath(path)), exist_ok=True)
        return create_engine(url, connect_args={"check_same_thread": False})
    return create_engine(url, pool_pre_ping=True)


def make_session_factory(engine: Engine) -> sessionmaker[Session]:
    Base.metadata.create_all(engine)
    return sessionmaker(bind=engine, expire_on_commit=False)


class PushSubscription(Base):
    """Abonnement d'un appareil aux notifications push. L'adresse du service de push est l'identifiant."""

    __tablename__ = "push_subscriptions"
    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    endpoint: Mapped[str] = mapped_column(String(500), unique=True)
    p256dh: Mapped[str] = mapped_column(String(200))
    auth: Mapped[str] = mapped_column(String(100))
    created_at: Mapped[datetime] = mapped_column(DateTime)
