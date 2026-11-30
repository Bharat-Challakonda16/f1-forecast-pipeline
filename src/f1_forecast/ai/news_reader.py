"""Run the AI news reader (``extract.py``) over everything landed that it hasn't read yet.

Reads straight from the landing files (FIA documents, GDELT headlines, feed items) and
writes its answers next to them under ``ai/`` (see ``extract.py``), so the bronze job loads
them like any other source. One output file per input file: a file that exists is never
read again (bump ``EXTRACT_VERSION`` to re-read everything).

The only Databricks query is one small lookup of each season's drivers and teams (silver).

Run ``python -m f1_forecast.ai.news_reader --help`` (needs ``ANTHROPIC_API_KEY``).
"""

from __future__ import annotations

import argparse
import json
import logging
import os
from datetime import UTC, datetime
from typing import Any

from f1_forecast.ai import extract
from f1_forecast.ai.llm import FAST_MODEL, BudgetExceededError, Spend
from f1_forecast.ingest.fia_docs import doc_id
from f1_forecast.ingest.http import Store
from f1_forecast.ingest.openf1 import parquet_to_records, records_to_parquet
from f1_forecast.ingest.stores import make_store

log = logging.getLogger(__name__)

CATALOG = "f1_forecast"
BACKFILL_BUDGET_USD = 1.50  # one run; the whole history costs well under this


def load_grids(first_season: int) -> dict[int, dict[str, list[dict]]]:
    """Season -> {"drivers": [...], "teams": [...]} from silver (entries of any session)."""
    from databricks.sdk import WorkspaceClient

    from f1_forecast.features.run_traits import query_df

    w = WorkspaceClient()
    wh = next(iter(w.warehouses.list())).id
    df = query_df(
        w,
        wh,
        f"""
        SELECT DISTINCT e.season, e.driver_id, d.full_name, e.car_number, e.constructor_id,
               c.name AS team_name
        FROM {CATALOG}.silver.entries e
        JOIN {CATALOG}.silver.drivers d USING (driver_id)
        JOIN {CATALOG}.silver.constructors c USING (constructor_id)
        WHERE e.season >= {int(first_season)}""",
    )
    grids: dict[int, dict[str, list[dict]]] = {}
    for season, g in df.groupby("season"):
        drivers = {}
        for r in g.itertuples():
            drivers.setdefault(r.driver_id, {"driver_id": r.driver_id, "name": r.full_name})
            drivers[r.driver_id].setdefault("car_numbers", set()).add(int(r.car_number))
            drivers[r.driver_id].setdefault("teams", set()).add(r.constructor_id)
        grids[int(season)] = {
            "drivers": [
                {**d, "car_numbers": sorted(d["car_numbers"]), "teams": sorted(d["teams"])}
                for d in drivers.values()
            ],
            "teams": [
                {"constructor_id": c, "name": n}
                for c, n in sorted(set(zip(g.constructor_id, g.team_name, strict=True)))
            ],
        }
    return grids


def _grid(grids: dict, season: int) -> dict[str, list[dict]]:
    """A season's grid; the current season falls back to the latest one known."""
    if season in grids:
        return grids[season]
    return grids[max(s for s in grids if s <= season)] if any(s <= season for s in grids) else {}


def _meta(season: int, event: str, rows: list[dict]) -> dict[str, Any]:
    r = rows[0]
    return {
        "season": season,
        "event": event,
        "doc_id": doc_id(r["url"]),
        "url": r["url"],
        "title": r["title"],
        "published": r.get("published"),
        "published_tz": r.get("published_tz"),
        "extract_version": extract.EXTRACT_VERSION,
        "model": FAST_MODEL,
    }


def read_fia(store: Store, client: Any, spend: Spend, grids: dict) -> dict[str, int]:
    """Upgrade lists and grid-penalty decisions not read yet."""
    stats = {"upgrades": 0, "penalties": 0, "decisions_skipped": 0, "failed": 0}
    for season_s in sorted(store.list_dirs("fia/doc_text"), reverse=True):
        season = int(season_s)
        grid = _grid(grids, season)
        if not grid:
            continue
        for ev in store.list_dirs(f"fia/doc_text/{season_s}"):
            done = set(store.list_names(f"ai/upgrades/{season_s}/{ev}")) | set(
                store.list_names(f"ai/penalties/{season_s}/{ev}")
            )
            for name in store.list_names(f"fia/doc_text/{season_s}/{ev}"):
                if name in done:
                    continue
                rows = parquet_to_records(store.read(f"fia/doc_text/{season_s}/{ev}/{name}"))
                title = rows[0]["title"] or ""
                event = rows[0]["event"]
                meta = _meta(season, event, rows)
                text_pages = [r.get("text") or "" for r in rows]
                if title.lower().startswith("car presentation"):
                    out = extract.read_upgrades(
                        client, spend, text_pages, grid["teams"], f"upgrades:{season} {event}"
                    )
                    if out is None:
                        stats["failed"] += 1
                        continue
                    store.write(
                        f"ai/upgrades/{season_s}/{ev}/{name}",
                        records_to_parquet(
                            extract.upgrade_rows(out, meta), [*meta, *UPGRADE_COLUMNS]
                        ),
                    )
                    stats["upgrades"] += 1
                elif title.lower().startswith(("decision", "infringement", "offence")):
                    text = "\n".join(text_pages)
                    if not extract.may_be_grid_penalty(text):
                        out_rows = [{**meta, "kind": "not_read"}]  # filtered out: no grid
                        stats["decisions_skipped"] += 1
                    else:
                        drivers = [
                            {
                                "driver_id": d["driver_id"],
                                "name": d["name"],
                                "car_numbers": d["car_numbers"],
                            }
                            for d in grid["drivers"]
                        ]
                        dec = extract.read_penalty(client, spend, text, drivers, f"penalty:{title}")
                        if dec is None:
                            stats["failed"] += 1
                            continue
                        out_rows = [{**meta, **p.model_dump()} for p in dec.penalties] or [
                            {**meta, "kind": "none"}
                        ]
                        stats["penalties"] += 1
                    store.write(
                        f"ai/penalties/{season_s}/{ev}/{name}",
                        records_to_parquet(out_rows, [*meta, *PENALTY_COLUMNS]),
                    )
    return stats


def _tag_file(
    store: Store,
    client: Any,
    spend: Spend,
    grid: dict,
    src: str,
    out_key: str,
    title_key: str,
    source: str,
) -> int:
    rows = [r for r in parquet_to_records(store.read(src)) if r.get(title_key)]
    seen: dict[str, int] = {}
    heads = []
    for i, r in enumerate(rows):  # the same headline on several sites is read once
        t = " ".join(r[title_key].split())
        if t.lower() not in seen:
            seen[t.lower()] = i
            heads.append((i, t))
    tags = (
        extract.tag_headlines(client, spend, heads, grid["drivers"], grid["teams"], f"tags:{src}")
        if heads
        else []
    )
    by_title = {t.id: t for t in tags}  # id = row index of the headline's first copy
    out = []
    for r in rows:
        t = by_title.get(seen.get(" ".join(r[title_key].split()).lower(), -1))
        if t is None:
            continue
        out.append(
            {
                "source": source,
                "source_file": src,
                "season": r.get("season"),
                "round": r.get("round"),
                "url": r.get("url") or r.get("link"),
                "title": r[title_key],
                "seen_utc": r.get("seendate") or r.get("published_utc") or r.get("fetched_utc"),
                "site": r.get("domain") or r.get("feed"),
                "kind": t.kind,
                "driver_id": t.driver_id,
                "constructor_id": t.constructor_id,
                "extract_version": extract.EXTRACT_VERSION,
                "model": FAST_MODEL,
            }
        )
    # a file with no tagged headline still gets an output (a marker row), so it isn't re-read
    marker = {"source": source, "source_file": src, "kind": "none"}
    store.write(out_key, records_to_parquet(out or [marker], TAG_COLUMNS))
    return len(out)


TAG_COLUMNS = [
    "source",
    "source_file",
    "season",
    "round",
    "url",
    "title",
    "seen_utc",
    "site",
    "kind",
    "driver_id",
    "constructor_id",
    "extract_version",
    "model",
]
UPGRADE_COLUMNS = [
    "constructor_id",
    "team_as_written",
    "n_parts",
    "number",
    "component",
    "area",
    "reason",
    "reason_detail",
    "summary",
]
PENALTY_COLUMNS = [
    "driver_id",
    "kind",
    "grid_places",
    "applies_to",
    "reason",
    "decision_quote",
]


def read_headlines(store: Store, client: Any, spend: Spend, grids: dict) -> dict[str, int]:
    stats = {"files": 0, "tagged": 0}
    for wk in sorted(store.list_dirs("gdelt/headlines"), reverse=True):
        grid = _grid(grids, int(wk.split("_")[0]))
        if not grid:
            continue
        done = set(store.list_names(f"ai/news_tags/gdelt/{wk}"))
        for name in store.list_names(f"gdelt/headlines/{wk}"):
            if name in done:
                continue
            stats["tagged"] += _tag_file(
                store,
                client,
                spend,
                grid,
                f"gdelt/headlines/{wk}/{name}",
                f"ai/news_tags/gdelt/{wk}/{name}",
                "title",
                "gdelt",
            )
            stats["files"] += 1
    for feed in store.list_dirs("rss/items"):
        done = set(store.list_names(f"ai/news_tags/rss/{feed}"))
        for name in store.list_names(f"rss/items/{feed}"):
            if name in done:
                continue
            grid = _grid(grids, int(name[:4]))
            if not grid:
                continue
            stats["tagged"] += _tag_file(
                store,
                client,
                spend,
                grid,
                f"rss/items/{feed}/{name}",
                f"ai/news_tags/rss/{feed}/{name}",
                "title",
                f"rss:{feed}",
            )
            stats["files"] += 1
    return stats


def run(
    store: Store,
    client: Any,
    *,
    grids: dict | None = None,
    budget_usd: float = BACKFILL_BUDGET_USD,
    first_season: int = 2018,
) -> dict[str, Any]:
    grids = grids if grids is not None else load_grids(first_season)
    spend = Spend(limit_usd=budget_usd)
    summary: dict[str, Any] = {}
    try:
        summary["fia"] = read_fia(store, client, spend, grids)
        summary["headlines"] = read_headlines(store, client, spend, grids)
    except BudgetExceededError as exc:  # the next run carries on
        log.warning("stopping: %s", exc)
        summary["stopped"] = str(exc)
    summary["usd"] = round(spend.usd, 4)
    summary["calls"] = len(spend.calls)
    return summary


def main(argv: list[str] | None = None) -> None:
    p = argparse.ArgumentParser(description="Read landed FIA documents and headlines with AI.")
    p.add_argument("--store", choices=["local", "volume"], default="local")
    p.add_argument("--location", default="data/landing")
    p.add_argument("--budget-usd", type=float, default=BACKFILL_BUDGET_USD)
    args = p.parse_args(argv)
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
    logging.getLogger("httpx").setLevel(logging.WARNING)
    if not os.environ.get("ANTHROPIC_API_KEY"):
        raise SystemExit("ANTHROPIC_API_KEY is not set")
    import anthropic

    summary = run(
        make_store(args.store, args.location), anthropic.Anthropic(), budget_usd=args.budget_usd
    )
    summary["ran_at"] = datetime.now(UTC).isoformat(timespec="minutes")
    print(json.dumps(summary, indent=2))


if __name__ == "__main__":
    main()
