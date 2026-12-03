"""Emails transactionnels : rendu des reçus et des alertes, envoi via Brevo (cahier, sections 11 et 19).

Règles : français, aucun emoji, montants « 25 000 GNF » avec espace insécable, HTML échappé.
Le serveur fabrique le contenu lui-même à partir de données structurées : il ne reçoit jamais de HTML du téléphone.
"""

from __future__ import annotations

import html
import re

import httpx

BREVO_URL = "https://api.brevo.com/v3/smtp/email"
SENDER_NAME = "MyLittleWallet"
_EMAIL_RE = re.compile(r"[^@\s]+@[^@\s]+\.[^@\s]+")
_NBSP = " "


class EmailError(Exception):
    """Erreur d'envoi. Le code ne contient jamais le contenu du message."""

    def __init__(self, code: str) -> None:
        super().__init__(code)
        self.code = code


def is_valid_address(address: str) -> bool:
    return len(address) <= 254 and _EMAIL_RE.fullmatch(address) is not None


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


async def send_brevo(
    client: httpx.AsyncClient,
    *,
    api_key: str,
    sender: str,
    to: str,
    subject: str,
    html_content: str,
) -> str:
    """Envoi via l'API transactionnelle Brevo. Renvoie l'identifiant de message."""
    try:
        response = await client.post(
            BREVO_URL,
            headers={"api-key": api_key, "accept": "application/json", "content-type": "application/json"},
            json={
                "sender": {"email": sender, "name": SENDER_NAME},
                "to": [{"email": to}],
                "subject": subject,
                "htmlContent": html_content,
            },
            timeout=15.0,
        )
    except httpx.HTTPError as exc:
        raise EmailError("reseau") from exc
    if response.status_code >= 300:
        raise EmailError(f"http_{response.status_code}")
    try:
        return str(response.json().get("messageId", ""))
    except ValueError:
        return ""
