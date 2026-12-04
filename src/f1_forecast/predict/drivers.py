"""Driver profiles for the app's Drivers page: each current driver's traits as the simulator
uses them (pace from the joint field model, the rest from the Bayesian trait models), with
their rank on the grid and how sure we are. No AI here; the scouting cards are written
from this.
"""

from __future__ import annotations

import numpy as np
import pandas as pd

from f1_forecast.sim.inputs import TRAIT_PRIORS

TRAITS = [
    "quali_pace",
    "race_pace",
    "starts",
    "tyre_wear",
    "consistency",
    "error_rate",
    "wet_skill",
]
Z_CLEAR = 1.645  # 90% sure (one-sided 95%)
Z_PROBABLE = 0.842  # 80% sure


def verdict(diff: float, se: float) -> str:
    """Compared with the grid average (lower is better for every trait), in five levels."""
    if not np.isfinite(diff) or not np.isfinite(se) or se <= 0:
        return "not clear"
    z = diff / se
    if z < -Z_CLEAR:
        return "clearly better"
    if z < -Z_PROBABLE:
        return "probably better"
    if z > Z_CLEAR:
        return "clearly worse"
    if z > Z_PROBABLE:
        return "probably worse"
    return "not clear"


# Ratings out of 100 for fans: the current grid's average is 75, and one standard deviation
# of the grid is RATING_PER_SD points (so the best on the grid lands around 90).
RATING_MEAN = 75
RATING_PER_SD = 8
RATING_MIN, RATING_MAX = 40, 99
RANGE_Z = 1.2816  # 80% range
TIERS = [(90, "Elite"), (80, "Strong"), (70, "Good"), (60, "Average"), (0, "Below average")]
OVERALL_WEIGHTS = {
    "race_pace": 0.35,
    "quali_pace": 0.25,
    "consistency": 0.10,
    "starts": 0.10,
    "tyre_wear": 0.10,
    "error_rate": 0.05,
    "wet_skill": 0.05,
}
MIN_LITTLE_DATA_FOR_FLAG = 3  # traits with little data before "rating can move"


def tier(rating: float) -> str:
    return next(name for floor, name in TIERS if rating >= floor)


def rating(diff: float, grid_sd: float) -> int | None:
    """``diff`` = value minus the grid mean (lower is better)."""
    if not np.isfinite(diff) or not np.isfinite(grid_sd) or grid_sd <= 0:
        return None
    return int(np.clip(round(RATING_MEAN - RATING_PER_SD * diff / grid_sd), RATING_MIN, RATING_MAX))


def evidence(trait: str, se: float) -> str:
    prior_sd = TRAIT_PRIORS[trait][1]
    if not np.isfinite(se):
        return "no data"
    ratio = se / prior_sd
    return "lots of data" if ratio < 0.5 else "some data" if ratio < 0.85 else "little data"


def driver_profiles(drivers: pd.DataFrame, names: pd.DataFrame, teams: pd.DataFrame) -> list[dict]:
    """``drivers``: EventInputs.drivers (one row per driver, trait value + ``_se`` columns)."""
    d = drivers.copy()
    n = len(d)
    out = []
    ranks = {
        t: d[t].rank(method="min").astype("Int64") for t in TRAITS if t in d and d[t].notna().any()
    }
    means = {t: float(d[t].mean()) for t in ranks}
    sds = {t: float(d[t].std()) for t in ranks}
    nm = names.set_index("driver_id")["full_name"]
    tm = teams.set_index("constructor_id")
    for i, r in d.iterrows():
        traits = []
        for t in ranks:
            v = float(r[t]) if pd.notna(r[t]) else float("nan")
            se = float(r.get(f"{t}_se", np.nan))
            score = rating(v - means[t], sds[t])
            half = (
                RATING_PER_SD * RANGE_Z * se / sds[t] if np.isfinite(se) and sds[t] > 0 else np.nan
            )
            traits.append(
                {
                    "trait": t,
                    "value": round(v, 4) if np.isfinite(v) else None,
                    "se": round(se, 4) if np.isfinite(se) else None,
                    "grid_rank": int(ranks[t][i]) if pd.notna(ranks[t][i]) else None,
                    "grid_size": n,
                    "verdict": verdict(v - means[t], se),
                    "data": evidence(t, se),
                    "rating": score,
                    "rating_low": (
                        None
                        if score is None or not np.isfinite(half)
                        else int(max(RATING_MIN, round(score - half)))
                    ),
                    "rating_high": (
                        None
                        if score is None or not np.isfinite(half)
                        else int(min(RATING_MAX, round(score + half)))
                    ),
                    "tier": None if score is None else tier(score),
                }
            )
        rated = [x for x in traits if x["rating"] is not None]
        w = sum(OVERALL_WEIGHTS.get(x["trait"], 0) for x in rated)
        overall = (
            int(round(sum(OVERALL_WEIGHTS.get(x["trait"], 0) * x["rating"] for x in rated) / w))
            if w
            else None
        )
        by_rating = sorted(rated, key=lambda x: (-x["rating"], x["grid_rank"] or 99))
        team = r["constructor_id"]
        out.append(
            {
                "driver_id": r["driver_id"],
                "full_name": nm.get(r["driver_id"], r["driver_id"]),
                "constructor_id": team,
                "team_name": tm["name"].get(team, team) if "name" in tm else team,
                "team_color": tm["color_hex"].get(team) if "color_hex" in tm else None,
                "traits": traits,
                "overall": overall,
                "overall_tier": None if overall is None else tier(overall),
                "strengths": [x["trait"] for x in by_rating[:2]],
                "weaknesses": [x["trait"] for x in by_rating[::-1][:2]],
                "rating_can_move": sum(x["data"] == "little data" for x in traits)
                >= MIN_LITTLE_DATA_FOR_FLAG,
            }
        )
    return sorted(out, key=lambda x: x["full_name"])
