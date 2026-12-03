"""Rappel d'inactivité : si rien n'a été saisi depuis 24 heures, un rappel par jour au plus (cahier, rappels).

- Push : envoyé à chaque appareil abonné du compte.
- Email : envoyé tout de suite si l'appareil a été vu depuis 24 heures ; sinon mis en attente (statut « held »)
  et libéré à la prochaine connexion de l'appareil. Un seul rappel en attente par compte : le plus récent.
- Un compte créé depuis moins de 24 heures n'est pas relancé.
Déclenché par une tâche planifiée (POST /v1/cron/reminders, secret partagé).
"""

from __future__ import annotations

from collections.abc import Awaitable, Callable
from datetime import datetime, timedelta
from typing import Any

import httpx
from sqlalchemy import delete, func, select
from sqlalchemy.orm import Session

from .auth import budget_key
from .config import Settings
from .db import AuthSession, EmailJob, MashiaCopy, PushSubscription, TransactionCopy, User
from .email_jobs import enqueue
from .mail import render_reminder

REMINDER_AFTER = timedelta(hours=24)
PUSH_PAYLOAD = {
    "title": "MyLittleWallet",
    "body": "Aucune saisie depuis 24 heures. Ajoutez vos mouvements du jour.",
    "tag": "rappel-saisie",
}

PushSender = Callable[[dict[str, Any], dict[str, Any]], Awaitable[int]]


def _iso(moment: datetime) -> str:
    return moment.isoformat(timespec="milliseconds") + "Z"


def _has_recent_entry(session: Session, user_id: str, cutoff_iso: str) -> bool:
    tx = session.scalar(
        select(func.count()).select_from(TransactionCopy).where(
            TransactionCopy.user_id == user_id, TransactionCopy.updated_at >= cutoff_iso
        )
    )
    if tx:
        return True
    mashia = session.scalar(
        select(func.count()).select_from(MashiaCopy).where(MashiaCopy.user_id == user_id, MashiaCopy.updated_at >= cutoff_iso)
    )
    return bool(mashia)


async def run_reminders(
    session: Session,
    client: httpx.AsyncClient,
    settings: Settings,
    now: datetime,
    send_push: PushSender,
) -> dict[str, int]:
    cutoff = now - REMINDER_AFTER
    cutoff_iso = _iso(cutoff)
    stats = {"comptes": 0, "push": 0, "email": 0, "attente": 0}
    for user in session.scalars(select(User)).all():
        if user.created_at > cutoff:
            continue
        if user.last_reminder_at is not None and now - user.last_reminder_at < REMINDER_AFTER:
            continue
        if _has_recent_entry(session, user.id, cutoff_iso):
            continue
        stats["comptes"] += 1
        user.last_reminder_at = now

        subscriptions = session.scalars(select(PushSubscription).where(PushSubscription.user_id == user.id)).all()
        for row in subscriptions:
            subscription = {"endpoint": row.endpoint, "keys": {"p256dh": row.p256dh, "auth": row.auth}}
            status = await send_push(subscription, PUSH_PAYLOAD)
            if 200 <= status < 300:
                stats["push"] += 1

        if not settings.email_enabled:
            continue
        seen_recently = session.scalar(
            select(func.count()).select_from(AuthSession).where(
                AuthSession.user_id == user.id,
                AuthSession.revoked_at.is_(None),
                AuthSession.last_seen_at >= cutoff,
            )
        )
        subject, html = render_reminder()
        job_id = budget_key(user.id, f"reminder:{now.date().isoformat()}")
        if seen_recently:
            enqueue(
                session, job_id=job_id, kind="reminder", to_address=user.email, subject=subject, html=html,
                receipt_number=None, now=now, user_id=user.id,
            )
            stats["email"] += 1
        else:
            # Appareil hors connexion : un seul rappel en attente, remplacé par le plus récent.
            session.execute(
                delete(EmailJob).where(EmailJob.user_id == user.id, EmailJob.kind == "reminder", EmailJob.status == "held")
            )
            enqueue(
                session, job_id=job_id, kind="reminder", to_address=user.email, subject=subject, html=html,
                receipt_number=None, now=now, user_id=user.id, held=True,
            )
            stats["attente"] += 1
    session.flush()
    return stats
