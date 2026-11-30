"""The AI news reader: checks on each answer and the run over landed files (fake AI)."""

from __future__ import annotations

from types import SimpleNamespace

from f1_forecast.ai import extract, news_reader
from f1_forecast.ai.llm import Spend
from f1_forecast.ingest.http import LocalStore
from f1_forecast.ingest.openf1 import parquet_to_records, records_to_parquet


class FakeClient:
    """Returns the queued answers in turn; records the calls."""

    def __init__(self, answers):
        self.answers, self.calls = list(answers), []
        self.messages = self

    def parse(self, **kw):
        self.calls.append(kw)
        out = kw["output_format"](**self.answers.pop(0))
        usage = SimpleNamespace(input_tokens=2000, output_tokens=300)
        return SimpleNamespace(parsed_output=out, usage=usage, stop_reason="end_turn")


TEAMS = [
    {"constructor_id": "mclaren", "name": "McLaren"},
    {"constructor_id": "audi", "name": "Audi"},
]
DRIVERS = [
    {"driver_id": "norris", "name": "Lando Norris", "car_numbers": [1], "teams": ["mclaren"]},
    {"driver_id": "camara", "name": "Rafael Camara", "car_numbers": [51], "teams": ["audi"]},
]
CPS_PAGES = [
    "Car Presentation - Qatar Grand Prix\nMcLaren Mastercard F1 Team\n"
    "1 Floor Performance - Flow Conditioning Revised floor edge\n"
    "2 Rear Wing Performance – Local Load New rear wing",
    "Audi Revolut F1 Team\nNo updates submitted for this event.",
]


def part(n, comp, area="floor"):
    return {
        "number": n,
        "component": comp,
        "area": area,
        "reason": "performance",
        "reason_detail": "Performance - Flow Conditioning",
        "summary": "x",
    }


def cps_answer(component2="Rear Wing", team="mclaren"):
    return {
        "teams": [
            {
                "team_as_written": "McLaren Mastercard F1 Team",
                "constructor_id": team,
                "parts": [part(1, "Floor"), part(2, component2, "rear_wing")],
            },
            {"team_as_written": "Audi Revolut F1 Team", "constructor_id": "audi", "parts": []},
        ]
    }


def test_upgrades_accepted_and_rows():
    client = FakeClient([cps_answer()])
    out = extract.read_upgrades(client, Spend(), CPS_PAGES, TEAMS, "t")
    rows = extract.upgrade_rows(out, {"season": 2026})
    assert [(r["constructor_id"], r["n_parts"], r.get("component")) for r in rows] == [
        ("mclaren", 2, "Floor"),
        ("mclaren", 2, "Rear Wing"),
        ("audi", 0, None),
    ]
    assert client.calls[0]["model"] == "claude-haiku-5-5"


def test_upgrades_invented_part_or_team_gets_one_retry_then_dropped():
    client = FakeClient([cps_answer("Sidepod"), cps_answer(team="ferrari")])
    assert extract.read_upgrades(client, Spend(), CPS_PAGES, TEAMS, "t") is None
    feedback = client.calls[1]["messages"][-1]["content"]
    assert "'Sidepod' not in the text" in feedback
    # retry fixed by the model -> accepted
    client = FakeClient([cps_answer("Sidepod"), cps_answer()])
    assert extract.read_upgrades(client, Spend(), CPS_PAGES, TEAMS, "t") is not None


DECISION = """The Stewards
No / Driver 51 - Rafael Camara
Session Qualifying
Fact Unnecessarily impeding Car 5 at turn 16.
Decision Drop of 3 grid positions for the next Race in which the driver participates.
Reason The Stewards reviewed video evidence."""


def penalty(places=3, quote="Decision Drop of 3 grid positions for the next Race"):
    return {
        "penalties": [
            {
                "driver_id": "camara",
                "kind": "grid_places",
                "grid_places": places,
                "applies_to": "next_race_start",
                "reason": "impeding",
                "decision_quote": quote,
            }
        ]
    }


def test_grid_penalty_filter():
    assert extract.may_be_grid_penalty(DECISION)
    fine = DECISION.replace("Drop of 3 grid positions for", "Fine of 5000 for")
    assert not extract.may_be_grid_penalty(fine)
    # "grid" in the Fact or Reason part doesn't count
    assert not extract.may_be_grid_penalty(
        "Fact Did not reach the grid.\nDecision No further action.\nReason Grid procedure."
    )


def test_penalty_number_must_be_in_the_decision():
    client = FakeClient([penalty(places=5), penalty()])
    out = extract.read_penalty(client, Spend(), DECISION, DRIVERS, "p")
    assert out.penalties[0].grid_places == 3
    assert "grid_places must be a number" in client.calls[1]["messages"][-1]["content"]


def test_tags_unknown_ids_are_rejected():
    heads = [(0, "Camara handed grid drop"), (1, "Norris: we can win")]
    bad = {
        "tags": [{"id": 7, "kind": "grid_penalty", "driver_id": "camara", "constructor_id": None}]
    }
    good = {
        "tags": [{"id": 0, "kind": "grid_penalty", "driver_id": "camara", "constructor_id": None}]
    }
    client = FakeClient([bad, good])
    tags = extract.tag_headlines(client, Spend(), heads, DRIVERS, TEAMS, "t")
    assert [(t.id, t.kind) for t in tags] == [(0, "grid_penalty")]


# --------------------------------------------------------------------------- run


def landed(tmp_path) -> LocalStore:
    st = LocalStore(tmp_path)
    base = {"season": 2026, "event": "Qatar Grand Prix", "published": "27.11.26 12:00"}
    st.write(
        "fia/doc_text/2026/qatar_grand_prix/aaa.parquet",
        records_to_parquet(
            [
                {
                    **base,
                    "title": "Car Presentation Submissions",
                    "url": "u1",
                    "page": i + 1,
                    "text": t,
                }
                for i, t in enumerate(CPS_PAGES)
            ]
        ),
    )
    st.write(
        "fia/doc_text/2026/qatar_grand_prix/bbb.parquet",
        records_to_parquet(
            [
                {
                    **base,
                    "title": "Infringement - Car 51 - Impeding",
                    "url": "u2",
                    "page": 1,
                    "text": DECISION,
                }
            ]
        ),
    )
    st.write(
        "fia/doc_text/2026/qatar_grand_prix/ccc.parquet",
        records_to_parquet(
            [
                {
                    **base,
                    "title": "Decision - Car 1 - Pit lane",
                    "url": "u3",
                    "page": 1,
                    "text": "Decision Fine of 5000 euro.\nReason unsafe release",
                }
            ]
        ),
    )
    st.write(
        "rss/items/autosport/2026-11-30T12.parquet",
        records_to_parquet(
            [
                {
                    "feed": "autosport",
                    "title": "Camara handed grid drop",
                    "link": "l1",
                    "published_utc": "2026-11-30T10:00:00+00:00",
                },
                {"feed": "autosport", "title": "Camara  handed grid drop", "link": "l2"},
                {"feed": "autosport", "title": "Norris: we can win", "link": "l3"},
            ]
        ),
    )
    return st


def test_run_reads_each_file_once(tmp_path):
    st = landed(tmp_path)
    grids = {2026: {"drivers": DRIVERS, "teams": TEAMS}}
    tags = {
        "tags": [{"id": 0, "kind": "grid_penalty", "driver_id": "camara", "constructor_id": None}]
    }
    client = FakeClient([cps_answer(), penalty(), tags])
    s = news_reader.run(st, client, grids=grids)
    assert s["fia"] == {"upgrades": 1, "penalties": 1, "decisions_skipped": 1, "failed": 0}
    assert s["headlines"] == {"files": 1, "tagged": 2}  # duplicate headline read once
    assert len(client.calls) == 3

    pen = parquet_to_records(st.read("ai/penalties/2026/qatar_grand_prix/bbb.parquet"))
    assert pen[0]["driver_id"] == "camara" and pen[0]["grid_places"] == "3"
    assert pen[0]["published"] == "27.11.26 12:00"
    skipped = parquet_to_records(st.read("ai/penalties/2026/qatar_grand_prix/ccc.parquet"))
    assert skipped[0]["kind"] == "not_read"
    assert set(news_reader.PENALTY_COLUMNS) <= set(skipped[0])  # same columns as a real answer
    tagged = parquet_to_records(st.read("ai/news_tags/rss/autosport/2026-11-30T12.parquet"))
    assert [t["url"] for t in tagged] == ["l1", "l2"]
    assert tagged[0]["source"] == "rss:autosport"

    # second run: nothing left to read
    client2 = FakeClient([])
    s2 = news_reader.run(st, client2, grids=grids)
    assert s2["fia"]["upgrades"] == 0 and s2["headlines"]["files"] == 0
    assert client2.calls == []


def test_run_stops_at_budget(tmp_path):
    st = landed(tmp_path)
    grids = {2026: {"drivers": DRIVERS, "teams": TEAMS}}
    client = FakeClient([cps_answer(), penalty()])
    s = news_reader.run(st, client, grids=grids, budget_usd=0.0001)
    assert "stopped" in s
