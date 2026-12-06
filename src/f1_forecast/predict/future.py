"""Early forecasts for every race after the next one (the site's "pick another race" globe).

Each coming race is simulated as it looks today, before its weekend: the latest line-up,
the cars' current order (last season's, with wider uncertainty, before a new season has
raced) and the circuit's usual weather. No practice or qualifying, so these are rougher
than the next race's forecast; they sharpen once the race becomes the next one.

Writes ``future.json`` in ``--out``: the calendar from the next race on (with each
circuit's location) and, for every race after the next, the chances per driver.

    python -m f1_forecast.predict.future [--today 2026-12-07] [--sims 2000] [--out site_data]
"""

from __future__ import annotations

import argparse
import json
import logging
import time
from datetime import UTC, date, datetime
from pathlib import Path

from f1_forecast.backtest.race_backtest import CATALOG, Ctx
from f1_forecast.predict.live import names, records, with_names
from f1_forecast.sim.inputs import load_event_inputs
from f1_forecast.sim.weekend import simulate_weekend

log = logging.getLogger(__name__)

COLS = [
    "driver_id",
    "code",
    "full_name",
    "constructor_id",
    "team_name",
    "team_color",
    "p_win",
    "p_podium",
    "p_points",
    "p_dnf",
    "expected_position",
]


def calendar(ctx: Ctx, today: date, limit: int) -> list[dict]:
    """Races from today on (the next one first), with each circuit's location."""
    ev = ctx.q(f"""
        SELECT e.season, e.round, e.event_name, e.circuit_id, e.race_date, e.is_sprint,
               c.name AS circuit_name, c.country, c.latitude, c.longitude
        FROM {CATALOG}.silver.events e LEFT JOIN {CATALOG}.silver.circuits c USING (circuit_id)
        WHERE e.status <> 'cancelled' AND e.race_date >= DATE'{today}'
        ORDER BY e.race_date LIMIT {int(limit)}""")
    out = []
    for r in ev.to_dict("records"):
        out.append(
            {
                "season": int(r["season"]),
                "round": int(r["round"]),
                "event_name": r["event_name"],
                "circuit_id": r["circuit_id"],
                "circuit_name": r["circuit_name"],
                "country": r["country"],
                "race_date": str(r["race_date"])[:10],
                "is_sprint": str(r["is_sprint"]).lower() == "true",
                "lat": None if r["latitude"] is None else round(float(r["latitude"]), 4),
                "lon": None if r["longitude"] is None else round(float(r["longitude"]), 4),
            }
        )
    return out


def run(today: date, sims: int, out: Path, limit: int = 30) -> dict:
    from databricks.sdk import WorkspaceClient

    t0 = time.monotonic()
    w = WorkspaceClient()
    ctx = Ctx(w, next(iter(w.warehouses.list())).id)
    races = calendar(ctx, today, limit)
    dn, tn = names(ctx)
    done = 0
    for i, race in enumerate(races):
        race["next"] = i == 0
        if i == 0:  # the next race has its full forecast in next_race.json
            continue
        try:
            ev = load_event_inputs(race["season"], race["round"], today)
            wf = simulate_weekend(ev, sims)
            pred = wf.pred[wf.pred["stage"] == "pre_weekend"]
            named = with_names(pred, dn, tn).sort_values("p_win", ascending=False)
            race["forecast"] = records(named, COLS)
            done += 1
            log.info("%s %d: done", race["event_name"], race["season"])
        except Exception as exc:  # one race failing leaves the others
            log.warning("%s %d: %s", race["event_name"], race["season"], exc)
    payload = {
        "generated_at": datetime.now(UTC).replace(tzinfo=None).isoformat(timespec="seconds") + "Z",
        "data_cutoff": str(today),
        "sims": sims,
        "races": races,
    }
    out.mkdir(parents=True, exist_ok=True)
    (out / "future.json").write_text(json.dumps(payload, indent=1), encoding="utf-8")
    return {"races": len(races), "forecasts": done, "seconds": round(time.monotonic() - t0)}


def main(argv: list[str] | None = None) -> None:
    p = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    p.add_argument("--today", type=date.fromisoformat, default=datetime.now(UTC).date())
    p.add_argument("--sims", type=int, default=2000)
    p.add_argument("--limit", type=int, default=30)
    p.add_argument("--out", type=Path, default=Path("site_data"))
    args = p.parse_args(argv)
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
    print(json.dumps(run(args.today, args.sims, args.out, args.limit), indent=1))


if __name__ == "__main__":
    main()
