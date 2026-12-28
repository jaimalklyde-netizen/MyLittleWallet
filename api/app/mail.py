"""Emails transactionnels : rendu des reçus et des alertes, envoi via Brevo (cahier, sections 11 et 19).

Règles : français, aucun emoji, montants « 25 000 GNF » avec espace insécable, HTML échappé.
Le serveur fabrique le contenu lui-même à partir de données structurées : il ne reçoit jamais de HTML du téléphone.
"""

from __future__ import annotations

import html
import re
from typing import Any

import httpx

BREVO_URL = "https://api.brevo.com/v3/smtp/email"
SENDER_NAME = "MyLittleWallet"
# Le compte Brevo est partagé avec une autre application : l'étiquette distingue les emails de MyLittleWallet.
BREVO_TAG = "mylittlewallet"
_EMAIL_RE = re.compile(r"[^@\s]+@[^@\s]+\.[^@\s]+")
_NBSP = " "


class EmailError(Exception):
    """Erreur d'envoi. Le code ne contient jamais le contenu du message."""

    def __init__(self, code: str) -> None:
        super().__init__(code)
        self.code = code


def is_valid_address(address: str) -> bool:
    return len(address) <= 254 and _EMAIL_RE.fullmatch(address) is not None


def safe_filename(name: str) -> str:
    """Nom de pièce jointe sûr : lettres, chiffres, point, tiret ; extension .pdf imposée."""
    base = re.sub(r"[^A-Za-z0-9._-]+", "-", name.strip()).strip("-.")[:80] or "document"
    return base if base.lower().endswith(".pdf") else f"{base}.pdf"


def format_gnf(amount: int) -> str:
    rounded = round(amount)
    sign = "−" if rounded < 0 else ""
    digits = f"{abs(rounded):,}".replace(",", _NBSP)
    return f"{sign}{digits}{_NBSP}GNF"


def _page(title: str, body_rows: list[tuple[str, str]], footer: str, intro: str = "") -> str:
    rows = "".join(
        f'<tr><td style="padding:6px 0;color:#6c6c70;">{html.escape(label)}</td>'
        f'<td style="padding:6px 0;text-align:right;">{html.escape(value)}</td></tr>'
        for label, value in body_rows
    )
    intro_html = f'<p style="font-size:16px;margin:0 0 12px;">{html.escape(intro)}</p>' if intro else ""
    return (
        '<!DOCTYPE html><html lang="fr"><head><meta charset="utf-8">'
        '<meta name="viewport" content="width=device-width,initial-scale=1"></head>'
        '<body style="margin:0;background:#f2f2f7;font-family:-apple-system,Segoe UI,Roboto,sans-serif;color:#000;">'
        '<div style="max-width:480px;margin:0 auto;padding:16px;">'
        '<p style="margin:0 0 12px;font-size:14px;color:#6c6c70;">MyLittleWallet</p>'
        '<div style="background:#fff;border-radius:16px;padding:20px;">'
        f'<h1 style="font-size:20px;margin:0 0 12px;">{html.escape(title)}</h1>'
        f"{intro_html}"
        f'<table style="width:100%;border-collapse:collapse;font-size:16px;">{rows}</table>'
        "</div>"
        f'<p style="font-size:13px;color:#6c6c70;margin:12px 0 0;">{html.escape(footer)}</p>'
        "</div></body></html>"
    )


def render_receipt(
    *,
    number: str,
    date: str,
    time: str,
    label: str,
    category: str,
    payment_mode: str,
    amount: int,
) -> tuple[str, str]:
    """Reçu d'une transaction. Renvoie (objet, HTML)."""
    subject = f"Reçu {number} : {format_gnf(amount)}"
    rows = [
        ("Numéro de reçu", number),
        ("Date et heure", f"{date} à {time}"),
        ("Motif", label or "Sans motif"),
        ("Catégorie", category or "Autre"),
        ("Mode de paiement", payment_mode or "Non précisé"),
        ("Montant", format_gnf(amount)),
    ]
    return subject, _page("Reçu", rows, "Message envoyé automatiquement. Ne pas répondre.")


def budget_alert_sentence(label: str, threshold: int, spent: int, budget: int, basis: str = "budget") -> str:
    """Même formulation que l'application (lib/budgets.ts)."""
    if basis == "income":
        if spent >= budget:
            return f"Dépenses supérieures aux entrées du mois : {format_gnf(spent)} sur {format_gnf(budget)}."
        return f"Dépenses atteintes à {threshold} % des entrées : {format_gnf(spent)} sur {format_gnf(budget)}."
    remaining = budget - spent
    if remaining >= 0:
        return f"{label} atteint à {threshold} % : il reste {format_gnf(remaining)}."
    return f"{label} dépassé : {format_gnf(-remaining)} au-dessus du budget."


def render_budget_alert(*, label: str, threshold: int, spent: int, budget: int, month: str, basis: str = "budget") -> tuple[str, str]:
    sentence = budget_alert_sentence(label, threshold, spent, budget, basis)
    subject = f"Alerte de budget ({month}) : {label}"
    budget_row = "Entrées du mois" if basis == "income" else "Budget"
    rows = [
        ("Mois", month),
        ("Dépenses du mois", format_gnf(spent)),
        (budget_row, format_gnf(budget)),
    ]
    body = _page(
        "Alerte de budget",
        rows,
        "Une seule alerte est envoyée par seuil et par mois.",
        intro=sentence,
    )
    return subject, body


def render_otp(code: str) -> tuple[str, str]:
    """Code de connexion à usage unique (valable 10 minutes)."""
    subject = "Votre code de connexion MyLittleWallet"
    body = _page(
        "Code de connexion",
        [("Code", code)],
        "Si vous n'êtes pas à l'origine de cette demande, ignorez ce message.",
        intro="Saisissez ce code dans MyLittleWallet. Il est valable 10 minutes et ne peut être utilisé qu'une fois.",
    )
    return subject, body


def render_reminder() -> tuple[str, str]:
    """Rappel d'inactivité : aucune saisie depuis 24 heures."""
    subject = "Rappel : aucune saisie depuis 24 heures"
    body = _page(
        "Rappel de saisie",
        [("Application", "MyLittleWallet")],
        "Vous recevez ce rappel au plus une fois par jour.",
        intro="Aucune dépense ni entrée n'a été enregistrée depuis 24 heures. Ouvrez l'application pour saisir vos mouvements.",
    )
    return subject, body


def render_due(items: list[tuple[str, int]], day: str) -> tuple[str, str]:
    """Rappel d'échéance : opérations récurrentes prévues demain."""
    subject = "Rappel : échéance demain"
    rows = [(motif, f"{amount:,} GNF".replace(",", " ")) for motif, amount in items]
    body = _page(
        "Échéance demain",
        rows,
        "Rappel envoyé la veille de chaque échéance.",
        intro=f"Ces opérations récurrentes arrivent le {day[8:10]}/{day[5:7]} : prévois l'argent nécessaire.",
    )
    return subject, body


def render_profile(missing: list[str]) -> tuple[str, str]:
    """Rappel hebdomadaire : réglages du profil à compléter."""
    subject = "Rappel : complète ton profil MyLittleWallet"
    body = _page(
        "Profil à compléter",
        [(item, "à régler") for item in missing],
        "Rappel envoyé au plus une fois par semaine, tant que le profil n'est pas complet.",
        intro="Quelques réglages manquent pour que l'application t'alerte au bon moment. Ouvre-la, puis Réglages.",
    )
    return subject, body


def render_document(*, title: str, message: str, filename: str) -> str:
    """Corps d'un email qui joint un document (PDF). Le texte libre est échappé ; le document est en pièce jointe."""
    text = message.strip()
    intro = text if text else "Le document demandé est joint à ce message."
    return _page(title, [("Fichier joint", filename)], "Envoyé depuis MyLittleWallet.", intro=intro)


async def send_brevo(
    client: httpx.AsyncClient,
    *,
    api_key: str,
    sender: str,
    to: str,
    subject: str,
    html_content: str,
    attachment: list[dict[str, str]] | None = None,
) -> str:
    """Envoi via l'API transactionnelle Brevo. Renvoie l'identifiant de message.

    attachment : pièces jointes au format Brevo, {"name": ..., "content": <base64>}.
    """
    payload: dict[str, Any] = {
        "sender": {"email": sender, "name": SENDER_NAME},
        "to": [{"email": to}],
        "subject": subject,
        "htmlContent": html_content,
        "tags": [BREVO_TAG],
    }
    if attachment:
        payload["attachment"] = attachment
    try:
        response = await client.post(
            BREVO_URL,
            headers={"api-key": api_key, "accept": "application/json", "content-type": "application/json"},
            json=payload,
            timeout=15.0,
        )
    except (httpx.ConnectError, httpx.ConnectTimeout, httpx.PoolTimeout) as exc:
        raise EmailError("reseau") from exc  # rien n'est parti
    except httpx.HTTPError as exc:
        raise EmailError("reponse_perdue") from exc  # Brevo a peut-être accepté l'email
    if response.status_code >= 300:
        if "not_enough_credits" in response.text:
            raise EmailError("quota")
        raise EmailError(f"http_{response.status_code}")
    try:
        return str(response.json().get("messageId", ""))
    except ValueError:
        return ""
