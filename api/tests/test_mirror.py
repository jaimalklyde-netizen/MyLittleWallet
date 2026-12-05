"""Copie de secours Google Sheets : onglets, regroupement, refus et reprise."""

from __future__ import annotations

import asyncio
import json
from typing import Any

import httpx

from app.config import load_settings
from app.mirror import SheetsMirror, tabs_from_pull

URL = "https://script.example.test/macros/s/ID/exec"


def snapshot(user_id: str) -> dict[str, list[dict[str, Any]]]:
    return {"Mouvements": [{"id": f"t-{user_id}", "amount": 25000}]}


def test_onglets_regroupent_mashia_records_et_reglages() -> None:
    tabs = tabs_from_pull(
        {
            "transactions": [{"id": "t1"}],
            "budgets": [],
            "mashia": [{"kind": "charge", "row": {"id": "c1", "amount": 5}}],
            "records": [{"store": "lexicon", "id": "riz", "updatedAt": "2026-12-01", "deletedAt": None, "payload": {"categoryId": "cat-nourriture"}}],
            "profile": {"updatedAt": "2026-12-02", "payload": {"firstName": "Awa", "categories": [{"id": "cat-1", "name": "Transport"}]}},
        }
    )
    assert tabs["Mouvements"] == [{"id": "t1"}]
    assert tabs["Mashia"] == [{"kind": "charge", "id": "c1", "amount": 5}]
    assert tabs["Enregistrements"][0]["store"] == "lexicon" and tabs["Enregistrements"][0]["categoryId"] == "cat-nourriture"
    assert {"champ": "firstName", "valeur": "Awa"} in tabs["Réglages"]
    assert tabs["Catégories"] == [{"id": "cat-1", "name": "Transport"}]
    assert all(key != "categories" for item in tabs["Réglages"] for key in [item["champ"]])


def test_sans_reglages_l_onglet_reste_vide() -> None:
    assert tabs_from_pull({"profile": None})["Réglages"] == []


def test_desactivee_sans_adresse_ni_jeton() -> None:
    async def scenario() -> int:
        client = httpx.AsyncClient(transport=httpx.MockTransport(lambda request: httpx.Response(200, text="ok")))
        mirror = SheetsMirror("", "", client, snapshot, delay=0)
        mirror.schedule("u1", f"u1@example.test")
        await asyncio.sleep(0.05)
        await client.aclose()
        return len(mirror._tasks)

    assert asyncio.run(scenario()) == 0


def test_regroupe_les_modifications_et_envoie_le_jeton() -> None:
    sent: list[dict[str, Any]] = []

    def handler(request: httpx.Request) -> httpx.Response:
        sent.append(json.loads(request.content))
        return httpx.Response(200, text="ok")

    async def scenario() -> None:
        client = httpx.AsyncClient(transport=httpx.MockTransport(handler))
        mirror = SheetsMirror(URL, "jeton-secret", client, snapshot, delay=0.01, retry_delay=0)
        mirror.schedule("u1", f"u1@example.test")
        mirror.schedule("u1", f"u1@example.test")
        mirror.schedule("u1", f"u1@example.test")
        mirror.schedule("u2", f"u2@example.test")
        await asyncio.sleep(0.2)
        await client.aclose()

    asyncio.run(scenario())
    assert len(sent) == 2  # une copie par compte, malgré trois demandes pour u1
    assert {body["tabs"]["Mouvements"][0]["id"] for body in sent} == {"t-u1", "t-u2"}
    assert {body["compte"] for body in sent} == {"u1@example.test", "u2@example.test"}
    assert all(body["token"] == "jeton-secret" and "exportedAt" in body for body in sent)


def test_refus_du_script_sans_nouvelle_tentative() -> None:
    calls: list[int] = []

    def handler(request: httpx.Request) -> httpx.Response:
        calls.append(1)
        return httpx.Response(200, text="refusé")

    async def scenario() -> bool:
        client = httpx.AsyncClient(transport=httpx.MockTransport(handler))
        mirror = SheetsMirror(URL, "faux", client, snapshot, retry_delay=0)
        result = await mirror.push("u1", "awa@example.test")
        await client.aclose()
        return result

    assert asyncio.run(scenario()) is False
    assert len(calls) == 1


def test_erreur_serveur_reessaie_puis_abandonne_sans_exception() -> None:
    calls: list[int] = []

    def handler(request: httpx.Request) -> httpx.Response:
        calls.append(1)
        return httpx.Response(503, text="indisponible")

    async def scenario() -> bool:
        client = httpx.AsyncClient(transport=httpx.MockTransport(handler))
        mirror = SheetsMirror(URL, "jeton", client, snapshot, retry_delay=0)
        result = await mirror.push("u1", "awa@example.test")
        await client.aclose()
        return result

    assert asyncio.run(scenario()) is False
    assert len(calls) == 3


def test_configuration_lue_depuis_l_environnement() -> None:
    settings = load_settings({"GSHEET_MIRROR_URL": URL, "GSHEET_MIRROR_TOKEN": "jeton"})
    assert settings.sheets_mirror_enabled
    assert not load_settings({}).sheets_mirror_enabled
    assert "jeton" not in repr(settings)
