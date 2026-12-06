"""Analyse du mois : calculs (descriptif, prédictif, prescriptif), garde numérique de la narration, endpoint. Aucun appel réseau réel."""

from __future__ import annotations

import json
from typing import Any

import httpx
import pytest

from app.ai.schemas import numbers_in, validate_narration
from app.analysis import (
    BudgetFigure,
    CategoryFigure,
    MonthFigure,
    Snapshot,
    build_report,
    collect_numbers,
    narration_facts,
    predict,
    previous_month,
    trend_of,
)
from tests.conftest import Harness, build, make_settings, new_token

DECEMBER = dict(month="2026-12", incomes=1_000_000, expenses=600_000, days_elapsed=20, days_in_month=31)


def snap(**overrides: Any) -> Snapshot:
    base = dict(DECEMBER, categories=(), budgets=(), history=())
    base.update(overrides)
    return Snapshot(**base)


def test_previous_month_wraps_the_year() -> None:
    assert previous_month("2026-01") == "2025-12"
    assert previous_month("2026-12") == "2026-11"


def test_descriptive_figures_are_computed() -> None:
    report = build_report(
        snap(
            expenses=600_000,
            categories=(
                CategoryFigure("Riz", 250_000, 200_000),
                CategoryFigure("Transport", 150_000, 150_000),
                CategoryFigure("Loisirs", 200_000, 0),
            ),
            history=(MonthFigure("2026-11", 900_000, 500_000),),
        )
    )
    descriptive = report["descriptive"]
    assert descriptive["balance"] == 400_000
    assert descriptive["savingsRate"] == 40
    assert descriptive["expenseChange"] == 20  # 600 000 contre 500 000 le mois précédent
    assert descriptive["previousMonth"] == "2026-11"
    assert [c["name"] for c in descriptive["topCategories"]] == ["Riz", "Loisirs", "Transport"]
    assert descriptive["topCategories"][0]["share"] == 42  # 250 000 sur 600 000


def test_projection_extrapolates_the_run_rate_of_the_month() -> None:
    projection = predict(snap(incomes=1_000_000, expenses=300_000, days_elapsed=10, days_in_month=30))
    assert projection["projectedExpenses"] == 900_000
    assert projection["projectedBalance"] == 100_000
    assert projection["closed"] is False
    assert projection["reliability"] == "moyenne"  # dix jours de données


def test_a_closed_month_is_not_projected() -> None:
    projection = predict(snap(expenses=600_000, days_elapsed=31, days_in_month=31))
    assert projection["projectedExpenses"] == 600_000
    assert projection["closed"] is True


def test_trend_needs_three_months_and_reads_the_direction() -> None:
    assert trend_of((MonthFigure("2026-10", 1, 100_000), MonthFigure("2026-11", 1, 120_000))) is None
    rising = (
        MonthFigure("2026-08", 1, 100_000),
        MonthFigure("2026-09", 1, 120_000),
        MonthFigure("2026-10", 1, 140_000),
        MonthFigure("2026-11", 1, 160_000),
    )
    assert trend_of(rising) == {"months": 4, "nextExpenses": 180_000, "direction": "hausse"}


def test_an_exceeded_budget_gives_advice_worth_the_overrun() -> None:
    report = build_report(snap(expenses=260_000, budgets=(BudgetFigure("Budget mensuel", 200_000, True),)))
    assert report["descriptive"]["budgets"][0]["over"] == 60_000
    assert report["prescriptive"][0]["saving"] == 60_000
    assert "Budget mensuel" in report["prescriptive"][0]["fact"]


def test_a_quiet_month_gets_no_advice() -> None:
    report = build_report(
        snap(
            expenses=300_000,
            categories=(
                CategoryFigure("Riz", 100_000, 100_000),
                CategoryFigure("Transport", 100_000, 100_000),
                CategoryFigure("Santé", 100_000, 100_000),
            ),
        )
    )
    assert report["prescriptive"] == []


def test_advice_is_capped_at_five_and_sorted_by_saving() -> None:
    categories = tuple(CategoryFigure(f"Poste {i}", 300_000 + i * 10_000, 100_000) for i in range(8))
    advice = build_report(snap(expenses=3_000_000, categories=categories))["prescriptive"]
    assert len(advice) == 5
    savings = [item["saving"] for item in advice]
    assert savings == sorted(savings, reverse=True)


def test_every_number_of_the_calculated_text_comes_from_the_facts() -> None:
    report = build_report(
        snap(
            expenses=600_000,
            categories=(CategoryFigure("Riz", 250_000, 200_000), CategoryFigure("Loisirs", 350_000, 0)),
            budgets=(BudgetFigure("Budget mensuel", 500_000, True),),
            history=(MonthFigure("2026-11", 900_000, 500_000),),
        )
    )
    allowed = collect_numbers(narration_facts(report)) | {0, 100}
    assert numbers_in(report["summary"]) <= allowed
    for item in report["prescriptive"]:
        assert numbers_in(item["fact"]) <= allowed


def test_narration_keeps_only_numbers_found_in_the_facts() -> None:
    allowed = frozenset({1_000_000, 600_000, 40, 0, 100})
    kept = validate_narration({"summary": "Les dépenses atteignent 600 000 GNF, soit 40 %.", "highlights": []}, allowed)
    assert kept["summary"].startswith("Les dépenses")
    with pytest.raises(ValueError):
        validate_narration({"summary": "Les dépenses atteignent 650 000 GNF.", "highlights": []}, allowed)
    with pytest.raises(ValueError):
        validate_narration({"summary": "Bravo ma chérie, 600 000 GNF.", "highlights": []}, allowed)
    with pytest.raises(ValueError):
        validate_narration({"summary": "Bon mois \U0001f600 : 600 000 GNF.", "highlights": []}, allowed)
    with pytest.raises(ValueError):
        validate_narration({"summary": "", "highlights": []}, allowed)
    with pytest.raises(ValueError):
        validate_narration({"summary": "Dépenses : 600 000 GNF.", "highlights": ["a", "b", "c", "d"]}, allowed)


BODY: dict[str, Any] = {
    "month": "2026-12",
    "incomes": 1_000_000,
    "expenses": 600_000,
    "daysElapsed": 20,
    "categories": [{"name": "Riz", "amount": 250_000, "previousAmount": 200_000}],
    "budgets": [{"name": "Budget mensuel", "amount": 500_000, "kind": "mensuel"}],
    "history": [{"month": "2026-11", "incomes": 900_000, "expenses": 500_000}],
}


def ai_harness(handler: Any) -> Harness:
    return build(make_settings(ai_keys={"openrouter": "cle-de-test"}), handler=handler)


def chat_reply(content: str) -> httpx.Response:
    return httpx.Response(200, json={"choices": [{"message": {"content": content}}], "usage": {"total_tokens": 10}})


def test_analysis_needs_a_session(harness: Harness) -> None:
    assert harness.client.post("/v1/analysis", json=BODY).status_code == 401


def test_bad_month_is_refused(registered: tuple[Harness, str]) -> None:
    h, token = registered
    response = h.client.post("/v1/analysis", json={**BODY, "month": "2026-13"}, headers=h.auth(token))
    assert response.status_code == 422


def test_analysis_is_computed_on_the_server_without_ai(registered: tuple[Harness, str]) -> None:
    h, token = registered
    body = h.client.post("/v1/analysis", json=BODY, headers=h.auth(token)).json()
    assert body["available"] is True
    assert body["analysis"]["source"] == "calcul"
    assert body["analysis"]["descriptive"]["balance"] == 400_000
    assert body["analysis"]["predictive"]["projectedExpenses"] == 930_000  # 600 000 sur 20 jours, décembre compte 31 jours


def test_analysis_uses_the_ai_wording_when_its_numbers_match() -> None:
    narration = {
        "summary": "Les entrées atteignent 1 000 000 GNF et les dépenses 600 000 GNF.",
        "highlights": ["Riz : 250 000 GNF ce mois-ci."],
    }
    h = ai_harness(lambda request: chat_reply(json.dumps(narration, ensure_ascii=False)))
    with h.client:
        token = new_token()
        assert h.client.post("/v1/device/register", headers=h.auth(token)).status_code == 200
        analysis = h.client.post("/v1/analysis", json=BODY, headers=h.auth(token)).json()["analysis"]
    assert analysis["source"] == "ia"
    assert analysis["summary"].startswith("Les entrées")
    assert analysis["highlights"] == ["Riz : 250 000 GNF ce mois-ci."]


def test_analysis_falls_back_when_the_ai_invents_a_figure() -> None:
    narration = {"summary": "Les dépenses atteignent 9 999 999 GNF.", "highlights": []}
    h = ai_harness(lambda request: chat_reply(json.dumps(narration, ensure_ascii=False)))
    with h.client:
        token = new_token()
        h.client.post("/v1/device/register", headers=h.auth(token))
        analysis = h.client.post("/v1/analysis", json=BODY, headers=h.auth(token)).json()["analysis"]
    assert analysis["source"] == "calcul"
    assert "9 999 999" not in analysis["summary"]


def test_analysis_survives_an_ai_outage() -> None:
    h = ai_harness(lambda request: httpx.Response(500, json={"error": "panne"}))
    with h.client:
        token = new_token()
        h.client.post("/v1/device/register", headers=h.auth(token))
        body = h.client.post("/v1/analysis", json=BODY, headers=h.auth(token)).json()
    assert body["available"] is True
    assert body["analysis"]["source"] == "calcul"
