"""After-race review facts: what we predicted at each stage vs what happened. No AI here:
the AI layer only puts these facts into words.

Predictions: the latest live snapshot per stage (``live:<stage>:<season>_<round>:...``) in
``gold.predictions``; for races before live forecasts existed, the backtest's snapshot
(labelled ``backtest``). Result: Jolpica if published, else OpenF1 (available hours after
the race, Jolpica only on Monday/Tuesday).
"""

from __future__ import annotations

from datetime import date
from typing import Any

import numpy as np
import pandas as pd

from f1_forecast.backtest.race_backtest import Ctx
from f1_forecast.sim.inputs import CATALOG

STAGES = ("pre_weekend", "post_practice", "post_quali")


def last_completed_race(ctx: Ctx, today: date) -> dict | None:
    ev = ctx.q(f"""
        SELECT season, round, event_name, circuit_id, race_date FROM {CATALOG}.silver.events
        WHERE status <> 'cancelled' AND race_date < DATE'{today}'
        ORDER BY race_date DESC LIMIT 1""")
    if ev.empty:
        return None
    r = ev.iloc[0].to_dict()
    r["season"], r["round"] = int(r["season"]), int(r["round"])
    r["race_date"] = str(r["race_date"])[:10]
    return r


def race_result(ctx: Ctx, season: int, rnd: int) -> pd.DataFrame:
    """driver_id, position (finishing order, retirements after finishers), grid, finished."""
    res = ctx.q(f"""
        SELECT driver_id, position, grid, status_class = 'finished' AS finished
        FROM {CATALOG}.silver.results
        WHERE season = {season} AND round = {rnd} AND session_code = 'R'""")
    if res.empty:
        res = ctx.q(f"""
            WITH e AS (
              SELECT driver_id, car_number FROM {CATALOG}.silver.entries
              WHERE season = {season} AND is_race_entry
              QUALIFY row_number() OVER (PARTITION BY car_number ORDER BY round DESC) = 1)
            SELECT e.driver_id, int(r.position) AS position, CAST(NULL AS INT) AS grid,
                   NOT (r.dnf = 'true' OR r.dns = 'true' OR r.dsq = 'true') AS finished
            FROM {CATALOG}.bronze.openf1_session_result r
            JOIN {CATALOG}.silver.sessions s ON s.openf1_session_key = int(r.session_key)
            JOIN e ON e.car_number = int(r.driver_number)
            WHERE s.season = {season} AND s.round = {rnd} AND s.session_code = 'R'""")
    for c in ("position", "grid"):
        res[c] = pd.to_numeric(res[c])
    res["finished"] = res["finished"].map({"true": True, "false": False, True: True, False: False})
    return res


def stage_predictions(ctx: Ctx, season: int, rnd: int, model_version: str) -> pd.DataFrame:
    key = f"{season}_{rnd:02d}"
    p = ctx.q(f"""
        SELECT stage, driver_id, p_win, p_podium, expected_position, data_cutoff,
               CASE WHEN snapshot_id LIKE 'live:%' THEN 'live' ELSE 'backtest' END AS kind,
               model_version
        FROM {CATALOG}.gold.predictions
        WHERE season = {season} AND round = {rnd}
          AND (snapshot_id LIKE 'live:%:{key}:%' OR snapshot_id LIKE '%:{key}:%:{model_version}')
        QUALIFY dense_rank() OVER (
          PARTITION BY stage
          ORDER BY CASE WHEN snapshot_id LIKE 'live:%' THEN 0 ELSE 1 END,
                   data_cutoff DESC, created_at DESC) = 1""")
    for c in ("p_win", "p_podium", "expected_position"):
        p[c] = pd.to_numeric(p[c])
    return p


def review_facts(
    race: dict,
    result: pd.DataFrame,
    preds: pd.DataFrame,
    names: dict[str, str],
    *,
    was_wet: bool | None = None,
) -> dict[str, Any]:
    """The pure part: one race's review facts."""
    # retirements first: OpenF1 gives retired drivers no position
    retired = result.loc[~result["finished"].fillna(False).astype(bool), "driver_id"].tolist()
    res = result.dropna(subset=["position"]).sort_values("position")
    if res.empty or preds.empty:
        return {}
    winner = res.iloc[0]["driver_id"]
    podium = res.head(3)["driver_id"].tolist()
    pos = res.set_index("driver_id")["position"]
    facts: dict[str, Any] = {
        "race": f"{race['season']} {race['event_name']}",
        "season": race["season"],
        "round": race["round"],
        "race_date": race["race_date"],
        "winner": names.get(winner, winner),
        "podium": [names.get(d, d) for d in podium],
        "retired": [names.get(d, d) for d in retired],
        "wet_race": was_wet,
        "stages": [],
    }
    if res["grid"].notna().any():
        g = res.set_index("driver_id")["grid"]
        facts["winner_grid"] = int(g.get(winner)) if pd.notna(g.get(winner)) else None
    for stage in STAGES:
        p = preds[preds["stage"] == stage].sort_values("p_win", ascending=False)
        if p.empty:
            continue
        fav = p.iloc[0]
        top3 = p.head(3)["driver_id"].tolist()
        p = p.assign(actual=p["driver_id"].map(pos))
        p = p.dropna(subset=["actual", "expected_position"])
        diff = p["expected_position"] - p["actual"]  # positive: better than expected
        s = {
            "stage": stage,
            "source": str(fav["kind"]),
            "favourite": names.get(fav["driver_id"], fav["driver_id"]),
            "favourite_win_pct": round(100 * float(fav["p_win"])),
            "favourite_finished": (
                int(pos[fav["driver_id"]]) if fav["driver_id"] in pos.index else None
            ),
            "favourite_retired": fav["driver_id"] in retired,
            "winner_win_pct": (
                round(100 * float(p.set_index("driver_id")["p_win"].get(winner, np.nan)))
                if winner in set(p["driver_id"])
                else None
            ),
            "winner_model_rank": (
                int(
                    preds[preds["stage"] == stage]
                    .sort_values("p_win", ascending=False)["driver_id"]
                    .tolist()
                    .index(winner)
                )
                + 1
                if winner in set(preds.loc[preds["stage"] == stage, "driver_id"])
                else None
            ),
            "podium_picked": len(set(top3) & set(podium)),
        }
        if len(diff):
            best, worst = diff.idxmax(), diff.idxmin()
            s["biggest_gain"] = {
                "driver": names.get(p.loc[best, "driver_id"], p.loc[best, "driver_id"]),
                "expected_position": round(float(p.loc[best, "expected_position"]), 1),
                "finished": int(p.loc[best, "actual"]),
            }
            s["biggest_drop"] = {
                "driver": names.get(p.loc[worst, "driver_id"], p.loc[worst, "driver_id"]),
                "expected_position": round(float(p.loc[worst, "expected_position"]), 1),
                "finished": int(p.loc[worst, "actual"]),
                "retired": p.loc[worst, "driver_id"] in retired,
            }
        facts["stages"].append(s)
    return facts
