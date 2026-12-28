"""Base de données serveur : comptes, sessions, copies par compte, file d'envoi d'emails, abonnements push.

Pilote : PostgreSQL externe en production (DATABASE_URL), SQLite pour le développement et les tests.
Le schéma évolue par ajout de colonnes (migrate_schema) : pas d'Alembic à ce stade, le schéma reste petit.
"""

from __future__ import annotations

import logging
import os
import threading
from collections.abc import Callable
from datetime import datetime

from sqlalchemy import JSON, DateTime, Integer, String, Text, create_engine, inspect, text
from sqlalchemy.engine import Engine
from sqlalchemy.exc import OperationalError
from sqlalchemy.orm import DeclarativeBase, Mapped, Session, mapped_column, sessionmaker
from sqlalchemy.pool import StaticPool


logger = logging.getLogger("mlw.db")


class Base(DeclarativeBase):
    pass


class User(Base):
    """Un compte, identifié par son adresse email (vérifiée par code à usage unique)."""

    __tablename__ = "users"
    id: Mapped[str] = mapped_column(String(36), primary_key=True)
    email: Mapped[str] = mapped_column(String(254), unique=True)
    created_at: Mapped[datetime] = mapped_column(DateTime)
    last_reminder_at: Mapped[datetime | None] = mapped_column(DateTime, nullable=True)


class OtpCode(Base):
    """Code de connexion à 6 chiffres. Seule l'empreinte HMAC est stockée ; usage unique, durée courte."""

    __tablename__ = "otp_codes"
    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    email: Mapped[str] = mapped_column(String(254), index=True)
    purpose: Mapped[str] = mapped_column(String(16))  # login | admin
    code_hash: Mapped[str] = mapped_column(String(128))
    attempts: Mapped[int] = mapped_column(Integer, default=0)
    created_at: Mapped[datetime] = mapped_column(DateTime)
    expires_at: Mapped[datetime] = mapped_column(DateTime)
    consumed_at: Mapped[datetime | None] = mapped_column(DateTime, nullable=True)


class AuthSession(Base):
    """Session de l'appareil connecté. Seule l'empreinte du jeton est stockée ; révocable."""

    __tablename__ = "auth_sessions"
    id: Mapped[str] = mapped_column(String(36), primary_key=True)
    user_id: Mapped[str] = mapped_column(String(36), index=True)
    token_hash: Mapped[str] = mapped_column(String(128), unique=True)
    created_at: Mapped[datetime] = mapped_column(DateTime)
    last_seen_at: Mapped[datetime] = mapped_column(DateTime)
    expires_at: Mapped[datetime] = mapped_column(DateTime)
    revoked_at: Mapped[datetime | None] = mapped_column(DateTime, nullable=True)


class Device(Base):
    """Ancien jeton d'appareil (v1, un seul appareil). Gardé pour les anciens clients ; il appartient au compte propriétaire."""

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
    user_id: Mapped[str | None] = mapped_column(String(36), index=True, nullable=True)
    date: Mapped[str] = mapped_column(String(10), index=True)
    updated_at: Mapped[str] = mapped_column(String(40))
    payload: Mapped[dict] = mapped_column(JSON)


class BudgetCopy(Base):
    """Budget d'un compte. Identifiant serveur : « <compte>:<identifiant du téléphone> » (les budgets « global » ne se mélangent pas)."""

    __tablename__ = "budgets_copy"
    id: Mapped[str] = mapped_column(String(160), primary_key=True)
    user_id: Mapped[str | None] = mapped_column(String(36), index=True, nullable=True)
    payload: Mapped[dict] = mapped_column(JSON)


class MashiaCopy(Base):
    """Copie d'une ligne du projet Mashia (produit, vente, achat, charge, prélèvement). Suppression logique : deletedAt."""

    __tablename__ = "mashia_copy"
    id: Mapped[str] = mapped_column(String(36), primary_key=True)
    user_id: Mapped[str | None] = mapped_column(String(36), index=True, nullable=True)
    kind: Mapped[str] = mapped_column(String(16), index=True)
    updated_at: Mapped[str] = mapped_column(String(40))
    payload: Mapped[dict] = mapped_column(JSON)


class ProfileCopy(Base):
    """Réglages d'un compte (prénom, alertes, budget, catégories, etc.) : une seule version, la plus récente gagne."""

    __tablename__ = "profile_copy"
    user_id: Mapped[str] = mapped_column(String(36), primary_key=True)
    updated_at: Mapped[str] = mapped_column(String(40))
    payload: Mapped[dict] = mapped_column(JSON)


class RecordCopy(Base):
    """Copie par compte des données locales hors transactions et budgets Mashia : lexique, budgets, alertes, historique de l'assistant.

    Une ligne ne se remplace que par une version plus récente. Une suppression est une marque (deleted_at) : rien n'est effacé.
    """

    __tablename__ = "records_copy"
    user_id: Mapped[str] = mapped_column(String(36), primary_key=True)
    store: Mapped[str] = mapped_column(String(24), primary_key=True)
    record_id: Mapped[str] = mapped_column(String(160), primary_key=True)
    updated_at: Mapped[str] = mapped_column(String(40))
    deleted_at: Mapped[str | None] = mapped_column(String(40), nullable=True)
    payload: Mapped[dict] = mapped_column(JSON)


class EmailJob(Base):
    """Un email en file. L'identifiant est « <compte>:<identifiant du téléphone> » : un même reçu ou une même alerte ne part qu'une fois."""

    __tablename__ = "email_jobs"
    id: Mapped[str] = mapped_column(String(200), primary_key=True)
    user_id: Mapped[str | None] = mapped_column(String(36), index=True, nullable=True)
    kind: Mapped[str] = mapped_column(String(24))
    to_address: Mapped[str] = mapped_column(String(254))
    subject: Mapped[str] = mapped_column(String(200))
    html: Mapped[str] = mapped_column(Text)
    receipt_number: Mapped[str | None] = mapped_column(String(32), nullable=True)
    # queued (à envoyer), held (en attente : l'appareil doit se reconnecter), sent, failed (épuisé), disabled (email non configuré)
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


class PushSubscription(Base):
    """Abonnement d'un appareil aux notifications push. L'adresse du service de push est l'identifiant."""

    __tablename__ = "push_subscriptions"
    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    user_id: Mapped[str | None] = mapped_column(String(36), index=True, nullable=True)
    endpoint: Mapped[str] = mapped_column(String(500), unique=True)
    p256dh: Mapped[str] = mapped_column(String(200))
    auth: Mapped[str] = mapped_column(String(100))
    created_at: Mapped[datetime] = mapped_column(DateTime)


# Colonnes ajoutées après la première version : (table, colonne). Ajoutées si absentes.
# Les colonnes « user_id » sont nullables : les lignes d'origine appartiennent au compte propriétaire (voir auth.ensure_owner).
_WIDENED = {("budgets_copy", "id"): 160, ("email_jobs", "id"): 200}


def migrate_schema(engine: Engine) -> None:
    """Crée les nouvelles tables, ajoute les colonnes manquantes, élargit deux identifiants (PostgreSQL)."""
    Base.metadata.create_all(engine)
    inspector = inspect(engine)
    dialect = engine.dialect.name
    with engine.begin() as conn:
        for table in Base.metadata.sorted_tables:
            existing = {column["name"] for column in inspector.get_columns(table.name)}
            for column in table.columns:
                if column.name in existing:
                    continue
                ddl_type = column.type.compile(dialect=engine.dialect)
                conn.execute(text(f"ALTER TABLE {table.name} ADD COLUMN {column.name} {ddl_type}"))
                if column.index:
                    conn.execute(text(f"CREATE INDEX IF NOT EXISTS ix_{table.name}_{column.name} ON {table.name} ({column.name})"))
            if dialect == "postgresql":
                for (widened_table, widened_column), size in _WIDENED.items():
                    if widened_table == table.name:
                        conn.execute(text(f"ALTER TABLE {table.name} ALTER COLUMN {widened_column} TYPE VARCHAR({size})"))


def make_engine(url: str) -> Engine:
    if url.startswith("sqlite"):
        if ":memory:" in url:
            return create_engine(url, connect_args={"check_same_thread": False}, poolclass=StaticPool)
        path = url.split("///", 1)[-1]
        if path:
            os.makedirs(os.path.dirname(os.path.abspath(path)), exist_ok=True)
        return create_engine(url, connect_args={"check_same_thread": False})
    # Sans délai explicite, psycopg attend 130 s par adresse : le serveur entier serait figé.
    return create_engine(url, pool_pre_ping=True, connect_args={"connect_timeout": 10})


def make_session_factory(engine: Engine) -> sessionmaker[Session]:
    try:
        migrate_schema(engine)
    except OperationalError:
        # Base coupée (quota Neon dépassé, par exemple) : le serveur démarre quand même et reprend dès qu'elle revient.
        logger.warning("base injoignable au démarrage : schéma non vérifié")
    return sessionmaker(bind=engine, expire_on_commit=False)


def make_resilient_session_factory(engine: Engine) -> Callable[[], Session]:
    """Fabrique de sessions qui accepte une base injoignable au démarrage (quota Neon dépassé, par exemple).

    Le schéma est vérifié à la première connexion réussie : le serveur démarre, répond 503 sur les routes qui lisent
    la base, puis reprend seul dès qu'elle revient.
    """
    factory = sessionmaker(bind=engine, expire_on_commit=False)
    lock = threading.Lock()
    ready = False

    def open_session() -> Session:
        nonlocal ready
        if not ready:
            with lock:
                if not ready:
                    migrate_schema(engine)
                    ready = True
        return factory()

    try:
        open_session().close()
    except OperationalError:
        logger.warning("base injoignable au démarrage : nouvel essai à la prochaine requête")
    return open_session
