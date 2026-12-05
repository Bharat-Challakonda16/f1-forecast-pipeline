"""The live track record (Phase 9): every forecast we actually published before a race,
scored against what happened. Unlike the backtest (races predicted again later, with only
the data known then), these are the predictions people saw at the time.

Predictions: the last live snapshot per stage (``review.stage_predictions``, live only).
Results: ``review.race_result`` (Jolpica, or OpenF1 hours after the race).
"""

from __future__ import annotations

from datetime import date
from typing import Any

import numpy as np
import pandas as pd

from f1_forecast.backtest.metrics import brier, log_loss_of_outcome, top_k_hits
from f1_forecast.backtest.race_backtest import Ctx
from f1_forecast.predict.review import STAGES, race_result, stage_predictions
from f1_forecast.sim.inputs import CATALOG

# backtest metrics shown next to the live record (what the model "should" score)
COMPARE = ("log_loss_win", "winner_hit", "podium_hits")


def actual_ranks(result: pd.DataFrame) -> pd.Series:
    """Finishing rank per driver: classified order, then everyone without a position."""
    r = result.copy()
    r["key"] = r["position"].fillna(1000)
    return (
        r.sort_values("key")["driver_id"]
        .reset_index(drop=True)
        .pipe(lambda s: pd.Series(np.arange(1, len(s) + 1), index=s.to_numpy()))
    )


def score_stage(pred: pd.DataFrame, ranks: pd.Series) -> dict[str, Any] | None:
    """One stage's forecast vs the result (pred: driver_id, p_win, p_podium)."""
    p = pred[pred["driver_id"].isin(ranks.index)].copy()
    if len(p) < 10 or (ranks == 1).sum() != 1:
        return None
    p["rank"] = p["driver_id"].map(ranks).to_numpy()
    won = (p["rank"] == 1).to_numpy()
    if not won.any():  # the winner wasn't in our forecast (e.g. a late replacement)
        return None
    order = p.sort_values("p_win", ascending=False)
    fav = order.iloc[0]
    winner = p.loc[won].iloc[0]
    return {
        "favourite": fav["driver_id"],
        "favourite_win_pct": round(100 * float(fav["p_win"])),
        "favourite_finished": int(fav["rank"]),
        "winner_win_pct": round(100 * float(winner["p_win"])),
        "winner_model_rank": int(list(order["driver_id"]).index(winner["driver_id"]) + 1),
        "winner_hit": bool(fav["rank"] == 1),
        "podium_hits": int(
            round(3 * top_k_hits(p["p_podium"].to_numpy(), p["rank"].to_numpy(), 3))
        ),
        "log_loss_win": round(log_loss_of_outcome(p["p_win"].to_numpy(), won), 3),
        "brier_win": round(brier(p["p_win"].to_numpy(), won), 3),
    }


def summarise(races: list[dict], backtest: dict[str, dict[str, float]]) -> dict[str, Any]:
    """Per stage: races scored, how often the favourite won, podium finishers picked, mean
    winner log loss; plus the backtest's average for comparison."""
    out = {}
    for stage in STAGES:
        rows = [s for r in races for s in r["stages"] if s["stage"] == stage]
        if not rows:
            continue
        out[stage] = {
            "races": len(rows),
            "favourite_won": sum(s["winner_hit"] for s in rows),
            "podium_hits_pct": round(100 * sum(s["podium_hits"] for s in rows) / (3 * len(rows))),
            "log_loss_win": round(float(np.mean([s["log_loss_win"] for s in rows])), 3),
            "backtest": backtest.get(stage, {}),
        }
    return out


def shadow_predictions(ctx: Ctx, season: int, rnd: int) -> pd.DataFrame:
    """The last shadow snapshot per stage and model for one race (``shadow:`` rows: the
    simulator alone, the AI forecaster), made before the race like the live ones."""
    key = f"{season}_{rnd:02d}"
    df = ctx.q(f"""
        SELECT model_version, stage, driver_id, double(p_win) AS p_win,
               double(p_podium) AS p_podium
        FROM {CATALOG}.gold.predictions
        WHERE snapshot_id LIKE 'shadow:%:{key}:%'
        QUALIFY dense_rank() OVER (PARTITION BY model_version, stage
                                   ORDER BY created_at DESC) = 1""")
    return df


def _stats(rows: list[dict]) -> dict[str, Any]:
    return {
        "favourite_won": sum(s["winner_hit"] for s in rows),
        "podium_hits_pct": round(100 * sum(s["podium_hits"] for s in rows) / (3 * len(rows))),
        "log_loss_win": round(float(np.mean([s["log_loss_win"] for s in rows])), 3),
    }


def compare_models(races: list[dict]) -> dict[str, list[dict]]:
    """Per stage, each shadow model head-to-head with the published forecast, on the races
    where both were scored: races, then each side's favourite-won count, podium picks and
    mean winner log loss."""
    out: dict[str, list[dict]] = {}
    for stage in STAGES:
        pairs: dict[str, list[tuple[dict, dict]]] = {}
        for r in races:
            live = next((s for s in r["stages"] if s["stage"] == stage), None)
            if live is None:
                continue
            for s in r.get("shadows", []):
                if s["stage"] == stage:
                    pairs.setdefault(s["model_version"], []).append((s, live))
        rows = [
            {
                "model_version": mv,
                "races": len(p),
                "shadow": _stats([a for a, _ in p]),
                "published": _stats([b for _, b in p]),
            }
            for mv, p in sorted(pairs.items())
        ]
        if rows:
            out[stage] = rows
    return out


def track_record(
    ctx: Ctx,
    today: date,
    model_version: str,
    names: dict[str, str],
    backtest_version: str | None = None,
) -> dict:
    """``backtest_version``: whose backtest the live record is compared with (the published
    model's; default ``model_version``)."""
    bt_version = backtest_version or model_version
    races_q = ctx.q(f"""
        SELECT DISTINCT p.season, p.round, e.event_name, e.race_date
        FROM {CATALOG}.gold.predictions p
        JOIN {CATALOG}.silver.events e ON e.season = p.season AND e.round = p.round
        WHERE p.snapshot_id LIKE 'live:%' AND e.race_date < DATE'{today}'
        ORDER BY e.race_date""")
    races = []
    for r in races_q.itertuples():
        season, rnd = int(r.season), int(r.round)
        result = race_result(ctx, season, rnd)
        if result["position"].notna().sum() < 10:
            continue  # result not published yet
        ranks = actual_ranks(result)
        preds = stage_predictions(ctx, season, rnd, model_version)
        preds = preds[preds["kind"] == "live"]
        stages = []
        for stage in STAGES:
            p = preds[preds["stage"] == stage]
            s = score_stage(p, ranks) if not p.empty else None
            if s:
                s["favourite"] = names.get(s["favourite"], s["favourite"])
                stages.append(
                    {"stage": stage, "model_version": str(p["model_version"].iloc[0]), **s}
                )
        shadows = []
        try:
            sh = shadow_predictions(ctx, season, rnd)
        except Exception:  # never stops the record
            sh = pd.DataFrame()
        groups = sh.groupby(["model_version", "stage"]) if not sh.empty else []
        for (mv, stage), p in groups:
            p = p.assign(p_win=pd.to_numeric(p["p_win"]), p_podium=pd.to_numeric(p["p_podium"]))
            s = score_stage(p, ranks)
            if s:
                s["favourite"] = names.get(s["favourite"], s["favourite"])
                shadows.append({"stage": stage, "model_version": str(mv), **s})
        if stages:
            winner = ranks.index[0]
            races.append(
                {
                    "season": season,
                    "round": rnd,
                    "race": f"{season} {r.event_name}",
                    "race_date": str(r.race_date)[:10],
                    "winner": names.get(winner, winner),
                    "podium": [names.get(d, d) for d in ranks.index[:3]],
                    "podium_ids": [str(d) for d in ranks.index[:3]],
                    "stages": stages,
                    "shadows": shadows,
                }
            )
    bt = ctx.q(f"""
        SELECT stage, metric, double(value) AS value FROM {CATALOG}.gold.backtest_results
        WHERE model_version = '{bt_version}' AND method = 'model'
          AND season = (SELECT max(season) FROM {CATALOG}.gold.backtest_results
                        WHERE model_version = '{bt_version}')
          AND metric IN ({", ".join(f"'{m}'" for m in COMPARE)})""")
    backtest: dict[str, dict[str, float]] = {}
    for b in bt.itertuples():
        backtest.setdefault(b.stage, {})[b.metric] = round(float(b.value), 3)
    return {
        "races": races[::-1],
        "summary": summarise(races, backtest),
        "models": compare_models(races),
    }
