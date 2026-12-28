"""File d'envoi des emails : idempotence, reprises espacées, numérotation des reçus (cahier, sections 11 et 14).

- Un job a un identifiant fourni par le téléphone : le même reçu ou la même alerte n'est jamais créé deux fois.
- Échec : trois nouvelles tentatives espacées (5 min, 15 min, 60 min), puis statut « failed », sans bloquer l'application.
- Quota Brevo épuisé ou réseau coupé : ensuite une tentative toutes les 6 heures pendant 3 jours (le quota repart chaque jour).
- Réponse perdue (l'email est peut-être parti) : une seule nouvelle tentative, pour ne pas envoyer le même email plusieurs fois.
- Email non configuré : statut « disabled », aucune tentative.
"""

from __future__ import annotations

from datetime import date, datetime, timedelta

import httpx
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from .config import Settings
from .db import EmailJob, ReceiptCounter
from .mail import EmailError, send_brevo

RETRY_DELAYS: tuple[timedelta, ...] = (timedelta(minutes=5), timedelta(minutes=15), timedelta(minutes=60))
MAX_ATTEMPTS = 1 + len(RETRY_DELAYS)
TEMPORARY_ERRORS = frozenset({"quota", "http_402", "http_429", "reseau"})
LOST_REPLY = "reponse_perdue"
SLOW_RETRY_DELAY = timedelta(hours=6)
MAX_SLOW_ATTEMPTS = 12
BATCH_SIZE = 50


def next_receipt_number(session: Session, day: date) -> str:
    """REC-AAAAMMJJ-NNNN, séquence par jour. À appeler dans la même transaction que la création du job."""
    key = day.strftime("%Y%m%d")
    counter = session.get(ReceiptCounter, key)
    if counter is None:
        counter = ReceiptCounter(day=key, seq=0)
        session.add(counter)
    counter.seq += 1
    return f"REC-{key}-{counter.seq:04d}"


def enqueue(
    session: Session,
    *,
    job_id: str,
    kind: str,
    to_address: str,
    subject: str,
    html: str,
    receipt_number: str | None,
    now: datetime,
    user_id: str | None = None,
    held: bool = False,
) -> EmailJob:
    """Crée le job, ou renvoie celui qui existe déjà (idempotence).

    held=True : le job attend que l'appareil du compte se reconnecte (voir release_held).
    """
    existing = session.get(EmailJob, job_id)
    if existing is not None:
        return existing
    job = EmailJob(
        id=job_id,
        user_id=user_id,
        kind=kind,
        to_address=to_address,
        subject=subject,
        html=html,
        receipt_number=receipt_number,
        status="held" if held else "queued",
        attempts=0,
        next_attempt_at=None if held else now,
        created_at=now,
    )
    session.add(job)
    return job


def release_held(session: Session, user_id: str, now: datetime) -> int:
    """Libère les emails tenus pour le compte : l'appareil vient de se reconnecter. Renvoie le nombre libéré."""
    jobs = session.scalars(select(EmailJob).where(EmailJob.user_id == user_id, EmailJob.status == "held")).all()
    for job in jobs:
        job.status = "queued"
        job.next_attempt_at = now
    session.flush()
    return len(jobs)


def _next_delay(code: str, attempts: int, lost_before: bool) -> timedelta | None:
    """Attente avant la tentative suivante, ou None si l'email est abandonné."""
    if code == LOST_REPLY:
        return None if lost_before else RETRY_DELAYS[-1]
    if attempts < MAX_ATTEMPTS:
        return RETRY_DELAYS[attempts - 1]
    if code in TEMPORARY_ERRORS and attempts < MAX_ATTEMPTS + MAX_SLOW_ATTEMPTS:
        return SLOW_RETRY_DELAY
    return None


async def attempt_job(session: Session, client: httpx.AsyncClient, settings: Settings, job: EmailJob, now: datetime) -> None:
    if not settings.email_enabled:
        job.status = "disabled"
        job.last_error = "non_configure"
        job.next_attempt_at = None
        return
    try:
        await send_brevo(
            client,
            api_key=settings.brevo_api_key,
            sender=settings.email_from,
            to=job.to_address,
            subject=job.subject,
            html_content=job.html,
        )
    except EmailError as exc:
        job.attempts += 1
        lost_before = job.last_error == LOST_REPLY
        job.last_error = exc.code[:64]
        delay = _next_delay(exc.code, job.attempts, lost_before)
        if delay is None:
            job.status = "failed"
        job.next_attempt_at = None if delay is None else now + delay
        return
    job.status = "sent"
    job.attempts += 1
    job.sent_at = now
    job.next_attempt_at = None
    job.last_error = None


class QueueClock:
    """Prochaine heure utile de la file, gardée en mémoire.

    La tâche de fond passe chaque minute : sans cette horloge, elle interrogerait la base à chaque passage et
    l'empêcherait de se mettre en veille (c'est ce qui a épuisé le quota Neon de décembre 2026).
    """

    def __init__(self) -> None:
        self.next_at: datetime | None = datetime.min  # au démarrage : une vérification

    def is_due(self, now: datetime) -> bool:
        return self.next_at is not None and self.next_at <= now

    def refresh(self, session: Session) -> None:
        self.next_at = session.scalar(select(func.min(EmailJob.next_attempt_at)).where(EmailJob.status == "queued"))

    def postpone(self, until: datetime) -> None:
        self.next_at = until


async def process_due(session: Session, client: httpx.AsyncClient, settings: Settings, now: datetime) -> int:
    """Traite les jobs dont l'heure de tentative est passée. Renvoie le nombre traité.

    Chaque envoi est validé aussitôt : aucun verrou de base n'est gardé pendant l'appel suivant à Brevo.
    Un seul traitement à la fois (verrou tenu par l'appelant, voir main.py), sinon un email partirait deux fois.
    """
    jobs = session.scalars(
        select(EmailJob)
        .where(EmailJob.status == "queued", EmailJob.next_attempt_at <= now)
        .order_by(EmailJob.created_at)
        .limit(BATCH_SIZE)
    ).all()
    for job in jobs:
        await attempt_job(session, client, settings, job, now)
        session.commit()
    return len(jobs)
