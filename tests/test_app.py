"""Smoke test: every page of the Streamlit app renders without errors on sample data."""

from __future__ import annotations

import json
from pathlib import Path

import pytest

st_testing = pytest.importorskip("streamlit.testing.v1")

APP = Path(__file__).resolve().parent.parent / "app"
PAGES = [
    "streamlit_app.py",
    "views/next_race.py",
    "views/championship.py",
    "views/accuracy.py",
    "views/about.py",
    "views/drivers.py",
    "views/whatif.py",
    "views/rules_lab.py",
    "views/replay.py",
    "views/ask.py",
]


def driver(d, team, color, p):
    return {
        "driver_id": d,
        "code": d[:3].upper(),
        "full_name": d.title(),
        "constructor_id": team,
        "team_name": team.title(),
        "team_color": color,
        "p_pole": p,
        "p_top3_grid": p,
        "expected_grid": 3.0,
        "p_win": p,
        "p_podium": min(1, 2 * p),
        "p_points": 0.9,
        "p_dnf": 0.1,
        "expected_position": 4.0,
        "expected_points": 10.0,
    }


@pytest.fixture
def site_data(tmp_path, monkeypatch):
    out = tmp_path / "site_data"
    out.mkdir()
    drivers = [driver("alpha", "red", "FF0000", 0.6), driver("beta", "blue", None, 0.4)]
    files = {
        "meta": {
            "generated_at": "2026-11-27T10:00:00Z",
            "model_version": "sim_v7",
            "sims": 100,
            "latest_stage": "post_practice",
        },
        "next_race": {
            "event": {
                "season": 2026,
                "round": 22,
                "event_name": "Test Grand Prix",
                "circuit_id": "x",
                "circuit_name": "Test Circuit",
                "country": "Nowhere",
                "race_date": "2026-11-29",
                "is_sprint": False,
            },
            "stages": [
                {"stage": "pre_weekend", "label": "Before the weekend"},
                {"stage": "post_practice", "label": "After practice"},
            ],
            "latest_stage": "post_practice",
            "forecasts": {"pre_weekend": drivers, "post_practice": drivers},
            "strategies": {"alpha": [{"strategy": "M-H", "share": 0.6}]},
            "weather": {
                "p_wet_quali": 0.12,
                "p_wet_race": 0.2,
                "track_temp_c": 31.4,
                "track_temp_source": "forecast",
                "sessions": [
                    {
                        "session": "Race",
                        "p_wet": 0.2,
                        "p_climate": 0.15,
                        "forecast_mm": 1.2,
                        "lead_days": 2,
                        "source": "live",
                    }
                ],
            },
            "news": {
                "grid_penalties": [
                    {
                        "driver_id": "alpha",
                        "kind": "grid_places",
                        "places": 3,
                        "reason": "impeding",
                        "url": "https://fia.test/1",
                    }
                ],
                "upgrades": [
                    {
                        "constructor_id": "t1",
                        "n_parts": 1,
                        "part_no": 1,
                        "component": "Floor",
                        "area": "floor",
                        "reason": "performance",
                        "url": "https://fia.test/2",
                    },
                    {"constructor_id": "t2", "n_parts": 0, "url": "https://fia.test/2"},
                ],
                "headlines": [
                    {
                        "kind": "injury_illness",
                        "driver_id": "alpha",
                        "title": "Alpha $2m [doubt]",
                        "url": "https://news.test/1",
                        "site": "autosport",
                    }
                ],
            },
        },
        "season": {
            "season": 2026,
            "drivers": [
                {
                    "driver_id": "alpha",
                    "full_name": "Alpha",
                    "current_points": 100,
                    "expected_points": 120,
                    "points_p05": 105,
                    "points_p95": 140,
                    "p_title": 0.7,
                    "p_top3": 1.0,
                }
            ],
            "constructors": [
                {
                    "constructor_id": "red",
                    "team_name": "Red",
                    "current_points": 200,
                    "expected_points": 230,
                    "points_p05": 210,
                    "points_p95": 250,
                    "p_title": 0.8,
                    "p_top3": 1.0,
                }
            ],
            "remaining_events": [{"round": 22, "event_name": "Test Grand Prix"}],
        },
        "accuracy": [
            {"season": 2026, "stage": s, "method": m, "metric": k, "value": 0.5, "n_events": 21}
            for s in ("pre_weekend", "post_practice", "qualifying")
            for m in ("model", "championship")
            for k in ("log_loss_win", "winner_hit", "log_loss_pole")
        ],
    }
    files["drivers"] = [
        {
            "driver_id": "alpha",
            "full_name": "Alpha",
            "constructor_id": "red",
            "team_name": "Red",
            "team_color": "FF0000",
            "traits": [
                {
                    "trait": "quali_pace",
                    "value": -0.3,
                    "se": 0.1,
                    "grid_rank": 1,
                    "grid_size": 2,
                    "verdict": "clearly better",
                    "data": "lots of data",
                },
                {
                    "trait": "wet_skill",
                    "value": 0.0,
                    "se": 0.2,
                    "grid_rank": 2,
                    "grid_size": 2,
                    "verdict": "not clear",
                    "data": "little data",
                },
            ],
        }
    ]
    brief = {"headline": "Alpha leads", "body": "Alpha wins 60%.", "key_points": ["a", "b", "c"]}
    files["insights"] = {
        "race_brief": {"event": "2026 Test Grand Prix", "stages": {"post_practice": brief}},
        "reviews": [
            {
                "race": "2026 Last GP",
                "headline": "Close",
                "verdict": "mixed",
                "body": "We were close.",
            }
        ],
        "title": {"drivers": {"headline": "Alpha champion", "body": "Done."}},
        "drivers": {
            "alpha": {
                "summary": "Fast.",
                "strengths": ["qualifying"],
                "weaknesses": [],
                "uncertainty": "Wet unknown.",
            }
        },
    }
    # rules lab: one small calibrated track and two teams' fingerprints
    k = [0.0] * 200 + [0.02 * (1 - abs(x)) for x in [i / 20 - 1 for i in range(41)]] + [0.0] * 100
    files["rules_lab"] = {
        "baseline": "2025 cars",
        "next_circuit": "x",
        "fingerprint_season": 2026,
        "tracks": {
            "x": {
                "season": 2025,
                "real_lap_s": 30.0,
                "trace_r": 0.98,
                "car": {
                    "mass_kg": 800,
                    "power_kw": 700,
                    "mu": 1.8,
                    "cla": 4.5,
                    "cda": 1.2,
                    "traction": 0.6,
                    "braking": 0.6,
                    "drs_drag": 0.8,
                },
                "s": [5.0 * i for i in range(len(k))],
                "k": k,
                "drs": [1.0 if v == 0 else 0.0 for v in k],
            }
        },
        "fingerprints": {"t1": {"straight_kph": 2.0}, "t2": {"low_speed_corner_kph": 1.5}},
        "presets": {"Lighter": {"mass_kg": -50, "notes": ["test"]}},
    }
    for name, obj in files.items():
        (out / f"{name}.json").write_text(json.dumps(obj))
    import sys

    monkeypatch.syspath_prepend(str(APP))
    sys.modules.pop("lib", None)
    import lib

    monkeypatch.setattr(lib, "DATA_DIR", out)
    lib.load.clear()
    return out


@pytest.mark.parametrize("page", PAGES)
def test_page_renders(site_data, page):
    at = st_testing.AppTest.from_file(str(APP / page), default_timeout=30)
    at.run()
    assert not at.exception, at.exception
