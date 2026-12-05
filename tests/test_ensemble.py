import numpy as np
import pandas as pd

from f1_forecast.ensemble import data as ed
from f1_forecast.ensemble.elo import Elo, EloSettings, plackett_luce
from f1_forecast.ensemble.gbm import normalise


def race(order, teams, season=2025, k=202501, status=None):
    return pd.DataFrame(
        {
            "k": k,
            "season": season,
            "driver_id": order,
            "constructor_id": teams,
            "actual_rank": np.arange(1, len(order) + 1),
            "status_class": status or ["finished"] * len(order),
        }
    )


def test_elo_winner_gains_and_team_shares():
    elo = Elo(EloSettings(k=40, team_share=0.5))
    elo.new_season(2025)
    elo.update(race(["a", "b", "c"], ["x", "y", "z"]))
    assert elo.driver["a"] > 0 > elo.driver["c"]
    assert elo.team["x"] > 0 > elo.team["z"]
    assert abs(sum(elo.driver.values())) < 1e-9  # zero-sum


def test_elo_ignores_mechanical_retirements():
    elo = Elo()
    elo.new_season(2025)
    elo.update(
        race(["a", "b", "c"], ["x", "y", "z"], status=["finished", "finished", "mechanical"])
    )
    assert "c" not in elo.driver


def test_elo_shrinks_between_seasons():
    elo = Elo(EloSettings(driver_carry=0.5, team_carry=0.25))
    elo.driver, elo.team, elo.season = {"a": 100.0}, {"x": 100.0}, 2025
    elo.new_season(2026)
    assert elo.driver["a"] == 50.0 and elo.team["x"] == 25.0


def test_plackett_luce_chances_add_up():
    p = plackett_luce(np.array([100.0, 0.0, -100.0, -200.0]), scale=120, sims=4000)
    assert abs(p["p_win"].sum() - 1) < 1e-9
    assert abs(p["p_podium"].sum() - 3) < 1e-9
    assert p["p_win"].iloc[0] > p["p_win"].iloc[1] > p["p_win"].iloc[2]


def test_normalise_caps_at_one():
    out = normalise(np.array([0.9, 0.8, 0.7, 0.05, 0.05]), 3)
    assert abs(out.sum() - 3) < 1e-9 and out.max() <= 1 + 1e-12


def test_features_use_only_earlier_races():
    results = pd.DataFrame(
        {
            "season": [2025] * 4,
            "round": [1, 1, 2, 2],
            "session_code": "R",
            "driver_id": ["a", "b", "a", "b"],
            "constructor_id": ["x", "y", "x", "y"],
            "grid": [1, 2, 2, 1],
            "position": [1, 2, 2, 1],
            "is_classified": "true",
            "points": [25, 18, 18, 25],
            "laps_completed": 50,
            "status_class": "finished",
        }
    )
    events = pd.DataFrame(
        {
            "season": [2025, 2025],
            "round": [1, 2],
            "circuit_id": ["c1", "c2"],
            "overtaking_difficulty": [3, 3],
            "passes_per_green_lap": [0.3, 0.3],
        }
    )
    r = ed.races(results, events)
    empty = pd.DataFrame(columns=["k", "driver_id", "fp_best", "fp_long", "quali_gap"])
    f = ed.race_features(r, ed.sprint_points(results), empty, empty, 202502, "post_quali")
    a = f.set_index("driver_id").loc["a"]
    assert a["form_finish"] == 1 and a["champ_points"] == 25  # round 1 only, not round 2
    assert a["grid"] == 2  # this weekend's grid is known after qualifying


def test_win_blend_sharpens_and_sums_to_one():
    from f1_forecast.ensemble.live import win_blend

    sim, gbm = np.array([0.4, 0.3, 0.2, 0.1]), np.array([0.25, 0.25, 0.25, 0.25])
    p = win_blend({"sim": sim, "gbm": gbm}, {"sim": 2.0, "gbm": 1.0}, {"sim": 1.0})
    assert abs(p.sum() - 1) < 1e-9 and p[0] > 0.4  # sharpened: the favourite more sure
    flat = win_blend({"sim": sim, "gbm": gbm}, {"sim": 1.0, "gbm": 1.0}, {"gbm": 1.0})
    assert np.allclose(flat, 0.25)


def test_blend_stage_keeps_totals_and_order():
    import pandas as pd

    from f1_forecast.ensemble.live import blend_stage, load_params

    ids = [f"d{i}" for i in range(6)]
    sim = pd.DataFrame(
        {
            "driver_id": ids,
            "p_win": [0.4, 0.3, 0.15, 0.1, 0.04, 0.01],
            "p_podium": [0.8, 0.7, 0.6, 0.5, 0.3, 0.1],
            "p_points": [1.0, 1.0, 1.0, 1.0, 1.0, 1.0],
            "expected_position": [2.0, 3, 4, 5, 6, 7],
            "p_pole": [0.3, 0.3, 0.2, 0.1, 0.05, 0.05],
        }
    )
    members = pd.DataFrame(index=ids[::-1])  # any order: matched by driver
    for c in ("p_win", "p_podium", "p_points", "expected_position", "p_pole"):
        for m in ("gbm", "elo"):
            members[f"{c}__{m}"] = sim.set_index("driver_id")[c].reindex(members.index)
    p = load_params()["stages"]["post_practice"]
    out = blend_stage(sim, members, p)
    assert list(out["driver_id"]) == ids
    assert abs(out["p_win"].sum() - 1) < 1e-9 and abs(out["p_podium"].sum() - 3) < 1e-9
    assert abs(out["p_pole"].sum() - 1) < 1e-9 and out["p_podium"].max() <= 1 + 1e-9
