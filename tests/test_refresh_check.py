"""Weekend refresh check (Phase 9)."""

from __future__ import annotations

from datetime import UTC, datetime

from f1_forecast.ops.refresh_check import due


def session(name: str, end: str, **kw) -> dict:
    return {"session_name": name, "date_end": end, "location": "Yas Marina", **kw}


WEEKEND = [
    session("Practice 1", "2026-12-04T10:30:00+00:00"),
    session("Practice 2", "2026-12-04T14:00:00+00:00"),
    session("Qualifying", "2026-12-05T15:00:00+00:00"),
    session("Race", "2026-12-06T15:00:00+00:00"),
]


def at(s: str) -> datetime:
    return datetime.fromisoformat(s).replace(tzinfo=UTC)


def test_practice_published_after_the_forecast_is_due():
    # forecast made Friday 10:30 (before FP1 data), now 14:00: FP1 ready at 12:00 (90 min grace)
    names = [
        s["session_name"] for s in due(WEEKEND, at("2026-12-04T10:30"), at("2026-12-04T14:00"))
    ]
    assert names == ["Practice 1"]


def test_not_due_before_openf1_has_published():
    assert due(WEEKEND, at("2026-12-04T10:30"), at("2026-12-04T11:30")) == []


def test_not_due_again_once_the_forecast_has_it():
    assert due(WEEKEND, at("2026-12-04T15:40"), at("2026-12-04T16:00")) == []


def test_qualifying_due_but_the_race_never_triggers():
    names = [
        s["session_name"] for s in due(WEEKEND, at("2026-12-05T10:30"), at("2026-12-06T23:00"))
    ]
    assert names == ["Qualifying"]


def test_old_weekends_and_cancelled_sessions_are_ignored():
    assert due(WEEKEND, at("2026-11-01T00:00"), at("2026-12-20T00:00")) == []
    cancelled = [session("Qualifying", "2026-12-05T15:00:00+00:00", is_cancelled=True)]
    assert due(cancelled, at("2026-12-05T10:00"), at("2026-12-05T20:00")) == []
