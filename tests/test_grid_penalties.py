"""Known grid penalties: merged, carried in the bundle, applied once (Phase 6)."""

from __future__ import annotations

from datetime import date

import numpy as np
import pandas as pd

from f1_forecast.predict.live import known_penalties
from f1_forecast.sim import scenario
from f1_forecast.sim.inputs import EventInputs
from f1_forecast.sim.weekend import apply_grid_penalties


def test_merge_penalties_adds_up_and_caps_at_back_of_grid():
    assert scenario.merge_penalties({"a": 3}, {"a": 5, "b": 2}, None) == {"a": 8, "b": 2}
    assert scenario.merge_penalties({"a": 99}, {"a": 3}) == {"a": 99}
    assert scenario.merge_penalties() == {}


def test_known_penalties_from_news():
    news = {
        "grid_penalties": [
            {"driver_id": "camara", "places": 3},
            {"driver_id": "camara", "places": 5},
            {"driver_id": "perez", "places": 99},
        ]
    }
    assert known_penalties(news) == {"camara": 8, "perez": 99}
    assert known_penalties({}) == {}


def bundle(**kw) -> scenario.Bundle:
    ev = EventInputs(
        season=2026,
        round=22,
        as_of=date(2026, 11, 27),
        circuit={"laps": 57},
        drivers=pd.DataFrame({"driver_id": ["a", "b", "c"], "constructor_id": ["t", "t", "u"]}),
        teams=pd.DataFrame({"constructor_id": ["t", "u"]}),
        tyres=pd.DataFrame({"compound": ["MEDIUM"]}),
    )
    return scenario.Bundle(ev=ev, stage="post_quali", grid=np.array([1, 2, 3]), **kw)


def test_bundle_round_trip_keeps_penalties():
    b = scenario.Bundle.from_dict(bundle(grid_penalties={"a": 3}).to_dict())
    assert b.grid_penalties == {"a": 3}
    assert list(b.grid) == [1, 2, 3]  # the qualifying order, not the penalised grid
    # bundles written before Phase 6 have no penalties
    d = bundle().to_dict()
    del d["grid_penalties"]
    assert scenario.Bundle.from_dict(d).grid_penalties == {}


def test_run_applies_known_plus_scenario_penalties(monkeypatch):
    seen = {}
    monkeypatch.setattr(scenario, "simulate_weekend", lambda ev, sims, **kw: seen.update(kw))
    scenario.run(bundle(grid_penalties={"a": 3}), 10, {"a": 2, "b": 1})
    assert seen["grid_penalties"] == {"a": 5, "b": 1}
    scenario.run(bundle(), 10)
    assert seen["grid_penalties"] is None


def test_penalised_driver_drops_back():
    grid = apply_grid_penalties(np.array([1, 2, 3, 4]), ["a", "b", "c", "d"], {"a": 2})
    assert list(grid) == [3, 1, 2, 4]
