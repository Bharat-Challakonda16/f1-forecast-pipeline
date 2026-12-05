"""The ensemble on the live forecast (sim_v12): blend the simulator's chances with the
gradient-boosting and Elo models for the next race, with the settings in ``params.json``
(fitted on 2022-2026, each season predicted from the others; see docs/methodology.md).

Win chances: each member's chances sharpened (p ** a, the "confidence dial") and averaged
geometrically with the stage's weights. Podium / points chances and expected position: a
linear mix leaning on the simulator. Pole (before the weekend, after practice): simulator
and gradient boosting, sharpened and averaged geometrically. After qualifying the simulator's
own qualifying numbers stay (the grid is known).

Everything here only reads history and this weekend's data; on any problem the caller keeps
the simulator's chances (``apply`` raises, ``live.py`` catches).
"""

from __future__ import annotations

import json
import logging
from pathlib import Path

import numpy as np
import pandas as pd

from f1_forecast.ensemble import data as ed
from f1_forecast.ensemble.elo import run_elo
from f1_forecast.ensemble.gbm import FEATURES, PARAMS, ROUNDS, fit_predict, normalise

log = logging.getLogger(__name__)
PARAMS_FILE = Path(__file__).with_name("params.json")
FIRST_TRAIN_SEASON = 2014
PRED_COLS = ["p_win", "p_podium", "p_points", "expected_position"]
# plain facts per driver (no model outputs), handed to the AI forecaster (ai/forecaster.py)
FACT_COLS = [
    "champ_points",
    "champ_rank",
    "team_champ_rank",
    "form_finish",
    "form_points",
    "team_points",
    "circuit_finish",
    "fp_best",
    "fp_long",
    "grid",
    "quali_gap",
]


def load_params() -> dict:
    return json.loads(PARAMS_FILE.read_text(encoding="utf-8"))


def _norm(p: np.ndarray) -> np.ndarray:
    p = np.clip(np.asarray(p, float), 1e-9, None)
    return p / p.sum()


def win_blend(
    members: dict[str, np.ndarray], sharpen: dict[str, float], weights: dict[str, float]
) -> np.ndarray:
    """Geometric average of sharpened win chances (one race, drivers in the same order)."""
    log_p = sum(
        weights[m] * np.log(_norm(np.clip(members[m], 1e-4, 1) ** sharpen.get(m, 1.0)))
        for m in weights
    )
    return _norm(np.exp(log_p - np.max(log_p)))


def upcoming_rows(
    r: pd.DataFrame, info: dict, drivers: pd.DataFrame, grid: dict | None
) -> pd.DataFrame:
    """Placeholder rows for the race to come (no result yet), so the feature code can treat
    it like any other race; retirements of 'mechanical' keep Elo from learning from it."""
    k = int(info["season"]) * 100 + int(info["round"])
    od = r.loc[r["circuit_id"] == info["circuit_id"], "overtaking_difficulty"].dropna()
    return pd.DataFrame(
        {
            "season": int(info["season"]),
            "round": int(info["round"]),
            "session_code": "R",
            "driver_id": drivers["driver_id"].to_numpy(),
            "constructor_id": drivers["constructor_id"].to_numpy(),
            "grid": [float((grid or {}).get(d, np.nan)) for d in drivers["driver_id"]],
            "position": np.nan,
            "is_classified": False,
            "points": 0.0,
            "laps_completed": np.nan,
            "status_class": "mechanical",
            "circuit_id": info["circuit_id"],
            "overtaking_difficulty": od.iloc[-1] if len(od) else np.nan,
            "k": k,
            "actual_rank": np.nan,
            "finish_for_form": np.nan,
        }
    )


def recent_finishes(r: pd.DataFrame, driver_ids, n: int = 5) -> pd.Series:
    """Each driver's last ``n`` race results, oldest first: finishing position as text, or
    "DNF" if not classified, or "-" if they didn't take part."""
    races = r[r["session_code"] == "R"] if "session_code" in r else r
    keys = sorted(races["k"].unique())[-n:]
    last = races[races["k"].isin(keys)].set_index(["k", "driver_id"])
    out = {}
    for d in driver_ids:
        row = []
        for k in keys:
            if (k, d) not in last.index:
                row.append("-")
                continue
            x = last.loc[(k, d)]
            if isinstance(x, pd.DataFrame):
                x = x.iloc[0]
            pos = x["position"]
            ok = bool(x["is_classified"]) and pd.notna(pos)
            row.append(str(int(pos)) if ok else "DNF")
        out[d] = " ".join(row)
    return pd.Series(out, dtype=object)


def member_chances(
    tables: dict[str, pd.DataFrame],
    info: dict,
    drivers: pd.DataFrame,
    stages: list[str],
    grid: dict | None = None,
    quali_gap: dict | None = None,
) -> dict[str, pd.DataFrame]:
    """Per stage: the gradient-boosting and Elo chances (and gradient-boosting pole chances)
    for the drivers of the next race, trained only on earlier races."""
    se = tables["seasons"]
    eras = dict(zip(pd.to_numeric(se["season"]), se["regulation_era"], strict=True))
    r_past = ed.races(tables["results"], tables["events"])
    up = upcoming_rows(r_past, info, drivers, grid)
    k_new = int(up["k"].iloc[0])
    r = pd.concat([r_past[r_past["k"] < k_new], up], ignore_index=True)
    sp, fp = ed.sprint_points(tables["results"]), ed.practice_summary(tables["practice"])
    q = ed.quali_summary(tables["quali"])
    if quali_gap:  # this weekend's qualifying (from the live feed) before Jolpica has it
        q = pd.concat(
            [
                q[q["k"] != k_new],
                pd.DataFrame(
                    {
                        "k": k_new,
                        "driver_id": list(quali_gap),
                        "quali_position": np.nan,
                        "quali_gap": list(quali_gap.values()),
                    }
                ),
            ]
        )
    ratings, elo_probs = run_elo(r, eras=eras)
    keys = sorted(r.loc[(r["season"] >= FIRST_TRAIN_SEASON) & (r["k"] < k_new), "k"].unique())
    qpos = q.dropna(subset=["quali_position"]).set_index(["k", "driver_id"])["quali_position"]
    last5 = recent_finishes(r_past[r_past["k"] < k_new], drivers["driver_id"])
    out = {}
    for stage in stages:
        train = pd.concat(
            [ed.race_features(r, sp, fp, q, k, stage, ratings[k]) for k in keys], ignore_index=True
        )
        test = ed.race_features(r, sp, fp, q, k_new, stage, ratings[k_new])
        g = fit_predict(train, test, stage).set_index("driver_id")
        e = elo_probs[k_new].set_index("driver_id")
        res = pd.DataFrame(index=drivers["driver_id"])
        t = test.set_index("driver_id")
        for c in FACT_COLS:
            if c in t:
                res[f"fact__{c}"] = t[c].reindex(res.index)
        res["fact__last5"] = last5.reindex(res.index)
        for c in PRED_COLS:
            res[f"{c}__gbm"] = g[c].reindex(res.index)
            res[f"{c}__elo"] = e[c].reindex(res.index)
        if stage in ("pre_weekend", "post_practice"):
            import lightgbm as lgb

            cols = FEATURES[stage]
            y = [qpos.get((k, d)) == 1 for k, d in zip(train["k"], train["driver_id"], strict=True)]
            m = lgb.train(
                PARAMS, lgb.Dataset(train[cols].astype(float), np.asarray(y, int)), ROUNDS
            )
            res["p_pole__gbm"] = pd.Series(
                _norm(m.predict(test[cols].astype(float))), index=test["driver_id"]
            ).reindex(res.index)
        out[stage] = res
    return out


def blend_stage(sim: pd.DataFrame, members: pd.DataFrame, p: dict) -> pd.DataFrame:
    """One stage: the simulator's rows with the blended chances (same row order)."""
    out = sim.copy()
    ids = sim["driver_id"].to_numpy()
    mem = members.reindex(ids)
    chances = {"sim": sim["p_win"].to_numpy(float)}
    for m in ("gbm", "elo"):
        chances[m] = mem[f"p_win__{m}"].fillna(1e-4).to_numpy(float)
    out["p_win"] = win_blend(chances, p["win_sharpen"], p["win_weights"])
    ws = p["podium_sim_weight"]
    for col, top in (("p_podium", 3), ("p_points", 10)):
        mix = ws * sim[col].to_numpy(float) + (1 - ws) * mem[f"{col}__gbm"].fillna(0).to_numpy(
            float
        )
        out[col] = normalise(mix, top)
    out["expected_position"] = ws * sim["expected_position"].to_numpy(float) + (1 - ws) * mem[
        "expected_position__gbm"
    ].fillna(sim["expected_position"]).to_numpy(float)
    pole = p.get("pole")
    if pole and "p_pole__gbm" in mem and sim["p_pole"].notna().all():
        lp = pole["sim_weight"] * pole["sim_sharpen"] * np.log(
            np.clip(sim["p_pole"].to_numpy(float), 1e-4, 1)
        ) + (1 - pole["sim_weight"]) * pole["gbm_sharpen"] * np.log(
            np.clip(mem["p_pole__gbm"].fillna(1e-4).to_numpy(float), 1e-4, 1)
        )
        out["p_pole"] = _norm(np.exp(lp - lp.max()))
    return out


def apply(
    pred: pd.DataFrame,
    tables: dict[str, pd.DataFrame],
    info: dict,
    drivers: pd.DataFrame,
    grid: dict | None = None,
    quali_gap: dict | None = None,
    facts_out: dict | None = None,
) -> pd.DataFrame:
    """The simulator's forecast (all stages) with every chance replaced by the ensemble's.
    ``facts_out`` (optional) is filled with each stage's plain per-driver facts."""
    params = load_params()["stages"]
    stages = [s for s in params if s in set(pred["stage"])]
    members = member_chances(tables, info, drivers, stages, grid, quali_gap)
    if facts_out is not None:
        for stage, m in members.items():
            f = m[[c for c in m.columns if c.startswith("fact__")]]
            facts_out[stage] = f.rename(columns=lambda c: c.removeprefix("fact__"))
    parts = []
    for stage, g in pred.groupby("stage", sort=False):
        parts.append(
            blend_stage(g.reset_index(drop=True), members[stage], params[stage])
            if stage in members
            else g
        )
    return pd.concat(parts, ignore_index=True)
