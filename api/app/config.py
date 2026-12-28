"""Réglages du serveur, lus dans les variables d'environnement (cahier, section 20).

Aucune valeur n'est jamais journalisée. Une variable vide signifie « fonction désactivée » (mode sans clés).
"""

from __future__ import annotations

import os
from collections.abc import Mapping
from dataclasses import dataclass, field

# Variable d'environnement de la clé de chaque fournisseur d'IA.
AI_KEY_VARS: dict[str, str] = {
    "huggingface": "HF_INFERENCE_API_KEY",
    "gemini": "GEMINI_API_KEY",
    "groq": "GROQ_API_KEY",
    "mistral": "MISTRAL_API_KEY",
    "openrouter": "OPENROUTER_API_KEY",
    "openai": "OPENAI_API_KEY",
    "anthropic": "ANTHROPIC_API_KEY",
}

# Variables que le script de vérification doit signaler (sans jamais afficher leur valeur).
REQUIRED_FOR_FULL_MODE: tuple[str, ...] = (
    "DATABASE_URL",
    "DEVICE_TOKEN_PEPPER",
    "ALLOWED_ORIGIN",
    "BREVO_API_KEY",
    "EMAIL_FROM",
    "ADMIN_EMAIL",
    "CRON_SECRET",
)

ADMIN_VIEW_KEY_MIN = 32
DEFAULT_DATABASE_URL = "sqlite:///./data/mylittlewallet.db"
DEFAULT_AI_CONFIG = os.path.join(os.path.dirname(os.path.dirname(__file__)), "config", "ai_models.json")


@dataclass(frozen=True)
class Settings:
    database_url: str
    allowed_origin: str
    device_token_pepper: str
    brevo_api_key: str
    email_from: str
    ai_config_path: str
    ai_keys: dict[str, str] = field(default_factory=dict, repr=False)
    vapid_private_key: str = field(default="", repr=False)
    vapid_public_key: str = ""
    vapid_subject: str = ""
    # Administrateur : seule adresse autorisée au tableau de bord (/dev/admin) et propriétaire des données d'origine.
    admin_email: str = ""
    # Clé de lecture du tableau de bord (lien personnel, sans connexion). Trop courte ou vide = accès par clé refusé.
    admin_view_key: str = field(default="", repr=False)
    # Secret partagé avec la tâche planifiée (rappels d'inactivité). Vide = tâche refusée.
    cron_secret: str = field(default="", repr=False)
    # Développement local uniquement : renvoie le code de connexion dans la réponse (jamais en production).
    dev_otp_echo: bool = False
    # Copie de secours Google Sheets (Apps Script) : adresse et jeton, vides = désactivée.
    sheets_mirror_url: str = field(default="", repr=False)
    sheets_mirror_token: str = field(default="", repr=False)

    @property
    def email_enabled(self) -> bool:
        return bool(self.brevo_api_key and self.email_from)

    @property
    def sheets_mirror_enabled(self) -> bool:
        return bool(self.sheets_mirror_url and self.sheets_mirror_token)

    @property
    def push_enabled(self) -> bool:
        return bool(self.vapid_private_key and self.vapid_public_key and self.vapid_subject)

    @property
    def admin_view_enabled(self) -> bool:
        return len(self.admin_view_key) >= ADMIN_VIEW_KEY_MIN

    @property
    def auth_enabled(self) -> bool:
        return bool(self.device_token_pepper)

    @property
    def origins(self) -> list[str]:
        """Origines autorisées par CORS : une ou plusieurs, séparées par des virgules."""
        return [origin.strip().rstrip("/") for origin in self.allowed_origin.split(",") if origin.strip()]


def normalize_database_url(url: str) -> str:
    """Neon et Supabase donnent « postgresql:// » : on force le pilote psycopg 3 installé."""
    if url.startswith("postgresql://"):
        return "postgresql+psycopg://" + url[len("postgresql://") :]
    if url.startswith("postgres://"):
        return "postgresql+psycopg://" + url[len("postgres://") :]
    return url


def _flag(value: str) -> bool:
    return value.strip().lower() in {"1", "true", "oui", "yes"}


def load_settings(env: Mapping[str, str] | None = None) -> Settings:
    source = os.environ if env is None else env
    ai_keys = {provider: source.get(var, "").strip() for provider, var in AI_KEY_VARS.items()}
    return Settings(
        database_url=normalize_database_url(source.get("DATABASE_URL", "").strip() or DEFAULT_DATABASE_URL),
        allowed_origin=source.get("ALLOWED_ORIGIN", "").strip(),
        device_token_pepper=source.get("DEVICE_TOKEN_PEPPER", "").strip(),
        brevo_api_key=source.get("BREVO_API_KEY", "").strip(),
        email_from=source.get("EMAIL_FROM", "").strip(),
        ai_config_path=source.get("AI_CONFIG_PATH", "").strip() or DEFAULT_AI_CONFIG,
        ai_keys={provider: key for provider, key in ai_keys.items() if key},
        vapid_private_key=source.get("VAPID_PRIVATE_KEY", "").strip(),
        vapid_public_key=source.get("VAPID_PUBLIC_KEY", "").strip(),
        vapid_subject=source.get("VAPID_SUBJECT", "").strip(),
        admin_email=source.get("ADMIN_EMAIL", "").strip().lower(),
        admin_view_key=source.get("ADMIN_VIEW_KEY", "").strip(),
        cron_secret=source.get("CRON_SECRET", "").strip(),
        dev_otp_echo=_flag(source.get("DEV_OTP_ECHO", "")),
        sheets_mirror_url=source.get("GSHEET_MIRROR_URL", "").strip(),
        sheets_mirror_token=source.get("GSHEET_MIRROR_TOKEN", "").strip(),
    )
