"""API MyLittleWallet (phase 4) : synchronisation, emails, IA.

Toutes les routes sauf /v1/health exigent l'en-tête X-Device-Token. Sans configuration (DEVICE_TOKEN_PEPPER absent),
elles répondent 503 : le serveur ne sert personne par défaut.
"""

from __future__ import annotations

import asyncio
import json
import logging
from collections.abc import AsyncIterator, Callable
from contextlib import asynccontextmanager
from datetime import UTC, datetime
from typing import Any

import httpx
from fastapi import Depends, FastAPI, Header, HTTPException, Request
from fastapi.middleware.cors import CORSMiddleware
from starlette.concurrency import run_in_threadpool
from pydantic import BaseModel, Field
from sqlalchemy import func, select
from sqlalchemy.orm import Session, sessionmaker

from .ai.router import AIRouter, load_models
from .ai.schemas import validate_assist, validate_recommendations
from .config import DEFAULT_AI_CONFIG, Settings, load_settings
from .db import BudgetCopy, Device, EmailJob, MashiaCopy, PushSubscription, SyncEvent, TransactionCopy, make_engine, make_session_factory
from .email_jobs import process_due
from .mail import format_gnf
from .push import send_web_push
from .security import RateLimiter, hash_token, is_valid_token_format
from .sync import apply_events

logger = logging.getLogger("mlw.api")

EMAIL_PROCESS_SECONDS = 60
HEALTH_CHECK_SECONDS = 600
SYNC_LIMIT = (120, 60.0)  # appels par minute et par appareil
AI_LIMIT = (30, 3600.0)  # appels par heure et par appareil
AI_RECOMMENDATION_LIMIT = (10, 3600.0)
PUSH_LIMIT = (60, 3600.0)  # envois par heure et par appareil

SYSTEM_ASSIST = (
    "Tu lis une phrase de saisie d'argent en français (francs guinéens, GNF). "
    "Réponds uniquement en JSON : "
    '{"kind": "expense" ou "income" ou "answer" ou "unknown", "amount": entier en GNF, "motif": texte court, "answer": texte court}. '
    "Une dépense ou une entrée a un montant entier. Une question donne kind answer. Sinon kind unknown. "
    "Aucun emoji."
)
SYSTEM_RECOMMENDATIONS = (
    "Tu proposes des conseils d'économie pour un budget personnel, en français, sans emoji. "
    "Réponds uniquement en JSON : "
    '{"recommendations": [{"fact": texte avec un chiffre, "saving": entier GNF par mois, "action": action concrète}]}. '
    "Cinq conseils au plus. Ne propose rien sans chiffre et sans action."
)


def _utcnow() -> datetime:
    return datetime.now(UTC).replace(tzinfo=None)


class SyncBody(BaseModel):
    events: list[dict[str, Any]] = Field(max_length=100)


class AssistBody(BaseModel):
    text: str = Field(min_length=1, max_length=200)
    today: str = Field(pattern=r"^\d{4}-\d{2}-\d{2}$")


class CategoryTotal(BaseModel):
    name: str = Field(min_length=1, max_length=80)
    amount: int = Field(ge=0, le=10**12)
    previousAmount: int = Field(ge=0, le=10**12)


class BudgetLine(BaseModel):
    name: str = Field(min_length=1, max_length=80)
    amount: int = Field(ge=0, le=10**12)


class RecommendationsBody(BaseModel):
    month: str = Field(pattern=r"^\d{4}-\d{2}$")
    incomes: int = Field(ge=0, le=10**12)
    expenses: int = Field(ge=0, le=10**12)
    categories: list[CategoryTotal] = Field(max_length=30)
    budgets: list[BudgetLine] = Field(max_length=30)


class PushKeys(BaseModel):
    p256dh: str = Field(min_length=10, max_length=200)
    auth: str = Field(min_length=4, max_length=100)


class PushSubscriptionBody(BaseModel):
    endpoint: str = Field(min_length=10, max_length=500)
    keys: PushKeys


class PushAlertBody(BaseModel):
    title: str = Field(min_length=1, max_length=80)
    body: str = Field(min_length=1, max_length=200)
    tag: str = Field(min_length=1, max_length=120)


def create_app(
    settings: Settings | None = None,
    *,
    transport: httpx.AsyncBaseTransport | None = None,
    start_background: bool = True,
    clock: Callable[[], float] | None = None,
) -> FastAPI:
    settings = settings or load_settings()
    session_factory: sessionmaker[Session] = make_session_factory(make_engine(settings.database_url))
    client = httpx.AsyncClient(transport=transport) if transport else httpx.AsyncClient()
    models = load_models(settings.ai_config_path or DEFAULT_AI_CONFIG)
    router = AIRouter(models, settings.ai_keys, client, **({"clock": clock} if clock else {}))
    limiter = RateLimiter(**({"clock": clock} if clock else {}))

    @asynccontextmanager
    async def lifespan(_: FastAPI) -> AsyncIterator[None]:
        tasks: list[asyncio.Task[None]] = []
        if start_background:
            tasks.append(asyncio.create_task(_periodic(EMAIL_PROCESS_SECONDS, _run_email_queue)))
            if router.is_available("json"):
                tasks.append(asyncio.create_task(_periodic(HEALTH_CHECK_SECONDS, router.health_check)))
        try:
            yield
        finally:
            for task in tasks:
                task.cancel()
            await client.aclose()

    async def _run_email_queue() -> None:
        with session_factory() as session:
            await process_due(session, client, settings, _utcnow())
            session.commit()

    app = FastAPI(title="MyLittleWallet API", version="4.0.0", lifespan=lifespan)
    app.state.settings = settings
    app.state.session_factory = session_factory
    app.state.router = router
    app.state.limiter = limiter

    if settings.allowed_origin:
        app.add_middleware(
            CORSMiddleware,
            allow_origins=[settings.allowed_origin],
            allow_methods=["GET", "POST"],
            allow_headers=["X-Device-Token", "Content-Type"],
        )

    def require_device(request: Request, x_device_token: str | None = Header(default=None)) -> None:
        cfg: Settings = request.app.state.settings
        if not cfg.auth_enabled:
            raise HTTPException(status_code=503, detail="Serveur non configuré")
        if not x_device_token or not is_valid_token_format(x_device_token):
            raise HTTPException(status_code=401, detail="Jeton d'appareil manquant")
        digest = hash_token(x_device_token, cfg.device_token_pepper)
        with request.app.state.session_factory() as session:
            device = session.scalar(select(Device))
        if device is None:
            raise HTTPException(status_code=401, detail="Appareil non enregistré")
        if device.token_hash != digest:
            raise HTTPException(status_code=403, detail="Appareil non autorisé")

    def rate_limit(request: Request, scope: str, limit: tuple[int, float], token: str | None) -> None:
        key = f"{scope}:{(token or '')[:16]}"
        if not request.app.state.limiter.allow(key, limit[0], limit[1]):
            raise HTTPException(status_code=429, detail="Trop de demandes, réessayez plus tard")

    @app.post("/v1/push/subscribe", dependencies=[Depends(require_device)])
    async def push_subscribe(body: PushSubscriptionBody, request: Request) -> dict[str, bool]:
        cfg: Settings = request.app.state.settings
        if not cfg.push_enabled:
            raise HTTPException(status_code=503, detail="Notifications push non configurées")
        if not body.endpoint.startswith("https://"):
            raise HTTPException(status_code=400, detail="Abonnement invalide")
        with request.app.state.session_factory() as session:
            row = session.scalar(select(PushSubscription).where(PushSubscription.endpoint == body.endpoint))
            if row is None:
                session.add(
                    PushSubscription(
                        endpoint=body.endpoint, p256dh=body.keys.p256dh, auth=body.keys.auth, created_at=_utcnow()
                    )
                )
            else:
                row.p256dh = body.keys.p256dh
                row.auth = body.keys.auth
            session.commit()
        return {"ok": True}

    @app.post("/v1/push/alert", dependencies=[Depends(require_device)])
    async def push_alert(body: PushAlertBody, request: Request, x_device_token: str | None = Header(default=None)) -> dict[str, int]:
        cfg: Settings = request.app.state.settings
        if not cfg.push_enabled:
            raise HTTPException(status_code=503, detail="Notifications push non configurées")
        rate_limit(request, "push", PUSH_LIMIT, x_device_token)
        payload = {"title": body.title, "body": body.body, "tag": body.tag}
        sent = 0
        removed = 0
        with request.app.state.session_factory() as session:
            rows = list(session.scalars(select(PushSubscription)))
            for row in rows:
                subscription = {"endpoint": row.endpoint, "keys": {"p256dh": row.p256dh, "auth": row.auth}}
                status = await run_in_threadpool(
                    send_web_push, subscription, payload, cfg.vapid_private_key, cfg.vapid_subject
                )
                if status in (404, 410):
                    session.delete(row)
                    removed += 1
                elif 200 <= status < 300:
                    sent += 1
            session.commit()
        return {"sent": sent, "removed": removed}

    @app.get("/v1/health")
    async def health(request: Request) -> dict[str, Any]:
        cfg: Settings = request.app.state.settings
        rt: AIRouter = request.app.state.router
        return {
            "ok": True,
            "auth": cfg.auth_enabled,
            "features": {"email": cfg.email_enabled, "ai": rt.is_available("json"), "sheets": False, "push": cfg.push_enabled},
        }

    @app.post("/v1/device/register")
    async def register(request: Request, x_device_token: str | None = Header(default=None)) -> dict[str, bool]:
        """Premier appareil : il s'enregistre. Ensuite, seul ce même jeton est accepté (un seul appareil en v1)."""
        cfg: Settings = request.app.state.settings
        if not cfg.auth_enabled:
            raise HTTPException(status_code=503, detail="Serveur non configuré")
        if not x_device_token or not is_valid_token_format(x_device_token):
            raise HTTPException(status_code=401, detail="Jeton d'appareil manquant")
        digest = hash_token(x_device_token, cfg.device_token_pepper)
        with request.app.state.session_factory() as session:
            device = session.scalar(select(Device))
            if device is None:
                session.add(Device(token_hash=digest, created_at=_utcnow()))
                session.commit()
                return {"ok": True}
            owner_digest = device.token_hash
            session.commit()
        if owner_digest != digest:
            raise HTTPException(status_code=403, detail="Un seul appareil principal est autorisé en v1")
        return {"ok": True}

    @app.post("/v1/sync/events", dependencies=[Depends(require_device)])
    async def sync_events(
        body: SyncBody, request: Request, x_device_token: str | None = Header(default=None)
    ) -> dict[str, Any]:
        rate_limit(request, "sync", SYNC_LIMIT, x_device_token)
        now = _utcnow()
        with request.app.state.session_factory() as session:
            result = apply_events(session, body.events, now)
            await process_due(session, client, settings, now)
            session.commit()
        return {"accepted": result.accepted, "rejected": result.rejected, "serverTime": now.isoformat() + "Z"}

    @app.get("/v1/sync/status", dependencies=[Depends(require_device)])
    async def sync_status(request: Request) -> dict[str, int]:
        with request.app.state.session_factory() as session:
            return {
                "transactions": session.scalar(select(func.count()).select_from(TransactionCopy)) or 0,
                "budgets": session.scalar(select(func.count()).select_from(BudgetCopy)) or 0,
                "mashia": session.scalar(select(func.count()).select_from(MashiaCopy)) or 0,
                "events": session.scalar(select(func.count()).select_from(SyncEvent)) or 0,
            }

    @app.get("/v1/email/jobs/{job_id}", dependencies=[Depends(require_device)])
    async def email_job(job_id: str, request: Request) -> dict[str, Any]:
        with request.app.state.session_factory() as session:
            job = session.get(EmailJob, job_id)
            if job is None:
                raise HTTPException(status_code=404, detail="Envoi inconnu")
            return {
                "status": job.status,
                "attempts": job.attempts,
                "sentAt": job.sent_at.isoformat() + "Z" if job.sent_at else None,
                "receiptNumber": job.receipt_number,
                "lastError": job.last_error,
            }

    @app.post("/v1/ai/assist", dependencies=[Depends(require_device)])
    async def ai_assist(body: AssistBody, request: Request, x_device_token: str | None = Header(default=None)) -> dict[str, Any]:
        rate_limit(request, "ai", AI_LIMIT, x_device_token)
        rt: AIRouter = request.app.state.router
        if not rt.is_available("json"):
            return {"available": False}
        result = await rt.ask_json(
            task="assist",
            system=SYSTEM_ASSIST,
            user=f"Date du jour : {body.today}. Phrase : {body.text}",
            validator=validate_assist,
        )
        if result is None:
            return {"available": False}
        return {"available": True, "result": result}

    @app.post("/v1/ai/recommendations", dependencies=[Depends(require_device)])
    async def ai_recommendations(
        body: RecommendationsBody, request: Request, x_device_token: str | None = Header(default=None)
    ) -> dict[str, Any]:
        rate_limit(request, "ai-reco", AI_RECOMMENDATION_LIMIT, x_device_token)
        rt: AIRouter = request.app.state.router
        if not rt.is_available("json"):
            return {"available": False}
        # Agrégats seulement : aucun motif, aucune date précise, aucun nom ni adresse.
        aggregates = {
            "mois": body.month,
            "entrees": format_gnf(body.incomes),
            "depenses": format_gnf(body.expenses),
            "categories": [
                {"nom": c.name, "montant": format_gnf(c.amount), "mois_precedent": format_gnf(c.previousAmount)}
                for c in body.categories
            ],
            "budgets": [{"nom": b.name, "montant": format_gnf(b.amount)} for b in body.budgets],
        }
        result = await rt.ask_json(
            task="recommendations",
            system=SYSTEM_RECOMMENDATIONS,
            user=json.dumps(aggregates, ensure_ascii=False, sort_keys=True),
            validator=validate_recommendations,
        )
        if result is None:
            return {"available": False}
        return {"available": True, "recommendations": result}

    @app.get("/v1/ai/status", dependencies=[Depends(require_device)])
    async def ai_status(request: Request) -> dict[str, Any]:
        return request.app.state.router.status()

    return app


async def _periodic(seconds: int, job: Callable[[], Any]) -> None:
    while True:
        await asyncio.sleep(seconds)
        try:
            await job()
        except Exception:  # noqa: BLE001 - une tâche de fond ne doit jamais arrêter le serveur
            logger.warning("tâche de fond en échec : %s", job.__name__)
