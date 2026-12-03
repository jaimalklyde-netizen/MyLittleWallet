"""Tableau de bord administrateur (/dev/admin) : compteurs agrégés, jamais de montant, de motif ni d'adresse.

Seul le compte administrateur (ADMIN_EMAIL) peut lire ces chiffres. Les seuils suivent CLAUDE.md du dépôt.
"""

from __future__ import annotations

from datetime import datetime
from typing import Any

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from .config import Settings
from .db import AuthSession, BudgetCopy, EmailJob, MashiaCopy, OtpCode, PushSubscription, SyncEvent, TransactionCopy, User

APP_VERSION = "4.1.0"
BREVO_DAILY_LIMIT = 300  # plan gratuit Brevo : 300 emails par jour, partagés avec les campagnes
BREVO_WARNING = 250  # seuil d'alerte défini dans CLAUDE.md


def _count(session: Session, statement: Any) -> int:
    return int(session.scalar(select(func.count()).select_from(statement)) or 0)


def admin_metrics(session: Session, settings: Settings, ai_status: dict[str, Any], now: datetime, started_at: datetime) -> dict[str, Any]:
    day_start = now.replace(hour=0, minute=0, second=0, microsecond=0)
    statuses = dict(session.execute(select(EmailJob.status, func.count()).group_by(EmailJob.status)).all())
    sent_today = int(
        session.scalar(
            select(func.count()).select_from(EmailJob).where(EmailJob.status == "sent", EmailJob.sent_at >= day_start)
        )
        or 0
    )
    return {
        "version": APP_VERSION,
        "serverTime": now.isoformat(timespec="seconds") + "Z",
        "startedAt": started_at.isoformat(timespec="seconds") + "Z",
        "comptes": {
            "total": _count(session, User),
            "sessionsActives": int(
                session.scalar(
                    select(func.count()).select_from(AuthSession).where(
                        AuthSession.revoked_at.is_(None), AuthSession.expires_at > now
                    )
                )
                or 0
            ),
            "codesAujourdhui": int(
                session.scalar(select(func.count()).select_from(OtpCode).where(OtpCode.created_at >= day_start)) or 0
            ),
        },
        "donnees": {
            "transactions": _count(session, TransactionCopy),
            "mashia": _count(session, MashiaCopy),
            "budgets": _count(session, BudgetCopy),
            "evenements": _count(session, SyncEvent),
        },
        "emails": {
            "actif": settings.email_enabled,
            "statuts": {key: int(value) for key, value in statuses.items()},
            "envoyesAujourdhui": sent_today,
            "quotaJournalier": BREVO_DAILY_LIMIT,
            "seuilAlerte": BREVO_WARNING,
        },
        "push": {"actif": settings.push_enabled, "abonnements": _count(session, PushSubscription)},
        "ia": ai_status,
    }
