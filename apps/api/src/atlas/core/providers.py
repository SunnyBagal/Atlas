"""Only validated public JSON goes beyond the provider boundary."""

import json
import os
import re

import httpx

from atlas.core.db import encode
from atlas.core.models import Usage
from atlas.core.settings import PROVIDERS, configured


def clean(text):
    # Never emit partial content. Reject unterminated private sections.
    value = re.sub(r"(?is)<think(?:ing)?(?:\s[^>]*)?>.*?</think(?:ing)?\s*>", "", text)
    if re.search(r"(?i)</?think", value):
        raise ValueError("Incomplete response")
    return value.strip()


def parse_reply(text):
    data = json.loads(clean(text))
    if not isinstance(data, dict) or re.search(r"(?i)</?think", encode(data)):
        raise ValueError("Invalid reply")
    return data


async def complete(profile, messages, max_tokens):
    provider = profile["provider"]
    _, url, _ = PROVIDERS[provider]
    if not configured(provider):
        raise ValueError("Provider not configured")
    if provider == "mock":
        return encode(
            {
                "summary": "No model is connected. Open Settings to connect a model. This is a synthetic mock response."
                if profile.get("unconfigured")
                else "Mock response · Synthetic demonstration. No model was called.",
                "uncertainties": ["No live assessment."],
            }
        ), Usage(calls=1, cost_usd=0)
    headers = {}
    payload: dict = {"model": profile["model"], "messages": messages, "stream": False}
    if provider == "ollama":
        url += "/api/chat"
        # Ollama's own default is 4096 tokens. It drops the start of a longer text, and there the rules are.
        options = {"num_predict": max_tokens, "num_ctx": 8192}
        if profile.get("temperature") is not None:
            options["temperature"] = profile["temperature"]
        payload.update(format="json", options=options)
    elif provider == "openai_compatible":
        url += "/chat/completions"
        headers["Authorization"] = "Bearer " + os.environ["OPENAI_API_KEY"]
        payload.update(
            max_completion_tokens=max_tokens, response_format={"type": "json_object"}
        )
        if profile.get("temperature") is not None:
            payload["temperature"] = profile["temperature"]
    else:
        url += "/messages"
        headers = {
            "x-api-key": os.environ["ANTHROPIC_API_KEY"],
            "anthropic-version": "2023-06-01",
        }
        payload.update(
            system=messages[0]["content"], messages=messages[1:], max_tokens=max_tokens
        )
    try:
        async with (
            httpx.AsyncClient(timeout=100, trust_env=False) as client,
            client.stream("POST", url, json=payload, headers=headers) as response,
        ):
            response.raise_for_status()
            content = bytearray()
            async for chunk in response.aiter_bytes():
                content.extend(chunk)
                if len(content) > 2_000_000:
                    raise ValueError("Provider response too large")
        data = json.loads(content)
    except httpx.TimeoutException:
        raise TimeoutError from None
    except httpx.ConnectError:
        raise ConnectionError from None
    if provider == "ollama":
        return data["message"]["content"], Usage(
            calls=1,
            input_tokens=data["prompt_eval_count"],
            output_tokens=data["eval_count"],
            cost_usd=0,
        )
    u = data["usage"]
    if provider == "openai_compatible":
        return data["choices"][0]["message"]["content"], Usage(
            calls=1,
            input_tokens=u["prompt_tokens"],
            output_tokens=u["completion_tokens"],
        )
    return "".join(b["text"] for b in data["content"] if b["type"] == "text"), Usage(
        calls=1, input_tokens=u["input_tokens"], output_tokens=u["output_tokens"]
    )
