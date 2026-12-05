"""Blending the ensemble members' chances (step 2: one fixed set of weights per stage).

Two ways to average the members' win chances:

- ``linear``: p = sum_m w_m * p_m (then renormalised)
- ``log``: p proportional to prod_m p_m ** w_m (a geometric average: a member that is sure
  someone can't win pulls that chance down hard; often better for odds)

Podium / points chances are linear averages rescaled to 3 / 10 (``gbm.normalise``), expected
position a weighted average. Weights are learned on one season (grid search over the simplex,
minimising mean winner log loss) and tested on the next.
"""

from __future__ import annotations

import itertools

import numpy as np
import pandas as pd

from f1_forecast.ensemble.gbm import normalise

EPS = 1e-4
KEYS = ["season", "round", "stage"]


def wide(preds: pd.DataFrame, members: list[str]) -> pd.DataFrame:
    """Long predictions -> one row per driver and race with each member's chances side by side."""
    p = preds[preds["method"].isin(members)]
    out = p.pivot_table(
        index=[*KEYS, "driver_id", "actual_rank"],
        columns="method",
        values=["p_win", "p_podium", "p_points", "expected_position"],
    )
    out.columns = [f"{v}__{m}" for v, m in out.columns]
    return out.reset_index()


def pool(w: pd.DataFrame, weights: dict[str, float], kind: str = "log") -> pd.DataFrame:
    """The blended chances for every driver and race in ``w`` (from ``wide``)."""
    out = w[[*KEYS, "driver_id", "actual_rank"]].copy()
    ms = [m for m, x in weights.items() if x > 0]
    ws = np.array([weights[m] for m in ms])
    win = np.column_stack([w[f"p_win__{m}"].fillna(EPS).clip(EPS, 1) for m in ms])
    out["p_win"] = np.exp(np.log(win) @ ws) if kind == "log" else win @ ws
    for col in ("p_podium", "p_points", "expected_position"):
        cols = np.column_stack([w[f"{col}__{m}"] for m in ms])
        fill = np.nanmean(cols, axis=1, keepdims=True)
        out[col] = np.where(np.isnan(cols), fill, cols) @ (ws / ws.sum())
    g = out.groupby(KEYS)
    out["p_win"] = out["p_win"] / g["p_win"].transform("sum")
    for col, top in (("p_podium", 3), ("p_points", 10)):
        out[col] = g[col].transform(
            lambda s, t=top: pd.Series(normalise(s.to_numpy(), t), index=s.index)
        )
    return out


def winner_log_loss(blended: pd.DataFrame) -> float:
    won = blended[blended["actual_rank"] == 1]
    return float(-np.log(won["p_win"].clip(1e-3, 1)).mean())


def fit_weights(w: pd.DataFrame, members: list[str], kind: str = "log", step: float = 0.05):
    """The weights (summing to 1) with the lowest mean winner log loss on ``w``."""
    n = round(1 / step)
    best = (np.inf, None)
    for combo in itertools.product(range(n + 1), repeat=len(members) - 1):
        if sum(combo) > n:
            continue
        weights = dict(
            zip(members, [c * step for c in combo] + [(n - sum(combo)) * step], strict=True)
        )
        ll = winner_log_loss(pool(w, weights, kind))
        if ll < best[0]:
            best = (ll, weights)
    return best


# --------------------------------------------------------------------------- step 4:
# weights that depend on the situation (a softmax "gate" over the members)


def gate_weights(theta: np.ndarray, x: np.ndarray, n_members: int) -> np.ndarray:
    """Per race weights (races x members): softmax of linear scores of the clues ``x``
    (with a constant column); the first member is the reference (score 0)."""
    logits = np.zeros((x.shape[0], n_members))
    logits[:, 1:] = x @ theta.reshape(x.shape[1], n_members - 1)
    logits -= logits.max(axis=1, keepdims=True)
    e = np.exp(logits)
    return e / e.sum(axis=1, keepdims=True)


def _race_arrays(w: pd.DataFrame, members: list[str], clues: list[str]):
    """Per race: log win chances of each member (drivers x members) and the winner's row."""
    out = []
    for _, g in w.groupby(KEYS, sort=True):
        lp = np.log(np.column_stack([g[f"p_win__{m}"].fillna(EPS).clip(EPS, 1) for m in members]))
        x = np.r_[1.0, g[clues].iloc[0].to_numpy(float)] if clues else np.r_[1.0]
        out.append((lp, int(np.argmax(g["actual_rank"].to_numpy() == 1)), x))
    return out


def gated_log_loss(theta, races, n_members, l2: float) -> float:
    x = np.vstack([r[2] for r in races])
    wts = gate_weights(theta, x, n_members)
    total = 0.0
    for (lp, win, _), wt in zip(races, wts, strict=True):
        s = lp @ wt
        s -= s.max()
        total -= s[win] - np.log(np.exp(s).sum())
    return total / len(races) + l2 * float(np.sum(theta**2))


def fit_gate(w: pd.DataFrame, members: list[str], clues: list[str], l2: float = 0.1) -> np.ndarray:
    from scipy.optimize import minimize

    races = _race_arrays(w, members, clues)
    theta0 = np.zeros((len(clues) + 1) * (len(members) - 1))
    res = minimize(gated_log_loss, theta0, args=(races, len(members), l2), method="L-BFGS-B")
    return res.x


def pool_gated(
    w: pd.DataFrame, theta: np.ndarray, members: list[str], clues: list[str]
) -> pd.DataFrame:
    """Blended chances with per-race weights from the gate (log pool for the win)."""
    parts = []
    for _, g in w.groupby(KEYS, sort=True):
        x = np.r_[1.0, g[clues].iloc[0].to_numpy(float)][None, :] if clues else np.ones((1, 1))
        wt = gate_weights(theta, x, len(members))[0]
        b = pool(g, dict(zip(members, wt, strict=True)), "log")
        for m, v in zip(members, wt, strict=True):
            b[f"w_{m}"] = v
        parts.append(b)
    return pd.concat(parts, ignore_index=True)
