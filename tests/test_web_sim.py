"""The simulator API the website runs in the browser (Phase 8, sim/web.py).

Fixtures: a published sim_inputs.json (2026 Abu Dhabi, before the weekend) and two tracks
of rules_lab.json.
"""

from __future__ import annotations

import json
from pathlib import Path

import pytest

from f1_forecast.sim import web

DATA = Path(__file__).parent / "data"


@pytest.fixture(scope="module")
def info():
    return json.loads(
        web.load(
            (DATA / "sim_inputs.json").read_text(encoding="utf-8"),
            (DATA / "rules_lab.json").read_text(encoding="utf-8"),
        )
    )


def test_load_describes_the_controls(info):
    assert len(info["drivers"]) >= 20 and len(info["teams"]) >= 10
    assert {"id", "name", "team"} <= set(info["drivers"][0])
    assert "pace_s" in info["limits"]["scenario"] and "downforce_pct" in info["limits"]["rules"]
    assert info["rules"]["next_circuit"] in info["rules"]["tracks"]


def test_whatif_runs_and_checks_input(info):
    star = info["drivers"][0]["id"]
    out = json.loads(web.whatif(json.dumps({"not_starting": [star]}), sims=200))
    rows = {r["driver_id"]: r for r in out["rows"]}
    assert rows[star]["p_win_after"] == 0.0
    assert abs(sum(r["p_win_after"] for r in out["rows"]) - 1) < 0.02
    bad = json.loads(web.whatif(json.dumps({"driver_pace_s": {"nobody": -9}})))
    assert any("unknown driver" in p for p in bad["problems"])
    assert any("beyond" in p for p in bad["problems"])
    assert json.loads(web.whatif("{}"))["problems"] == ["no changes"]


def test_replay_is_lap_by_lap(info):
    r = json.loads(web.replay(3))
    assert r["laps"] == len(r["pos"]) - 1 and len(r["pos"][0]) == r["n"]
    assert sorted(r["pos"][0]) == list(range(1, r["n"] + 1))  # the grid
    assert r["lines"][0]["text"].startswith("Lights out")
    assert r["lines"][-1]["text"].startswith("Chequered flag")
    assert json.loads(web.replay(203))["i"] == 3  # wraps around the 200 races


def test_rules_lab(info):
    fx = json.loads(web.rules_effects(json.dumps({"mass_kg": -50})))
    assert len(fx["rows"]) == 2 and all(r["delta_s"] < 0 for r in fx["rows"])
    teams = json.loads(web.rules_teams(json.dumps({"drs_effect_pct": -100}), "monaco"))
    assert len(teams["rows"]) >= 10
    race = json.loads(web.rules_race(json.dumps({"overtaking_pct": 50}), sims=200))
    assert abs(sum(r["p_win_after"] for r in race["rows"]) - 1) < 0.02
    assert json.loads(web.rules_effects(json.dumps({"mass_kg": -900})))["problems"]
    assert json.loads(web.rules_teams("{}", "nowhere"))["problems"]


def test_labs_start_from_the_published_chances():
    """The what-if's "before" is exactly the published forecast; the change moves it."""
    import pandas as pd

    df = pd.DataFrame(
        {
            "driver_id": ["a", "b", "c", "d"],
            "p_win_before": [0.5, 0.3, 0.15, 0.05],
            "p_win_after": [0.0, 0.5, 0.35, 0.15],  # "a" doesn't start
            "p_podium_before": [0.9, 0.8, 0.7, 0.6],
            "p_podium_after": [0.0, 1.0, 1.0, 1.0],
        }
    )
    pub = {
        "a": {"p_win": 0.2, "p_podium": 0.7},
        "b": {"p_win": 0.6, "p_podium": 0.9},
        "c": {"p_win": 0.1, "p_podium": 0.8},
        "d": {"p_win": 0.1, "p_podium": 0.6},
    }
    out = web.align(df, pub).set_index("driver_id")
    for d, v in pub.items():
        assert out.loc[d, "p_win_before"] == pytest.approx(v["p_win"])
        assert out.loc[d, "p_podium_before"] == pytest.approx(v["p_podium"])
    assert out.loc["a", "p_win_after"] < 1e-6 and out["p_win_after"].sum() == pytest.approx(1)
    assert out["p_podium_after"].sum() == pytest.approx(3) and out["p_podium_after"].max() <= 1
    assert out.loc["b", "p_win_after"] > out.loc["c", "p_win_after"]
    assert web.align(df, {}).equals(df)  # nothing published: the simulator's own


def test_replay_winners_follow_the_published_chances():
    reps = [{"driver_ids": ["a", "b"], "final": [1, 2] if i < 80 else [2, 1]} for i in range(100)]
    picked = web.pick_replays(reps, {"a": {"p_win": 0.3}, "b": {"p_win": 0.7}})
    share_b = sum(web.winner(r) == "b" for r in picked) / len(picked)
    assert len(picked) == 100 and 0.6 < share_b < 0.8  # 20% in the simulations -> ~70%
    assert web.pick_replays(reps, {}) is reps


def test_predicted_race_matches_the_forecast():
    ids = ["a", "b", "c", "d"]
    reps = [
        {"driver_ids": ids, "final": [2, 1, 3, 4]},  # b wins
        {"driver_ids": ids, "final": [1, 4, 3, 2]},  # a wins, podium a d c
        {"driver_ids": ids, "final": [1, 2, 3, 4]},  # a wins, podium a b c: our order
    ]
    pub = {
        "a": {"p_win": 0.5, "p_podium": 0.9},
        "b": {"p_win": 0.3, "p_podium": 0.8},
        "c": {"p_win": 0.15, "p_podium": 0.7},
        "d": {"p_win": 0.05, "p_podium": 0.6},
    }
    assert web.predicted_index(reps, pub) == 2
    assert web.predicted_index(reps, {}) == 0


def test_predicted_replay_is_served(info):
    i = json.loads(web.predicted())["i"]
    assert json.loads(web.replay(i))["winner"]
