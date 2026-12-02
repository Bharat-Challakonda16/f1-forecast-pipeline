"""Pre-season testing laps (Phase 7): who looks quick before a season starts.

Only what a pace estimate needs: lap times, sector times, speed traps and tyres. No
telemetry (a testing day is eight hours of running). Testing is kept apart from the race
tables (its own ``testing/`` landing folder and bronze tables), so testing laps can never
leak into the race models.

Sources:
- OpenF1, 2023+: every testing day's ``sessions`` record, ``drivers``, ``laps``, ``stints``.
- FastF1, 2020-2022 (F1's archive has no testing timing before 2020 in FastF1): each day's
  lap table. Needs the F1 TV login, like the race backfill (``fastf1_ingest``).

Landing layout (values as received, as text, like the other sources)::

    testing/openf1_<endpoint>/<year>/<session_key>.parquet
    testing/fastf1_laps/<year>/<year>_T<test>_D<day>.parquet
    testing/_done/<openf1_<session_key> | fastf1_<year>_T<test>_D<day>>.json

Run ``python -m f1_forecast.ingest.testing --help``.
"""

from __future__ import annotations

import argparse
import json
import logging
import os
import shutil
import tempfile
from collections.abc import Iterator
from contextlib import contextmanager
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

from f1_forecast.config import load_source_defaults, load_sources
from f1_forecast.ingest.http import DownloadError, Store, client_for
from f1_forecast.ingest.openf1 import (
    LIVE_LOCKOUT_STATUS,
    PUBLISH_GRACE,
    OpenF1,
    is_testing,
    records_to_parquet,
)
from f1_forecast.ingest.stores import make_store

log = logging.getLogger(__name__)

ROOT = "testing"
OPENF1_ENDPOINTS = ("drivers", "laps", "stints")
OPENF1_FROM = 2023
FASTF1_YEARS = (2020, 2021, 2022)


def done_names(store: Store) -> set[str]:
    return {n.removesuffix(".json") for n in store.list_names(f"{ROOT}/_done")}


def mark_done(store: Store, name: str, info: dict[str, Any]) -> None:
    info = {**info, "landed_at": datetime.now(UTC).isoformat()}
    store.write(f"{ROOT}/_done/{name}.json", json.dumps(info).encode())


# --------------------------------------------------------------------------- OpenF1


def openf1_testing(store: Store, years: list[int], now: datetime | None = None) -> list[str]:
    """Land every finished OpenF1 testing day not landed yet. Returns the days landed."""
    now = now or datetime.now(UTC)
    sources, defaults = load_sources(), load_source_defaults()
    api = OpenF1(
        client_for("openf1", store, sources, defaults), store, sources["openf1"]["base_url"]
    )
    done, landed = done_names(store), []
    for year in years:
        days = [
            s
            for s in api.fetch("sessions", year=year)
            if is_testing(s)
            and not s.get("is_cancelled")
            and datetime.fromisoformat(s["date_end"]) + PUBLISH_GRACE <= now
            and f"openf1_{s['session_key']}" not in done
        ]
        for s in sorted(days, key=lambda s: s["date_start"]):
            key = s["session_key"]
            counts = {}
            for endpoint in OPENF1_ENDPOINTS:
                records = api.fetch(endpoint, session_key=key)
                counts[endpoint] = len(records)
                if records:
                    path = f"{ROOT}/openf1_{endpoint}/{year}/{key}.parquet"
                    if not store.exists(path):
                        store.write(path, records_to_parquet(records))
            if not counts["laps"]:
                log.info("%s %s: no laps yet", year, s["session_name"])
                continue
            store.write(f"{ROOT}/openf1_sessions/{year}/{key}.parquet", records_to_parquet([s]))
            mark_done(store, f"openf1_{key}", {"session": s, "row_counts": counts})
            landed.append(f"{year} {s['location']} {s['date_start'][:10]} {s['session_name']}")
            log.info("landed %s", landed[-1])
    return landed


# --------------------------------------------------------------------------- FastF1


def fastf1_days(year: int) -> list[tuple[int, int, str]]:
    """(test number, day, date) for every testing day FastF1 lists in ``year``."""
    import fastf1
    import pandas as pd

    schedule = fastf1.get_event_schedule(year, include_testing=True)
    out = []
    for test, (_, ev) in enumerate(schedule[schedule.is_testing()].iterrows(), 1):
        for day in range(1, 6):
            start = ev.get(f"Session{day}DateUtc")
            if ev.get(f"Session{day}") and not pd.isna(start):
                out.append((test, day, str(start)[:10]))
    return out


# A day without laps is tried again on later runs (it may be a sign-in or network problem)
# and only accepted as empty after this many attempts.
MAX_EMPTY_ATTEMPTS = 3


def _marker(store: Store, name: str) -> dict[str, Any] | None:
    path = f"{ROOT}/_done/{name}.json"
    return json.loads(store.read(path)) if store.exists(path) else None


def _attempts(store: Store, name: str) -> int:
    m = _marker(store, name)
    return int(m.get("attempts", 1)) if m else 0


def fastf1_final(store: Store, year: int, test: int, day: int) -> bool:
    m = _marker(store, f"fastf1_{year}_T{test}_D{day}")
    return bool(m) and (m["laps"] > 0 or m.get("attempts", 1) >= MAX_EMPTY_ATTEMPTS)


@contextmanager
def _captured(logger: str) -> Iterator[list[str]]:
    """Collect a library's log messages (why FastF1 found no data) for the marker."""
    notes: list[str] = []

    class Keep(logging.Handler):
        def emit(self, record: logging.LogRecord) -> None:
            notes.append(f"{record.levelname}: {record.getMessage()}"[:300])

    handler = Keep(logging.INFO)
    lg = logging.getLogger(logger)
    lg.addHandler(handler)
    try:
        yield notes
    finally:
        lg.removeHandler(handler)


def fastf1_testing(store: Store, years: list[int]) -> list[str]:
    """Land the lap table of every FastF1 testing day not landed yet."""
    import fastf1
    import pandas as pd

    from f1_forecast.ingest.fastf1_ingest import check_login, frame_to_parquet

    os.environ.setdefault("FASTF1_AUTH_METHOD", "password")
    fastf1.set_log_level("WARNING")
    landed, signed_in = [], False
    for year in years:
        cache = Path(tempfile.mkdtemp(prefix="fastf1_"))
        try:
            fastf1.Cache.enable_cache(str(cache))
            days = [d for d in fastf1_days(year) if not fastf1_final(store, year, d[0], d[1])]
            for test, day, date in days:
                if not signed_in:
                    log.info("F1 TV sign-in OK (%s)", check_login()["product"])
                    signed_in = True
                sid = f"{year}_T{test}_D{day}"
                attempts = _attempts(store, f"fastf1_{sid}") + 1
                session = fastf1.get_testing_session(year, test, day)
                with _captured("fastf1") as notes:
                    try:
                        session.load(laps=True, telemetry=False, weather=False, messages=False)
                        laps = pd.DataFrame(session.laps)
                    except Exception as exc:  # no timing published (2022's private test)
                        laps, error = pd.DataFrame(), f"{type(exc).__name__}: {exc}"[:200]
                    else:
                        error = None
                if len(laps):
                    extra = {
                        "_year": str(year),
                        "_test": str(test),
                        "_day": str(day),
                        "_date": date,
                    }
                    path = f"{ROOT}/fastf1_laps/{year}/{sid}.parquet"
                    if not store.exists(path):
                        store.write(path, frame_to_parquet(laps, extra))
                    landed.append(sid)
                mark_done(
                    store,
                    f"fastf1_{sid}",
                    {
                        "session_id": sid,
                        "date": date,
                        "laps": len(laps),
                        "error": error,
                        "attempts": attempts,
                        "fastf1_log": notes[-10:],
                    },
                )
                log.info("%s (%s): %d laps %s %s", sid, date, len(laps), error or "", notes[-3:])
        finally:
            shutil.rmtree(cache, ignore_errors=True)
    return landed


# --------------------------------------------------------------------------- main


def main(argv: list[str] | None = None) -> None:
    p = argparse.ArgumentParser(description="Land pre-season testing laps (2020+).")
    p.add_argument("--store", choices=["local", "volume"], default="local")
    p.add_argument("--location", default="data/landing")
    p.add_argument("--no-fastf1", action="store_true", help="Skip 2020-2022 (needs F1 TV)")
    args = p.parse_args(argv)
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
    store = make_store(args.store, args.location)

    summary: dict[str, Any] = {}
    try:
        now = datetime.now(UTC)
        summary["openf1"] = openf1_testing(store, list(range(OPENF1_FROM, now.year + 1)), now)
    except DownloadError as exc:
        if exc.status not in LIVE_LOCKOUT_STATUS:
            raise
        log.warning("OpenF1 refused requests (%s): retry next run", exc)
        summary["openf1"] = []
    if not args.no_fastf1:
        summary["fastf1"] = fastf1_testing(store, list(FASTF1_YEARS))
    print(json.dumps(summary, indent=2))
    if out := os.environ.get("GITHUB_OUTPUT"):
        with open(out, "a", encoding="utf-8") as f:
            f.write(f"landed={sum(len(v) for v in summary.values())}\n")


if __name__ == "__main__":
    main()
