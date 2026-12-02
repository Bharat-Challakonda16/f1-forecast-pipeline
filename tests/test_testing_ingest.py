"""Pre-season testing download (Phase 7)."""

from __future__ import annotations

from datetime import UTC, datetime

from f1_forecast.ingest import testing
from f1_forecast.ingest.openf1 import OpenF1, parquet_to_records
from f1_forecast.ingest.stores import make_store

SESSIONS = [
    {
        "session_key": 1,
        "session_name": "Day 1",
        "date_start": "2026-02-11T07:00:00+00:00",
        "date_end": "2026-02-11T16:00:00+00:00",
        "location": "Bahrain",
        "year": 2026,
    },
    {
        "session_key": 2,
        "session_name": "Day 2",
        "date_start": "2026-02-12T07:00:00+00:00",
        "date_end": "2026-02-12T16:00:00+00:00",
        "location": "Bahrain",
        "year": 2026,
    },
    {
        "session_key": 9,
        "session_name": "Race",
        "date_start": "2026-03-08T04:00:00+00:00",
        "date_end": "2026-03-08T06:00:00+00:00",
        "location": "Melbourne",
        "year": 2026,
    },
]


def test_openf1_testing_lands_each_day_once(tmp_path, monkeypatch):
    calls = []

    def fetch(self, endpoint, **params):
        calls.append((endpoint, params))
        if endpoint == "sessions":
            return SESSIONS
        if params["session_key"] == 2 and endpoint == "laps":
            return []  # not published yet: retried next run
        return [{"session_key": params["session_key"], "driver_number": 1, "lap_number": 3}]

    monkeypatch.setattr(OpenF1, "fetch", fetch)
    store = make_store("local", str(tmp_path))
    now = datetime(2026, 3, 1, tzinfo=UTC)
    assert len(testing.openf1_testing(store, [2026], now)) == 1  # day 1 only
    assert not any(p.get("session_key") == 9 for _, p in calls)  # races are not testing
    laps = parquet_to_records(store.read("testing/openf1_laps/2026/1.parquet"))
    assert laps[0]["lap_number"] == "3"  # values as received, as text
    assert store.exists("testing/_done/openf1_1.json")
    assert not store.exists("testing/_done/openf1_2.json")

    calls.clear()
    assert testing.openf1_testing(store, [2026], now) == []
    assert {p.get("session_key") for _, p in calls} == {None, 2}  # day 1 not asked again
