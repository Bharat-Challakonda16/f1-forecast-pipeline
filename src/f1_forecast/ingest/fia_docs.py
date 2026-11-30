"""FIA Formula 1 documents: the official paperwork of every race weekend.

The FIA publishes every document of a weekend (stewards' decisions, entry list, car
upgrades, power unit usage...) as a PDF on fia.com, each with a publish time. We keep the
ones that can change a forecast:

* **Car Presentation Submissions** (from 2024): every team's list of new parts, with the
  reason (performance, reliability, circuit specific). Published before first practice.
* **Power unit elements** (new elements used, usage per driver): engine penalties.
* **Entry list**: who drives (stand-ins for ill or injured drivers).
* **Stewards' decisions** (infringement / offence / decision documents): grid penalties.
* **Parts changed under parc fermé**: pit-lane starts.

Two landing tables::

    fia/documents/<season>/<event>/<fetched YYYY-MM-DDTHH>.parquet   every document listed
                                                                    (title, link, publish time)
    fia/doc_text/<season>/<event>/<doc id>.parquet                  text of the kept PDFs,
                                                                    one row per page

The list of an event is landed again only when it changed (documents get added during the
weekend); silver keeps the first sighting of each document. A PDF's text is landed once.
fia.com asks for 10 s between requests (robots.txt), so the first backfill takes hours; it
can stop (``--max-minutes``) and resume where it left off.

Run ``python -m f1_forecast.ingest.fia_docs --help``.
"""

from __future__ import annotations

import argparse
import hashlib
import html as htmllib
import io
import json
import logging
import os
import re
import time
from datetime import UTC, datetime
from typing import Any
from urllib.parse import quote, unquote

from f1_forecast.config import load_source_defaults, load_sources
from f1_forecast.ingest.http import CachedClient, Store, client_for
from f1_forecast.ingest.openf1 import parquet_to_records, records_to_parquet
from f1_forecast.ingest.stores import make_store

log = logging.getLogger(__name__)

SOURCE = "fia"
BASE = "https://www.fia.com"
CHAMPIONSHIP = "/documents/championships/fia-formula-one-world-championship-14"
FIRST_SEASON = 2019

# Titles of the documents whose text we keep (the rest are only listed).
KEEP = re.compile(
    r"car presentation|pu element|power unit|entry list|infringement|offence|decision|"
    r"gearbox|parc ferm|grid penalt|replacement|reserve driver",
    re.I,
)
# ...except these, which never change a forecast.
SKIP = re.compile(r"deleted lap times|sc2-sc1|national anthem|lap time", re.I)

_SEASON_RE = re.compile(rf'value="({re.escape(CHAMPIONSHIP)}/season/season-(\d{{4}})-\d+)"')
_ROW_RE = re.compile(r'<li class="document-row[^"]*">(.*?)</li>', re.S)
_HREF_RE = re.compile(r'<a href="([^"]+\.pdf)"', re.I)
_TITLE_RE = re.compile(r'field-name-title-field.*?field-item even">(.*?)</div>', re.S)
_DATE_RE = re.compile(r'date-display-single">\s*([^<]+?)\s*</span>\s*([A-Z]{3,4})?')
_DOC_NO_RE = re.compile(r"^\s*Doc\s+(\d+)\s*-\s*", re.I)


def slug(name: str) -> str:
    return re.sub(r"[^a-z0-9]+", "_", name.lower()).strip("_")


def parse_seasons(page: str) -> dict[int, str]:
    """Season -> path of its documents page, from the season picker."""
    return {int(y): p for p, y in _SEASON_RE.findall(page)}


def parse_events(page: str, season_path: str) -> list[str]:
    """Event names of a season, from the event picker of one of its pages."""
    pat = re.compile(rf'value="{re.escape(season_path)}/event/([^"]+)"')
    seen: dict[str, None] = {}
    for raw in pat.findall(page):
        seen[unquote(htmllib.unescape(raw))] = None
    return list(seen)


def parse_documents(page: str) -> list[dict[str, Any]]:
    """Every document row of an event page: number, title, link, publish time as shown."""
    out = []
    for row in _ROW_RE.findall(page):
        href, title = _HREF_RE.search(row), _TITLE_RE.search(row)
        if not href or not title:
            continue
        t = htmllib.unescape(re.sub(r"<[^>]+>", "", title.group(1))).strip()
        no = _DOC_NO_RE.match(t)
        d = _DATE_RE.search(row)
        out.append(
            {
                "doc_no": int(no.group(1)) if no else None,
                "title": _DOC_NO_RE.sub("", t),
                "url": BASE + href.group(1) if href.group(1).startswith("/") else href.group(1),
                "published": d.group(1) if d else None,  # "04.04.25 02:00" (dd.mm.yy)
                "published_tz": (d.group(2) if d else None) or None,  # as labelled ("CET")
            }
        )
    return out


def keep_text(title: str) -> bool:
    return bool(KEEP.search(title)) and not SKIP.search(title)


def doc_id(url: str) -> str:
    return hashlib.sha1(url.encode()).hexdigest()[:16]


def pdf_pages(data: bytes) -> list[str]:
    from pypdf import PdfReader

    reader = PdfReader(io.BytesIO(data))
    return [(p.extract_text() or "").replace("\x00", "") for p in reader.pages]


def _url(path: str) -> str:
    return BASE + quote(path, safe="/-_.%")


class Budget:
    """Stop starting new requests after ``minutes`` (the next run resumes)."""

    def __init__(self, minutes: float | None, clock=time.monotonic) -> None:
        self.clock = clock
        self.end = None if minutes is None else clock() + 60 * minutes

    @property
    def over(self) -> bool:
        return self.end is not None and self.clock() >= self.end


def land_event(
    store: Store,
    client: CachedClient,
    season: int,
    season_path: str,
    event: str,
    now: datetime,
    budget: Budget,
    *,
    refresh: bool,
) -> dict[str, int]:
    """List an event's documents (again if ``refresh``) and land the text of kept PDFs."""
    prefix = f"{SOURCE}/documents/{season}/{slug(event)}"
    landed = store.list_names(prefix)
    stats = {"lists": 0, "texts": 0, "failed": 0}
    if landed and not refresh:
        docs = parquet_to_records(store.read(f"{prefix}/{landed[-1]}"))
    else:
        page = client.fetch(_url(f"{season_path}/event/{quote(event)}")).decode("utf-8", "replace")
        meta = {"season": season, "event": event, "fetched_utc": now.strftime("%Y-%m-%dT%H:%M")}
        docs = [{**meta, **d} for d in parse_documents(page)]
        old = (
            {r["url"] for r in parquet_to_records(store.read(f"{prefix}/{landed[-1]}"))}
            if landed
            else set()
        )
        if docs and {d["url"] for d in docs} != old:
            store.write(f"{prefix}/{now.strftime('%Y-%m-%dT%H')}.parquet", records_to_parquet(docs))
            stats["lists"] += 1
    for d in docs:
        if not keep_text(d["title"]):
            continue
        key = f"{SOURCE}/doc_text/{season}/{slug(event)}/{doc_id(d['url'])}.parquet"
        if store.exists(key):
            continue
        if budget.over:
            break
        try:
            pages = pdf_pages(client.fetch(d["url"]))
        except Exception as exc:  # a missing or broken PDF must not stop the run
            log.warning("%s: %s", d["url"], exc)
            stats["failed"] += 1
            continue
        rows = [
            {
                "season": season,
                "event": event,
                "doc_no": d.get("doc_no"),
                "title": d["title"],
                "url": d["url"],
                "published": d.get("published"),
                "published_tz": d.get("published_tz"),
                "page": i + 1,
                "text": text,
            }
            for i, text in enumerate(pages)
        ] or [  # a PDF without pages is landed too, so it isn't fetched again
            {"season": season, "event": event, "title": d["title"], "url": d["url"], "page": 0}
        ]
        store.write(key, records_to_parquet(rows))
        stats["texts"] += 1
    return stats


def run(
    store: Store,
    *,
    now: datetime | None = None,
    first_season: int = FIRST_SEASON,
    max_minutes: float | None = None,
    client: CachedClient | None = None,
) -> dict[str, Any]:
    """Current season first (its events are re-listed every run), then older seasons
    newest first (listed once)."""
    now = now or datetime.now(UTC)
    if client is None:
        client = client_for(SOURCE, store, load_sources(), load_source_defaults())
    budget = Budget(max_minutes)
    root = client.fetch(_url(CHAMPIONSHIP)).decode("utf-8", "replace")
    seasons = {y: p for y, p in parse_seasons(root).items() if first_season <= y <= now.year}
    totals = {"lists": 0, "texts": 0, "failed": 0, "events": 0}
    done = True
    for season in sorted(seasons, reverse=True):
        path = seasons[season]
        page = client.fetch(_url(path)).decode("utf-8", "replace")
        for event in parse_events(page, path):
            if budget.over:
                done = False
                break
            s = land_event(
                store, client, season, path, event, now, budget, refresh=season == now.year
            )
            for k, v in s.items():
                totals[k] += v
            totals["events"] += 1
        if not done:
            break
    return {
        **totals,
        "complete": done and not budget.over,
        "requests": client.stats.get("requests", 0),
    }


def main(argv: list[str] | None = None) -> None:
    p = argparse.ArgumentParser(description="Land FIA Formula 1 documents.")
    p.add_argument("--store", choices=["local", "volume"], default="local")
    p.add_argument("--location", default="data/landing")
    p.add_argument("--first-season", type=int, default=FIRST_SEASON)
    p.add_argument("--max-minutes", type=float, default=None, help="Stop after this long")
    args = p.parse_args(argv)
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
    summary = run(
        make_store(args.store, args.location),
        first_season=args.first_season,
        max_minutes=args.max_minutes,
    )
    print(json.dumps(summary, indent=2))
    if out := os.environ.get("GITHUB_OUTPUT"):
        with open(out, "a", encoding="utf-8") as f:
            f.write(f"landed={summary['lists'] + summary['texts']}\n")


if __name__ == "__main__":
    main()
