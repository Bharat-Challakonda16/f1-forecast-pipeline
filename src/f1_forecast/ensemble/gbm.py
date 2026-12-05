"""Gradient-boosted trees (LightGBM), an ensemble member.

One model per stage and outcome (win, podium, points), trained only on races from seasons
before the one being predicted (walk-forward). Raw scores become chances within each race:
win chances sum to 1, podium chances to 3, points chances to 10 (capped at 1 per driver).
"""

from __future__ import annotations

import numpy as np
import pandas as pd

FEATURES = {
    "pre_weekend": [
        "elo",
        "elo_driver",
        "elo_team",
        "form_finish",
        "form_points",
        "team_points",
        "team_finish",
        "champ_rank",
        "team_champ_rank",
        "circuit_finish",
        "overtaking_difficulty",
        "form_finish_rank",
        "form_points_rank",
        "team_points_rank",
        "circuit_finish_rank",
        "n_drivers",
    ],
}
FEATURES["post_practice"] = FEATURES["pre_weekend"] + ["fp_best", "fp_long", "fp_best_rank"]
FEATURES["post_quali"] = FEATURES["post_practice"] + ["grid", "grid_rank", "quali_gap"]

PARAMS = {
    "objective": "binary",
    "learning_rate": 0.03,
    "num_leaves": 15,
    "min_data_in_leaf": 40,
    "feature_fraction": 0.8,
    "bagging_fraction": 0.8,
    "bagging_freq": 1,
    "lambda_l2": 1.0,
    "verbose": -1,
    "seed": 7,
}
ROUNDS = 300
TARGETS = {"p_win": 1, "p_podium": 3, "p_points": 10}


def normalise(p: np.ndarray, total: float) -> np.ndarray:
    """Scale chances so they sum to ``total`` with no driver above 1."""
    p = np.clip(np.asarray(p, float), 1e-6, None)
    out = p * total / p.sum()
    for _ in range(20):  # cap at 1 and spread the excess over the rest
        over = out > 1
        if not over.any():
            break
        excess = (out[over] - 1).sum()
        out[over] = 1
        rest = ~over & (out < 1)
        out[rest] += excess * out[rest] / out[rest].sum()
    return out


def fit_predict(
    train: pd.DataFrame, test: pd.DataFrame, stage: str, rounds: int = ROUNDS
) -> pd.DataFrame:
    """Train on ``train`` races, predict ``test`` races. Returns test rows with p_win,
    p_podium, p_points and expected_position."""
    import lightgbm as lgb

    cols = FEATURES[stage]
    out = test[["k", "driver_id"]].copy()
    for name, top in TARGETS.items():
        y = (train["actual_rank"] <= top).astype(int)
        model = lgb.train(PARAMS, lgb.Dataset(train[cols].astype(float), y), num_boost_round=rounds)
        out[name] = model.predict(test[cols].astype(float))
    reg = lgb.train(
        {**PARAMS, "objective": "regression"},
        lgb.Dataset(train[cols].astype(float), train["actual_rank"].astype(float)),
        num_boost_round=rounds,
    )
    out["expected_position"] = reg.predict(test[cols].astype(float))
    for name, top in TARGETS.items():
        out[name] = out.groupby("k")[name].transform(
            lambda s, t=top: pd.Series(normalise(s.to_numpy(), t), index=s.index)
        )
    return out
