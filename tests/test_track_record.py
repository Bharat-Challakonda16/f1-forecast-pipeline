"""Live track record: published forecasts scored against results (Phase 9)."""

from __future__ import annotations

import numpy as np
import pandas as pd

from f1_forecast.predict import track_record as tr
from f1_forecast.predict.track_record import actual_ranks, score_stage, summarise

IDS = [f"d{i}" for i in range(12)]


def result(order: list[str], retired: list[str] = ()) -> pd.DataFrame:
    pos = {d: i + 1 for i, d in enumerate(order)}
    return pd.DataFrame(
        {
            "driver_id": IDS,
            "position": [np.nan if d in retired else pos.get(d) for d in IDS],
            "finished": [d not in retired for d in IDS],
        }
    )


def pred(p_win: list[float]) -> pd.DataFrame:
    pw = np.array(p_win, float)
    return pd.DataFrame({"driver_id": IDS, "p_win": pw, "p_podium": np.minimum(1, 3 * pw)})


def test_retired_drivers_rank_after_the_classified_ones():
    r = actual_ranks(result([d for d in IDS if d != "d0"], retired=["d0"]))
    assert r["d1"] == 1 and r["d0"] == 12


def test_score_stage_favourite_winner_and_podium():
    p = pred([0.4, 0.3, 0.1] + [0.2 / 9] * 9)
    s = score_stage(p, actual_ranks(result(["d1", "d0", "d5", *IDS[2:5], *IDS[6:]])))
    assert s["favourite"] == "d0" and not s["winner_hit"] and s["favourite_finished"] == 2
    assert s["winner_win_pct"] == 30 and s["winner_model_rank"] == 2
    assert s["podium_hits"] == 2  # d0 and d1 picked and on the podium, d2 not
    assert np.isclose(s["log_loss_win"], -np.log(0.3), atol=1e-3)


def test_score_stage_needs_a_full_field():
    assert score_stage(pred([0.5] * 2 + [0] * 10).head(5), actual_ranks(result(IDS))) is None


def test_summary_per_stage_with_backtest_reference():
    stages = [
        {"stage": "pre_weekend", "winner_hit": True, "podium_hits": 2, "log_loss_win": 1.0},
        {"stage": "post_quali", "winner_hit": False, "podium_hits": 3, "log_loss_win": 2.0},
    ]
    races = [{"stages": stages}, {"stages": stages[:1]}]
    s = summarise(races, {"pre_weekend": {"log_loss_win": 1.6}})
    assert s["pre_weekend"] == {
        "races": 2,
        "favourite_won": 2,
        "podium_hits_pct": 67,
        "log_loss_win": 1.0,
        "backtest": {"log_loss_win": 1.6},
    }
    assert s["post_quali"]["races"] == 1 and "post_practice" not in s


def test_compare_models_head_to_head_on_shared_races():
    def s(stage, mv, hit, ll):
        return {
            "stage": stage,
            "model_version": mv,
            "winner_hit": hit,
            "podium_hits": 2,
            "log_loss_win": ll,
        }

    races = [
        {
            "stages": [s("post_quali", "sim_v12", True, 1.0)],
            "shadows": [
                s("post_quali", "sim_v11", False, 2.0),
                s("post_quali", "ai_v1", True, 0.5),
            ],
        },
        {
            "stages": [s("post_quali", "sim_v12", False, 3.0)],
            "shadows": [s("post_quali", "sim_v11", False, 1.0)],
        },  # no AI here
    ]
    out = {r["model_version"]: r for r in tr.compare_models(races)["post_quali"]}
    assert set(out) == {"sim_v11", "ai_v1"}
    assert out["ai_v1"]["races"] == 1 and out["ai_v1"]["published"]["log_loss_win"] == 1.0
    assert out["sim_v11"]["races"] == 2 and out["sim_v11"]["published"]["log_loss_win"] == 2.0
