"""Commentary for a simulated race replay: one short line per key moment
(``sim/replay.py``), written by a fast model and checked like every AI text. Without AI,
:func:`plain_lines` gives simple template lines instead.
"""

from __future__ import annotations

from typing import Any

from pydantic import BaseModel, Field

from f1_forecast.ai.llm import FAST_MODEL, Spend, write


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


def plain_lines(events: list[dict]) -> list[tuple[int, str]]:
    """Template commentary (no AI)."""
    out = []
    for e in events:
        f, lap = e["text_facts"], e["lap"]
        t = e["type"]
        if t == "start":
            out.append(
                (
                    lap,
                    f"Lights out! {f['pole_sitter']} starts from pole; "
                    f"{f['leader_after_lap_1']} leads after lap 1.",
                )
            )
        elif t == "weather":
            out.append((lap, "It's a wet race."))
        elif t == "neutralised":
            out.append(
                (lap, f"{f['kind'].capitalize()} from lap {f['from_lap']} to " f"{f['to_lap']}.")
            )
        elif t == "lead_change":
            why = " as the leader pits" if f["because_previous_leader_pitted"] else ""
            out.append(
                (lap, f"{f['new_leader']} takes the lead from " f"{f['previous_leader']}{why}.")
            )
        elif t == "retirement":
            out.append((lap, f"{f['driver']} is out: {f['cause']}."))
        elif t == "pit_stop":
            sc = " under the safety car" if f["under_safety_car"] else ""
            out.append((lap, f"{f['driver']} pits from P{f['running']}{sc}."))
        elif t == "finish":
            out.append(
                (
                    lap,
                    f"Chequered flag: {f['winner']} wins from P{f['winner_started']}! "
                    f"Podium: {', '.join(f['podium'])}.",
                )
            )
    return out
