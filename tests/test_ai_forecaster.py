"""AI shadow forecaster: facts in, chances out (fake client, no API calls)."""

from types import SimpleNamespace

import numpy as np
import pandas as pd

from f1_forecast.ai import forecaster as fc
from f1_forecast.ensemble.live import recent_finishes


class FakeClient:
    def __init__(self, answers):
        self.answers, self.calls = list(answers), []
        self.beta = SimpleNamespace(messages=self)

    def parse(self, **kw):
        self.calls.append(kw)
        out = kw["output_format"](**self.answers.pop(0))
        usage = SimpleNamespace(input_tokens=3000, output_tokens=1500)
        return SimpleNamespace(parsed_output=out, usage=usage, stop_reason="end_turn")


INFO = {"season": 2026, "round": 23, "event_name": "Abu Dhabi Grand Prix", "circuit_id": "yas"}
DRIVERS = pd.DataFrame(
    {"driver_id": ["ver", "nor", "lec"], "constructor_id": ["red_bull", "mclaren", "ferrari"]}
)
NAMES = {"ver": "Max Verstappen", "nor": "Lando Norris", "lec": "Charles Leclerc"}
FACTS = pd.DataFrame(
    {"champ_rank": [1.0, 2.0, 3.0], "fp_best": [-0.4, -0.3, np.nan], "last5": ["1 2", "2 1", "-"]},
    index=["ver", "nor", "lec"],
)


def answer(win, pod):
    return {
        "reasoning": "Red Bull fastest in practice.",
        "drivers": [
            {"driver_id": d, "win_pct": w, "podium_pct": p}
            for d, w, p in zip(["ver", "nor", "lec"], win, pod, strict=True)
        ],
    }


def test_facts_have_no_model_chances_and_skip_empty_columns():
    f = FACTS.assign(grid=np.nan)
    facts = fc.build_facts(INFO, "post_practice", f, DRIVERS, NAMES)
    assert set(facts["columns"]) == {"champ_rank", "fp_best", "last5"}  # grid all empty
    row = facts["drivers"][2]
    assert row["name"] == "Charles Leclerc" and row["fp_best"] is None
    assert not any(k.startswith("p_") for r in facts["drivers"] for k in r)


def test_forecast_rescales_and_skips_known_facts():
    client = FakeClient([answer([60, 30, 0], [90, 80, 50])])
    out = fc.forecast(client, INFO, {"post_practice": FACTS}, DRIVERS, NAMES, set())
    assert np.isclose(out["p_win"].sum(), 1) and np.isclose(out["p_podium"].sum(), 3)
    assert (out["p_win"] > 0).all()  # no driver at exactly 0
    assert client.calls[0]["model"] == "claude-opus-5-5"
    assert "p_win" not in client.calls[0]["messages"][0]["content"]
    # same facts again: not asked
    again = fc.forecast(
        client, INFO, {"post_practice": FACTS}, DRIVERS, NAMES, set(out["facts_hash"])
    )
    assert again.empty and len(client.calls) == 1


def test_too_many_missing_drivers_is_rejected():
    out = fc.AiForecast(reasoning="", drivers=[])
    assert fc.to_rows(out, ["a", "b", "c"]) is None


def test_recent_finishes():
    r = pd.DataFrame(
        {
            "k": [1, 1, 2, 2],
            "session_code": "R",
            "driver_id": ["ver", "nor", "ver", "nor"],
            "position": [1, 2, np.nan, 1],
            "is_classified": [True, True, False, True],
        }
    )
    s = recent_finishes(r, ["ver", "nor", "new"])
    assert s.to_dict() == {"ver": "1 DNF", "nor": "2 1", "new": "- -"}
