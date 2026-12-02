"""Commentary for a simulated race replay: one short line per key moment
(``sim/replay.py``), written by a fast model and checked like every AI text. Without AI,
:func:`plain_lines` gives simple template lines instead.
"""

from __future__ import annotations

from typing import Any

from pydantic import BaseModel, Field

from f1_forecast.ai.llm import FAST_MODEL, Spend, write
from f1_forecast.sim.replay import plain_lines  # noqa: F401  (moved; kept for callers)


class Line(BaseModel):
    lap: int
    text: str = Field(description="One lively sentence, at most 25 words")


class Commentary(BaseModel):
    headline: str = Field(description="Race headline, at most 10 words")
    lines: list[Line] = Field(description="One line per moment, same order and laps")


COMMENTARY = """You are a race commentator for ONE SIMULATED race (not a real one). Write one \
short, lively line per moment, in the same order and with the same lap numbers. \
Use only the facts of each moment. "neutralised" means a safety car or virtual \
safety car; a lead change where the previous leader pitted is a pit-stop swap, \
not an overtake. Vary the wording; don't repeat "simulated" in the lines (the \
headline may say it once)."""


def commentary_facts(race_name: str, laps: int, events: list[dict]) -> dict[str, Any]:
    return {
        "race": f"{race_name} (simulated)",
        "laps": laps,
        "moments": [{"lap": e["lap"], "what": e["type"], **e["text_facts"]} for e in events],
    }


def commentate(client: Any, spend: Spend, facts: dict) -> Commentary | None:
    out = write(
        client,
        spend,
        what="replay:commentary",
        instructions=COMMENTARY,
        facts=facts,
        schema=Commentary,
        model=FAST_MODEL,
        max_tokens=3000,
    )
    if out is None:
        return None
    laps = {m["lap"] for m in facts["moments"]}
    if any(line.lap not in laps for line in out.lines):
        return None  # a line about a lap with no moment: not trustworthy
    return out
