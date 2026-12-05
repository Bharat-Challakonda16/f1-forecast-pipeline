"""Backtest the ensemble members on whole seasons, scored like ``race_backtest`` (same
metrics, same "only data from before the race" rule), next to the simple baselines.

    python -m f1_forecast.ensemble.evaluate --data <dir with parquet> --seasons 2025 2026

``--data``: a folder with results/quali/practice/events parquet (see ``load``); without it
the tables are read from Databricks.
"""

from __future__ import annotations

import argparse
import logging
from pathlib import Path

import numpy as np
import pandas as pd

from f1_forecast.backtest.metrics import event_scores, rank_baseline_probs
from f1_forecast.backtest.race_backtest import baseline_ranks, frequency_tables
from f1_forecast.ensemble import data as ed
from f1_forecast.ensemble.elo import EloSettings, run_elo
from f1_forecast.ensemble.gbm import fit_predict

log = logging.getLogger(__name__)
FIRST_TRAIN_SEASON = 2014
QUERIES = {
    "results": """SELECT season, round, session_code, driver_id, constructor_id, grid, position,
                         is_classified, points, laps_completed, status_class
                  FROM {c}.silver.results WHERE season >= 2012 AND session_code IN ('R', 'S')""",
    "quali": """SELECT season, round, driver_id, position AS quali_position,
                       least(q1_ms, q2_ms, q3_ms) AS best_ms
                FROM {c}.silver.qualifying WHERE season >= 2012 AND session_code = 'Q'""",
    "practice": """SELECT season, round, session_code, driver_id, best_pct, long_pct, long_laps
                   FROM {c}.gold.driver_practice_pace WHERE NOT is_outlier""",
    "seasons": """SELECT season, regulation_era FROM {c}.silver.seasons""",
    "events": """SELECT e.season, e.round, e.circuit_id, e.race_date, e.is_sprint, e.status,
                        m.overtaking_difficulty, m.passes_per_green_lap
                 FROM {c}.silver.events e LEFT JOIN {c}.gold.circuit_measures m USING (circuit_id)
                 WHERE e.season >= 2012""",
}


def load(folder: Path | None) -> dict[str, pd.DataFrame]:
    if folder is not None:
        return {n: pd.read_parquet(folder / f"{n}.parquet") for n in QUERIES}
    from databricks.sdk import WorkspaceClient

    from f1_forecast.backtest.race_backtest import CATALOG, Ctx

    w = WorkspaceClient()
    ctx = Ctx(w, next(iter(w.warehouses.list())).id)
    return {n: ctx.q(q.format(c=CATALOG)) for n, q in QUERIES.items()}


def feature_tables(
    t: dict[str, pd.DataFrame], elo: EloSettings | None = None, eras: dict[int, str] | None = None
):
    """Per stage, one feature frame for every race since FIRST_TRAIN_SEASON, plus the Elo
    model's own chances per race."""
    r = ed.races(t["results"], t["events"])
    sp, fp, q = (
        ed.sprint_points(t["results"]),
        ed.practice_summary(t["practice"]),
        ed.quali_summary(t["quali"]),
    )
    ratings, elo_probs = run_elo(r, elo, eras)
    keys = sorted(r.loc[r["season"] >= FIRST_TRAIN_SEASON, "k"].unique())
    frames = {
        stage: pd.concat(
            [ed.race_features(r, sp, fp, q, k, stage, ratings[k]) for k in keys], ignore_index=True
        )
        for stage in ed.STAGES
    }
    return r, frames, elo_probs


def history_frame(t: dict[str, pd.DataFrame]) -> pd.DataFrame:
    """The frame race_backtest's baselines expect."""
    r = t["results"].copy()
    for c in ("season", "round", "grid", "position", "points"):
        r[c] = pd.to_numeric(r[c], errors="coerce")
    q = t["quali"].copy()
    for c in ("season", "round", "quali_position", "best_ms"):
        q[c] = pd.to_numeric(q[c], errors="coerce")
    r = r.merge(
        q.rename(columns={"best_ms": "quali_best_ms"}),
        on=["season", "round", "driver_id"],
        how="left",
    )
    r.loc[r["session_code"] != "R", ["quali_position", "quali_best_ms"]] = np.nan
    return r


PRED_COLS = ["p_win", "p_podium", "p_points", "expected_position"]


def member_predictions(season: int, r, frames, elo_probs, hist, sim: pd.DataFrame | None = None):
    """Every method's chances for every driver, race and stage of ``season``, in one long
    frame (season, round, stage, method, driver_id, actual_rank, p_win, ...). ``sim``: the
    simulator's stored backtest predictions (gold.predictions), if available."""
    out = []
    freq = frequency_tables(hist, season)
    for stage in ed.STAGES:
        f = frames[stage]
        train, test = f[f["season"] < season], f[f["season"] == season]
        if test.empty:
            continue
        gbm = fit_predict(train, test, stage)
        for k, race in test.groupby("k"):
            rnd = int(k % 100)
            actual = race[["driver_id", "actual_rank"]]
            preds = {"gbm": gbm[gbm["k"] == k], "elo": elo_probs[k]}
            ranks = baseline_ranks(hist, season, rnd, race["driver_id"].tolist())
            for name in ("championship", "previous_race") + (
                ("grid",) if stage == "post_quali" else ()
            ):
                if name in ranks:
                    bp = rank_baseline_probs(ranks[name], freq[name])
                    bp.insert(0, "driver_id", race["driver_id"].tolist())
                    preds[name] = bp
            if sim is not None:
                sp = sim[
                    (sim["season"] == season) & (sim["round"] == rnd) & (sim["stage"] == stage)
                ]
                if len(sp):
                    preds["sim"] = sp
            for method, pr in preds.items():
                m = actual.merge(pr[["driver_id", *PRED_COLS]], on="driver_id", how="left")
                m[PRED_COLS] = m[PRED_COLS].astype(float)
                out.append(m.assign(season=season, round=rnd, stage=stage, method=method))
    return pd.concat(out, ignore_index=True)


def score(preds: pd.DataFrame) -> pd.DataFrame:
    """Scores per race, stage and method (``event_scores``, like the published backtest)."""
    rows = []
    for (season, rnd, stage, method), g in preds.groupby(["season", "round", "stage", "method"]):
        g = g.copy()
        for c in ("p_win", "p_podium", "p_points"):  # a driver the method missed: tiny chance
            g[c] = g[c].fillna(1e-4)
        g["expected_position"] = g["expected_position"].fillna(len(g))
        rows.append(
            {"season": season, "round": rnd, "stage": stage, "method": method, **event_scores(g)}
        )
    return pd.DataFrame(rows)


def load_sim(path: Path | None) -> pd.DataFrame | None:
    if path is None or not path.exists():
        return None
    sim = pd.read_parquet(path)
    for c in ("season", "round", *PRED_COLS):
        sim[c] = pd.to_numeric(sim[c], errors="coerce")
    return sim


def summary(scores: pd.DataFrame) -> pd.DataFrame:
    metrics = ["log_loss_win", "brier_win", "winner_hit", "podium_hits", "spearman"]
    return scores.groupby(["season", "stage", "method"])[metrics].mean().round(3)


def main(argv: list[str] | None = None) -> None:
    p = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    p.add_argument("--data", type=Path)
    p.add_argument("--seasons", type=int, nargs="+", default=[2025, 2026])
    p.add_argument("--sim", type=Path, help="sim_v11 backtest predictions (parquet)")
    p.add_argument(
        "--out", type=Path, help="write every method's per-race predictions here (parquet)"
    )
    args = p.parse_args(argv)
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
    t = load(args.data)
    eras = None
    if args.data is not None and (args.data / "seasons.parquet").exists():
        se = pd.read_parquet(args.data / "seasons.parquet")
        eras = dict(zip(pd.to_numeric(se["season"]), se["regulation_era"], strict=True))
    r, frames, elo_probs = feature_tables(t, eras=eras)
    hist = history_frame(t)
    sim = load_sim(args.sim)
    preds = pd.concat(
        [member_predictions(s, r, frames, elo_probs, hist, sim) for s in args.seasons],
        ignore_index=True,
    )
    if args.out:
        preds.to_parquet(args.out, index=False)
    scores = score(preds)
    with pd.option_context("display.width", 200, "display.max_rows", 200):
        print(summary(scores).to_string())


if __name__ == "__main__":
    main()
