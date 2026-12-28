"""Routeur d'IA : ordre des modèles, quota, disjoncteur, cache, validation des sorties. Aucun appel réseau réel."""

from __future__ import annotations

import asyncio
import json

import httpx
import pytest

from app.ai.router import AIRouter, ModelSpec
from app.ai.schemas import validate_assist, validate_name, validate_recommendations
from tests.conftest import build, make_settings


class FakeClock:
    def __init__(self) -> None:
        self.now = 1000.0

    def __call__(self) -> float:
        return self.now

    def advance(self, seconds: float) -> None:
        self.now += seconds


def spec(id_: str, host: str, priority: int, *, free: bool = True, provider: str = "groq") -> ModelSpec:
    return ModelSpec(
        id=id_,
        provider=provider,
        model=f"{id_}-model",
        base_url=f"https://{host}/v1",
        capabilities=("text", "json", "french"),
        free=free,
        priority=priority,
        enabled=True,
    )


def openai_reply(content: str) -> httpx.Response:
    return httpx.Response(200, json={"choices": [{"message": {"content": content}}], "usage": {"total_tokens": 42}})


def router_with(handler, models, keys, clock: FakeClock, **kwargs) -> tuple[AIRouter, list[str]]:  # noqa: ANN001
    hosts: list[str] = []

    def wrapped(request: httpx.Request) -> httpx.Response:
        hosts.append(request.url.host)
        return handler(request)

    client = httpx.AsyncClient(transport=httpx.MockTransport(wrapped))
    return AIRouter(models, keys, client, clock=clock, **kwargs), hosts


ASSIST_OK = json.dumps({"kind": "expense", "amount": 25000, "motif": "riz"})


def run(coro):  # noqa: ANN001
    return asyncio.run(coro)


def test_without_key_nothing_is_available() -> None:
    clock = FakeClock()
    router, _ = router_with(lambda r: openai_reply(ASSIST_OK), [spec("a", "a.test", 10)], {}, clock)
    assert router.is_available() is False
    assert run(router.ask_json(task="t", system="s", user="u", validator=validate_assist)) is None


def test_paid_models_are_skipped_when_free_only() -> None:
    clock = FakeClock()
    models = [spec("payant", "p.test", 1, free=False), spec("gratuit", "g.test", 50)]
    router, hosts = router_with(lambda r: openai_reply(ASSIST_OK), models, {"groq": "cle"}, clock)
    run(router.ask_json(task="t", system="s", user="u", validator=validate_assist))
    assert hosts == ["g.test"]


def test_lower_priority_number_is_tried_first() -> None:
    clock = FakeClock()
    models = [spec("secondaire", "b.test", 20), spec("principal", "a.test", 10)]
    router, hosts = router_with(lambda r: openai_reply(ASSIST_OK), models, {"groq": "cle"}, clock)
    run(router.ask_json(task="t", system="s", user="u", validator=validate_assist))
    assert hosts == ["a.test"]


def test_invalid_json_falls_back_to_next_model() -> None:
    clock = FakeClock()

    def handler(request: httpx.Request) -> httpx.Response:
        return openai_reply("ceci n'est pas du JSON") if request.url.host == "a.test" else openai_reply(ASSIST_OK)

    models = [spec("a", "a.test", 10), spec("b", "b.test", 20)]
    router, hosts = router_with(handler, models, {"groq": "cle"}, clock)
    value = run(router.ask_json(task="t", system="s", user="u", validator=validate_assist))
    assert value == {"kind": "expense", "amount": 25000, "motif": "riz"}
    assert hosts == ["a.test", "b.test"]


def test_quota_error_cools_model_down_for_one_hour() -> None:
    clock = FakeClock()

    def handler(request: httpx.Request) -> httpx.Response:
        if request.url.host == "a.test":
            return httpx.Response(429, json={"error": "quota"})
        return openai_reply(ASSIST_OK)

    models = [spec("a", "a.test", 10), spec("b", "b.test", 20)]
    router, hosts = router_with(handler, models, {"groq": "cle"}, clock)
    run(router.ask_json(task="t1", system="s", user="premiere", validator=validate_assist))
    assert [m.id for m in router.usable()] == ["b"]
    clock.advance(3599)
    assert [m.id for m in router.usable()] == ["b"]
    clock.advance(2)
    assert [m.id for m in router.usable()] == ["a", "b"]


def test_three_failures_open_breaker_for_ten_minutes() -> None:
    clock = FakeClock()

    def handler(request: httpx.Request) -> httpx.Response:
        if request.url.host == "a.test":
            return httpx.Response(500)
        return openai_reply(ASSIST_OK)

    models = [spec("a", "a.test", 10), spec("b", "b.test", 20)]
    router, _ = router_with(handler, models, {"groq": "cle"}, clock)
    for index in range(3):
        run(router.ask_json(task=f"t{index}", system="s", user=f"phrase {index}", validator=validate_assist))
    assert [m.id for m in router.usable()] == ["b"]
    clock.advance(601)
    assert [m.id for m in router.usable()] == ["a", "b"]


def test_health_check_puts_a_model_back_in_service() -> None:
    clock = FakeClock()
    failing = {"on": True}

    def handler(request: httpx.Request) -> httpx.Response:
        if failing["on"]:
            return httpx.Response(500)
        return openai_reply('{"ok": true}')

    router, _ = router_with(handler, [spec("a", "a.test", 10)], {"groq": "cle"}, clock)
    for index in range(3):
        run(router.ask_json(task=f"t{index}", system="s", user=f"x{index}", validator=validate_assist))
    assert router.usable() == []
    failing["on"] = False
    report = run(router.health_check())
    assert report == {"a": "ok"}
    assert [m.id for m in router.usable()] == ["a"]


def test_health_check_spares_working_models_and_exhausted_quotas() -> None:
    clock = FakeClock()
    replies = {"a.test": openai_reply(ASSIST_OK), "b.test": httpx.Response(429)}
    router, hosts = router_with(lambda r: replies[r.url.host], [spec("b", "b.test", 5), spec("a", "a.test", 10)], {"groq": "cle"}, clock)
    run(router.ask_json(task="assist", system="s", user="riz 25000", validator=validate_assist))
    before = len(hosts)
    assert run(router.health_check()) == {}
    assert len(hosts) == before


def test_identical_request_is_served_from_cache_for_24_hours() -> None:
    clock = FakeClock()
    router, hosts = router_with(lambda r: openai_reply(ASSIST_OK), [spec("a", "a.test", 10)], {"groq": "cle"}, clock)
    run(router.ask_json(task="assist", system="s", user="Riz  25000", validator=validate_assist))
    run(router.ask_json(task="assist", system="s", user="riz 25000", validator=validate_assist))
    assert len(hosts) == 1
    clock.advance(24 * 3600 + 1)
    run(router.ask_json(task="assist", system="s", user="riz 25000", validator=validate_assist))
    assert len(hosts) == 2


def test_all_models_failing_returns_none_for_fallback() -> None:
    clock = FakeClock()
    router, _ = router_with(lambda r: httpx.Response(503), [spec("a", "a.test", 10)], {"groq": "cle"}, clock)
    assert run(router.ask_json(task="t", system="s", user="u", validator=validate_assist)) is None


def test_anthropic_format_is_read() -> None:
    clock = FakeClock()

    def handler(request: httpx.Request) -> httpx.Response:
        body = {"content": [{"type": "text", "text": ASSIST_OK}], "usage": {"input_tokens": 10, "output_tokens": 5}}
        return httpx.Response(200, json=body)

    models = [spec("claude", "api.anthropic.com", 10, provider="anthropic")]
    router, _ = router_with(handler, models, {"anthropic": "cle"}, clock)
    value = run(router.ask_json(task="t", system="s", user="u", validator=validate_assist))
    assert value["kind"] == "expense"


def test_assist_validator_rules() -> None:
    assert validate_assist({"kind": "expense", "amount": 25000, "motif": "riz"}) == {"kind": "expense", "amount": 25000, "motif": "riz"}
    with pytest.raises(ValueError):
        validate_assist({"kind": "expense", "amount": 0, "motif": "riz"})
    with pytest.raises(ValueError):
        validate_assist({"kind": "expense", "amount": 25000, "motif": "riz \U0001f35a"})
    with pytest.raises(ValueError):
        validate_assist({"kind": "expense", "amount": "25000", "motif": "riz"})
    with pytest.raises(ValueError):
        validate_assist({"kind": "inconnu"})
    assert validate_assist({"kind": "unknown"}) == {"kind": "unknown"}


def test_recommendations_need_a_number_and_an_action() -> None:
    kept = validate_recommendations(
        {
            "recommendations": [
                {"fact": "Plaisir : 150 000 GNF ce mois-ci.", "saving": 30000, "action": "Limiter à 100 000 GNF."},
                {"fact": "Sans chiffre.", "saving": 10000, "action": "Faire quelque chose."},
                {"fact": "Avec emoji 150 000 GNF \U0001f4b8", "saving": 5000, "action": "Agir."},
                {"fact": "Sans action 90 000 GNF", "saving": 5000, "action": ""},
            ]
        }
    )
    assert [item["fact"] for item in kept] == ["Plaisir : 150 000 GNF ce mois-ci."]
    with pytest.raises(ValueError):
        validate_recommendations({"recommendations": [{"fact": "rien", "saving": 0, "action": "rien"}]})


def test_endpoints_answer_unavailable_without_keys() -> None:
    h = build(make_settings())
    with h.client:
        token = "t" * 43
        h.register(token)
        response = h.client.post(
            "/v1/ai/assist",
            json={"text": "25000 riz", "today": "2026-12-02"},
            headers=h.auth(token),
        )
        assert response.json() == {"available": False}
        health = h.client.get("/v1/health").json()
        assert health["features"]["ai"] is False


def test_name_validator_keeps_only_name_like_text() -> None:
    assert validate_name({"name": "Klydekushy"}) == "Klydekushy"
    assert validate_name({"name": "Marie-Claire"}) == "Marie-Claire"
    assert validate_name({"name": ""}) == ""
    for bad in ({"name": "k2"}, {"name": "A"}, {"name": "Bébé 💛"}, {"name": "x" * 30}, {}):
        with pytest.raises(ValueError):
            validate_name(bad)


def test_name_endpoint_answers_unavailable_without_keys() -> None:
    h = build(make_settings())
    with h.client:
        token = "t" * 43
        h.register(token)
        response = h.client.post("/v1/ai/name", json={"localPart": "klydekushy"}, headers=h.auth(token))
        assert response.json() == {"available": False}
        bad = h.client.post("/v1/ai/name", json={"localPart": "a@b"}, headers=h.auth(token))
        assert bad.status_code == 422
