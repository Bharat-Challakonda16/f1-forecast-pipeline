"""Context clues for the race-by-race ensemble weights, all known before the race:

- ``progress``: how far into the season (0 = first race, 1 = last)
- ``new_rules``: 1 in the first season of a regulation era
- ``shakeup``: how different this season's team order is from last season's so far
  (1 - Spearman correlation of constructors' points); 0 at round 1, nothing to compare yet
- ``disagree``: how much the members disagree about the winner (mean pairwise total
  variation distance of their win chances, 0 = identical, 1 = no overlap)

The AI news reader adds more clues later (upgrades, illness, reliability).
"""

from __future__ import annotations

import itertools

import numpy as np
import pandas as pd
from scipy.stats import spearmanr

CLUES = ["progress", "new_rules", "shakeup", "disagree"]


def season_clues(r: pd.DataFrame, sprints: pd.DataFrame, seasons: pd.DataFrame) -> pd.DataFrame:
    """progress, new_rules and shakeup for every race (``r`` from ``data.races``)."""
    era = pd.to_numeric(seasons["season"]).pipe(
        lambda s: pd.Series(seasons["regulation_era"].to_numpy(), index=s)
    )
    team_pts = (
        pd.concat(
            [r[["k", "constructor_id", "points"]], sprints[["k", "constructor_id", "points"]]]
        )
        .groupby(["k", "constructor_id"])["points"]
        .sum()
    )
    rows = []
    for season, g in r.groupby("season"):
        keys = sorted(g["k"].unique())
        last = (
            team_pts[(team_pts.index.get_level_values(0) // 100) == season - 1]
            .groupby(level=1)
            .sum()
        )
        new_rules = float(season - 1 in era.index and era.get(season) != era.get(season - 1))
        for i, k in enumerate(keys):
            so_far = (
                team_pts[
                    (team_pts.index.get_level_values(0) // 100 == season)
                    & (team_pts.index.get_level_values(0) < k)
                ]
                .groupby(level=1)
                .sum()
            )
            common = so_far.index.intersection(last.index)
            shake = 0.0
            if i > 0 and len(common) >= 4:
                rho = spearmanr(so_far[common], last[common]).statistic
                shake = float(1 - rho) if np.isfinite(rho) else 0.0
            rows.append(
                {
                    "k": k,
                    "progress": i / max(len(keys) - 1, 1),
                    "new_rules": new_rules,
                    "shakeup": shake,
                }
            )
    return pd.DataFrame(rows)


def disagreement(wide: pd.DataFrame, members: list[str]) -> pd.Series:
    """Per race (season, round, stage): mean pairwise total variation distance of win chances."""

    def tv(g: pd.DataFrame) -> float:
        cols = [f"p_win__{m}" for m in members if f"p_win__{m}" in g]
        if len(cols) < 2:
            return 0.0
        p = g[cols].fillna(0).to_numpy()
        p = p / np.clip(p.sum(axis=0, keepdims=True), 1e-9, None)
        return float(
            np.mean(
                [
                    0.5 * np.abs(p[:, a] - p[:, b]).sum()
                    for a, b in itertools.combinations(range(p.shape[1]), 2)
                ]
            )
        )

    return wide.groupby(["season", "round", "stage"]).apply(tv).rename("disagree")
