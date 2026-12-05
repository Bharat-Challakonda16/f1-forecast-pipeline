"""Race history and per-race features for the ensemble models.

Everything a feature uses for race (season, round) comes from **earlier** races, plus what
this weekend has revealed at the given stage:

- ``pre_weekend``: form, standings, circuit history (nothing from this weekend)
- ``post_practice``: + this weekend's practice pace
- ``post_quali``: + the starting grid and the qualifying gap

Input frames come from silver/gold (``load`` in ``evaluate.py``); all functions here are pure.
"""

from __future__ import annotations

import numpy as np
import pandas as pd

STAGES = ("pre_weekend", "post_practice", "post_quali")
FORM_RACES = 5  # recent-form window
CIRCUIT_VISITS = 3  # circuit history window
DNF_POSITION = 21  # a retirement counts as this finishing position in form averages


def _num(df: pd.DataFrame, cols: list[str]) -> pd.DataFrame:
    df = df.copy()
    for c in cols:
        if c in df:
            df[c] = pd.to_numeric(df[c], errors="coerce")
    return df


def races(results: pd.DataFrame, events: pd.DataFrame) -> pd.DataFrame:
    """Grand prix results (no sprints), one row per driver, with the circuit and a key that
    orders races in time (``k`` = season * 100 + round)."""
    r = _num(results, ["season", "round", "grid", "position", "points", "laps_completed"])
    r = r[r["session_code"] == "R"].copy()
    r["is_classified"] = r["is_classified"].astype(str).str.lower() == "true"
    ev = _num(events, ["season", "round", "overtaking_difficulty", "passes_per_green_lap"])
    r = r.merge(
        ev[["season", "round", "circuit_id", "overtaking_difficulty"]],
        on=["season", "round"],
        how="left",
    )
    r["k"] = r["season"] * 100 + r["round"]
    # the finishing order as the backtest scores it (1 = winner)
    r["actual_rank"] = r.groupby("k")["position"].rank(method="first")
    r["finish_for_form"] = np.where(r["is_classified"], r["position"], DNF_POSITION)
    return r.sort_values(["k", "actual_rank"]).reset_index(drop=True)


def sprint_points(results: pd.DataFrame) -> pd.DataFrame:
    """Sprint points per driver and race (they count in the standings)."""
    s = _num(results, ["season", "round", "points"])
    s = s[s["session_code"] == "S"]
    s["k"] = s["season"] * 100 + s["round"]
    return s.groupby(["k", "driver_id", "constructor_id"], as_index=False)["points"].sum()


def standings_before(r: pd.DataFrame, sprints: pd.DataFrame, season: int, k: int) -> pd.Series:
    """Championship points per driver before race ``k`` (round 1: last season's final)."""
    first = r.loc[r["season"] == season, "k"].min()
    target = season if k > first else season - 1
    lo, hi = target * 100, (k if target == season else (target + 1) * 100)
    gp = r[(r["k"] >= lo) & (r["k"] < hi)].groupby("driver_id")["points"].sum()
    sp = sprints[(sprints["k"] >= lo) & (sprints["k"] < hi)].groupby("driver_id")["points"].sum()
    return gp.add(sp, fill_value=0)


def practice_summary(practice: pd.DataFrame) -> pd.DataFrame:
    """Per driver and weekend: mean best-lap gap and mean long-run gap over the practice
    sessions (percent from the session median; lower is faster)."""
    p = _num(practice, ["season", "round", "best_pct", "long_pct", "long_laps"])
    p["k"] = p["season"] * 100 + p["round"]
    return p.groupby(["k", "driver_id"], as_index=False).agg(
        fp_best=("best_pct", "mean"), fp_long=("long_pct", "mean")
    )


def quali_summary(quali: pd.DataFrame) -> pd.DataFrame:
    q = _num(quali, ["season", "round", "quali_position", "best_ms"])
    q["k"] = q["season"] * 100 + q["round"]
    q["quali_gap"] = 100 * (q["best_ms"] / q.groupby("k")["best_ms"].transform("min") - 1)
    return q[["k", "driver_id", "quali_position", "quali_gap"]]


def race_features(
    r: pd.DataFrame,
    sprints: pd.DataFrame,
    fp: pd.DataFrame,
    q: pd.DataFrame,
    k: int,
    stage: str,
    extra: pd.DataFrame | None = None,
) -> pd.DataFrame:
    """Features for every driver who started race ``k``, as known at ``stage``.

    ``extra``: more per-driver columns (e.g. Elo ratings before this race), indexed by driver."""
    this = r[r["k"] == k].copy()
    season = int(this["season"].iloc[0])
    circuit = this["circuit_id"].iloc[0]
    past = r[r["k"] < k]
    out = this[
        [
            "k",
            "season",
            "round",
            "driver_id",
            "constructor_id",
            "circuit_id",
            "overtaking_difficulty",
            "actual_rank",
            "position",
            "is_classified",
        ]
    ].copy()

    # recent form: driver and team, last FORM_RACES races
    last_keys = sorted(past["k"].unique())[-FORM_RACES:]
    recent = past[past["k"].isin(last_keys)]
    d_form = recent.groupby("driver_id").agg(
        form_finish=("finish_for_form", "mean"), form_points=("points", "mean")
    )
    t_form = recent.groupby("constructor_id").agg(
        team_points=("points", "mean"), team_finish=("finish_for_form", "mean")
    )
    out = out.join(d_form, on="driver_id").join(t_form, on="constructor_id")

    # championship standing before this race
    st = standings_before(r, sprints, season, k)
    out["champ_points"] = out["driver_id"].map(st).fillna(0.0)
    out["champ_rank"] = out["champ_points"].rank(ascending=False, method="min")
    team_pts = out.groupby("constructor_id")["champ_points"].transform("sum")
    out["team_champ_rank"] = team_pts.rank(ascending=False, method="dense")

    # this driver's last visits to the circuit
    at = past[past["circuit_id"] == circuit]
    at = at[at["k"].isin(sorted(at["k"].unique())[-CIRCUIT_VISITS:])]
    out = out.join(
        at.groupby("driver_id")["finish_for_form"].mean().rename("circuit_finish"), on="driver_id"
    )

    if stage in ("post_practice", "post_quali"):
        f = fp[fp["k"] == k].set_index("driver_id")
        out = out.join(f[["fp_best", "fp_long"]], on="driver_id")
        out["fp_best_rank"] = out["fp_best"].rank(method="min")
    if stage == "post_quali":
        g = this.set_index("driver_id")["grid"]
        out["grid"] = out["driver_id"].map(g).replace(0, 99).fillna(99)
        out["grid_rank"] = out["grid"].rank(method="first")
        qq = q[q["k"] == k].set_index("driver_id")
        out = out.join(qq[["quali_gap"]], on="driver_id")

    if extra is not None:
        out = out.join(extra, on="driver_id")
    # ranks within the race make eras comparable (points systems and field sizes change)
    for c in ("form_finish", "form_points", "team_points", "circuit_finish"):
        out[f"{c}_rank"] = out[c].rank(ascending=c.endswith("finish"), method="min")
    out["n_drivers"] = len(out)
    return out.reset_index(drop=True)
