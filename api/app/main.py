"""API MyLittleWallet : comptes, synchronisation, emails, IA, notifications, rappels, tableau de bord.

Authentification : session (en-tête Authorization: Bearer, obtenue par code reçu par email) ;
l'ancien jeton d'appareil (X-Device-Token) reste accepté et désigne le compte propriétaire.
Sans configuration (DEVICE_TOKEN_PEPPER absent), les routes répondent 503 : le serveur ne sert personne par défaut.
"""

from __future__ import annotations

import asyncio
import base64
import hmac
import json
import logging
from collections.abc import AsyncIterator, Callable
from contextlib import asynccontextmanager
from datetime import UTC, datetime, timedelta
from typing import Any, Literal

import httpx
from fastapi import Depends, FastAPI, Header, HTTPException, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from pydantic import BaseModel, Field
from sqlalchemy import func, select
from sqlalchemy.exc import OperationalError
from sqlalchemy.orm import Session
from starlette.concurrency import run_in_threadpool

from .admin import BrevoLog, admin_accounts, admin_metrics, admin_telemetry, email_jobs_list
from .ai.router import AIRouter, load_models
from .ai.schemas import validate_assist, validate_name, validate_narration, validate_recommendations
from .analysis import BudgetFigure, CategoryFigure, MonthFigure, Snapshot, build_report, collect_numbers, days_in, narration_facts
from .auth import (
    OTP_REQUEST_LIMIT,
    OTP_TTL,
    Principal,
    budget_key,
    check_code,
    ensure_owner,
    get_or_create_user,
    is_admin_email,
    new_otp_code,
    new_session_token,
    normalize_email,
    open_session,
    otp_digest,
    owner_email,
    resolve_session,
    revoke_session,
)
from .config import DEFAULT_AI_CONFIG, Settings, load_settings
from .db import AuthSession, BudgetCopy, Device, EmailJob, MashiaCopy, OtpCode, PushSubscription, SyncEvent, TransactionCopy, make_engine, make_resilient_session_factory
from .email_jobs import QueueClock, process_due, release_held
from .mail import EmailError, format_gnf, is_valid_address, render_document, render_otp, safe_filename, send_brevo
from .push import send_web_push
from .reminders import run_due_reminders, run_profile_reminders, run_reminders
from .security import RateLimiter, hash_token, is_valid_token_format
from .mirror import SheetsMirror, tabs_from_pull
from .sync import apply_events, pull_rows, save_profile

logger = logging.getLogger("mlw.api")

EMAIL_PROCESS_SECONDS = 60
# Rappels d'inactivité : vérifiés par le serveur lui-même (le planning GitHub saute des créneaux).
# Chaque passage réveille la base au moins 5 minutes : toutes les 3 heures suffit pour un rappel par jour.
REMINDER_CHECK_SECONDS = 3 * 3600
DATABASE_RETRY = timedelta(minutes=15)  # base injoignable : délai avant de relire la file d'emails
HEALTH_CHECK_SECONDS = 600
# Compatibilité avec les interfaces web (voir web/src/lib/versions.ts et ANDROID.md).
# API_LEVEL augmente avec chaque fonction dont l'interface dépend ; MIN_WEB_LEVEL, quand une ancienne interface ne marche plus.
API_LEVEL = 2
MIN_WEB_LEVEL = 1

SYNC_LIMIT = (120, 60.0)  # appels par minute et par compte
AI_LIMIT = (30, 3600.0)  # appels par heure et par compte
AI_RECOMMENDATION_LIMIT = (10, 3600.0)
AI_NAME_LIMIT = (30, 3600.0)  # prénoms proposés par heure et par compte
ANALYSIS_LIMIT = (20, 3600.0)  # analyses du mois par heure et par compte
PUSH_LIMIT = (60, 3600.0)  # envois par heure et par compte
DOCUMENT_LIMIT = (20, 86400.0)  # documents (PDF) envoyés par jour et par compte
MAX_DOCUMENT_BYTES = 2_000_000
APP_STARTED_AT = datetime.now(UTC).replace(tzinfo=None)

SYSTEM_ASSIST = (
    "Tu es l'assistante de MyLittleWallet, une application de suivi d'argent en français (francs guinéens, GNF). "
    "L'application a quatre espaces : personnel (dépenses et entrées du quotidien), investissement (achats et revenus), "
    "épargne (versements et retraits) et dette (emprunts et remboursements). Elle a aussi un projet Mashia (ventes, achats, charges), "
    "une analyse du mois, un historique, des catégories et des budgets. Une saisie se confirme toujours par l'utilisateur. "
    "Réponds uniquement en JSON : "
    '{"kind": "expense" ou "income" ou "answer" ou "unknown", "amount": entier en GNF, "motif": texte court, "answer": texte court}. '
    "kind expense ou income seulement si la phrase donne un montant à enregistrer. "
    "Tout le reste (question, demande d'explication ou de conseil, salutation, discussion) donne kind answer avec une vraie réponse utile : "
    "explique simplement (budget, épargne, investissement, dette, inflation, mobile money), donne un exemple chiffré en GNF si utile. "
    "kind unknown seulement pour un texte vide de sens. "
    "Le contexte contient les faits réels de l'application : totaux, catégories et budgets, patrimoine, objectifs, dettes, récurrences, portefeuilles, écrans. "
    "Appuie-toi dessus : cite les chiffres exactement, n'en invente jamais. Si un chiffre manque, dis-le. "
    "Pour orienter : repère ce qui mérite attention (budget à 80 % ou plus, objectif en retard, échéance proche, écart de portefeuille) et dis quel écran ouvrir (Analyse, Finances, Réglages...). "
    "Tu ne modifies rien toi-même : tu conseilles, l'utilisateur agit. "
    "Réponds en trois à cinq phrases au plus, en tenant compte de l'échange précédent. Pas de conseil d'achat d'un placement précis. "
    "Dans le champ answer, tutoie toujours la personne et appelle-la « ma chérie », « Titi », « love » ou « mon chaton », en variant d'une réponse à l'autre, avec un ou deux emojis adaptés (💛, 📊, 🤔). "
    "Le champ motif reste sans emoji."
)
# Seule la partie de l'adresse avant « @ » est envoyée : jamais le domaine, jamais le reste du compte.
SYSTEM_NAME = (
    "Tu proposes le prénom d'une personne à partir de la partie d'une adresse email située avant le @. "
    "Réponds uniquement en JSON : {\"name\": \"Prénom\"}. "
    "Le prénom commence par une majuscule, ne contient ni chiffre, ni emoji, ni mot technique. "
    "Si la partie ne ressemble pas à un prénom, réponds {\"name\": \"\"}."
)
SYSTEM_RECOMMENDATIONS = (
    "Tu proposes des conseils d'économie pour un budget personnel, en français, sans emoji. "
    "Réponds uniquement en JSON : "
    '{"recommendations": [{"fact": texte avec un chiffre, "saving": entier GNF par mois, "action": action concrète}]}. '
    "Cinq conseils au plus. Ne propose rien sans chiffre et sans action."
)
SYSTEM_ANALYSIS = (
    "Tu rédiges une analyse financière personnelle en français, en ton professionnel, neutre et sans emoji. "
    "Tu n'utilises que les chiffres fournis : tu n'en calcules pas et tu n'en inventes pas. "
    "Réponds uniquement en JSON : "
    '{"summary": deux à quatre phrases sur le mois, "highlights": jusqu\'à trois observations ou actions}. '
    "Aucune formule d'affection."
)


def _utcnow() -> datetime:
    return datetime.now(UTC).replace(tzinfo=None)


class DocumentEmailBody(BaseModel):
    """Document PDF à envoyer par email. Le PDF est déjà construit par l'application ; le serveur vérifie sa forme."""

    to: str = Field(min_length=3, max_length=254)
    subject: str = Field(min_length=1, max_length=200)
    filename: str = Field(min_length=1, max_length=120)
    message: str = Field(default="", max_length=600)
    pdfBase64: str = Field(min_length=8, max_length=2_700_000)


class SyncBody(BaseModel):
    events: list[dict[str, Any]] = Field(max_length=100)


class ProfileBody(BaseModel):
    updatedAt: str = Field(min_length=10, max_length=40)
    payload: dict[str, Any]


class OtpRequestBody(BaseModel):
    email: str = Field(min_length=3, max_length=254)
    purpose: Literal["login", "admin"] = "login"


class OtpVerifyBody(BaseModel):
    email: str = Field(min_length=3, max_length=254)
    code: str = Field(pattern=r"^\d{6}$")
    purpose: Literal["login", "admin"] = "login"


class AssistTurn(BaseModel):
    role: Literal["user", "assistant"]
    text: str = Field(max_length=400)


class AssistBody(BaseModel):
    text: str = Field(min_length=1, max_length=200)
    today: str = Field(pattern=r"^\d{4}-\d{2}-\d{2}$")
    # Derniers échanges de la conversation, et noms des catégories : pour répondre dans le fil, sans rien inventer.
    history: list[AssistTurn] = Field(default_factory=list, max_length=8)
    context: str = Field(default="", max_length=4000)


class NameBody(BaseModel):
    localPart: str = Field(min_length=1, max_length=64, pattern=r"^[^@\s]+$")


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


MONTH_PATTERN = r"^\d{4}-(0[1-9]|1[0-2])$"


class MonthTotal(BaseModel):
    month: str = Field(pattern=MONTH_PATTERN)
    incomes: int = Field(ge=0, le=10**12)
    expenses: int = Field(ge=0, le=10**12)


class AnalysisBudget(BaseModel):
    name: str = Field(min_length=1, max_length=80)
    amount: int = Field(ge=0, le=10**12)
    kind: Literal["mensuel", "categorie"] = "categorie"


class AnalysisBody(BaseModel):
    """Totaux agrégés du mois : aucun motif, aucune date précise, aucune adresse. Le jour courant suffit pour la projection."""

    month: str = Field(pattern=MONTH_PATTERN)
    incomes: int = Field(ge=0, le=10**12)
    expenses: int = Field(ge=0, le=10**12)
    daysElapsed: int = Field(ge=1, le=31)
    categories: list[CategoryTotal] = Field(default_factory=list, max_length=30)
    budgets: list[AnalysisBudget] = Field(default_factory=list, max_length=30)
    history: list[MonthTotal] = Field(default_factory=list, max_length=12)


def _snapshot(body: AnalysisBody) -> Snapshot:
    """Données de l'analyse : le nombre de jours du mois vient du calendrier, pas du téléphone."""
    days = days_in(body.month)
    return Snapshot(
        month=body.month,
        incomes=body.incomes,
        expenses=body.expenses,
        days_elapsed=min(body.daysElapsed, days),
        days_in_month=days,
        categories=tuple(CategoryFigure(c.name, c.amount, c.previousAmount) for c in body.categories),
        budgets=tuple(BudgetFigure(b.name, b.amount, b.kind == "mensuel") for b in body.budgets),
        history=tuple(
            sorted((MonthFigure(m.month, m.incomes, m.expenses) for m in body.history if m.month < body.month), key=lambda m: m.month)
        ),
    )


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


def _assist_user_prompt(body: "AssistBody") -> str:
    """Message envoyé au modèle : date, contexte de l'application, échanges récents, puis la phrase à classer."""
    parts = ["Date du jour : " + body.today + "."]
    if body.context.strip():
        parts.append("Contexte de l'application (chiffres et noms de la personne) :\n" + body.context.strip())
    if body.history:
        lines = [("Elle" if turn.role == "user" else "Toi") + " : " + turn.text.strip() for turn in body.history]
        parts.append("Échanges récents :\n" + ("\n").join(lines))
    parts.append("Phrase à traiter : " + body.text)
    return ("\n\n").join(parts)


def create_app(
    settings: Settings | None = None,
    *,
    transport: httpx.AsyncBaseTransport | None = None,
    start_background: bool = True,
    clock: Callable[[], float] | None = None,
) -> FastAPI:
    settings = settings or load_settings()
    session_factory: Callable[[], Session] = make_resilient_session_factory(make_engine(settings.database_url))
    queue_clock = QueueClock()
    # Un seul traitement d'emails et de rappels à la fois : deux passages simultanés enverraient deux fois le même email.
    mail_lock = asyncio.Lock()
    client = httpx.AsyncClient(transport=transport) if transport else httpx.AsyncClient()
    models = load_models(settings.ai_config_path or DEFAULT_AI_CONFIG)
    router = AIRouter(models, settings.ai_keys, client, **({"clock": clock} if clock else {}))
    limiter = RateLimiter(**({"clock": clock} if clock else {}))

    def mirror_snapshot(user_id: str) -> dict[str, Any]:
        with session_factory() as session:
            return tabs_from_pull(pull_rows(session, user_id))

    mirror = SheetsMirror(settings.sheets_mirror_url, settings.sheets_mirror_token, client, mirror_snapshot)

    async def send_push_now(subscription: dict[str, Any], payload: dict[str, Any]) -> int:
        if not settings.push_enabled:
            return 0
        return await run_in_threadpool(send_web_push, subscription, payload, settings.vapid_private_key, settings.vapid_subject)

    async def _run_reminders() -> None:
        async with mail_lock, _scope(session_factory) as session:
            await run_reminders(session, client, settings, _utcnow(), send_push_now)
            await run_due_reminders(session, _utcnow(), send_push_now)
            await run_profile_reminders(session, _utcnow(), send_push_now)
            session.commit()
            queue_clock.refresh(session)

    @asynccontextmanager
    async def lifespan(_: FastAPI) -> AsyncIterator[None]:
        tasks: list[asyncio.Task[None]] = []
        if start_background:
            tasks.append(asyncio.create_task(_periodic(EMAIL_PROCESS_SECONDS, _run_email_queue)))
            tasks.append(asyncio.create_task(_periodic(REMINDER_CHECK_SECONDS, _run_reminders)))
            if router.is_available("json"):
                tasks.append(asyncio.create_task(_periodic(HEALTH_CHECK_SECONDS, router.health_check)))
        try:
            yield
        finally:
            for task in tasks:
                task.cancel()
            await client.aclose()

    async def _run_email_queue() -> None:
        now = _utcnow()
        if not queue_clock.is_due(now):
            return  # rien à envoyer : la base reste en veille
        try:
            async with mail_lock, _scope(session_factory) as session:
                await process_due(session, client, settings, now)
                session.commit()
                queue_clock.refresh(session)
        except OperationalError:
            queue_clock.postpone(now + DATABASE_RETRY)
            raise

    app = FastAPI(title="MyLittleWallet API", version="4.1.0", lifespan=lifespan)
    app.state.settings = settings
    app.state.session_factory = session_factory
    app.state.router = router
    app.state.limiter = limiter
    app.state.queue_clock = queue_clock
    app.state.run_email_queue = _run_email_queue
    brevo_log = BrevoLog(client, settings.brevo_api_key)

    @app.exception_handler(OperationalError)
    async def database_down(_: Request, __: OperationalError) -> JSONResponse:
        """Base injoignable : réponse claire (et lisible par le navigateur, CORS compris), sans détail technique."""
        return JSONResponse(status_code=503, content={"detail": "Base de données indisponible", "code": "database"})

    if settings.origins:
        app.add_middleware(
            CORSMiddleware,
            allow_origins=settings.origins,
            allow_methods=["GET", "POST", "PUT"],
            allow_headers=["Authorization", "X-Device-Token", "X-Admin-Key", "Content-Type"],
        )

    def get_principal(
        request: Request,
        authorization: str | None = Header(default=None),
        x_device_token: str | None = Header(default=None),
    ) -> Principal:
        """Qui appelle : une session (Authorization: Bearer) ou l'ancien jeton d'appareil (compte propriétaire)."""
        cfg: Settings = request.app.state.settings
        if not cfg.auth_enabled:
            raise HTTPException(status_code=503, detail="Serveur non configuré")
        now = _utcnow()
        with request.app.state.session_factory() as session:
            if authorization is not None and authorization.lower().startswith("bearer "):
                token = authorization[7:].strip()
                if not is_valid_token_format(token):
                    raise HTTPException(status_code=401, detail="Session invalide")
                principal = resolve_session(session, cfg, token, now)
                session.commit()
                if principal is None:
                    raise HTTPException(status_code=401, detail="Session expirée : reconnectez-vous")
                return principal
            if not x_device_token or not is_valid_token_format(x_device_token):
                raise HTTPException(status_code=401, detail="Authentification manquante")
            device = session.scalar(select(Device))
            if device is None:
                raise HTTPException(status_code=401, detail="Appareil non enregistré")
            if device.token_hash != hash_token(x_device_token, cfg.device_token_pepper):
                raise HTTPException(status_code=403, detail="Appareil non autorisé")
            owner = ensure_owner(session, cfg, now)
            session.commit()
            return Principal(user_id=owner.id, email=owner.email, is_admin=is_admin_email(owner.email, cfg))

    def rate_limit(request: Request, scope: str, limit: tuple[int, float], principal: Principal) -> None:
        if not request.app.state.limiter.allow(f"{scope}:{principal.user_id}", limit[0], limit[1]):
            raise HTTPException(status_code=429, detail="Trop de demandes, réessayez plus tard")

    def require_admin(principal: Principal = Depends(get_principal)) -> Principal:
        if not principal.is_admin:
            raise HTTPException(status_code=403, detail="Accès réservé à l'administrateur")
        return principal

    def require_viewer(
        request: Request,
        authorization: str | None = Header(default=None),
        x_admin_key: str | None = Header(default=None),
    ) -> None:
        """Lecture du tableau de bord : clé du lien personnel (sans lire la base), ou session de l'administrateur."""
        cfg: Settings = request.app.state.settings
        if x_admin_key is not None:
            if cfg.admin_view_enabled and hmac.compare_digest(x_admin_key.encode(), cfg.admin_view_key.encode()):
                return
            raise HTTPException(status_code=401, detail="Lien d'accès refusé")
        require_admin(get_principal(request, authorization, None))

    # ---- Comptes : connexion par code reçu par email ----

    @app.post("/v1/auth/otp/request")
    async def otp_request(body: OtpRequestBody, request: Request) -> dict[str, Any]:
        cfg: Settings = request.app.state.settings
        if not cfg.auth_enabled:
            raise HTTPException(status_code=503, detail="Serveur non configuré")
        email = normalize_email(body.email)
        if email is None:
            raise HTTPException(status_code=400, detail="Adresse email invalide")
        response: dict[str, Any] = {"ok": True, "expiresInSeconds": int(OTP_TTL.total_seconds())}
        if body.purpose == "admin" and not is_admin_email(email, cfg):
            return response  # réponse identique, rien n'est envoyé à une autre adresse
        if not request.app.state.limiter.allow(f"otp:{email}", OTP_REQUEST_LIMIT[0], OTP_REQUEST_LIMIT[1]):
            raise HTTPException(status_code=429, detail="Trop de demandes : réessayez dans un quart d'heure")
        if not cfg.email_enabled and not cfg.dev_otp_echo:
            raise HTTPException(status_code=503, detail="Envoi des codes non configuré")
        code = new_otp_code()
        now = _utcnow()
        with request.app.state.session_factory() as session:
            for old in session.scalars(select(OtpCode).where(OtpCode.email == email, OtpCode.consumed_at.is_(None))).all():
                old.consumed_at = now  # un seul code valable à la fois
            session.add(
                OtpCode(
                    email=email,
                    purpose=body.purpose,
                    code_hash=otp_digest(email, code, cfg.device_token_pepper),
                    attempts=0,
                    created_at=now,
                    expires_at=now + OTP_TTL,
                    consumed_at=None,
                )
            )
            session.commit()
        if cfg.email_enabled:
            subject, html = render_otp(code)
            try:
                await send_brevo(
                    client, api_key=cfg.brevo_api_key, sender=cfg.email_from, to=email, subject=subject, html_content=html
                )
            except EmailError as exc:
                logger.warning("envoi du code impossible : %s", exc.code)
                raise HTTPException(status_code=503, detail="Envoi du code impossible, réessayez dans un instant") from exc
        else:
            response["devCode"] = code  # développement local uniquement (DEV_OTP_ECHO=1)
        return response

    @app.post("/v1/auth/otp/verify")
    async def otp_verify(body: OtpVerifyBody, request: Request) -> dict[str, Any]:
        cfg: Settings = request.app.state.settings
        if not cfg.auth_enabled:
            raise HTTPException(status_code=503, detail="Serveur non configuré")
        email = normalize_email(body.email)
        if email is None:
            raise HTTPException(status_code=400, detail="Adresse email invalide")
        if body.purpose == "admin" and not is_admin_email(email, cfg):
            # Même réponse qu'un administrateur sans code en cours : rien ne révèle qui est administrateur.
            raise HTTPException(status_code=401, detail="Aucun code en cours : demandez un nouveau code")
        now = _utcnow()
        with request.app.state.session_factory() as session:
            row = session.scalars(
                select(OtpCode)
                .where(OtpCode.email == email, OtpCode.purpose == body.purpose, OtpCode.consumed_at.is_(None))
                .order_by(OtpCode.id.desc())
                .limit(1)
            ).first()
            if row is None:
                raise HTTPException(status_code=401, detail="Aucun code en cours : demandez un nouveau code")
            problem = check_code(row, email, body.code, cfg.device_token_pepper, now)
            if problem is not None:
                session.commit()  # les essais sont comptés
                if problem == "essais":
                    raise HTTPException(status_code=429, detail="Trop d'essais : demandez un nouveau code")
                if problem == "expire":
                    raise HTTPException(status_code=401, detail="Code expiré : demandez un nouveau code")
                raise HTTPException(status_code=401, detail="Code incorrect")
            row.consumed_at = now
            if email == owner_email(cfg):
                user = ensure_owner(session, cfg, now)
            else:
                user = get_or_create_user(session, email, now)
            token = new_session_token()
            open_session(session, user.id, token, cfg.device_token_pepper, now)
            session.commit()
        return {
            "token": token,
            "user": {"email": user.email, "isAdmin": is_admin_email(user.email, cfg)},
            "expiresInDays": 365,
        }

    @app.post("/v1/auth/logout")
    async def logout(request: Request, principal: Principal = Depends(get_principal)) -> dict[str, bool]:
        if principal.session_id is not None:
            with request.app.state.session_factory() as session:
                revoke_session(session, principal.session_id, _utcnow())
                session.commit()
        return {"ok": True}

    @app.get("/v1/auth/me")
    async def me(principal: Principal = Depends(get_principal)) -> dict[str, Any]:
        return {"email": principal.email, "isAdmin": principal.is_admin}

    # ---- Appareil (ancien jeton) et synchronisation ----

    @app.post("/v1/device/register")
    async def register(request: Request, x_device_token: str | None = Header(default=None)) -> dict[str, bool]:
        """Ancien enregistrement d'appareil (un seul appareil). Conservé pour les anciens clients."""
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

    @app.post("/v1/sync/events")
    async def sync_events(body: SyncBody, request: Request, principal: Principal = Depends(get_principal)) -> dict[str, Any]:
        rate_limit(request, "sync", SYNC_LIMIT, principal)
        now = _utcnow()
        with request.app.state.session_factory() as session:
            release_held(session, principal.user_id, now)  # l'appareil est joignable : les emails en attente partent
            result = apply_events(session, body.events, now, principal.user_id)
            session.commit()  # avant tout appel réseau : une relance du téléphone ne doit jamais attendre ces lignes
            if not mail_lock.locked():  # sinon la tâche de fond, prévenue par l'horloge, enverra la suite
                async with mail_lock:
                    await process_due(session, client, settings, now)
            queue_clock.refresh(session)
        if result.accepted:
            mirror.schedule(principal.user_id, principal.email)
        return {"accepted": result.accepted, "rejected": result.rejected, "serverTime": now.isoformat() + "Z"}

    @app.get("/v1/sync/pull")
    async def sync_pull(request: Request, principal: Principal = Depends(get_principal)) -> dict[str, Any]:
        rate_limit(request, "sync", SYNC_LIMIT, principal)
        now = _utcnow()
        with request.app.state.session_factory() as session:
            release_held(session, principal.user_id, now)
            data = pull_rows(session, principal.user_id)
            session.commit()
            queue_clock.refresh(session)
        return {**data, "serverTime": now.isoformat() + "Z"}

    @app.put("/v1/sync/profile")
    async def sync_profile(body: ProfileBody, request: Request, principal: Principal = Depends(get_principal)) -> dict[str, bool]:
        rate_limit(request, "sync", SYNC_LIMIT, principal)
        with request.app.state.session_factory() as session:
            try:
                saved = save_profile(session, principal.user_id, body.updatedAt, body.payload)
            except ValueError as exc:
                raise HTTPException(status_code=413, detail="Réglages trop volumineux") from exc
            session.commit()
        if saved:
            mirror.schedule(principal.user_id, principal.email)
        return {"saved": saved}

    @app.get("/v1/sync/status")
    async def sync_status(request: Request, principal: Principal = Depends(get_principal)) -> dict[str, int]:
        uid = principal.user_id
        with request.app.state.session_factory() as session:
            return {
                "transactions": session.scalar(select(func.count()).select_from(TransactionCopy).where(TransactionCopy.user_id == uid)) or 0,
                "budgets": session.scalar(select(func.count()).select_from(BudgetCopy).where(BudgetCopy.user_id == uid)) or 0,
                "mashia": session.scalar(select(func.count()).select_from(MashiaCopy).where(MashiaCopy.user_id == uid)) or 0,
                "events": session.scalar(select(func.count()).select_from(SyncEvent)) or 0,
            }

    @app.get("/v1/email/jobs/{job_id}")
    async def email_job(job_id: str, request: Request, principal: Principal = Depends(get_principal)) -> dict[str, Any]:
        with request.app.state.session_factory() as session:
            job = session.get(EmailJob, budget_key(principal.user_id, job_id)) or session.get(EmailJob, job_id)
            if job is None or job.user_id not in (None, principal.user_id):
                raise HTTPException(status_code=404, detail="Envoi inconnu")
            return {
                "status": job.status,
                "attempts": job.attempts,
                "sentAt": job.sent_at.isoformat() + "Z" if job.sent_at else None,
                "receiptNumber": job.receipt_number,
                "lastError": job.last_error,
            }

    # ---- Notifications push ----

    # ---- Documents PDF par email (liste Mashia, historique, facture) ----

    @app.post("/v1/documents/email")
    async def document_email(
        body: DocumentEmailBody, request: Request, principal: Principal = Depends(get_principal)
    ) -> dict[str, Any]:
        cfg: Settings = request.app.state.settings
        rate_limit(request, "document", DOCUMENT_LIMIT, principal)
        if not cfg.email_enabled:
            raise HTTPException(status_code=503, detail="Envoi par email non configuré sur le serveur")
        address = body.to.strip().lower()
        if not is_valid_address(address):
            raise HTTPException(status_code=400, detail="Adresse email invalide")
        try:
            pdf = base64.b64decode(body.pdfBase64, validate=True)
        except ValueError as exc:
            raise HTTPException(status_code=400, detail="Document illisible") from exc
        if not pdf.startswith(b"%PDF-") or len(pdf) > MAX_DOCUMENT_BYTES:
            raise HTTPException(status_code=400, detail="Document refusé : un PDF de 2 Mo au plus")
        filename = safe_filename(body.filename)
        subject = " ".join(body.subject.split())[:160]
        content = render_document(title=subject, message=body.message, filename=filename)
        try:
            message_id = await send_brevo(
                client,
                api_key=cfg.brevo_api_key,
                sender=cfg.email_from,
                to=address,
                subject=subject,
                html_content=content,
                attachment=[{"name": filename, "content": body.pdfBase64}],
            )
        except EmailError as exc:
            logger.warning("envoi du document impossible : %s", exc.code)
            raise HTTPException(status_code=503, detail="Envoi impossible, réessayez dans un instant") from exc
        return {"sent": True, "messageId": message_id}

    @app.post("/v1/push/subscribe")
    async def push_subscribe(body: PushSubscriptionBody, request: Request, principal: Principal = Depends(get_principal)) -> dict[str, bool]:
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
                        user_id=principal.user_id,
                        endpoint=body.endpoint,
                        p256dh=body.keys.p256dh,
                        auth=body.keys.auth,
                        created_at=_utcnow(),
                    )
                )
            else:
                row.user_id = principal.user_id
                row.p256dh = body.keys.p256dh
                row.auth = body.keys.auth
            session.commit()
        return {"ok": True}

    @app.post("/v1/push/alert")
    async def push_alert(body: PushAlertBody, request: Request, principal: Principal = Depends(get_principal)) -> dict[str, int]:
        cfg: Settings = request.app.state.settings
        if not cfg.push_enabled:
            raise HTTPException(status_code=503, detail="Notifications push non configurées")
        rate_limit(request, "push", PUSH_LIMIT, principal)
        payload = {"title": body.title, "body": body.body, "tag": body.tag}
        sent = 0
        removed = 0
        with request.app.state.session_factory() as session:
            rows = list(session.scalars(select(PushSubscription).where(PushSubscription.user_id == principal.user_id)))
            for row in rows:
                subscription = {"endpoint": row.endpoint, "keys": {"p256dh": row.p256dh, "auth": row.auth}}
                status = await run_in_threadpool(send_web_push, subscription, payload, cfg.vapid_private_key, cfg.vapid_subject)
                if status in (404, 410):
                    session.delete(row)
                    removed += 1
                elif 200 <= status < 300:
                    sent += 1
            session.commit()
        return {"sent": sent, "removed": removed}

    # ---- Santé, IA ----

    @app.get("/v1/health")
    async def health(request: Request) -> dict[str, Any]:
        cfg: Settings = request.app.state.settings
        rt: AIRouter = request.app.state.router
        return {
            "ok": True,
            # Compatibilité (web/src/lib/versions.ts) : niveau du serveur, et plus ancienne interface acceptée.
            "apiLevel": API_LEVEL,
            "minWebLevel": MIN_WEB_LEVEL,
            "auth": cfg.auth_enabled,
            "features": {
                "email": cfg.email_enabled,
                "ai": rt.is_available("json"),
                "sheets": False,
                "push": cfg.push_enabled,
                "login": cfg.auth_enabled and (cfg.email_enabled or cfg.dev_otp_echo),
            },
        }

    @app.post("/v1/ai/assist")
    async def ai_assist(body: AssistBody, request: Request, principal: Principal = Depends(get_principal)) -> dict[str, Any]:
        rate_limit(request, "ai", AI_LIMIT, principal)
        rt: AIRouter = request.app.state.router
        if not rt.is_available("json"):
            return {"available": False}
        result = await rt.ask_json(
            task="assist",
            system=SYSTEM_ASSIST,
            user=_assist_user_prompt(body),
            validator=validate_assist,
        )
        if result is None:
            return {"available": False}
        return {"available": True, "result": result}

    @app.post("/v1/ai/name")
    async def ai_name(body: NameBody, request: Request, principal: Principal = Depends(get_principal)) -> dict[str, Any]:
        rate_limit(request, "ai-name", AI_NAME_LIMIT, principal)
        rt: AIRouter = request.app.state.router
        if not rt.is_available("json"):
            return {"available": False}
        result = await rt.ask_json(
            task="name",
            system=SYSTEM_NAME,
            user=f"Partie avant @ : {body.localPart}",
            validator=validate_name,
        )
        if result is None:
            return {"available": False}
        return {"available": True, "name": result}

    @app.post("/v1/ai/recommendations")
    async def ai_recommendations(body: RecommendationsBody, request: Request, principal: Principal = Depends(get_principal)) -> dict[str, Any]:
        rate_limit(request, "ai-reco", AI_RECOMMENDATION_LIMIT, principal)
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

    @app.post("/v1/analysis")
    async def ai_analysis(body: AnalysisBody, request: Request, principal: Principal = Depends(get_principal)) -> dict[str, Any]:
        """Analyse du mois. Le calcul se fait ici, toujours ; l'IA ne reformule que si chaque nombre cité figure dans les faits."""
        rate_limit(request, "analysis", ANALYSIS_LIMIT, principal)
        report = build_report(_snapshot(body))
        rt: AIRouter = request.app.state.router
        if rt.is_available("json"):
            facts = narration_facts(report)
            allowed = frozenset(collect_numbers(facts) | {0, 100})
            narration = await rt.ask_json(
                task="analysis",
                system=SYSTEM_ANALYSIS,
                user=json.dumps(facts, ensure_ascii=False, sort_keys=True),
                validator=lambda obj: validate_narration(obj, allowed),
            )
            if narration is not None:
                report = {**report, "summary": narration["summary"], "highlights": narration["highlights"], "source": "ia"}
        return {"available": True, "analysis": report}

    @app.get("/v1/ai/status")
    async def ai_status(principal: Principal = Depends(get_principal)) -> dict[str, Any]:
        return app.state.router.status()

    # ---- Tâche planifiée et tableau de bord ----

    @app.post("/v1/cron/reminders")
    async def cron_reminders(request: Request, x_cron_secret: str | None = Header(default=None)) -> dict[str, int]:
        cfg: Settings = request.app.state.settings
        if not cfg.cron_secret:
            raise HTTPException(status_code=503, detail="Tâche non configurée")
        if x_cron_secret is None or not hmac.compare_digest(x_cron_secret, cfg.cron_secret):
            raise HTTPException(status_code=401, detail="Secret incorrect")

        async def push_sender(subscription: dict[str, Any], payload: dict[str, Any]) -> int:
            if not cfg.push_enabled:
                return 0
            return await run_in_threadpool(send_web_push, subscription, payload, cfg.vapid_private_key, cfg.vapid_subject)

        now = _utcnow()
        async with mail_lock, _scope(request.app.state.session_factory) as session:
            stats = await run_reminders(session, client, cfg, now, push_sender)
            stats["echeances"] = (await run_due_reminders(session, now, push_sender))["comptes"]
            stats["profil"] = (await run_profile_reminders(session, now, push_sender))["comptes"]
            stats["envoyes"] = await process_due(session, client, cfg, now)  # les emails prêts partent tout de suite
            session.commit()
            queue_clock.refresh(session)
        return stats

    @app.get("/v1/admin/metrics")
    async def admin_stats(request: Request, _: None = Depends(require_viewer)) -> dict[str, Any]:
        with request.app.state.session_factory() as session:
            return admin_metrics(session, request.app.state.settings, request.app.state.router.status(), _utcnow(), APP_STARTED_AT)

    @app.get("/v1/admin/data")
    async def admin_data(request: Request, _: None = Depends(require_viewer)) -> dict[str, Any]:
        """Toutes les données de tous les comptes, et l'activité du serveur. Lecture seule."""
        now = _utcnow()
        with request.app.state.session_factory() as session:
            return {
                "serverTime": now.isoformat(timespec="seconds") + "Z",
                "comptes": admin_accounts(session, now),
                "telemetrie": admin_telemetry(session, now),
            }

    @app.get("/v1/admin/emails")
    async def admin_emails(request: Request, _: None = Depends(require_viewer)) -> dict[str, Any]:
        """Emails de MyLittleWallet : file du serveur et journal Brevo. Le journal reste lisible quand la base est arrêtée."""
        jobs: list[dict[str, Any]] | None
        try:
            with request.app.state.session_factory() as session:
                jobs = email_jobs_list(session)
        except OperationalError:
            jobs = None
        return {"file": jobs, "brevo": await brevo_log.read()}

    return app


@asynccontextmanager
async def _scope(factory: Callable[[], Session]) -> AsyncIterator[Session]:
    """Session ouverte après l'obtention du verrou, dans la même instruction « async with »."""
    with factory() as session:
        yield session


async def _periodic(seconds: int, job: Callable[[], Any]) -> None:
    while True:
        await asyncio.sleep(seconds)
        try:
            await job()
        except Exception:  # noqa: BLE001 - une tâche de fond ne doit jamais arrêter le serveur
            logger.warning("tâche de fond en échec : %s", job.__name__)
