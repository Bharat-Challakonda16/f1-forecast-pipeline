"""Weekend refresh (Phase 9): is there a new session the published forecast hasn't seen?

The forecast moves to a new stage after practice (practice pace) and after qualifying (the
grid). This check runs every hour on race weekends without touching Databricks: it reads
when the published forecast was made (``site_data/meta.json`` on the data branch) and asks
OpenF1 for this year's sessions. A refresh is due when a practice or qualifying session
ended after the forecast was made and OpenF1 has had time to publish it (``PUBLISH_GRACE``).

Races don't trigger a refresh: on race day the next race is still today's, and the day
after, the daily run publishes the result, the review and the track record anyway.

Writes ``run=true|false`` and ``reason=...`` to ``$GITHUB_OUTPUT``.
Run ``python -m f1_forecast.ops.refresh_check --meta meta.json``.
"""

from __future__ import annotations

import argparse
import json
import os
import urllib.request
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import Any

from f1_forecast.ingest.openf1 import PUBLISH_GRACE

TRIGGERS = {"Practice 1", "Practice 2", "Practice 3", "Qualifying"}
RECENT = timedelta(days=4)  # older sessions belong to an earlier weekend


def due(
    sessions: list[dict[str, Any]], generated_at: datetime, now: datetime
) -> list[dict[str, Any]]:
    """Sessions that should be in the forecast but weren't when it was made."""
    out = []
    for s in sessions:
        if s.get("session_name") not in TRIGGERS or s.get("is_cancelled"):
            continue
        ready = datetime.fromisoformat(s["date_end"]) + PUBLISH_GRACE
        if generated_at < ready <= now and now - ready <= RECENT:
            out.append(s)
    return out


def fetch_sessions(year: int) -> list[dict[str, Any]]:
    url = f"https://api.openf1.org/v1/sessions?year={year}"
    req = urllib.request.Request(url, headers={"User-Agent": "f1-forecast-pipeline"})
    with urllib.request.urlopen(req, timeout=60) as r:
        return json.load(r)


def main(argv: list[str] | None = None) -> None:
    p = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    p.add_argument("--meta", required=True, help="the published site_data/meta.json")
    args = p.parse_args(argv)
    now = datetime.now(UTC)
    meta = json.loads(Path(args.meta).read_text(encoding="utf-8"))
    generated = datetime.fromisoformat(meta["generated_at"].replace("Z", "+00:00"))
    try:
        sessions = fetch_sessions(now.year)
    except Exception as exc:  # OpenF1 refuses requests during live sessions: try next hour
        run, reason = False, f"OpenF1 not reachable ({type(exc).__name__}); retry next hour"
    else:
        new = due(sessions, generated, now)
        run = bool(new)
        reason = (
            "new: " + ", ".join(f"{s['location']} {s['session_name']}" for s in new)
            if new
            else f"nothing new since {meta['generated_at']}"
        )
    print(json.dumps({"run": run, "reason": reason}))
    if out := os.environ.get("GITHUB_OUTPUT"):
        with open(out, "a", encoding="utf-8") as f:
            f.write(f"run={'true' if run else 'false'}\nreason={reason}\n")


if __name__ == "__main__":
    main()
