"""Rappel d'inactivité : si rien n'a été saisi depuis 24 heures, un rappel par jour au plus (cahier, rappels).

- Push : envoyé à chaque appareil abonné du compte.
- Email : envoyé tout de suite (un rappel qui attend l'ouverture de l'app n'atteint jamais celui qui ne l'ouvre pas).
- Échéances : la veille d'une opération récurrente (réglages synchronisés), push et email, une fois par jour.
- Profil à compléter (budget mensuel ou seuil d'alerte manquant) : push et email, une fois par semaine.
- Un compte créé depuis moins de 24 heures n'est pas relancé.
Déclenché par une tâche planifiée (POST /v1/cron/reminders, secret partagé).
"""

from __future__ import annotations

from collections.abc import Awaitable, Callable
from datetime import date, datetime, timedelta
from typing import Any

import httpx
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from .auth import budget_key
from .config import Settings
from .db import EmailJob, MashiaCopy, ProfileCopy, PushSubscription, TransactionCopy, User
from .email_jobs import enqueue
from .mail import render_due, render_profile, render_reminder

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

        subject, html = render_reminder()
        job_id = budget_key(user.id, f"reminder:{now.date().isoformat()}")
        enqueue(
            session, job_id=job_id, kind="reminder", to_address=user.email, subject=subject, html=html,
            receipt_number=None, now=now, user_id=user.id,
        )
        stats["email"] += 1
        session.commit()  # aucune écriture en attente pendant les appels réseau qui suivent
        subscriptions = session.scalars(select(PushSubscription).where(PushSubscription.user_id == user.id)).all()
        for row in subscriptions:
            subscription = {"endpoint": row.endpoint, "keys": {"p256dh": row.p256dh, "auth": row.auth}}
            status = await send_push(subscription, PUSH_PAYLOAD)
            if 200 <= status < 300:
                stats["push"] += 1
    session.flush()
    return stats


def due_tomorrow(payload: dict[str, Any], tomorrow: date) -> list[tuple[str, int]]:
    """Opérations récurrentes actives dont l'échéance tombe demain : (motif, montant)."""
    finance = payload.get("finance") or {}
    items: list[tuple[str, int]] = []
    for r in finance.get("recurring") or []:
        if not isinstance(r, dict) or not r.get("active"):
            continue
        try:
            day = min(28, max(1, int(r.get("day", 0))))
            amount = int(r.get("amount", 0))
        except (TypeError, ValueError):
            continue
        start = str(r.get("from") or "")
        if amount <= 0 or day != tomorrow.day or tomorrow.isoformat()[:7] < start:
            continue
        items.append((str(r.get("motif") or "Opération")[:80], amount))
    return items


async def run_due_reminders(session: Session, now: datetime, send_push: PushSender) -> dict[str, int]:
    """Rappel la veille des échéances. Un seul envoi par compte et par jour (le job email sert de marque)."""
    tomorrow = (now + timedelta(days=1)).date()
    stats = {"comptes": 0, "push": 0, "email": 0}
    for profile in session.scalars(select(ProfileCopy)).all():
        items = due_tomorrow(profile.payload or {}, tomorrow)
        if not items:
            continue
        job_id = budget_key(profile.user_id, f"due:{tomorrow.isoformat()}")
        if session.get(EmailJob, job_id) is not None:
            continue
        user = session.get(User, profile.user_id)
        if user is None:
            continue
        stats["comptes"] += 1
        text = ", ".join(f"{motif} ({amount:,} GNF)".replace(",", " ") for motif, amount in items)
        payload = {"title": "Échéance demain", "body": text[:180], "tag": "rappel-echeance"}
        subject, html = render_due(items, tomorrow.isoformat())
        enqueue(session, job_id=job_id, kind="reminder", to_address=user.email, subject=subject, html=html,
                receipt_number=None, now=now, user_id=user.id)
        stats["email"] += 1
        session.commit()
        for row in session.scalars(select(PushSubscription).where(PushSubscription.user_id == user.id)).all():
            status = await send_push({"endpoint": row.endpoint, "keys": {"p256dh": row.p256dh, "auth": row.auth}}, payload)
            if 200 <= status < 300:
                stats["push"] += 1
    session.flush()
    return stats


def missing_profile_items(payload: dict[str, Any]) -> list[str]:
    """Réglages utiles encore absents du profil synchronisé."""
    missing: list[str] = []
    budget = payload.get("monthlyBudget")
    if not isinstance(budget, (int, float)) or budget <= 0:
        missing.append("Budget mensuel")
    if payload.get("alertPercent") is None:
        missing.append("Seuil d'alerte des dépenses")
    return missing


async def run_profile_reminders(session: Session, now: datetime, send_push: PushSender) -> dict[str, int]:
    """Rappel hebdomadaire pour compléter le profil. Le job email de la semaine sert de marque (un seul envoi)."""
    year, week, _ = now.isocalendar()
    stats = {"comptes": 0, "push": 0, "email": 0}
    for profile in session.scalars(select(ProfileCopy)).all():
        missing = missing_profile_items(profile.payload or {})
        if not missing:
            continue
        user = session.get(User, profile.user_id)
        if user is None or now - user.created_at < REMINDER_AFTER:
            continue
        job_id = budget_key(user.id, f"profile:{year}-W{week:02d}")
        if session.get(EmailJob, job_id) is not None:
            continue
        stats["comptes"] += 1
        payload = {"title": "Complète ton profil", "body": "À régler : " + ", ".join(missing) + ".", "tag": "rappel-profil"}
        subject, html = render_profile(missing)
        enqueue(session, job_id=job_id, kind="reminder", to_address=user.email, subject=subject, html=html,
                receipt_number=None, now=now, user_id=user.id)
        stats["email"] += 1
        session.commit()
        for row in session.scalars(select(PushSubscription).where(PushSubscription.user_id == user.id)).all():
            status = await send_push({"endpoint": row.endpoint, "keys": {"p256dh": row.p256dh, "auth": row.auth}}, payload)
            if 200 <= status < 300:
                stats["push"] += 1
    session.flush()
    return stats
