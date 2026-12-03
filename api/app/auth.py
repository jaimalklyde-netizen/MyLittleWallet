"""Comptes, codes de connexion et sessions (connexion une seule fois, cahier section 19).

- Connexion : adresse email, puis code à 6 chiffres reçu par mail (10 minutes, 5 essais, usage unique).
- Session : jeton de 256 bits créé par le serveur à la vérification du code, gardé par l'appareil ; seule son
  empreinte HMAC (avec le poivre) est stockée. Valable un an, prolongée à chaque usage.
- Données d'origine : les lignes sans compte (avant cette version) appartiennent au compte administrateur.
"""

from __future__ import annotations

import hmac
import re
import secrets
import uuid
from dataclasses import dataclass
from datetime import datetime, timedelta

from sqlalchemy import select, update
from sqlalchemy.orm import Session

from .config import Settings
from .db import AuthSession, BudgetCopy, EmailJob, MashiaCopy, OtpCode, PushSubscription, TransactionCopy, User
from .security import hash_token

OTP_TTL = timedelta(minutes=10)
OTP_MAX_ATTEMPTS = 5
OTP_REQUEST_LIMIT = (5, 900.0)  # demandes de code par adresse et par quart d'heure
SESSION_TTL = timedelta(days=365)
SESSION_TOUCH = timedelta(hours=1)  # une écriture au plus par heure pour une session active
LEGACY_OWNER_EMAIL = "proprietaire@local.invalid"  # compte des données d'origine si aucun administrateur n'est configuré

_EMAIL_RE = re.compile(r"[^@\s]+@[^@\s]+\.[^@\s]+")


@dataclass(frozen=True)
class Principal:
    """Qui fait la requête : un compte, et la session utilisée (absente pour l'ancien jeton d'appareil)."""

    user_id: str
    email: str
    is_admin: bool
    session_id: str | None = None


def normalize_email(raw: str) -> str | None:
    email = raw.strip().lower()
    if len(email) > 254 or _EMAIL_RE.fullmatch(email) is None:
        return None
    return email


def is_admin_email(email: str, settings: Settings) -> bool:
    return bool(settings.admin_email) and email == settings.admin_email


def new_session_token() -> str:
    return secrets.token_urlsafe(32)


def new_otp_code() -> str:
    return f"{secrets.randbelow(1_000_000):06d}"


def otp_digest(email: str, code: str, pepper: str) -> str:
    return hash_token(f"otp|{email}|{code}", pepper)


def owner_email(settings: Settings) -> str:
    return settings.admin_email or LEGACY_OWNER_EMAIL


def adopt_legacy_rows(session: Session, user_id: str) -> None:
    """Rattache au compte les lignes créées avant les comptes. Les budgets reçoivent l'identifiant composé."""
    session.execute(update(TransactionCopy).where(TransactionCopy.user_id.is_(None)).values(user_id=user_id))
    session.execute(update(MashiaCopy).where(MashiaCopy.user_id.is_(None)).values(user_id=user_id))
    session.execute(update(EmailJob).where(EmailJob.user_id.is_(None)).values(user_id=user_id))
    session.execute(update(PushSubscription).where(PushSubscription.user_id.is_(None)).values(user_id=user_id))
    for legacy in session.scalars(select(BudgetCopy).where(BudgetCopy.user_id.is_(None))).all():
        session.add(BudgetCopy(id=budget_key(user_id, legacy.id), user_id=user_id, payload=legacy.payload))
        session.delete(legacy)
    session.flush()


def budget_key(user_id: str, client_id: str) -> str:
    return f"{user_id}:{client_id}"


def get_or_create_user(session: Session, email: str, now: datetime) -> User:
    user = session.scalar(select(User).where(User.email == email))
    if user is not None:
        return user
    user = User(id=str(uuid.uuid4()), email=email, created_at=now)
    session.add(user)
    session.flush()
    return user


def ensure_owner(session: Session, settings: Settings, now: datetime) -> User:
    """Compte propriétaire des données d'origine (ancien jeton d'appareil). Crée le compte et rattache les lignes."""
    email = owner_email(settings)
    user = session.scalar(select(User).where(User.email == email))
    if user is None:
        user = get_or_create_user(session, email, now)
        adopt_legacy_rows(session, user.id)
    return user


def open_session(session: Session, user_id: str, token: str, pepper: str, now: datetime) -> AuthSession:
    row = AuthSession(
        id=str(uuid.uuid4()),
        user_id=user_id,
        token_hash=hash_token(token, pepper),
        created_at=now,
        last_seen_at=now,
        expires_at=now + SESSION_TTL,
        revoked_at=None,
    )
    session.add(row)
    session.flush()
    return row


def resolve_session(session: Session, settings: Settings, token: str, now: datetime) -> Principal | None:
    """Renvoie le compte d'une session valide, ou None. Prolonge la session au plus une fois par heure."""
    digest = hash_token(token, settings.device_token_pepper)
    row = session.scalar(select(AuthSession).where(AuthSession.token_hash == digest))
    if row is None or row.revoked_at is not None or row.expires_at <= now:
        return None
    user = session.get(User, row.user_id)
    if user is None:
        return None
    if now - row.last_seen_at >= SESSION_TOUCH:
        row.last_seen_at = now
        row.expires_at = now + SESSION_TTL
        session.flush()
    return Principal(
        user_id=user.id,
        email=user.email,
        is_admin=is_admin_email(user.email, settings),
        session_id=row.id,
    )


def revoke_session(session: Session, session_id: str, now: datetime) -> None:
    row = session.get(AuthSession, session_id)
    if row is not None and row.revoked_at is None:
        row.revoked_at = now
        session.flush()


def check_code(row: OtpCode, email: str, code: str, pepper: str, now: datetime) -> str | None:
    """Vérifie un code. Renvoie None si valide, sinon le motif (« expire », « essais », « incorrect »)."""
    if row.expires_at < now:
        return "expire"
    if row.attempts >= OTP_MAX_ATTEMPTS:
        return "essais"
    row.attempts += 1
    if not hmac.compare_digest(row.code_hash, otp_digest(email, code, pepper)):
        return "incorrect"
    return None
