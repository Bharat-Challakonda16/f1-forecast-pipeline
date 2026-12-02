from __future__ import annotations

import numpy as np
import pandas as pd

from f1_forecast.sim.field_inputs import (
    NEW_TEAM_SD,
    TESTING_SD,
    WINTER_CARRY,
    WINTER_SD,
    apply_field_effects,
    team_inputs,
)


def effects() -> pd.DataFrame:
    rows = []
    for kind in ("quali", "race"):
        rows += [
            # red bull: slow early, upgraded by round 3
            (kind, "car", "red_bull", None, None, None, 2026, 1, 0.0, 0.1, None),
            (kind, "car", "red_bull", None, None, None, 2026, 3, -0.8, 0.1, None),
            (kind, "car", "mercedes", None, None, None, 2026, 3, -1.0, 0.1, None),
            # williams last seen in 2025 only
            (kind, "car", "williams", None, None, None, 2025, 24, 0.5, 0.1, None),
            (kind, "car_type", "red_bull", None, None, "high", 2026, None, -0.2, 0.05, None),
            (kind, "skill", None, "max_verstappen", None, None, 2026, None, -0.7, 0.1, None),
            (kind, "skill", None, "hadjar", None, None, 2025, None, -0.2, 0.1, None),
            (
                kind,
                "driver_type",
                None,
                "max_verstappen",
                None,
                "high",
                None,
                None,
                -0.05,
                0.03,
                None,
            ),
            (
                kind,
                "driver_track",
                None,
                "max_verstappen",
                "suzuka",
                None,
                None,
                None,
                -0.15,
                0.05,
                6,
            ),
            (kind, "hyper:sigma_upgrade", None, None, None, None, None, None, 0.15, 0.01, None),
            (kind, "hyper:sigma_walk", None, None, None, None, None, None, 0.1, 0.01, None),
        ]
    cols = [
        "kind",
        "effect",
        "constructor_id",
        "driver_id",
        "circuit_id",
        "speed_profile",
        "season",
        "round",
        "value",
        "std_err",
        "n_samples",
    ]
    return pd.DataFrame(rows, columns=cols)


def frames():
    drivers = pd.DataFrame(
        {
            "driver_id": ["max_verstappen", "hadjar", "rookie"],
            "constructor_id": ["red_bull", "red_bull", "williams"],
        }
    )
    teams = pd.DataFrame({"constructor_id": ["red_bull", "williams", "newteam"]})
    return drivers, teams


def test_latest_round_and_track_bonus():
    d, t = apply_field_effects(
        effects(), *frames(), season=2026, circuit_id="suzuka", speed_profile="high"
    )
    t = t.set_index("constructor_id")
    d = d.set_index("driver_id")
    assert t.loc["red_bull", "car_race"] == -0.8  # the upgraded car, not the early one
    assert t.loc["red_bull", "track_adj_race"] == -0.2
    assert np.isclose(t.loc["red_bull", "car_race_se"], np.hypot(0.1, 0.15))
    # Verstappen at Suzuka: skill + high-speed bonus + Suzuka bonus
    assert np.isclose(d.loc["max_verstappen", "race_pace"], -0.7 - 0.05 - 0.15)
    assert d.loc["max_verstappen", "race_track_visits"] == 6


def test_new_season_rookie_and_new_team():
    d, t = apply_field_effects(
        effects(), *frames(), season=2026, circuit_id="monza", speed_profile="high"
    )
    t = t.set_index("constructor_id")
    d = d.set_index("driver_id")
    # williams: last season's car (the only 2025 car, so no gap to shrink), rule-change winter
    # uncertainty (2026), no track adjustment carried over
    assert np.isclose(t.loc["williams", "car_quali"], 0.5)
    carry, sd = WINTER_CARRY["quali"][1], WINTER_SD["quali"][1]
    assert np.isclose(t.loc["williams", "car_quali_se"], np.hypot(carry * 0.1, sd))
    assert t.loc["williams", "track_adj_quali"] == 0.0
    assert t.loc["newteam", "car_quali_se"] == NEW_TEAM_SD
    # hadjar carried one season with drift; rookie at the prior
    assert np.isclose(d.loc["hadjar", "quali_pace_se"], np.hypot(0.1, 0.1))
    assert d.loc["rookie", "quali_pace"] == 0.0 and d.loc["rookie", "quali_pace_se"] == 0.3


def cars(rows) -> pd.DataFrame:
    return pd.DataFrame(
        [
            {
                "effect": "car",
                "constructor_id": t,
                "season": s,
                "round": r,
                "value": v,
                "std_err": 0.1,
                "speed_profile": None,
            }
            for t, s, r, v in rows
        ]
    )


def test_normal_winter_shrinks_gaps_to_the_field():
    e = cars([("fast", 2026, 22, -1.0), ("slow", 2026, 22, 1.0), ("fast", 2026, 10, 0.0)])
    out = team_inputs(e, ["fast", "slow"], 2027, None, "race").set_index("constructor_id")
    carry, sd = WINTER_CARRY["race"][0], WINTER_SD["race"][0]
    assert np.isclose(out.loc["fast", "car"], -carry)  # field level 0, gap -1.0 shrunk
    assert np.isclose(out.loc["slow", "car"], carry)
    assert np.isclose(out.loc["fast", "car_se"], np.hypot(carry * 0.1, sd))
    assert set(out["source"]) == {"last_season"}


def test_rule_change_winter_keeps_more_order_but_is_less_certain():
    e = cars([("fast", 2021, 22, -1.0), ("slow", 2021, 22, 1.0)])
    reset = team_inputs(e, ["fast"], 2022, None, "race").iloc[0]
    e2 = cars([("fast", 2022, 22, -1.0), ("slow", 2022, 22, 1.0)])
    normal = team_inputs(e2, ["fast"], 2023, None, "race").iloc[0]
    assert reset["car"] < normal["car"]  # more of the gap kept (more negative = faster)
    assert reset["car_se"] > normal["car_se"]


def test_renamed_team_continues_its_predecessor():
    e = cars([("sauber", 2025, 24, 0.8), ("mclaren", 2025, 24, -0.8)])
    out = team_inputs(e, ["audi", "cadillac"], 2026, None, "race").set_index("constructor_id")
    assert np.isclose(out.loc["audi", "car"], WINTER_CARRY["race"][1] * 0.8)
    assert out.loc["audi", "source"] == "last_season"
    assert out.loc["cadillac", "car_se"] == NEW_TEAM_SD  # genuinely new: slow, very uncertain
    assert out.loc["cadillac", "car"] > out.loc["audi", "car"]


FIVE = ["a", "b", "c", "d", "e"]


def test_testing_moves_cars_after_a_rule_change_only():
    e = cars([(t, 2025, 24, v) for t, v in zip(FIVE, [-1.0, -0.5, 0.0, 0.5, 1.0], strict=True)])
    # testing says "e" is quickest, "a" slowest; mean gap 0 so the level is unchanged
    testing = dict(zip(FIVE, [1.0, 0.5, 0.0, -0.5, -1.0], strict=True))
    before = team_inputs(e, FIVE, 2026, None, "race").set_index("constructor_id")
    after = team_inputs(e, FIVE, 2026, None, "race", testing).set_index("constructor_id")
    sd_p, sd_t = before.loc["e", "car_se"], TESTING_SD["race"]
    w = sd_p**2 / (sd_p**2 + sd_t**2)
    assert 0.5 < w < 0.8  # rule change: last season is a poor guide, testing trusted more
    assert np.isclose(
        after.loc["e", "car"], before.loc["e", "car"] + w * (-1.0 - before.loc["e", "car"])
    )
    assert after.loc["e", "car_se"] < min(sd_p, sd_t)
    assert np.isclose(after["car"].mean(), before["car"].mean())  # order moves, level doesn't
    assert set(after["source"]) == {"last_season+testing"}
    # a normal winter: testing is not used (the carry-over alone was more accurate)
    e2 = cars([(t, 2026, 24, v) for t, v in zip(FIVE, [-1.0, -0.5, 0.0, 0.5, 1.0], strict=True)])
    normal = team_inputs(e2, FIVE, 2027, None, "race", testing)
    assert set(normal["source"]) == {"last_season"}
    # too few teams tested: nothing changes
    few = team_inputs(e, FIVE, 2026, None, "race", {"a": 1.0, "b": 0.0})
    assert np.allclose(few["car"], before["car"])


def test_testing_places_a_new_team_even_in_a_normal_winter():
    e = cars([(t, 2026, 24, v) for t, v in zip(FIVE, [-1.0, -0.5, 0.0, 0.5, 1.0], strict=True)])
    testing = {**dict(zip(FIVE, [-1.0, -0.5, 0.0, 0.5, 1.0], strict=True)), "new": -0.2}
    out = team_inputs(e, [*FIVE, "new"], 2027, None, "race", testing).set_index("constructor_id")
    assert out.loc["new", "source"] == "new_team+testing"
    assert out.loc["new", "car"] < 1.0  # pulled from +2% toward its quick testing
    assert out.loc["new", "car_se"] < NEW_TEAM_SD
    assert out.loc["a", "source"] == "last_season"


def test_second_season_driver_gets_young_step():
    e = effects()
    extra = []
    for kind in ("quali", "race"):
        extra += [
            {"kind": kind, "effect": "debut", "driver_id": "hadjar", "value": 2025.0},
            {"kind": kind, "effect": "hyper:sigma_young[0]", "value": 0.3},
            {"kind": kind, "effect": "hyper:drift_young[0]", "value": -0.2},
        ]
    e = pd.concat([e, pd.DataFrame(extra)], ignore_index=True)
    d, _ = apply_field_effects(e, *frames(), season=2026, circuit_id="monza", speed_profile="high")
    h = d.set_index("driver_id").loc["hadjar"]
    assert np.isclose(h["quali_pace"], -0.2 - 0.2)  # 2025 level + mean 2nd-year improvement
    assert np.isclose(h["quali_pace_se"], np.hypot(0.1, 0.3))


def test_scale_retirements_matches_field_rate_and_keeps_order():
    from f1_forecast.sim.inputs import LAP1_RETIRE_SHARE, scale_retirements

    drivers = pd.DataFrame(
        {
            "driver_id": ["a", "b", "c", "d"],
            "constructor_id": ["x", "x", "y", "y"],
            "error_rate": [0.06, 0.08, 0.06, 0.04],
        }
    )
    teams = pd.DataFrame({"constructor_id": ["x", "y"], "reliability_dnf_rate": [0.10, 0.20]})
    d, t, factor = scale_retirements(drivers, teams, field_rate=0.12, lap1_prob=0.4)
    rel = d["constructor_id"].map(t.set_index("constructor_id")["reliability_dnf_rate"])
    lap1 = 0.4 * LAP1_RETIRE_SHARE / 4
    assert np.isclose((rel + d["error_rate"]).mean() + lap1, 0.12)
    assert factor < 1
    assert t["reliability_dnf_rate"].iloc[1] > t["reliability_dnf_rate"].iloc[0]  # order kept
