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
    nm = names.set_index("driver_id")["full_name"]
    tm = teams.set_index("constructor_id")
    for i, r in d.iterrows():
        traits = []
        for t in ranks:
            v = float(r[t]) if pd.notna(r[t]) else float("nan")
            se = float(r.get(f"{t}_se", np.nan))
            traits.append(
                {
                    "trait": t,
                    "value": round(v, 4) if np.isfinite(v) else None,
                    "se": round(se, 4) if np.isfinite(se) else None,
                    "grid_rank": int(ranks[t][i]) if pd.notna(ranks[t][i]) else None,
                    "grid_size": n,
                    "verdict": verdict(v - means[t], se),
                    "data": evidence(t, se),
                }
            )
        team = r["constructor_id"]
        out.append(
            {
                "driver_id": r["driver_id"],
                "full_name": nm.get(r["driver_id"], r["driver_id"]),
                "constructor_id": team,
                "team_name": tm["name"].get(team, team) if "name" in tm else team,
                "team_color": tm["color_hex"].get(team) if "color_hex" in tm else None,
                "traits": traits,
            }
        )
    return sorted(out, key=lambda x: x["full_name"])
