"""Elo-style ratings for drivers and teams (an ensemble member).

Each driver has a rating and so does each team; a car's strength is the sum. After every
race, each pair of cars is a duel: the one ahead "won". Ratings move by how surprising the
result was (classic multi-player Elo: K x (actual - expected), averaged over opponents). The
team takes a share of every move, so both drivers move their car's rating.

- Mechanical retirements say nothing about the driver: those cars are left out of that
  race's duels (crashes count).
- At each new season ratings shrink toward the average (teams more: cars change over winter).
- Chances: a Plackett-Luce race (winning chance proportional to 10^(strength / scale)),
  sampled for podium and points.

Fits nothing heavy: one pass over the races in time order. The settings are tuned on 2025.
"""

from __future__ import annotations

from dataclasses import dataclass, field

import numpy as np
import pandas as pd


@dataclass
class EloSettings:
    """Tuned on 2016-2021 (mean winner log loss 1.51, includes the 2017 rule change), so
    2022-2026 stay unseen. Out of sample: 2022 1.39, 2023 0.65, 2024 2.01, 2025 1.57, 2026 2.20.
    Elo only knows results, so it can't foresee a reshuffle like 2026's before races show it."""

    k: float = 32.0  # rating points per race at full surprise
    team_share: float = 0.4  # share of each move that goes to the team
    driver_carry: float = 0.8  # season to season, drivers keep this share of their rating
    team_carry: float = 0.8  # cars change over winter
    scale: float = 140.0  # Plackett-Luce temperature: lower = favourites more certain
    # shake-ups: new regulations reset most of a car's rating, and the first races of every
    # season move ratings faster (cars change over winter; early results say most)
    new_rules_team_carry: float | None = None  # None = same as team_carry
    early_races: int = 8  # how many races at the start of a season count extra
    early_k_mult: float = 2.5  # K multiplier for those races


@dataclass
class Elo:
    s: EloSettings = field(default_factory=EloSettings)
    driver: dict[str, float] = field(default_factory=dict)
    team: dict[str, float] = field(default_factory=dict)
    season: int | None = None
    races_this_season: int = 0

    def strengths(self, drivers: list[str], teams: list[str]) -> np.ndarray:
        return np.array(
            [
                self.driver.get(d, 0.0) + self.team.get(t, 0.0)
                for d, t in zip(drivers, teams, strict=True)
            ]
        )

    def ratings(self, drivers: list[str], teams: list[str]) -> pd.DataFrame:
        """Ratings before the next race (features for the other models)."""
        d = np.array([self.driver.get(x, 0.0) for x in drivers])
        t = np.array([self.team.get(x, 0.0) for x in teams])
        return pd.DataFrame({"elo_driver": d, "elo_team": t, "elo": d + t}, index=drivers)

    def new_season(self, season: int, new_rules: bool = False) -> None:
        if self.season is not None and season != self.season:
            carry = self.s.team_carry
            if new_rules and self.s.new_rules_team_carry is not None:
                carry = self.s.new_rules_team_carry
            self.driver = {k: v * self.s.driver_carry for k, v in self.driver.items()}
            self.team = {k: v * carry for k, v in self.team.items()}
            self.races_this_season = 0
        self.season = season

    def update(self, race: pd.DataFrame) -> None:
        """``race``: driver_id, constructor_id, actual_rank, status_class (one race)."""
        g = race[race["status_class"].astype(str) != "mechanical"]
        if len(g) < 2:
            return
        drivers, teams = g["driver_id"].tolist(), g["constructor_id"].tolist()
        s = self.strengths(drivers, teams)
        rank = g["actual_rank"].to_numpy(float)
        expected = 1.0 / (1.0 + 10.0 ** ((s[None, :] - s[:, None]) / 400.0))  # i beats j
        actual = (rank[:, None] < rank[None, :]).astype(float)
        np.fill_diagonal(expected, 0.0)
        k = self.s.k * (self.s.early_k_mult if self.races_this_season < self.s.early_races else 1.0)
        self.races_this_season += 1
        move = k * (actual - expected).sum(axis=1) / (len(g) - 1)
        team_moves: dict[str, list[float]] = {}
        for d, t, m in zip(drivers, teams, move, strict=True):
            self.driver[d] = self.driver.get(d, 0.0) + (1 - self.s.team_share) * m
            team_moves.setdefault(t, []).append(self.s.team_share * m)
        for t, ms in team_moves.items():
            self.team[t] = self.team.get(t, 0.0) + float(np.mean(ms))


def plackett_luce(
    strength: np.ndarray, scale: float, sims: int = 4000, seed: int = 7
) -> pd.DataFrame:
    """Win / podium / points chances and expected position from strengths."""
    rng = np.random.default_rng(seed)
    logw = strength * np.log(10.0) / scale
    p_win = np.exp(logw - logw.max())
    p_win /= p_win.sum()
    # Gumbel trick: sorting log-weights plus Gumbel noise samples a Plackett-Luce order
    u = logw[None, :] + rng.gumbel(size=(sims, len(strength)))
    pos = (-u).argsort(axis=1).argsort(axis=1) + 1
    return pd.DataFrame(
        {
            "p_win": p_win,
            "p_podium": (pos <= 3).mean(axis=0),
            "p_points": (pos <= 10).mean(axis=0),
            "expected_position": pos.mean(axis=0),
        }
    )


def run_elo(
    r: pd.DataFrame, settings: EloSettings | None = None, eras: dict[int, str] | None = None
):
    """Go through every race in time order. Returns {race key: ratings before that race}
    and {race key: chances before that race} (only drivers who started). ``eras``: season ->
    regulation era, to spot the first season of new rules."""
    elo = Elo(settings or EloSettings())
    eras = eras or {}
    before_ratings: dict[int, pd.DataFrame] = {}
    before_probs: dict[int, pd.DataFrame] = {}
    for k, race in r.groupby("k", sort=True):
        season = int(race["season"].iloc[0])
        elo.new_season(
            season, eras.get(season) is not None and eras.get(season) != eras.get(season - 1)
        )
        drivers, teams = race["driver_id"].tolist(), race["constructor_id"].tolist()
        before_ratings[k] = elo.ratings(drivers, teams)
        probs = plackett_luce(elo.strengths(drivers, teams), elo.s.scale)
        probs.insert(0, "driver_id", drivers)
        before_probs[k] = probs
        elo.update(race)
    return before_ratings, before_probs
