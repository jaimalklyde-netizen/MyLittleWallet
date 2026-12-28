"""Tableau de bord administrateur (/dev/admin) : compteurs, données complètes des comptes, emails et activité.

Lecture seule, réservée au propriétaire : clé du lien personnel (ADMIN_VIEW_KEY) ou session du compte ADMIN_EMAIL.
Jamais renvoyés : empreintes de jetons et de codes, clés des abonnements push, contenu HTML des emails.
Les seuils suivent CLAUDE.md du dépôt.
"""

from __future__ import annotations

import re
import time
from datetime import datetime, timedelta
from typing import Any

import httpx
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from .config import Settings
from .db import AuthSession, BudgetCopy, EmailJob, MashiaCopy, OtpCode, PushSubscription, SyncEvent, TransactionCopy, User
from .mail import BREVO_TAG
from .sync import pull_rows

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


def _iso(moment: datetime | None) -> str | None:
    return moment.isoformat(timespec="seconds") + "Z" if moment is not None else None


def admin_accounts(session: Session, now: datetime) -> list[dict[str, Any]]:
    """Chaque compte avec tout ce que le serveur garde pour lui (même contenu que la reprise sur un nouvel appareil)."""
    accounts: list[dict[str, Any]] = []
    for user in session.scalars(select(User).order_by(User.created_at)).all():
        sessions = session.scalars(select(AuthSession).where(AuthSession.user_id == user.id).order_by(AuthSession.last_seen_at.desc())).all()
        accounts.append(
            {
                "id": user.id,
                "email": user.email,
                "creeLe": _iso(user.created_at),
                "dernierRappel": _iso(user.last_reminder_at),
                "abonnementsPush": int(
                    session.scalar(select(func.count()).select_from(PushSubscription).where(PushSubscription.user_id == user.id)) or 0
                ),
                "sessions": [
                    {
                        "ouverteLe": _iso(row.created_at),
                        "vueLe": _iso(row.last_seen_at),
                        "active": row.revoked_at is None and row.expires_at > now,
                    }
                    for row in sessions
                ],
                "donnees": pull_rows(session, user.id),
            }
        )
    return accounts


TELEMETRY_DAYS = 30
CODE_LIST_LIMIT = 50


def admin_telemetry(session: Session, now: datetime) -> dict[str, Any]:
    """Activité : événements reçus par jour (30 jours) et par type, dernier envoi, derniers codes de connexion demandés."""
    since = now.replace(hour=0, minute=0, second=0, microsecond=0) - timedelta(days=TELEMETRY_DAYS - 1)
    day = func.date(SyncEvent.received_at)
    per_day = session.execute(select(day, func.count()).where(SyncEvent.received_at >= since).group_by(day).order_by(day.desc())).all()
    per_kind = session.execute(select(SyncEvent.entity, func.count()).group_by(SyncEvent.entity).order_by(func.count().desc())).all()
    codes = session.scalars(select(OtpCode).order_by(OtpCode.id.desc()).limit(CODE_LIST_LIMIT)).all()
    return {
        "dernierEvenement": _iso(session.scalar(select(func.max(SyncEvent.received_at)))),
        "parJour": [{"jour": str(value), "total": int(count)} for value, count in per_day],
        "parType": {entity: int(count) for entity, count in per_kind},
        "codes": [
            {"email": row.email, "usage": row.purpose, "demandeLe": _iso(row.created_at), "utilise": row.consumed_at is not None, "essais": row.attempts}
            for row in codes
        ],
    }


def email_jobs_list(session: Session) -> list[dict[str, Any]]:
    """Tous les emails de la file du serveur, du plus récent au plus ancien, sans leur contenu HTML."""
    columns = (
        EmailJob.id, EmailJob.kind, EmailJob.to_address, EmailJob.subject, EmailJob.status, EmailJob.attempts,
        EmailJob.receipt_number, EmailJob.created_at, EmailJob.sent_at, EmailJob.last_error,
    )
    return [
        {
            "id": row.id,
            "type": row.kind,
            "destinataire": row.to_address,
            "objet": row.subject,
            "statut": row.status,
            "essais": row.attempts,
            "recu": row.receipt_number,
            "creeLe": _iso(row.created_at),
            "envoyeLe": _iso(row.sent_at),
            "erreur": row.last_error,
        }
        for row in session.execute(select(*columns).order_by(EmailJob.created_at.desc())).all()
    ]


BREVO_EVENTS_URL = "https://api.brevo.com/v3/smtp/statistics/events"
BREVO_EVENTS_DAYS = 90
BREVO_EVENTS_LIMIT = 2500
BREVO_CACHE_SECONDS = 120.0
# Objets des emails partis avant l'étiquette BREVO_TAG (voir mail.py). Le compte Brevo sert aussi à une autre application,
# dont les destinataires sont d'autres personnes : tout ce qui n'est pas reconnu ici est écarté.
_OWN_SUBJECTS = re.compile(
    r"^(Votre code de connexion MyLittleWallet$|Rappel : aucune saisie depuis 24 heures$|Rappel : échéance demain$"
    r"|Facture FAC-\d{8}-[0-9A-Z]{1,6}$|Historique du \d|Analyse du mois : |Mashia : listes du \d"
    r"|Rappel : complète ton profil MyLittleWallet$|Reçu REC-\d{8}-\d+ : |Alerte de budget \()"
)


def is_own_email(event: dict[str, Any]) -> bool:
    tag = event.get("tag")
    if tag:
        return tag == BREVO_TAG
    return _OWN_SUBJECTS.match(" ".join(str(event.get("subject") or "").split())) is not None


def group_brevo_events(events: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Un email par ligne, avec tous ses états (demandé, remis, ouvert...). Du plus récent au plus ancien."""
    mails: dict[str, dict[str, Any]] = {}
    for event in events:
        if not is_own_email(event):
            continue
        key = f"{event.get('messageId')}|{event.get('email')}"
        date = str(event.get("date") or "")
        mail = mails.setdefault(
            key, {"id": key, "destinataire": event.get("email"), "objet": event.get("subject"), "date": date, "etats": []}
        )
        mail["date"] = min(mail["date"], date)
        name = str(event.get("event") or "")
        if name and name not in mail["etats"]:
            mail["etats"].append(name)
    return sorted(mails.values(), key=lambda mail: mail["date"], reverse=True)


class BrevoLog:
    """Journal des envois Brevo, relu au plus toutes les deux minutes."""

    def __init__(self, client: httpx.AsyncClient, api_key: str) -> None:
        self._client = client
        self._api_key = api_key
        self._cached: tuple[float, dict[str, Any]] | None = None

    async def read(self) -> dict[str, Any]:
        if not self._api_key:
            return {"disponible": False, "jours": BREVO_EVENTS_DAYS, "incomplet": False, "emails": []}
        if self._cached is not None and time.monotonic() - self._cached[0] < BREVO_CACHE_SECONDS:
            return self._cached[1]
        try:
            response = await self._client.get(
                BREVO_EVENTS_URL,
                params={"limit": BREVO_EVENTS_LIMIT, "days": BREVO_EVENTS_DAYS, "sort": "desc"},
                headers={"api-key": self._api_key, "accept": "application/json"},
                timeout=20.0,
            )
            response.raise_for_status()
            events = response.json().get("events") or []
        except (httpx.HTTPError, ValueError, AttributeError):
            return {"disponible": False, "jours": BREVO_EVENTS_DAYS, "incomplet": False, "emails": []}
        result = {
            "disponible": True,
            "jours": BREVO_EVENTS_DAYS,
            "incomplet": len(events) >= BREVO_EVENTS_LIMIT,
            "emails": group_brevo_events(events),
        }
        self._cached = (time.monotonic(), result)
        return result
