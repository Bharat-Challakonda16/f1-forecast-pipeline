from __future__ import annotations

import json
from types import SimpleNamespace

import numpy as np
import pandas as pd
import pytest

from f1_forecast.ai import facts as fx
from f1_forecast.ai.grounding import numbers_in_text, unsupported_numbers
from f1_forecast.ai.llm import Spend, write
from f1_forecast.predict.drivers import driver_profiles, verdict
from f1_forecast.predict.review import review_facts
from f1_forecast.predict.scenarios import championship_scenarios, max_points_left

pydantic = pytest.importorskip("pydantic")


# ------------------------------------------------------------------ grounding


def test_numbers_in_text_handles_thousands_and_ordinals():
    assert numbers_in_text("In 10,000 simulations he won 27% and finished 3rd, P1.") == [
        "10000",
        "27",
        "3",
    ]


def test_unsupported_numbers_allows_facts_rounding_and_small_ints():
    facts = {"win_pct": 27, "temp": 26.4, "season": 2026, "laps": 57}
    text = "A 27% chance over 57 laps in 2026 at 26 C; top 3 is likely. 26.4 C exactly."
    assert unsupported_numbers(text, facts) == []
    assert unsupported_numbers("He wins 31% of the time", facts) == ["31"]
    assert unsupported_numbers("a gap of 26.9 C", facts) == ["26.9"]


# ------------------------------------------------------------------ scenarios


def test_decided_title_from_points_alone():
    ev = [{"event_name": "Last GP", "is_sprint": False}]
    pts = np.zeros((100, 3))
    pts[:, 1] = 25  # second place wins the last race every time
    s = championship_scenarios(["a", "b", "c"], np.array([100.0, 70.0, 10.0]), [pts], ev, "drivers")
    assert max_points_left(ev, "drivers") == 25
    assert s["decided"] and s["champion"] == "a"  # 30-point lead > 25 left
    p2 = s["places"][1]
    assert p2["contenders"][0]["id"] == "b" and p2["settled"]


def test_open_title_conditionals():
    rng = np.random.default_rng(0)
    sims, ev = 4000, [{"event_name": "GP1"}, {"event_name": "GP2", "is_sprint": True}]
    current = np.array([50.0, 45.0, 0.0])
    pts, pos = [], None
    for k in range(2):
        winner = rng.integers(0, 2, sims)  # a or b wins each race
        p = np.zeros((sims, 3))
        p[np.arange(sims), winner] = 25
        p[np.arange(sims), 1 - winner] = 18
        pts.append(p)
        if k == 0:
            pos = np.where(p == 25, 1, np.where(p == 18, 2, 99))
    s = championship_scenarios(["a", "b", "c"], current, pts, ev, "drivers", next_positions=pos)
    assert not s["decided"]
    title = {c["id"]: c for c in s["places"][0]["contenders"]}
    assert title["a"]["share_if_wins_next"] > title["a"]["share"] > 0.5
    assert 0 <= s["share_settled_at_next_event"] <= 1
    assert "c" not in title  # can't win


# ------------------------------------------------------------------ review facts


def test_review_facts_compares_stages_with_result():
    result = pd.DataFrame(
        {
            "driver_id": ["x", "y", "z", "w"],
            "position": [1, 2, 3, 4],
            "grid": [2, 1, 3, 4],
            "finished": [True, True, True, False],
        }
    )
    preds = pd.DataFrame(
        {
            "stage": ["pre_weekend"] * 4,
            "driver_id": ["y", "x", "w", "z"],
            "p_win": [0.5, 0.3, 0.15, 0.05],
            "p_podium": [0.8, 0.7, 0.5, 0.3],
            "expected_position": [1.5, 2.0, 3.0, 6.0],
            "kind": ["live"] * 4,
        }
    )
    race = {"season": 2026, "round": 22, "event_name": "Qatar GP", "race_date": "2026-11-29"}
    f = review_facts(race, result, preds, {"x": "Driver X"}, was_wet=False)
    s = f["stages"][0]
    assert f["winner"] == "Driver X" and f["winner_grid"] == 2
    assert s["favourite"] == "y" and s["favourite_finished"] == 2
    assert s["winner_win_pct"] == 30 and s["winner_model_rank"] == 2
    assert s["podium_picked"] == 2  # y, x picked; z (podium) wasn't in the top 3
    assert s["biggest_gain"]["driver"] == "z"


# ------------------------------------------------------------------ drivers


def test_driver_profiles_rank_and_verdict():
    assert verdict(-1.0, 0.2) == "clearly better"
    assert verdict(-0.2, 0.2) == "probably better"
    assert verdict(0.1, 0.2) == "not clear"
    assert verdict(0.25, 0.2) == "probably worse"
    d = pd.DataFrame(
        {
            "driver_id": ["a", "b"],
            "constructor_id": ["t", "t"],
            "quali_pace": [-0.5, 0.5],
            "quali_pace_se": [0.1, 0.1],
        }
    )
    names = pd.DataFrame({"driver_id": ["a", "b"], "full_name": ["A", "B"]})
    teams = pd.DataFrame({"constructor_id": ["t"], "name": ["Team"], "color_hex": ["ff0000"]})
    out = {p["driver_id"]: p for p in driver_profiles(d, names, teams)}
    qa = out["a"]["traits"][0]
    assert qa["grid_rank"] == 1 and qa["verdict"] == "clearly better"
    assert qa["data"] == "lots of data" and out["a"]["team_name"] == "Team"


# ------------------------------------------------------------------ facts + writer


RACE = {
    "event": {"season": 2026, "event_name": "Test GP", "race_date": "2026-11-29"},
    "laps": 57,
    "stages": [{"stage": "pre_weekend"}, {"stage": "post_practice"}],
    "forecasts": {
        "pre_weekend": [
            {"driver_id": "a", "full_name": "A", "team_name": "T", "p_win": 0.40, "p_pole": 0.3},
            {"driver_id": "b", "full_name": "B", "team_name": "T", "p_win": 0.20, "p_pole": 0.2},
        ],
        "post_practice": [
            {"driver_id": "a", "full_name": "A", "team_name": "T", "p_win": 0.30},
            {"driver_id": "b", "full_name": "B", "team_name": "T", "p_win": 0.35},
        ],
    },
    "weather": {"p_wet_quali": 0.03, "p_wet_race": 0.04, "track_temp_c": 27.2},
}


def test_race_brief_facts_in_percent_with_changes():
    f = fx.race_brief_facts(RACE, "post_practice", 10000)
    assert f["top_drivers"][0] == {
        "driver": "B",
        "team": "T",
        "win_pct": 35,
        "podium_pct": None,
        "points_pct": None,
        "retire_pct": None,
    }
    moves = {m["driver"]: m for m in f["biggest_changes"]}
    assert moves["B"]["win_pct_before_the_weekend"] == 20
    assert moves["B"]["win_pct_after_practice"] == 35
    assert f["weather"]["track_temperature_c"] == 27


class Brief(pydantic.BaseModel):
    headline: str
    body: str


class FakeClient:
    """Returns the queued texts in turn (and the queued fact-check verdicts, default: no
    problems); records the calls."""

    def __init__(self, texts, checks=None):
        self.texts, self.checks, self.calls = list(texts), list(checks or []), []
        self.messages = self

    def parse(self, **kw):
        self.calls.append(kw)
        schema = kw["output_format"]
        if schema.__name__ == "FactCheck":
            bad = self.checks.pop(0) if self.checks else []
            out = schema(claims=[{"claim": c, "supported": False} for c in bad])
        else:
            out = schema(**self.texts.pop(0))
        usage = SimpleNamespace(input_tokens=1000, output_tokens=200)
        return SimpleNamespace(parsed_output=out, usage=usage, stop_reason="end_turn")


def test_write_retries_once_on_a_wrong_number_then_accepts():
    facts = {"win_pct": 35}
    client = FakeClient(
        [
            {"headline": "B leads", "body": "B wins 36% of races"},
            {"headline": "B leads", "body": "B wins 35% of races"},
        ]
    )
    spend = Spend()
    out = write(client, spend, what="t", instructions="x", facts=facts, schema=Brief)
    assert out.body.endswith("35% of races")
    # writer, writer again (number fixed), then one fact check
    assert [c["model"] for c in client.calls] == [
        "claude-sonnet-5-5",
        "claude-sonnet-5-5",
        "claude-haiku-5-5",
    ]
    assert "36" in client.calls[1]["messages"][-1]["content"]  # told what was wrong
    sonnet, haiku = (1000 * 2.0 + 200 * 10.0) / 1e6, (1000 * 0.1 + 200 * 0.5) / 1e6
    assert spend.usd == pytest.approx(2 * sonnet + haiku)
    assert client.calls[0]["output_config"] == {"effort": "low"}
    assert "<facts>" in client.calls[0]["messages"][0]["content"]


def test_fact_check_catches_a_wrong_attribution():
    facts = {"drivers": [{"driver": "A", "win_pct": 35}, {"driver": "B", "win_pct": 20}]}
    client = FakeClient(
        [{"headline": "x", "body": "B wins 35%"}, {"headline": "x", "body": "A wins 35%"}],
        checks=[["35% belongs to A, not B"], []],
    )
    out = write(client, Spend(), what="t", instructions="x", facts=facts, schema=Brief)
    assert out.body == "A wins 35%"
    assert "35% belongs to A" in client.calls[2]["messages"][-1]["content"]


def test_fact_check_still_failing_drops_the_text():
    client = FakeClient(
        [{"headline": "x", "body": "B wins 35%"}, {"headline": "x", "body": "B wins 35%"}],
        checks=[["wrong driver"], ["wrong driver"]],
    )
    facts = {"a": 35}
    assert write(client, Spend(), what="t", instructions="x", facts=facts, schema=Brief) is None


def test_write_drops_a_text_that_stays_wrong():
    client = FakeClient([{"headline": "x", "body": "41%"}, {"headline": "x", "body": "42%"}])
    assert write(client, Spend(), what="t", instructions="x", facts={"a": 1}, schema=Brief) is None


def test_insights_reuse_unchanged_texts_without_calling(tmp_path):
    from f1_forecast.ai.insights import build

    (tmp_path / "next_race.json").write_text(json.dumps(RACE))
    (tmp_path / "meta.json").write_text(json.dumps({"sims": 10000}))
    brief = {"headline": "A favourite", "body": "A wins 40%.", "key_points": ["a", "b", "c"]}
    client = FakeClient([brief, {**brief, "body": "B wins 35%."}])
    first = build(tmp_path, None, client, Spend())
    assert set(first["race_brief"]["stages"]) == {"pre_weekend", "post_practice"}
    assert first["run"]["written"] == 2
    again = build(tmp_path, first, FakeClient([]), Spend())  # nothing changed: no calls
    assert again["run"]["reused"] == 2 and again["run"]["written"] == 0
    assert again["race_brief"] == first["race_brief"]
    no_key = build(tmp_path, first, None, Spend())  # no key: previous texts kept
    assert no_key["race_brief"]["stages"]["pre_weekend"]["body"] == "A wins 40%."


def test_review_counts_retirements_without_a_position():
    result = pd.DataFrame(
        {
            "driver_id": ["x", "y", "z"],
            "position": [1, 2, None],  # OpenF1: no position for a retirement
            "grid": [None, None, None],
            "finished": [True, True, False],
        }
    )
    preds = pd.DataFrame(
        {
            "stage": ["pre_weekend"] * 3,
            "driver_id": ["z", "x", "y"],
            "p_win": [0.5, 0.3, 0.2],
            "p_podium": [0.8, 0.7, 0.5],
            "expected_position": [1.5, 2.0, 3.0],
            "kind": ["live"] * 3,
        }
    )
    race = {"season": 2026, "round": 22, "event_name": "GP", "race_date": "2026-11-29"}
    f = review_facts(race, result, preds, {}, was_wet=False)
    assert f["retired"] == ["z"] and f["stages"][0]["favourite_retired"]


class FakeChatClient:
    """First reply calls race_forecast; second answers with the given text."""

    def __init__(self, answers):
        self.answers, self.calls = list(answers), []
        self.messages = self

    def create(self, **kw):
        self.calls.append(kw)
        usage = SimpleNamespace(input_tokens=500, output_tokens=100)
        if len(self.calls) % 2 == 1:
            block = SimpleNamespace(
                type="tool_use", id="t1", name="race_forecast", input={"stage": "latest"}
            )
            return SimpleNamespace(content=[block], usage=usage, stop_reason="tool_use")
        text = SimpleNamespace(type="text", text=self.answers.pop(0))
        return SimpleNamespace(content=[text], usage=usage, stop_reason="end_turn")

    def parse(self, **kw):  # the fact check: always fine
        out = kw["output_format"](claims=[])
        usage = SimpleNamespace(input_tokens=100, output_tokens=20)
        return SimpleNamespace(parsed_output=out, usage=usage, stop_reason="end_turn")


def test_chat_answers_from_tools_and_rejects_invented_numbers():
    from f1_forecast.ai.chat import FALLBACK, ChatData, ask

    data = ChatData(race={**RACE, "latest_stage": "post_practice"})
    ok = ask(FakeChatClient(["B wins 35% of our simulations."]), Spend(), data, "Favourite?")
    assert ok.ok and ok.tools_used == ["race_forecast"] and "35%" in ok.text
    bad = ask(FakeChatClient(["B wins 61%.", "B wins 62%."]), Spend(), data, "Favourite?")
    assert not bad.ok and bad.text == FALLBACK


def test_chat_tool_errors_are_reported_not_raised():
    from f1_forecast.ai.chat import ChatData

    d = ChatData(race={**RACE, "latest_stage": "post_practice"}, drivers=[])
    assert "error" in d.call("driver_profile", {"driver": "Nobody"})
    assert "error" in d.call("race_forecast", {"stage": "post_quali"})
    assert d.call("race_forecast", {"stage": "latest", "driver": "b"})["driver"]["win_pct"] == 35
