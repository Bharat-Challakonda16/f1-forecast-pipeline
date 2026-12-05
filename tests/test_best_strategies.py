"""Best tyre plans for the Forecast page (predict/live.py best_strategies)."""

from types import SimpleNamespace

import numpy as np

from f1_forecast.predict.live import best_strategies


def test_plans_ranked_by_places_gained_against_the_drivers_own_average():
    rng = np.random.default_rng(1)
    sims, drivers = 4000, 10
    lab = rng.choice(["S-M", "M-H", "S-M-H", "wet"], size=(sims, drivers), p=[0.4, 0.4, 0.15, 0.05])
    # the base order is the car (driver 0 fastest); M-H is worth about a place
    score = np.arange(drivers)[None, :] + rng.normal(0, 2, (sims, drivers)) - (lab == "M-H")
    pos = score.argsort(axis=1).argsort(axis=1) + 1
    race = SimpleNamespace(position=pos, dnf=np.zeros_like(pos, bool), strategy=lab)
    out = best_strategies(race)
    assert [r["strategy"] for r in out][0] == "M-H" and out[0]["places_gained"] > 0.3
    assert all(r["strategy"] != "wet" for r in out)  # rain races aren't a tyre plan
    assert {r["strategy"]: r["stops"] for r in out}["S-M-H"] == 2
    assert 0 < out[0]["win_share"] < 1


def test_no_races_no_plans():
    race = SimpleNamespace(
        position=np.zeros((0, 3)), dnf=np.zeros((0, 3), bool), strategy=np.zeros((0, 3), str)
    )
    assert best_strategies(race) == []
