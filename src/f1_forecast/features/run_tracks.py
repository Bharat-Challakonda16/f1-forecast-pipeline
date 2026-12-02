"""Build and calibrate the lap simulator's track for every circuit (Phase 7).

Per circuit, from its BASELINE_SEASON qualifying session (else its latest, 2023+): the track shape
(``sim/track.py``) and the calibration that makes the field-average car reproduce the real
speed trace (``sim/calibrate.py``). Writes two gold tables (replaced each run, small):

* ``gold.track_models``: per circuit, every 5 m: distance, x, y, measured and effective
  curvature, share of drivers with DRS open, real median speed
* ``gold.track_calibration``: per circuit: the base car, and how well the simulated lap
  matches the real one (lap time, speed-trace correlation and error, apex speed error)

    python -m f1_forecast.features.run_tracks [--circuits monza spa ...]
"""

from __future__ import annotations

import argparse
import io
import json
import logging
import time
from datetime import UTC, datetime

import numpy as np
import pandas as pd

from f1_forecast.features.run_traits import CATALOG, OUTPUT_VOLUME, execute, query_df
from f1_forecast.sim.calibrate import apexes, by_distance, calibrate
from f1_forecast.sim.lapsim import Car
from f1_forecast.sim.track import STEP_M, build_track

log = logging.getLogger(__name__)

# Every track is calibrated on the same season's cars, so the rules lab has one starting
# point: 2025, the last DRS season (no 2026 battery management, best fit) and the base for
# testing the 2026 rules preset against reality. If a circuit's 2025 data can't be used:
# the nearest earlier season (same kind of car), then later ones.
BASELINE_SEASON = 2025
# minimum car + driver mass by season (kg; qualifying fuel is small); 2026 cars are lighter
MASS_KG = {2023: 798, 2024: 798, 2025: 800, 2026: 768}
POWER_KW = 720.0  # at the wheels; power and drag can't be separated, CdA is fitted
# 2026 rules: DRS replaced by active aero; the low-drag "straight mode" isn't in the
# telemetry, so full throttle above this speed stands in for it
ACTIVE_AERO_FROM = 2026
STRAIGHT_MODE_KPH = 230.0
BASE = dict(mu=1.8, cla=4.5)


def calibration_row(ct, circuit_id: str, season: int, session_id: str) -> dict:
    lap = ct.lap()
    real = ct.real_kph
    ds = np.diff(np.r_[ct.track.s, ct.track.length_m])
    a = apexes(real, STEP_M)
    c = ct.car
    return {
        "circuit_id": circuit_id,
        "season": season,
        "session_id": session_id,
        "length_m": round(ct.track.length_m, 1),
        "corners": len(a),
        "mass_kg": c.mass_kg,
        "power_kw": round(c.power_kw, 1),
        "mu": c.mu,
        "cla": c.cla,
        "cda": round(c.cda, 4),
        "traction": round(c.traction, 4),
        "braking": round(c.braking, 4),
        "drs_drag": round(c.drs_drag, 4),
        "sim_lap_s": round(lap.lap_time_s, 3),
        "real_lap_s": round(float(np.sum(ds / (real / 3.6))), 3),
        "trace_r": round(float(np.corrcoef(real, lap.kph)[0, 1]), 4),
        "trace_mae_kph": round(float(np.mean(np.abs(real - lap.kph))), 2),
        "apex_mae_kph": round(float(np.mean(np.abs(real[a] - lap.kph[a]))), 2) if a else None,
        "top_real_kph": round(float(real.max()), 1),
        "top_sim_kph": round(float(lap.kph.max()), 1),
    }


def run(circuits: list[str] | None = None) -> dict:
    from databricks.sdk import WorkspaceClient

    w = WorkspaceClient()
    wh = next(iter(w.warehouses.list())).id
    options = query_df(
        w,
        wh,
        f"""SELECT e.circuit_id, p.session_id, p.season,
                   row_number() OVER (
                     PARTITION BY e.circuit_id
                     ORDER BY CASE WHEN p.season = {BASELINE_SEASON} THEN 0
                                   WHEN p.season < {BASELINE_SEASON} THEN 1 ELSE 2 END,
                              abs(p.season - {BASELINE_SEASON})) AS pref
            FROM (SELECT DISTINCT session_id, season, round
                  FROM {CATALOG}.gold.quali_best_lap_positions) p
            JOIN {CATALOG}.silver.events e USING (season, round)""",
    )
    options["pref"] = options["pref"].astype(int)
    if circuits:
        options = options[options["circuit_id"].isin(circuits)]
    models, cals, failed, t0 = [], [], [], time.monotonic()
    for circuit_id, opts in options.sort_values("pref").groupby("circuit_id", sort=True):
        # the baseline season first; if its data can't be used, the next most recent season
        for r in opts.itertuples():
            ok = _one(w, wh, r, models, cals)
            if ok:
                break
        else:
            failed.append(circuit_id)
    return _store(w, wh, models, cals, failed, circuits, t0)


def _one(w, wh, r, models: list, cals: list) -> bool:
    """Build and calibrate one circuit from one session; False if its data can't be used."""
    try:
        pos = query_df(
            w,
            wh,
            f"""SELECT driver_id, t_s, x, y FROM {CATALOG}.gold.quali_best_lap_positions
                WHERE session_id = '{r.session_id}'""",
        )
        tel = query_df(
            w,
            wh,
            f"""SELECT driver_id, t_s, speed_kph, drs, throttle_pct
                FROM {CATALOG}.gold.quali_best_lap_telemetry
                WHERE session_id = '{r.session_id}'""",
        )
        track = build_track(pos)
        season = int(r.season)
        if season >= ACTIVE_AERO_FROM:  # no DRS: straight mode on fast full-throttle runs
            tel["low_drag"] = (tel["throttle_pct"].astype(float) >= 98) & (
                tel["speed_kph"].astype(float) >= STRAIGHT_MODE_KPH
            )
        real, drs = by_distance(tel, track.length_m, track.s)
        base = Car(mass_kg=MASS_KG.get(season, 798), power_kw=POWER_KW, **BASE)
        ct = calibrate(track, real, base, drs)
    except Exception as exc:  # one bad session must not stop the rest
        log.warning("%s %s: %s", r.circuit_id, r.session_id, exc)
        return False
    cals.append(calibration_row(ct, r.circuit_id, season, r.session_id))
    models.append(
        pd.DataFrame(
            {
                "circuit_id": r.circuit_id,
                "season": season,
                "i": np.arange(len(track.s)),
                "s_m": track.s,
                "x_m": track.x,
                "y_m": track.y,
                "k": track.k,
                "k_eff": ct.k_eff,
                "drs_share": ct.drs if ct.drs is not None else 0.0,
                "real_kph": ct.real_kph,
            }
        )
    )
    log.info("%s %s: %s", r.circuit_id, season, cals[-1])
    return True


def _store(w, wh, models: list, cals: list, failed: list, circuits, t0: float) -> dict:
    if not cals:
        return {"circuits": 0, "failed": failed}
    stamp = datetime.now(UTC).replace(tzinfo=None)
    execute(w, wh, f"CREATE VOLUME IF NOT EXISTS {CATALOG}.gold.model_outputs")
    for name, df in (
        ("track_models", pd.concat(models)),
        ("track_calibration", pd.DataFrame(cals)),
    ):
        df = df.assign(computed_at=stamp)
        path = f"{OUTPUT_VOLUME}/{name}/{stamp:%Y%m%dT%H%M%S}.parquet"
        buf = io.BytesIO()
        df.to_parquet(buf, index=False)
        w.files.upload(path, io.BytesIO(buf.getvalue()), overwrite=True)
        if circuits:  # partial run: replace only these circuits
            ids = ", ".join(f"'{c}'" for c in df["circuit_id"].unique())
            execute(
                w,
                wh,
                f"CREATE TABLE IF NOT EXISTS {CATALOG}.gold.{name} AS "
                f"SELECT * FROM read_files('{path}', format => 'parquet') LIMIT 0",
            )
            execute(w, wh, f"DELETE FROM {CATALOG}.gold.{name} WHERE circuit_id IN ({ids})")
            execute(
                w,
                wh,
                f"INSERT INTO {CATALOG}.gold.{name} BY NAME "
                f"SELECT * FROM read_files('{path}', format => 'parquet')",
            )
        else:
            execute(
                w,
                wh,
                f"CREATE OR REPLACE TABLE {CATALOG}.gold.{name} AS "
                f"SELECT * FROM read_files('{path}', format => 'parquet')",
            )
    c = pd.DataFrame(cals)
    return {
        "circuits": len(c),
        "failed": failed,
        "median_trace_r": round(float(c["trace_r"].median()), 3),
        "median_trace_mae_kph": round(float(c["trace_mae_kph"].median()), 1),
        "median_lap_error_s": round(float((c["sim_lap_s"] - c["real_lap_s"]).median()), 2),
        "seconds": round(time.monotonic() - t0),
    }


def main(argv: list[str] | None = None) -> None:
    p = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    p.add_argument("--circuits", nargs="+")
    args = p.parse_args(argv)
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
    print(json.dumps(run(args.circuits), indent=1))


if __name__ == "__main__":
    main()
