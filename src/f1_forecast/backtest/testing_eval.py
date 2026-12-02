"""Does pre-season testing predict a season's first car better than last season? (Phase 7)

For every season and each kind (quali / race pace), per team, relative to the field:

    target = the field model's car at the season's first race (latest fit)
    prior  = the forecast's start without testing: last season's final car, gap shrunk by
             the winter carry-over (``field_inputs.WINTER_CARRY``); new teams NEW_TEAM_GAP
    test   = gold.testing_pace.test_gap_pct (2020+)

Two ways to combine them, each season predicted only from the *other* seasons:

- ``blend``: ``target ~ a * prior + b * test`` fitted by least squares (one pair of
  weights for every season).
- ``precision``: trust each source by its measured accuracy. The prior's error depends on
  the winter (normal, or a big rule change: measured on the other seasons of the same
  kind since 2011); testing's error is the same kind of noise every year (fuel, engine
  modes, programmes), measured on the other testing seasons. Weight on testing
  ``w = sd_prior^2 / (sd_prior^2 + sd_test^2)``.

Run ``python -m f1_forecast.backtest.testing_eval``.
"""

from __future__ import annotations

import argparse
import json

import numpy as np
import pandas as pd

from f1_forecast.sim.field_inputs import (
    NEW_TEAM_GAP,
    NEW_TEAM_SD,
    REGULATION_RESETS,
    TEAM_LINEAGE,
    WINTER_CARRY,
)


def priors(cars: pd.DataFrame) -> pd.DataFrame:
    """kind, season, constructor_id, target, prior, new_team, reset for every season.

    ``cars``: kind, constructor_id, season, round, value (first and last rounds suffice).
    """
    rows = []
    for kind, car in cars.groupby("kind"):
        for season in sorted(set(car["season"])):
            now = car[car["season"] == season]
            prev = (
                car[car["season"] == season - 1]
                .sort_values("round")
                .groupby("constructor_id")["value"]
                .last()
            )
            if prev.empty:
                continue
            first = now[now["round"] == now["round"].min()].set_index("constructor_id")["value"]
            field, reset = prev.mean(), int(season in REGULATION_RESETS)
            carry = WINTER_CARRY[kind][reset]
            for t, v in first.items():
                p = prev.get(t, prev.get(TEAM_LINEAGE.get(t, ""), np.nan))
                prior = field + carry * (p - field) if p == p else field + NEW_TEAM_GAP
                rows.append((kind, season, t, float(v), float(prior), bool(p != p), reset))
    d = pd.DataFrame(
        rows, columns=["kind", "season", "constructor_id", "target", "prior", "new_team", "reset"]
    )
    for c in ("target", "prior"):
        d[c] -= d.groupby(["kind", "season"])[c].transform("mean")
    return d


def with_testing(d: pd.DataFrame, testing: pd.DataFrame) -> pd.DataFrame:
    """Seasons with testing only, ``test`` added; all three re-centred on the same teams."""
    t = testing[["season", "constructor_id", "test_gap_pct"]].rename(
        columns={"test_gap_pct": "test"}
    )
    d = d.merge(t, on=["season", "constructor_id"])
    for c in ("target", "prior", "test"):
        d[c] -= d.groupby(["kind", "season"])[c].transform("mean")
    return d


def rms(x: pd.Series) -> float:
    return float(np.sqrt(np.mean(np.square(x)))) if len(x) else float("nan")


def prior_sd(all_priors: pd.DataFrame, kind: str, reset: int, skip: int) -> float:
    """RMS error of the prior for one kind of winter, without season ``skip``; new teams
    have their own measured uncertainty and are left out."""
    g = all_priors[
        (all_priors["kind"] == kind)
        & (all_priors["reset"] == reset)
        & (all_priors["season"] != skip)
        & ~all_priors["new_team"]
        & (all_priors["season"] >= 2011)
    ]
    return rms(g["target"] - g["prior"])


def test_sd(d: pd.DataFrame, kind: str, skip: int) -> float:
    g = d[(d["kind"] == kind) & (d["season"] != skip)]
    return rms(g["target"] - g["test"])


def combine(prior, test, sd_p, sd_t):
    """Precision-weighted estimate and its standard deviation."""
    w = sd_p**2 / (sd_p**2 + sd_t**2)
    return prior + w * (test - prior), np.sqrt(1 / (1 / sd_p**2 + 1 / sd_t**2)), w


def fit(d: pd.DataFrame) -> tuple[float, float]:
    """(a, b) of target ~ a * prior + b * test, least squares."""
    x = d[["prior", "test"]].to_numpy()
    a, b = np.linalg.lstsq(x, d["target"].to_numpy(), rcond=None)[0]
    return float(a), float(b)


def leave_season_out(all_priors: pd.DataFrame, d: pd.DataFrame) -> pd.DataFrame:
    out = []
    for (kind, season), g in d.groupby(["kind", "season"]):
        reset = int(g["reset"].iloc[0])
        a, b = fit(d[(d["kind"] == kind) & (d["season"] != season)])
        blend = a * g["prior"] + b * g["test"]
        sd_p = np.where(g["new_team"], NEW_TEAM_SD, prior_sd(all_priors, kind, reset, season))
        sd_t = test_sd(d, kind, season)
        est, sd, w = combine(g["prior"], g["test"], sd_p, sd_t)
        err = g["target"] - est
        out.append(
            {
                "kind": kind,
                "season": season,
                "reset": reset,
                "teams": len(g),
                "w_test": round(float(np.median(w)), 2),
                "mae_prior": float((g["target"] - g["prior"]).abs().mean()),
                "mae_test": float((g["target"] - g["test"]).abs().mean()),
                "mae_blend": float((g["target"] - blend).abs().mean()),
                "mae_precision": float(err.abs().mean()),
                "rmse_prior": rms(g["target"] - g["prior"]),
                "rmse_precision": rms(err),
                # calibration: share of teams inside the stated 1-sd band (~68% if honest)
                "within_1sd": float((err.abs() <= sd).mean()),
            }
        )
    return pd.DataFrame(out)


def load() -> tuple[pd.DataFrame, pd.DataFrame]:
    from databricks.sdk import WorkspaceClient

    from f1_forecast.features.run_traits import CATALOG, query_df

    w = WorkspaceClient()
    wh = next(iter(w.warehouses.list())).id
    cars = query_df(
        w,
        wh,
        f"""WITH c AS (
              SELECT kind, constructor_id, int(season) season, int(round) round,
                     double(value) value
              FROM {CATALOG}.gold.field_effects
              WHERE effect = 'car'
                AND data_cutoff = (SELECT max(data_cutoff) FROM {CATALOG}.gold.field_effects)),
            b AS (SELECT kind, season, min(round) lo, max(round) hi FROM c GROUP BY ALL)
            SELECT c.* FROM c JOIN b USING (kind, season) WHERE c.round IN (b.lo, b.hi)""",
    ).astype({"season": int, "round": int, "value": float})
    testing = query_df(
        w, wh, f"SELECT season, constructor_id, test_gap_pct FROM {CATALOG}.gold.testing_pace"
    ).astype({"season": int, "test_gap_pct": float})
    return cars, testing


def main(argv: list[str] | None = None) -> None:
    argparse.ArgumentParser(description=__doc__).parse_args(argv)
    cars, testing = load()
    p = priors(cars)
    d = with_testing(p, testing)
    res = leave_season_out(p, d)
    pd.set_option("display.width", 220)
    print(res.round(3).to_string(index=False))
    cols = ["mae_prior", "mae_test", "mae_blend", "mae_precision", "within_1sd"]
    print(res.groupby(["kind", "reset"])[cols].mean().round(3).to_string())
    sds = {
        kind: {
            "prior_normal": prior_sd(p, kind, 0, -1),
            "prior_reset": prior_sd(p, kind, 1, -1),
            "test": test_sd(d, kind, -1),
        }
        for kind in ("quali", "race")
    }
    print(json.dumps({"sd_all_seasons": sds}, indent=1))


if __name__ == "__main__":
    main()
