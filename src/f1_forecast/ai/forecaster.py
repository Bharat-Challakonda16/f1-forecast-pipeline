"""AI shadow forecaster (ai_v1): a language model reads the same plain facts as the
statistical models and gives its own win and podium chances for the next race.

It never sees our models' chances, so it is an independent opinion. Its chances are stored
in ``gold.predictions`` as ``shadow:<stage>:<season>_<round>:<date>:ai_v1`` and scored
on the live record like the published forecast. It is not published and has no weight in
the ensemble: it can't be backtested (the model may remember past results from its
training), so it has to earn a place on races after its training data ends.

One call per stage per race: a stage is asked again only when its facts change (the hash
of the facts is stored with the rows). Needs ``ANTHROPIC_API_KEY``; without it, or on any
error, nothing is stored and the forecast goes on.
"""

from __future__ import annotations

import hashlib
import json
import logging
import math
from typing import Any

import numpy as np
import pandas as pd
from pydantic import BaseModel

from f1_forecast.ai.llm import Spend
from f1_forecast.ensemble.gbm import normalise

log = logging.getLogger(__name__)

AI_VERSION = "ai_v1"
MODEL = "claude-opus-5-5"
PRICE = (4.0, 20.0)  # USD per million tokens (input, output), Claude API docs 2026-11
RUN_BUDGET_USD = 0.50

STAGE_TEXT = {
    "pre_weekend": "before the race weekend (no practice or qualifying yet)",
    "post_practice": "after practice, before qualifying",
    "post_quali": "after qualifying (the starting grid is known)",
}

FACT_NOTES = {
    "last5": "finishing positions in the last 5 races, oldest first (DNF = did not finish, "
    "- = did not race)",
    "champ_points": "championship points before this race",
    "champ_rank": "championship position before this race",
    "team_champ_rank": "team's championship position",
    "form_finish": "average finishing position over the last 5 races (DNFs count as last)",
    "form_points": "average points per race over the last 5 races",
    "team_points": "the team's average points per car over the last 5 races",
    "circuit_finish": "average finishing position at this circuit on recent visits",
    "fp_best": "this weekend's best practice lap, % from the session median as a soft-tyre "
    "equivalent (lower = faster; fuel loads unknown)",
    "fp_long": "this weekend's long-run pace in practice, % vs other long runs (lower = faster)",
    "grid": "starting position (from qualifying; penalties may still change it)",
    "quali_gap": "qualifying gap to pole, %",
}

SYSTEM = """You are a Formula 1 race analyst. Estimate each driver's chance of winning and \
of finishing on the podium in the coming race, using ONLY the facts given.

- Do not use anything you may remember about this season, this race or its result: the \
facts are everything that is known at this moment.
- Think about what the facts imply: current car pace, driver form, the track, and how much \
practice and qualifying tell you at this stage.
- Give honest probabilities. Favourites lose often in F1; don't give anyone 0%.
- Win chances should add up to about 100% and podium chances to about 300%; they will be \
rescaled exactly."""


class DriverChance(BaseModel):
    driver_id: str
    win_pct: float
    podium_pct: float


class AiForecast(BaseModel):
    reasoning: str  # two or three sentences: what drives the forecast
    drivers: list[DriverChance]


def _val(v: Any) -> Any:
    if v is None or (isinstance(v, float) and (math.isnan(v) or math.isinf(v))):
        return None
    if isinstance(v, (np.floating, float)):
        return round(float(v), 2)
    if isinstance(v, np.integer):
        return int(v)
    return v


def build_facts(
    info: dict, stage: str, facts: pd.DataFrame, drivers: pd.DataFrame, names: dict
) -> dict:
    """The JSON the model reads: the race, the stage and one row per driver."""
    team_of = drivers.set_index("driver_id")["constructor_id"]
    cols = [c for c in FACT_NOTES if c in facts.columns and facts[c].notna().any()]
    if stage == "post_quali" and "grid" in cols:  # 99 = no grid position known
        facts = facts.assign(grid=facts["grid"].where(facts["grid"] < 99))
    rows = []
    for d, r in facts.iterrows():
        row = {"driver_id": d, "name": names.get(d, d), "team": names.get(team_of.get(d), "")}
        row.update({c: _val(r[c]) for c in cols})
        rows.append(row)
    return {
        "race": f"{info['season']} {info['event_name']} (round {info['round']})",
        "circuit": info.get("circuit_name") or info["circuit_id"],
        "stage": STAGE_TEXT[stage],
        "columns": {c: FACT_NOTES[c] for c in cols},
        "drivers": rows,
    }


def facts_hash(facts: dict) -> str:
    return hashlib.sha256(json.dumps(facts, sort_keys=True).encode()).hexdigest()[:16]


def ask(client: Any, spend: Spend, facts: dict) -> AiForecast | None:
    """One call: the model's chances for every driver, or None."""
    if spend.usd >= spend.limit_usd:
        log.warning("AI forecaster: run budget reached")
        return None
    resp = client.beta.messages.parse(
        model=MODEL,
        max_tokens=16000,
        system=SYSTEM,
        messages=[
            {
                "role": "user",
                "content": "<facts>\n"
                + json.dumps(facts, ensure_ascii=False, indent=1)
                + "\n</facts>\n\nGive win and podium chances (in %) for every driver listed.",
            }
        ],
        output_format=AiForecast,
        output_config={"effort": "medium"},
        betas=["server-side-fallback-2026-07-01"],
        fallbacks="default",
    )
    u = resp.usage
    spend.usd += (u.input_tokens * PRICE[0] + u.output_tokens * PRICE[1]) / 1e6
    if resp.stop_reason != "end_turn" or resp.parsed_output is None:
        log.warning("AI forecaster: stopped with %s", resp.stop_reason)
        return None
    return resp.parsed_output


def to_rows(out: AiForecast, driver_ids: list[str]) -> pd.DataFrame | None:
    """The model's answer as chances for exactly our drivers (win sums to 1, podium to 3);
    None if it left out more than two drivers."""
    got = {c.driver_id: c for c in out.drivers}
    missing = [d for d in driver_ids if d not in got]
    if len(missing) > 2:
        log.warning("AI forecaster: %d drivers missing", len(missing))
        return None
    win = np.array([max(got[d].win_pct, 0.0) if d in got else 0.0 for d in driver_ids])
    pod = np.array([max(got[d].podium_pct, 0.0) if d in got else 0.0 for d in driver_ids])
    return pd.DataFrame(
        {
            "driver_id": driver_ids,
            "p_win": normalise(np.maximum(win, 0.05), 1),
            "p_podium": normalise(np.maximum(pod, 0.15), 3),
        }
    )


def forecast(
    client: Any,
    info: dict,
    facts_by_stage: dict[str, pd.DataFrame],
    drivers: pd.DataFrame,
    names: dict,
    known_hashes: set[str],
) -> pd.DataFrame:
    """The AI's chances for each stage whose facts are new. Columns: stage, driver_id,
    constructor_id, p_win, p_podium, facts_hash, reasoning."""
    spend = Spend(limit_usd=RUN_BUDGET_USD)
    team_of = drivers.set_index("driver_id")["constructor_id"]
    ids = drivers["driver_id"].tolist()
    parts = []
    for stage, f in facts_by_stage.items():
        facts = build_facts(info, stage, f.reindex(ids), drivers, names)
        h = facts_hash(facts)
        if h in known_hashes:
            log.info("AI forecaster %s: facts unchanged, not asked again", stage)
            continue
        out = ask(client, spend, facts)
        rows = to_rows(out, ids) if out else None
        if rows is None:
            continue
        rows["stage"], rows["facts_hash"], rows["reasoning"] = stage, h, out.reasoning
        rows["constructor_id"] = rows["driver_id"].map(team_of)
        parts.append(rows)
        log.info("AI forecaster %s ($%.3f so far): %s", stage, spend.usd, out.reasoning)
    return pd.concat(parts, ignore_index=True) if parts else pd.DataFrame()
