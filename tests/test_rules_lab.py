"""Rules lab engine and its AI translation (Phase 7)."""

from __future__ import annotations

from types import SimpleNamespace

import numpy as np
import pandas as pd

from f1_forecast.ai.llm import Spend
from f1_forecast.ai.rules import RuleIdea, interpret, to_rule_change
from f1_forecast.sim import rules_lab as lab
from f1_forecast.sim.lapsim import Car


def track(kind: str) -> lab.LabTrack:
    """'power': long straights, 'twisty': short straights and tight corners."""
    if kind == "power":
        parts = [(2000, 0), (150, 1 / 60), (1500, 0), (150, 1 / 50)]
    else:
        parts = [(300, 0), (120, 1 / 30), (250, 0), (150, 1 / 40), (200, 0), (100, 1 / 25)]
    k = []
    for length, peak in parts:
        n = int(length / 5)
        k += [0.0] * n if peak == 0 else list(peak * (1 - np.abs(np.linspace(-1, 1, n))))
    k = np.array(k)
    drs = (k == 0).astype(float)
    return lab.LabTrack(kind, np.arange(len(k)) * 5.0, k, drs, Car(drs_drag=0.8))


TRACKS = {"power": track("power"), "twisty": track("twisty")}


def test_presets_are_valid():
    for name, rc in lab.PRESETS.items():
        assert rc.problems() == [], name
        assert not rc.is_empty()


def test_apply_scales_every_car_property():
    car = Car(cla=4.0, cda=1.0, power_kw=700, mu=1.8, mass_kg=800, drs_drag=0.8)
    new = lab.apply(
        car,
        lab.RuleChange(
            downforce_pct=-30,
            drag_pct=10,
            power_pct=5,
            grip_pct=-5,
            mass_kg=-30,
            drs_effect_pct=-100,
        ),
    )
    assert np.isclose(new.cla, 2.8) and np.isclose(new.cda, 1.1) and np.isclose(new.power_kw, 735)
    assert np.isclose(new.mu, 1.71) and new.mass_kg == 770
    assert new.drs_drag == 1.0  # no DRS: no drag saved


def test_physics_makes_sense_across_tracks():
    lighter = lab.circuit_effects(TRACKS, lab.RuleChange(mass_kg=-50)).set_index("circuit_id")
    assert (lighter["delta_s"] < 0).all()
    no_drs = lab.circuit_effects(TRACKS, lab.RuleChange(drs_effect_pct=-100)).set_index(
        "circuit_id"
    )
    assert no_drs.loc["power", "delta_s"] > no_drs.loc["twisty", "delta_s"] > 0
    less_df = lab.circuit_effects(TRACKS, lab.RuleChange(downforce_pct=-30)).set_index("circuit_id")
    assert (less_df["delta_s"] > 0).all()
    # long straights: same top speed (downforce changes nothing there); short ones: lower,
    # because the car leaves the corners slower
    assert less_df.loc["power", "top_after_kph"] >= less_df.loc["power", "top_before_kph"] - 1e-6
    assert less_df.loc["twisty", "top_after_kph"] < less_df.loc["twisty", "top_before_kph"]
    empty = lab.circuit_effects(TRACKS, lab.RuleChange())
    assert np.allclose(empty["delta_s"], 0)


def test_team_effects_relative_to_the_field():
    fps = {
        "straights": {"straight_kph": 4.0},
        "corners": {
            "low_speed_corner_kph": 3,
            "medium_speed_corner_kph": 3,
            "high_speed_corner_kph": 3,
            "straight_kph": -2.0,
        },
    }
    te = lab.team_effects(TRACKS["power"], fps, lab.RuleChange(drs_effect_pct=-100))
    assert set(te["constructor_id"]) == {"straights", "corners"}
    assert te.loc[te.constructor_id == "straights", "gap_before_s"].iloc[0] < 0  # faster car


def test_race_scenario():
    sc = lab.race_scenario(lab.RuleChange(overtaking_pct=30, tyre_wear_pct=-50), {"a": -0.1})
    assert sc.overtaking_factor == 1.3 and sc.tyre_wear_factor == 0.5
    assert sc.team_pace_s == {"a": -0.1}
    assert lab.race_scenario(lab.RuleChange(downforce_pct=-10)).overtaking_factor is None


def test_payload_round_trip():
    models = pd.DataFrame(
        {
            "circuit_id": "x",
            "i": range(4),
            "s_m": [0, 5, 10, 15],
            "k_eff": [0, 0.01, 0.02, 0],
            "drs_share": [1, 0, 0, 1],
        }
    )
    calib = pd.DataFrame(
        [
            {
                "circuit_id": "x",
                "season": 2025,
                "real_lap_s": 80.0,
                "trace_r": 0.98,
                "mass_kg": 800,
                "power_kw": 700,
                "mu": 1.8,
                "cla": 4.5,
                "cda": 1.2,
                "traction": 0.6,
                "braking": 0.6,
                "drs_drag": 0.8,
            }
        ]
    )
    t = lab.tracks_from_payload(lab.tracks_payload(models, calib))["x"]
    assert t.car.cda == 1.2 and list(t.drs) == [1, 0, 0, 1] and t.s[-1] == 15


# --------------------------------------------------------------------------- AI


def idea(**kw) -> RuleIdea:
    base = dict(understood=True, summary="s", assumptions=["a"], needs_amount=False)
    return RuleIdea(**{**base, **kw})


def test_to_rule_change_scales_and_clips():
    rc, clipped = to_rule_change(idea(downforce_pct=15, drag_pct=10, needs_amount=True), "large")
    assert rc.downforce_pct == 30 and rc.drag_pct == 20 and not clipped
    rc, _ = to_rule_change(idea(downforce_pct=15, needs_amount=False), "large")
    assert rc.downforce_pct == 15  # a sized idea isn't rescaled
    rc, clipped = to_rule_change(idea(mass_kg=-400))
    assert rc.mass_kg == lab.LIMITS["mass_kg"][0] and clipped
    assert rc.problems() == []


def test_interpret_uses_the_fast_model():
    calls = []

    class Fake:
        def __init__(self):
            self.messages = self

        def parse(self, **kw):
            calls.append(kw)
            out = idea(drs_effect_pct=-100, overtaking_pct=-30)
            return SimpleNamespace(
                parsed_output=out,
                stop_reason="end_turn",
                usage=SimpleNamespace(input_tokens=800, output_tokens=150),
            )

    it = interpret(Fake(), Spend(), "What if DRS was banned? " + "x" * 1000)
    assert it.drs_effect_pct == -100
    assert calls[0]["model"] == "claude-haiku-5-5"
    assert len(calls[0]["messages"][0]["content"]) < 400  # idea cut to 300 characters
