"""Adaptateurs des fournisseurs d'IA. Un fournisseur = une fonction ici et une entrée dans config/ai_models.json.

Chaque appel renvoie (texte, nombre de tokens ou None). Aucun contenu n'est journalisé.
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any

import httpx


class ProviderError(Exception):
    def __init__(self, status: int | None, kind: str) -> None:
        super().__init__(kind)
        self.status = status
        self.kind = kind  # quota, http, reseau, format


@dataclass(frozen=True)
class ProviderCall:
    text: str
    tokens: int | None


def _check(response: httpx.Response) -> None:
    if response.status_code == 429:
        raise ProviderError(429, "quota")
    if response.status_code >= 400:
        raise ProviderError(response.status_code, "http")


async def _post(client: httpx.AsyncClient, url: str, *, headers: dict[str, str], body: dict[str, Any], timeout: float) -> httpx.Response:
    try:
        response = await client.post(url, headers=headers, json=body, timeout=timeout)
    except httpx.HTTPError as exc:
        raise ProviderError(None, "reseau") from exc
    _check(response)
    return response


def _json(response: httpx.Response) -> dict[str, Any]:
    try:
        data = response.json()
    except ValueError as exc:
        raise ProviderError(response.status_code, "format") from exc
    if not isinstance(data, dict):
        raise ProviderError(response.status_code, "format")
    return data


async def call_openai_compatible(
    client: httpx.AsyncClient,
    *,
    base_url: str,
    api_key: str,
    model: str,
    system: str,
    user: str,
    timeout: float,
) -> ProviderCall:
    """Groq, Mistral, OpenRouter, OpenAI et Hugging Face Inference exposent la même forme de requête."""
    response = await _post(
        client,
        f"{base_url.rstrip('/')}/chat/completions",
        headers={"Authorization": f"Bearer {api_key}", "Content-Type": "application/json"},
        body={
            "model": model,
            "messages": [{"role": "system", "content": system}, {"role": "user", "content": user}],
            "temperature": 0.2,
            "response_format": {"type": "json_object"},
        },
        timeout=timeout,
    )
    data = _json(response)
    try:
        text = str(data["choices"][0]["message"]["content"])
    except (KeyError, IndexError, TypeError) as exc:
        raise ProviderError(response.status_code, "format") from exc
    tokens = (data.get("usage") or {}).get("total_tokens")
    return ProviderCall(text=text, tokens=tokens if isinstance(tokens, int) else None)


async def call_gemini(
    client: httpx.AsyncClient, *, api_key: str, model: str, system: str, user: str, timeout: float
) -> ProviderCall:
    response = await _post(
        client,
        f"https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent",
        headers={"x-goog-api-key": api_key, "Content-Type": "application/json"},
        body={
            "systemInstruction": {"parts": [{"text": system}]},
            "contents": [{"role": "user", "parts": [{"text": user}]}],
            "generationConfig": {"responseMimeType": "application/json", "temperature": 0.2},
        },
        timeout=timeout,
    )
    data = _json(response)
    try:
        text = str(data["candidates"][0]["content"]["parts"][0]["text"])
    except (KeyError, IndexError, TypeError) as exc:
        raise ProviderError(response.status_code, "format") from exc
    tokens = (data.get("usageMetadata") or {}).get("totalTokenCount")
    return ProviderCall(text=text, tokens=tokens if isinstance(tokens, int) else None)


async def call_anthropic(
    client: httpx.AsyncClient, *, api_key: str, model: str, system: str, user: str, timeout: float
) -> ProviderCall:
    response = await _post(
        client,
        "https://api.anthropic.com/v1/messages",
        headers={"x-api-key": api_key, "anthropic-version": "2023-06-01", "Content-Type": "application/json"},
        body={
            "model": model,
            "max_tokens": 800,
            "system": system,
            "messages": [{"role": "user", "content": user}],
        },
        timeout=timeout,
    )
    data = _json(response)
    blocks = data.get("content")
    if not isinstance(blocks, list):
        raise ProviderError(response.status_code, "format")
    text = "".join(str(block.get("text", "")) for block in blocks if isinstance(block, dict) and block.get("type") == "text")
    usage = data.get("usage") or {}
    tokens = None
    if isinstance(usage.get("input_tokens"), int) and isinstance(usage.get("output_tokens"), int):
        tokens = usage["input_tokens"] + usage["output_tokens"]
    return ProviderCall(text=text, tokens=tokens)
