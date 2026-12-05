"""Backtest of the ensemble (sim_v12), five seasons, each season predicted from the others.

For every held-out season the confidence dial (p ** a per member) and the win weights are
fitted on the other four seasons only, then applied to the held-out one exactly like the
live blend (``live.blend_stage``): geometric mix for the win, a linear mix leaning on the
simulator for podium / points / expected position. The simple rules (championship
leader, last race's winner, pole sitter) and the simulator alone are scored on the same
races for comparison.

Input: the members' backtest predictions from ``evaluate.py`` (``--out preds_all.parquet``,
methods sim / gbm / elo / championship / previous_race / grid). Output: per-race scores and
season summaries, optionally stored in ``gold.backtest_events`` / ``gold.backtest_results``
as model_version ``sim_v12`` (method ``model`` = the ensemble, ``simulator`` = sim_v11).

    python -m f1_forecast.ensemble.backtest --preds preds_all.parquet [--store]

Note: the podium weights (``podium_sim_weight``) are fixed settings, not refitted per
season.
"""

from __future__ import annotations

import argparse
import logging
from datetime import UTC, datetime
from pathlib import Path

import pandas as pd
from scipy.optimize import minimize_scalar

from f1_forecast.ensemble.blend import KEYS, fit_weights, pool, wide, winner_log_loss
from f1_forecast.ensemble.evaluate import score
from f1_forecast.ensemble.gbm import normalise
from f1_forecast.ensemble.live import load_params

log = logging.getLogger(__name__)

VERSION = "sim_v12"
MEMBERS = ["sim", "gbm", "elo"]
BASELINES = ["championship", "previous_race", "grid"]


def sharpen(w: pd.DataFrame, m: str, a: float) -> pd.DataFrame:
    """Member ``m``'s win chances ** a, renormalised within each race."""
    out = w.copy()
    c = f"p_win__{m}"
    p = out[c].fillna(1e-4).clip(1e-4, 1) ** a
    out[c] = p / p.groupby([out[k] for k in KEYS]).transform("sum")
    return out


def fit_dial(w: pd.DataFrame, m: str) -> float:
    return float(
        minimize_scalar(
            lambda a: winner_log_loss(pool(sharpen(w, m, a), {m: 1.0}, "linear")),
            bounds=(0.3, 3.0),
            method="bounded",
        ).x
    )


def blend(w: pd.DataFrame, a: dict, weights: dict, podium_sim_weight: float) -> pd.DataFrame:
    """The live blend on backtest rows (one row per driver and race)."""
    ws = w
    for m, x in a.items():
        ws = sharpen(ws, m, x)
    out = pool(ws, weights, "log")[[*KEYS, "driver_id", "actual_rank", "p_win"]]
    s = podium_sim_weight
    g = out.groupby(KEYS).ngroup()
    for col, top in (("p_podium", 3), ("p_points", 10)):
        mix = s * w[f"{col}__sim"].fillna(0) + (1 - s) * w[f"{col}__gbm"].fillna(0)
        out[col] = mix.groupby(g).transform(
            lambda v, t=top: pd.Series(normalise(v.to_numpy(), t), index=v.index)
        )
    out["expected_position"] = s * w["expected_position__sim"] + (1 - s) * w[
        "expected_position__gbm"
    ].fillna(w["expected_position__sim"])
    return out


def run(preds: pd.DataFrame) -> pd.DataFrame:
    """Per-race scores: the ensemble (method ``model``), the simulator alone and the rules."""
    params = load_params()["stages"]
    seasons = sorted(preds["season"].unique())
    parts = []
    for stage, p in params.items():
        members = list(p["win_weights"])
        w = wide(preds[preds["stage"] == stage], MEMBERS)
        for hold in seasons:
            tr, te = w[w["season"] != hold], w[w["season"] == hold]
            if te.empty:
                continue
            a = {m: fit_dial(tr, m) for m in members}
            trs = tr
            for m, x in a.items():
                trs = sharpen(trs, m, x)
            _, fw = fit_weights(trs, members, "log", step=0.05)
            parts.append(blend(te, a, fw, p["podium_sim_weight"]).assign(method="model"))
            log.info("%s %s: dial %s, weights %s", stage, hold, a, fw)
    out = pd.concat(parts, ignore_index=True)
    rules = preds[preds["method"].isin([*BASELINES, "sim"])].replace(
        {"method": {"sim": "simulator"}}
    )
    return score(pd.concat([out, rules], ignore_index=True))


def summarise(scores: pd.DataFrame) -> pd.DataFrame:
    """Season means in the ``gold.backtest_results`` layout."""
    long = scores.melt(
        id_vars=["season", "round", "stage", "method"], var_name="metric", value_name="value"
    ).dropna()
    s = long.groupby(["season", "stage", "method", "metric"])["value"].agg(["mean", "count"])
    return s.rename(columns={"mean": "value", "count": "n_events"}).reset_index()


def main(argv: list[str] | None = None) -> None:
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--preds", type=Path, required=True)
    ap.add_argument("--store", action="store_true", help="write to gold.backtest_* tables")
    args = ap.parse_args(argv)
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
    preds = pd.read_parquet(args.preds)
    preds["season"] = pd.to_numeric(preds["season"])
    scores = run(preds)
    summary = summarise(scores)
    view = summary[summary["metric"].isin(["log_loss_win", "winner_hit", "podium_hits"])]
    print(
        view.groupby(["stage", "method", "metric"])["value"]
        .mean()
        .unstack("metric")
        .round(3)
        .to_string()
    )
    if not args.store:
        return
    from databricks.sdk import WorkspaceClient

    from f1_forecast.backtest.race_backtest import Ctx, store

    w = WorkspaceClient()
    ctx = Ctx(w, next(iter(w.warehouses.list())).id)
    created = datetime.now(UTC).replace(tzinfo=None)
    run_id = created.strftime("%Y%m%d%H%M%S")
    events = scores.melt(
        id_vars=["season", "round", "stage", "method"], var_name="metric", value_name="value"
    ).dropna()
    events["kind"] = "race"
    for df in (events, summary):
        df["model_version"], df["created_at"] = VERSION, created
    store(
        ctx,
        events,
        "backtest_events",
        ["model_version", "season", "round", "stage", "method", "metric"],
        f"events_{VERSION}_{run_id}",
    )
    store(
        ctx,
        summary,
        "backtest_results",
        ["model_version", "season", "stage", "method", "metric"],
        f"results_{VERSION}_{run_id}",
    )
    log.info("stored %d season rows", len(summary))


if __name__ == "__main__":
    main()
