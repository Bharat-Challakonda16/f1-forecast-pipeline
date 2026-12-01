"""Car fingerprints from qualifying telemetry (Phase 7): what each car is good at.

For one qualifying session, from every driver's fastest-lap trace (speed, throttle, brake,
DRS, ~4 Hz), per team (mean of its drivers), each compared with the field median in that
session so the venue, wind and weather cancel out (kph above / below the field):

* ``straight_kph``  mean speed while at full throttle (no brake): straight-line efficiency
  = engine power, drag and how well the car leaves corners, combined
* ``top_kph``       top speed (99th percentile of the lap)
* ``top_nodrs_kph`` top speed with the DRS flap closed
* ``drs_gain_kph``  top speed gained with DRS open, compared with the field's gain
* ``brake_kph``     mean speed while braking (later / harder braking -> higher)

Corner speeds (slow / medium / fast) come from ``corners.py``. All of these repeat from the
first half of a season to the second (2023, across teams: r = 0.63-0.90; the DRS gain
only r = 0.32, so it is the least reliable). Engine power and
drag can't be told apart this way (r < 0.25 split-half; ERS deployment differs lap to lap),
so straight-line efficiency stays one number (docs/methodology.md#car-fingerprints).
"""

from __future__ import annotations

import numpy as np
import pandas as pd

FULL_THROTTLE = 98.0  # %
DRS_OPEN = 10  # FastF1 / OpenF1 DRS codes 10, 12, 14 = flap open; 8 = eligible, closed
MIN_SAMPLES = 100  # a lap with fewer samples is left out
METRICS = ("straight_kph", "top_kph", "top_nodrs_kph", "drs_gain_kph", "brake_kph")


def _wavg(v: np.ndarray, mask: np.ndarray, w: np.ndarray) -> float:
    if mask.sum() < 4 or w[mask].sum() <= 0:
        return np.nan
    return float(np.average(v[mask], weights=w[mask]))


def lap_measures(lap: pd.DataFrame) -> dict[str, float] | None:
    """Raw measures of one lap (columns t_s, speed_kph, throttle_pct, brake, drs)."""
    d = lap.assign(t_s=lap["t_s"].astype(float))  # text from the warehouse sorts wrongly
    d = d.sort_values("t_s").drop_duplicates("t_s")
    if len(d) < MIN_SAMPLES:
        return None
    t = d["t_s"].to_numpy(float)
    v = d["speed_kph"].astype(float).rolling(3, center=True, min_periods=1).median().to_numpy()
    brake = d["brake"].astype(str).str.lower().isin(["true", "1"]).to_numpy()
    throttle = d["throttle_pct"].astype(float).to_numpy()
    drs = d["drs"].astype(float).fillna(0).to_numpy() >= DRS_OPEN
    dt = np.gradient(t)
    full = (throttle >= FULL_THROTTLE) & ~brake
    top = float(np.percentile(v, 99))
    # DRS closes when the driver brakes: braking samples at top speed don't count as "closed"
    closed = full & ~drs
    top_nodrs = float(np.percentile(v[closed], 99)) if closed.sum() >= 20 else np.nan
    return {
        "straight_kph": _wavg(v, full, dt),
        "top_kph": top,
        "top_nodrs_kph": top_nodrs,
        "drs_gain_kph": top - top_nodrs if drs.sum() >= 4 else np.nan,
        "brake_kph": _wavg(v, brake, dt),
    }


def session_fingerprint(laps: pd.DataFrame) -> pd.DataFrame:
    """One qualifying session -> per team: each measure vs the field median (kph) and the
    number of drivers measured."""
    rows = []
    for (drv, team), lap in laps.groupby(["driver_id", "constructor_id"]):
        m = lap_measures(lap)
        if m is not None:
            rows.append({"driver_id": drv, "constructor_id": team, **m})
    if not rows:
        return pd.DataFrame(columns=["constructor_id", *METRICS, "drivers"])
    d = pd.DataFrame(rows)
    for c in METRICS:
        d[c] = d[c] - d[c].median()
    out = d.groupby("constructor_id")[list(METRICS)].mean()
    out["drivers"] = d.groupby("constructor_id").size()
    return out.reset_index()
