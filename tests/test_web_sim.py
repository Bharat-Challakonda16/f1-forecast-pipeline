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
