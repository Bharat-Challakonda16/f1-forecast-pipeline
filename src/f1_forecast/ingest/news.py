"""F1 news headlines: GDELT (history from 2018) and four news feeds (from 2026-11-30 on).

Only headline, link, site, language and time are kept, never article text (copyright;
the feeds' short summary is cut to ``summary_max_chars``).

**GDELT** (``api.gdeltproject.org``, DOC 2.0 article list) finds news articles worldwide
with the time GDELT first saw them (``seendate``), which keeps backtests honest: a headline
counts only from that time on. For every race weekend we fetch the window from
``window_days_before`` days before race day to ``window_days_after`` days after, in chunks
of up to 4 whole UTC days. A chunk that hits the API's 250-article cap is split until it
doesn't (or is a single 6-hour slot, kept as is). Finished chunks never change::

    gdelt/headlines/<season>_<round>/<from YYYYMMDDHH>_<to YYYYMMDDHH>.parquet

**Feeds** (formula1.com, motorsport.com, autosport.com, the-race.com) have no history: each
run saves the items not seen before::

    rss/items/<feed>/<fetched YYYY-MM-DDTHH>.parquet

Run ``python -m f1_forecast.ingest.news --help``.
"""

from __future__ import annotations

import argparse
import html as htmllib
import json
import logging
import os
import re
import xml.etree.ElementTree as ET
from datetime import UTC, date, datetime, timedelta
from email.utils import parsedate_to_datetime
from typing import Any

from f1_forecast.config import load_source_defaults, load_sources
from f1_forecast.ingest.fia_docs import Budget
from f1_forecast.ingest.http import CachedClient, DownloadError, RetryPolicy, Store, client_for
from f1_forecast.ingest.openf1 import parquet_to_records, records_to_parquet
from f1_forecast.ingest.stores import make_store

log = logging.getLogger(__name__)

GDELT_COLUMNS = ["url", "title", "seendate", "domain", "language", "sourcecountry"]
CHUNK_DAYS = 4
MIN_SLOT = timedelta(hours=6)
_FMT = "%Y%m%d%H"


# --------------------------------------------------------------------------- GDELT


def windows(
    race_date: date, before: int, after: int, today: date
) -> list[tuple[datetime, datetime]]:
    """Whole-day chunks [start, end) of the weekend window that are over by ``today``."""
    first = race_date - timedelta(days=before)
    last = min(race_date + timedelta(days=after), today - timedelta(days=1))
    out = []
    d = first
    while d <= last:
        end = min(d + timedelta(days=CHUNK_DAYS - 1), last)
        out.append(
            (
                datetime(d.year, d.month, d.day, tzinfo=UTC),
                datetime(end.year, end.month, end.day, tzinfo=UTC) + timedelta(days=1),
            )
        )
        d = end + timedelta(days=1)
    return out


def gdelt_articles(
    client: CachedClient, cfg: dict, start: datetime, end: datetime
) -> list[dict[str, Any]]:
    """Articles seen in [start, end); halves the slot while the API cap is hit."""
    params = {
        "query": cfg["query"],
        "mode": "artlist",
        "format": "json",
        "maxrecords": int(cfg["max_records"]),
        "sort": "datedesc",
        "startdatetime": start.strftime("%Y%m%d%H%M%S"),
        "enddatetime": (end - timedelta(seconds=1)).strftime("%Y%m%d%H%M%S"),
    }
    body = client.fetch(cfg["base_url"], params)
    try:
        arts = json.loads(body or b"{}").get("articles", [])
    except json.JSONDecodeError:
        # GDELT answers some errors with 200 and a text message
        raise DownloadError(f"gdelt: not JSON: {body[:200]!r}") from None
    if len(arts) >= int(cfg["max_records"]) and end - start > MIN_SLOT:
        mid = start + (end - start) / 2
        mid = mid.replace(minute=0, second=0, microsecond=0)
        return gdelt_articles(client, cfg, start, mid) + gdelt_articles(client, cfg, mid, end)
    if len(arts) >= int(cfg["max_records"]):
        log.warning("gdelt: %s-%s still capped at %d", start, end, len(arts))
    return arts


def land_gdelt(
    store: Store,
    client: CachedClient,
    cfg: dict,
    weekends: list,
    today: date,
    budget: Budget | None = None,
) -> int:
    """Newest weekends first. Stops quietly when out of time or when GDELT keeps refusing
    (the next run carries on)."""
    landed = 0
    for wk in weekends:
        for start, end in windows(
            wk.race_date, int(cfg["window_days_before"]), int(cfg["window_days_after"]), today
        ):
            key = f"gdelt/headlines/{wk.key}/{start.strftime(_FMT)}_{end.strftime(_FMT)}.parquet"
            if store.exists(key):
                continue
            if budget is not None and budget.over:
                return landed
            try:
                arts = gdelt_articles(client, cfg, start, end)
            except DownloadError as exc:
                log.warning("gdelt: stopping for this run: %s", exc)
                return landed
            meta = {**wk.meta(), "window_from": start.isoformat(), "window_to": end.isoformat()}
            rows = [
                {
                    **meta,
                    "url": a.get("url"),
                    "title": a.get("title"),
                    "seendate": a.get("seendate"),  # 20240301T154500Z
                    "domain": a.get("domain"),
                    "language": a.get("language"),
                    "sourcecountry": a.get("sourcecountry"),
                }
                for a in arts
            ] or [
                meta
            ]  # an empty window is landed too (not fetched again)
            store.write(key, records_to_parquet(rows, [*meta, *GDELT_COLUMNS]))
            landed += 1
    return landed


# --------------------------------------------------------------------------- feeds


def _text(el: ET.Element | None) -> str | None:
    return None if el is None or el.text is None else el.text.strip()


def clean_summary(raw: str | None, max_chars: int) -> str | None:
    if not raw:
        return None
    s = re.sub(r"\s+", " ", htmllib.unescape(re.sub(r"<[^>]+>", " ", raw))).strip()
    return s[:max_chars] or None


def parse_feed(xml: bytes, max_chars: int) -> list[dict[str, Any]]:
    """RSS 2.0 items: title, link, published (UTC ISO), categories, short summary."""
    root = ET.fromstring(xml)
    out = []
    for it in root.iter("item"):
        pub = _text(it.find("pubDate"))
        try:
            published = parsedate_to_datetime(pub).astimezone(UTC).isoformat() if pub else None
        except (TypeError, ValueError):
            published = None
        out.append(
            {
                "title": htmllib.unescape(_text(it.find("title")) or ""),
                "link": _text(it.find("link")),
                "guid": _text(it.find("guid")) or _text(it.find("link")),
                "published_utc": published,
                "published_raw": pub,
                "categories": "|".join(c.text.strip() for c in it.findall("category") if c.text),
                "summary": clean_summary(_text(it.find("description")), max_chars),
            }
        )
    return out


def land_feeds(store: Store, client: CachedClient, cfg: dict, now: datetime) -> dict[str, int]:
    """New items of every feed since its last saved file. A broken feed is skipped."""
    out = {}
    for feed in cfg["feeds"]:
        prefix = f"rss/items/{feed['name']}"
        try:
            items = parse_feed(client.fetch(feed["url"]), int(cfg["summary_max_chars"]))
        except Exception as exc:
            log.warning("feed %s: %s", feed["name"], exc)
            out[feed["name"]] = -1
            continue
        seen: set[str] = set()
        for name in store.list_names(prefix)[-20:]:  # recent files are enough to dedupe
            seen |= {r["guid"] for r in parquet_to_records(store.read(f"{prefix}/{name}"))}
        new = [
            {"feed": feed["name"], "fetched_utc": now.isoformat(timespec="minutes"), **i}
            for i in items
            if i["guid"] and i["guid"] not in seen
        ]
        if new:
            store.write(f"{prefix}/{now.strftime('%Y-%m-%dT%H')}.parquet", records_to_parquet(new))
        out[feed["name"]] = len(new)
    return out


# --------------------------------------------------------------------------- run


def run(
    store: Store,
    *,
    now: datetime | None = None,
    gdelt: bool = True,
    feeds: bool = True,
    max_minutes: float | None = None,
) -> dict[str, Any]:
    now = now or datetime.now(UTC)
    sources, defaults = load_sources(), load_source_defaults()
    summary: dict[str, Any] = {}
    if feeds:
        c = client_for("rss", store, sources, defaults)
        summary["feed_items"] = land_feeds(store, c, sources["rss"], now)
    if gdelt:
        from f1_forecast.ingest.weather_forecast import load_weekends

        cfg = sources["gdelt"]
        c = client_for("gdelt", store, sources, defaults)
        # GDELT extends its block when asked again too soon: stop at the first refusal
        c.retry = RetryPolicy(max_attempts=1)
        first = date(int(cfg["first_season"]), 1, 1)
        weekends = load_weekends(first, now.date() + timedelta(days=int(cfg["window_days_before"])))
        summary["gdelt_files"] = land_gdelt(
            store, c, cfg, weekends[::-1], now.date(), Budget(max_minutes)
        )
        summary["gdelt_requests"] = c.stats.get("requests", 0)
    return summary


def main(argv: list[str] | None = None) -> None:
    p = argparse.ArgumentParser(description="Land F1 news headlines (GDELT + feeds).")
    p.add_argument("--store", choices=["local", "volume"], default="local")
    p.add_argument("--location", default="data/landing")
    p.add_argument("--no-gdelt", action="store_true")
    p.add_argument("--no-feeds", action="store_true")
    p.add_argument("--max-minutes", type=float, default=None, help="GDELT: stop after this long")
    args = p.parse_args(argv)
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
    summary = run(
        make_store(args.store, args.location),
        gdelt=not args.no_gdelt,
        feeds=not args.no_feeds,
        max_minutes=args.max_minutes,
    )
    print(json.dumps(summary, indent=2))
    if out := os.environ.get("GITHUB_OUTPUT"):
        landed = summary.get("gdelt_files", 0) + sum(
            max(0, n) for n in summary.get("feed_items", {}).values()
        )
        with open(out, "a", encoding="utf-8") as f:
            f.write(f"landed={landed}\n")


if __name__ == "__main__":
    main()
