"""Thin wrapper around the Anthropic API: structured output, cost tracking, a spending cap
per run, and the number check (``grounding.py``) with one retry.

The key comes from the ``ANTHROPIC_API_KEY`` environment variable (a GitHub secret in the
workflow); it is never stored in the repo.
"""

from __future__ import annotations

import json
import logging
from dataclasses import dataclass, field
from typing import Any, TypeVar

from pydantic import BaseModel

from f1_forecast.ai.grounding import unsupported_numbers

log = logging.getLogger(__name__)

WRITER_MODEL = "claude-sonnet-5-5"  # the texts people read
FAST_MODEL = "claude-haiku-5-5"  # fact checks and interactive features
CHECK_MODEL = FAST_MODEL
# USD per million tokens (input, output), from the Claude API docs (checked 2026-11-29).
# Haiku 5.5: prompts up to 100K tokens; ours are far smaller.
PRICES = {WRITER_MODEL: (2.0, 10.0), FAST_MODEL: (0.10, 0.50)}
RUN_BUDGET_USD = 0.50  # one run never spends more than this; the account cap is $10/month

T = TypeVar("T", bound=BaseModel)


class BudgetExceededError(RuntimeError):
    pass


@dataclass
class Spend:
    limit_usd: float = RUN_BUDGET_USD
    usd: float = 0.0
    calls: list[dict] = field(default_factory=list)

    def add(self, model: str, usage: Any, what: str) -> float:
        p_in, p_out = PRICES.get(model, PRICES[WRITER_MODEL])
        cache_read = getattr(usage, "cache_read_input_tokens", 0) or 0
        cache_write = getattr(usage, "cache_creation_input_tokens", 0) or 0
        # conservative: cached tokens counted at the full input price (we don't cache)
        cost = (
            (usage.input_tokens + cache_write * 1.25 + cache_read) * p_in
            + usage.output_tokens * p_out
        ) / 1e6
        self.usd += cost
        self.calls.append(
            {
                "what": what,
                "model": model,
                "input_tokens": usage.input_tokens,
                "output_tokens": usage.output_tokens,
                "usd": round(cost, 5),
            }
        )
        return cost

    def check(self) -> None:
        if self.usd >= self.limit_usd:
            raise BudgetExceededError(f"run budget ${self.limit_usd:.2f} reached")


SYSTEM = """You write short texts for Grid Oracle, an unofficial fan site that forecasts \
Formula 1 races with a statistical model (10,000 simulations per race).

Rules:
- Use ONLY the facts given between <facts> tags. Never add results, history, news, quotes \
or numbers that are not in the facts. If the facts don't support a point, leave it out.
- Every number you write must appear in the facts exactly as given (percentages are \
already in %). Do not calculate new numbers (no differences, sums or averages).
- Plain, lively English for F1 fans; short sentences; no hype, no betting talk.
- Probabilities are chances, not certainties: say "wins in 27% of our simulations" or \
"a 27% chance", never "will win".
- Use the names exactly as given."""


class Claim(BaseModel):
    claim: str
    supported: bool
    why: str = ""  # for unsupported claims: what the facts say instead


class FactCheck(BaseModel):
    claims: list[Claim]  # every checkable claim in the text, with a verdict


CHECK_SYSTEM = """You are a strict fact-checker. You get FACTS (JSON) and a TEXT written from \
them. List the TEXT's checkable claims (numbers, who/what they belong to, \
comparisons such as "ahead of", "best", "up from", results, history, news) and \
mark each one supported or not by the FACTS. Unsupported: a number attached to \
the wrong driver, team or stage; a comparison the facts contradict; anything not \
in the facts. Opinions, generic phrases and statements that the facts don't \
contain something are fine and need not be listed."""


def all_strings(x: Any) -> list[str]:
    """Every value of a parsed output as text (nested lists / objects included)."""
    if isinstance(x, dict):
        return [s for v in x.values() for s in all_strings(v)]
    if isinstance(x, list):
        return [s for v in x for s in all_strings(v)]
    return [] if x is None else [str(x)]


def fact_check(client: Any, spend: Spend, what: str, text: str, facts_json: str) -> list[str]:
    """Second, independent check with a cheap model: wrong attributions and unsupported
    claims that the number check can't see."""
    spend.check()
    resp = client.messages.parse(
        model=CHECK_MODEL,
        max_tokens=2000,
        system=CHECK_SYSTEM,
        messages=[
            {
                "role": "user",
                "content": f"<facts>\n{facts_json}\n</facts>\n\n<text>\n{text}\n</text>",
            }
        ],
        output_format=FactCheck,
        output_config={"effort": "medium"},
    )
    spend.add(CHECK_MODEL, resp.usage, f"check:{what}")
    if resp.parsed_output is None:
        return ["fact check did not complete"]
    return [
        f"{c.claim} ({c.why})" if c.why else c.claim
        for c in resp.parsed_output.claims
        if not c.supported
    ]


def write(
    client: Any,
    spend: Spend,
    *,
    what: str,
    instructions: str,
    facts: dict,
    schema: type[T],
    model: str = WRITER_MODEL,
    max_tokens: int = 4000,
    check: bool = True,
) -> T | None:
    """One structured text, checked twice: every number must be in the facts
    (``grounding.py``), then a separate model checks every claim against the facts. One
    retry with the problems named; still wrong -> None (the site shows no text rather
    than a wrong one)."""
    facts_json = json.dumps(facts, ensure_ascii=False, indent=1)
    prompt = f"{instructions}\n\n<facts>\n{facts_json}\n</facts>"
    messages: list[dict] = [{"role": "user", "content": prompt}]
    for attempt in range(2):
        spend.check()
        resp = client.messages.parse(
            model=model,
            max_tokens=max_tokens,
            system=SYSTEM,
            messages=messages,
            output_format=schema,
            output_config={"effort": "low"},
        )
        spend.add(model, resp.usage, what)
        out = resp.parsed_output
        if resp.stop_reason != "end_turn" or out is None:
            log.warning("%s: stopped with %s", what, resp.stop_reason)
            return None
        text = "\n".join(all_strings(out.model_dump()))
        bad = unsupported_numbers(text, facts)
        if bad:
            feedback = (
                f"These numbers are not in the facts: {', '.join(bad)}. Rewrite the text "
                "without them (use only numbers that appear in the facts)."
            )
        else:
            problems = fact_check(client, spend, what, text, facts_json) if check else []
            if not problems:
                return out
            listed = "\n- ".join(problems)
            feedback = (
                f"A fact-check found claims the facts don't support:\n- {listed}\n"
                "Rewrite the text so every claim is supported by the facts."
            )
        log.info("%s: attempt %d rejected: %s", what, attempt + 1, feedback)
        messages = [
            *messages,
            {"role": "assistant", "content": out.model_dump_json()},
            {"role": "user", "content": feedback},
        ]
    log.warning("%s: dropped after two attempts", what)
    return None
