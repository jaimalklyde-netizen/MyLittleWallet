"""Analyse du mois, calculée par Python (cahier, section 9).

Trois volets :
- descriptif : ce qui s'est passé (entrées, dépenses, solde, épargne, variations, postes, budgets) ;
- prédictif : où l'on va (fin de mois au rythme actuel, tendance sur les mois précédents) ;
- prescriptif : quoi faire (règles chiffrées, économie estimée par mois).

Tout est calculé ici, sur des totaux agrégés. La narration (IA) ne fait que reformuler ces faits : chaque nombre
qu'elle emploie doit figurer dans les faits, sinon le texte calculé ici est conservé (voir ai/schemas.py).
Montants en GNF entiers, pourcentages entiers, aucune date précise ni motif.
"""

from __future__ import annotations

import calendar
from dataclasses import dataclass
from typing import Any

from .ai.schemas import numbers_in
from .mail import format_gnf

MONTHS_FR = (
    "janvier", "février", "mars", "avril", "mai", "juin",
    "juillet", "août", "septembre", "octobre", "novembre", "décembre",
)  # fmt: skip
MAX_ADVICE = 5
TREND_MONTHS = 6
MIN_DAYS_FOR_ADVICE = 7  # avant, le rythme du mois est trop court pour conseiller
MIN_DAYS_FOR_SAVINGS = 15  # épargne : on attend la moitié du mois
SAVINGS_TARGET_PERCENT = 10
CONCENTRATION_PERCENT = 40  # un poste au-delà de cette part des dépenses est signalé
CAP_PERCENT = 30  # plafond proposé pour ce poste, en part des dépenses
SURGE_PERCENT = 20  # hausse à partir de laquelle un poste est signalé
MIN_SAVING = 10_000  # GNF par mois : en dessous, le conseil n'en vaut pas la peine
TREND_THRESHOLD = 0.03  # variation relative par mois au-delà de laquelle la tendance est dite à la hausse ou à la baisse


@dataclass(frozen=True)
class CategoryFigure:
    name: str
    amount: int
    previous: int


@dataclass(frozen=True)
class BudgetFigure:
    name: str
    amount: int
    monthly: bool  # budget mensuel global (sinon : un poste de dépense)


@dataclass(frozen=True)
class MonthFigure:
    month: str  # AAAA-MM
    incomes: int
    expenses: int


@dataclass(frozen=True)
class Snapshot:
    month: str
    incomes: int
    expenses: int
    days_elapsed: int
    days_in_month: int
    categories: tuple[CategoryFigure, ...] = ()
    budgets: tuple[BudgetFigure, ...] = ()
    history: tuple[MonthFigure, ...] = ()  # mois précédents, du plus ancien au plus récent


def fmt(amount: int) -> str:
    return format_gnf(amount)


def previous_month(month: str) -> str:
    year, number = (int(part) for part in month.split("-"))
    if number == 1:
        return f"{year - 1:04d}-12"
    return f"{year:04d}-{number - 1:02d}"


def month_label(month: str) -> str:
    year, number = month.split("-")
    return f"{MONTHS_FR[int(number) - 1]} {int(year)}"


def days_in(month: str) -> int:
    year, number = (int(part) for part in month.split("-"))
    return calendar.monthrange(year, number)[1]


def percent_of(part: int, whole: int) -> int | None:
    if whole <= 0:
        return None
    return round(part * 100 / whole)


def _change(current: int, previous: int | None) -> int | None:
    if previous is None or previous <= 0:
        return None
    return round((current - previous) * 100 / previous)


def _reliability(days_elapsed: int) -> str:
    if days_elapsed < MIN_DAYS_FOR_ADVICE:
        return "faible"
    if days_elapsed < MIN_DAYS_FOR_SAVINGS:
        return "moyenne"
    return "bonne"


def trend_of(history: tuple[MonthFigure, ...]) -> dict[str, Any] | None:
    """Droite des moindres carrés sur les dépenses des derniers mois : prévision du mois suivant."""
    values = [m.expenses for m in history][-TREND_MONTHS:]
    count = len(values)
    if count < 3:
        return None
    x_mean = (count - 1) / 2
    y_mean = sum(values) / count
    spread = sum((x - x_mean) ** 2 for x in range(count))
    slope = sum((x - x_mean) * (y - y_mean) for x, y in enumerate(values)) / spread
    next_value = max(0, round(y_mean + slope * (count - x_mean)))
    relative = slope / y_mean if y_mean > 0 else 0.0
    if relative > TREND_THRESHOLD:
        direction = "hausse"
    elif relative < -TREND_THRESHOLD:
        direction = "baisse"
    else:
        direction = "stable"
    return {"months": count, "nextExpenses": next_value, "direction": direction}


def describe(snapshot: Snapshot) -> dict[str, Any]:
    previous_key = previous_month(snapshot.month)
    previous = next((m for m in snapshot.history if m.month == previous_key), None)
    expenses = snapshot.expenses
    ranked = sorted((c for c in snapshot.categories if c.amount > 0), key=lambda c: (-c.amount, c.name))
    budgets = []
    for budget in snapshot.budgets:
        spent = expenses if budget.monthly else sum(c.amount for c in snapshot.categories if c.name == budget.name)
        budgets.append(
            {
                "name": budget.name,
                "budget": budget.amount,
                "spent": spent,
                "percent": percent_of(spent, budget.amount),
                "over": max(0, spent - budget.amount),
            }
        )
    return {
        "incomes": snapshot.incomes,
        "expenses": expenses,
        "balance": snapshot.incomes - expenses,
        "savingsRate": percent_of(snapshot.incomes - expenses, snapshot.incomes),
        "expenseChange": _change(expenses, previous.expenses if previous else None),
        "previousMonth": previous_key if previous else None,
        "previousExpenses": previous.expenses if previous else None,
        "topCategories": [
            {"name": c.name, "amount": c.amount, "share": percent_of(c.amount, expenses)} for c in ranked[:3]
        ],
        "budgets": budgets,
    }


def predict(snapshot: Snapshot) -> dict[str, Any]:
    closed = snapshot.days_elapsed >= snapshot.days_in_month
    if closed:
        projected = snapshot.expenses
        reliability = "bonne"
    else:
        projected = round(snapshot.expenses * snapshot.days_in_month / snapshot.days_elapsed)
        reliability = _reliability(snapshot.days_elapsed)
    return {
        "daysElapsed": snapshot.days_elapsed,
        "daysInMonth": snapshot.days_in_month,
        "closed": closed,
        "projectedExpenses": projected,
        "projectedBalance": snapshot.incomes - projected,
        "trend": trend_of(snapshot.history),
        "reliability": reliability,
    }


def advise(snapshot: Snapshot, descriptive: dict[str, Any], predictive: dict[str, Any]) -> list[dict[str, Any]]:
    """Conseils à règles fixes. Chacun porte un fait chiffré, l'économie estimée par mois et une action."""
    advice: list[dict[str, Any]] = []

    # 1. Budget dépassé : ramener la dépense sous le montant prévu.
    for line in descriptive["budgets"]:
        if line["over"] > 0:
            advice.append(
                {
                    "fact": f"{line['name']} : {fmt(line['spent'])} dépensés pour un budget de {fmt(line['budget'])}, soit {fmt(line['over'])} de trop.",
                    "saving": line["over"],
                    "action": f"Réduire « {line['name']} » de {fmt(line['over'])} d’ici la fin du mois.",
                }
            )

    # 2. Poste en forte hausse par rapport au mois précédent.
    for category in snapshot.categories:
        increase = category.amount - category.previous
        surged = category.amount * 100 >= category.previous * (100 + SURGE_PERCENT)
        if category.previous > 0 and increase >= MIN_SAVING and surged:
            rise = round(increase * 100 / category.previous)
            advice.append(
                {
                    "fact": f"{category.name} : {fmt(category.amount)} ce mois-ci, contre {fmt(category.previous)} le mois précédent (+{rise} %).",
                    "saving": increase,
                    "action": f"Revenir au niveau du mois précédent, soit {fmt(increase)} d’économie par mois.",
                }
            )

    # 3. Un seul poste pèse trop lourd dans les dépenses : plafond à CAP_PERCENT des dépenses.
    if descriptive["topCategories"]:
        top = descriptive["topCategories"][0]
        if top["share"] is not None and top["share"] >= CONCENTRATION_PERCENT:
            cap = round(snapshot.expenses * CAP_PERCENT / 100)
            saving = top["amount"] - cap
            if saving >= MIN_SAVING:
                advice.append(
                    {
                        "fact": f"{top['name']} : {top['share']} % des dépenses du mois ({fmt(top['amount'])}).",
                        "saving": saving,
                        "action": f"Plafonner « {top['name']} » à {fmt(cap)} ce mois-ci, soit {CAP_PERCENT} % des dépenses.",
                    }
                )

    # 4. Au rythme actuel, les dépenses dépassent les entrées.
    projected = predictive["projectedExpenses"]
    if not predictive["closed"] and snapshot.days_elapsed >= MIN_DAYS_FOR_ADVICE and snapshot.incomes > 0 and projected > snapshot.incomes:
        gap = projected - snapshot.incomes
        advice.append(
            {
                "fact": f"Au rythme actuel, les dépenses atteignent {fmt(projected)} pour {fmt(snapshot.incomes)} d’entrées.",
                "saving": gap,
                "action": f"Réduire les dépenses d’au moins {fmt(gap)} d’ici la fin du mois.",
            }
        )

    # 5. Épargne sous le repère.
    rate = descriptive["savingsRate"]
    late_enough = predictive["closed"] or snapshot.days_elapsed >= MIN_DAYS_FOR_SAVINGS
    if rate is not None and late_enough and rate < SAVINGS_TARGET_PERCENT and snapshot.incomes > 0:
        target = round(snapshot.incomes * SAVINGS_TARGET_PERCENT / 100)
        missing = target - descriptive["balance"]
        if missing >= MIN_SAVING:
            advice.append(
                {
                    "fact": f"Taux d’épargne de {rate} % ce mois-ci, contre un repère de {SAVINGS_TARGET_PERCENT} %.",
                    "saving": missing,
                    "action": f"Dépenser {fmt(missing)} de moins ce mois-ci pour atteindre le repère de {fmt(target)} d’épargne.",
                }
            )

    advice.sort(key=lambda item: -item["saving"])
    return advice[:MAX_ADVICE]


def summarize(snapshot: Snapshot, descriptive: dict[str, Any], predictive: dict[str, Any]) -> str:
    label = month_label(snapshot.month)
    sentences: list[str] = []
    if snapshot.incomes == 0 and snapshot.expenses == 0:
        sentences.append(f"Aucune entrée ni dépense enregistrée en {label}.")
    else:
        sentences.append(
            f"En {label}, les entrées atteignent {fmt(snapshot.incomes)} et les dépenses {fmt(snapshot.expenses)}, "
            f"soit un solde de {fmt(descriptive['balance'])}."
        )
    if descriptive["savingsRate"] is not None:
        sentences.append(f"Taux d’épargne : {descriptive['savingsRate']} %.")
    change = descriptive["expenseChange"]
    if change is not None and descriptive["previousMonth"]:
        previous_label = month_label(descriptive["previousMonth"])
        if change > 0:
            sentences.append(f"Dépenses en hausse de {change} % par rapport à {previous_label}.")
        elif change < 0:
            sentences.append(f"Dépenses en baisse de {abs(change)} % par rapport à {previous_label}.")
        else:
            sentences.append(f"Dépenses stables par rapport à {previous_label}.")
    if not predictive["closed"]:
        sentences.append(
            f"Au rythme actuel, les dépenses atteindraient {fmt(predictive['projectedExpenses'])} d’ici la fin du mois "
            f"(jour {predictive['daysElapsed']} sur {predictive['daysInMonth']})."
        )
    return " ".join(sentences)


def build_report(snapshot: Snapshot) -> dict[str, Any]:
    """Rapport complet, calculé sans IA. La narration IA peut ensuite remplacer le résumé."""
    descriptive = describe(snapshot)
    predictive = predict(snapshot)
    return {
        "month": snapshot.month,
        "monthLabel": month_label(snapshot.month),
        "summary": summarize(snapshot, descriptive, predictive),
        "highlights": [],
        "source": "calcul",
        "descriptive": descriptive,
        "predictive": predictive,
        "prescriptive": advise(snapshot, descriptive, predictive),
    }


def _percent_text(value: int | None) -> str | None:
    return None if value is None else f"{value} %"


def _signed_percent(value: int | None) -> str | None:
    if value is None:
        return None
    return f"{value:+d} %"


def narration_facts(report: dict[str, Any]) -> dict[str, Any]:
    """Faits mis en forme pour l'IA : seuls ces textes et nombres peuvent apparaître dans sa réponse."""
    d = report["descriptive"]
    p = report["predictive"]
    trend = p["trend"]
    return {
        "mois": report["monthLabel"],
        "entrees": fmt(d["incomes"]),
        "depenses": fmt(d["expenses"]),
        "solde": fmt(d["balance"]),
        "tauxEpargne": _percent_text(d["savingsRate"]),
        "moisPrecedent": month_label(d["previousMonth"]) if d["previousMonth"] else None,
        "variationDepenses": _signed_percent(d["expenseChange"]),
        "postes": [
            {"nom": c["name"], "montant": fmt(c["amount"]), "part": _percent_text(c["share"])} for c in d["topCategories"]
        ],
        "budgets": [
            {
                "nom": b["name"],
                "budget": fmt(b["budget"]),
                "depense": fmt(b["spent"]),
                "pourcentage": _percent_text(b["percent"]),
                "depassement": fmt(b["over"]),
            }
            for b in d["budgets"]
        ],
        "jour": f"{p['daysElapsed']} sur {p['daysInMonth']}",
        "depensesFinDeMois": fmt(p["projectedExpenses"]),
        "soldeFinDeMois": fmt(p["projectedBalance"]),
        "tendance": None
        if trend is None
        else {"mois": trend["months"], "prochainesDepenses": fmt(trend["nextExpenses"]), "sens": trend["direction"]},
        "fiabilite": p["reliability"],
        "conseils": [{"fait": a["fact"], "economie": fmt(a["saving"]), "action": a["action"]} for a in report["prescriptive"]],
    }


def collect_numbers(value: Any) -> set[int]:
    """Tous les nombres présents dans une structure de faits (entiers et nombres écrits dans les textes)."""
    if value is None or isinstance(value, bool):
        return set()
    if isinstance(value, int):
        return {abs(value)}
    if isinstance(value, str):
        return numbers_in(value)
    if isinstance(value, dict):
        return set().union(*(collect_numbers(item) for item in value.values()))
    if isinstance(value, (list, tuple)):
        return set().union(*(collect_numbers(item) for item in value))
    return set()
