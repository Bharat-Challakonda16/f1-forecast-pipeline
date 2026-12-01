"""Track geometry from car positions (Phase 7): the racing line and how tight every bend is.

From one qualifying session, every driver's fastest lap as x / y positions (tenths of a
metre, ~4 Hz, so ~20 m apart at speed). One lap is too coarse, but ~20 laps sample the lap at
different points, so pooled they trace the line every metre or two:

1. Each lap's points get a lap fraction (distance along that lap / its length).
2. A closed smoothing spline x(f), y(f) is fitted through all points.
3. The line is resampled every ``STEP_M`` metres; curvature k = 1 / corner radius comes from
   the spline's derivatives, lightly smoothed.

Checked against the official track length and with the real pole lap: v² · k at the apexes
is the car's sideways grip (3-6 g for an F1 car), see tests and methodology.
"""

from __future__ import annotations

from dataclasses import dataclass

import numpy as np
import pandas as pd

UNIT_M = 0.1  # position units: tenths of a metre
STEP_M = 5.0
SMOOTH_M = 15.0  # curvature smoothing window


@dataclass
class Track:
    s: np.ndarray  # distance along the lap (m), every STEP_M
    x: np.ndarray  # m
    y: np.ndarray
    k: np.ndarray  # curvature 1/m (signed: + = left)
    length_m: float

    @property
    def radius_m(self) -> np.ndarray:
        with np.errstate(divide="ignore"):
            return 1 / np.abs(self.k)

    def to_frame(self) -> pd.DataFrame:
        return pd.DataFrame({"s_m": self.s, "x_m": self.x, "y_m": self.y, "k": self.k})


def lap_fractions(lap: pd.DataFrame) -> pd.DataFrame:
    """One lap (t_s, x, y in raw units) -> x, y in metres with its distance fraction."""
    g = lap.assign(t_s=lap["t_s"].astype(float)).sort_values("t_s")
    x, y = g["x"].to_numpy(float) * UNIT_M, g["y"].to_numpy(float) * UNIT_M
    keep = np.r_[True, (np.diff(x) != 0) | (np.diff(y) != 0)]  # repeated samples
    x, y = x[keep], y[keep]
    d = np.r_[0, np.cumsum(np.hypot(np.diff(x), np.diff(y)))]
    total = d[-1] + np.hypot(x[0] - x[-1], y[0] - y[-1])  # close the loop
    return pd.DataFrame({"f": d / total, "x": x, "y": y, "lap_m": total})


def _circular_smooth(v: np.ndarray, window: int) -> np.ndarray:
    if window <= 1:
        return v
    pad = np.r_[v[-window:], v, v[:window]]
    return (
        pd.Series(pad).rolling(window, center=True, min_periods=1).mean().to_numpy()[window:-window]
    )


def _project(px: np.ndarray, py: np.ndarray, rx: np.ndarray, ry: np.ndarray, rs: np.ndarray):
    """Distance along the closed reference polyline (rx, ry, cumulative rs) of each point."""
    from scipy.spatial import cKDTree

    n = len(rx)
    _, i = cKDTree(np.c_[rx, ry]).query(np.c_[px, py])
    out = np.empty(len(px))
    seg_len = np.hypot(np.roll(rx, -1) - rx, np.roll(ry, -1) - ry)
    for side in (0, -1):  # the segment after or before the nearest vertex, whichever is closer
        j = (i + side) % n
        ax, ay = rx[j], ry[j]
        bx, by = rx[(j + 1) % n], ry[(j + 1) % n]
        seg = np.maximum(seg_len[j], 1e-6)
        t = np.clip(((px - ax) * (bx - ax) + (py - ay) * (by - ay)) / seg**2, 0, 1)
        d = np.hypot(px - (ax + t * (bx - ax)), py - (ay + t * (by - ay)))
        s = rs[j] + t * seg
        if side == 0:
            best_d, out[:] = d, s
        else:
            better = d < best_d
            out[better] = s[better]
    return out


def build_track(laps: pd.DataFrame, *, min_laps: int = 5) -> Track:
    """``laps``: positions of several drivers' fastest laps (driver_id, t_s, x, y)."""
    parts = [lap_fractions(g) for _, g in laps.groupby("driver_id") if len(g) >= 50]
    # drop broken laps: stray points (jumps over 80 m) or a length far from the others
    parts = [p for p in parts if np.hypot(np.diff(p["x"]), np.diff(p["y"])).max() < 80]
    if parts:
        med = float(np.median([p["lap_m"].iloc[0] for p in parts]))
        parts = [p for p in parts if abs(p["lap_m"].iloc[0] / med - 1) < 0.03]
    if len(parts) < min_laps:
        raise ValueError(f"need {min_laps}+ clean laps, got {len(parts)}")
    # reference: the lap closest to the typical length; every point is placed on it
    ref = min(parts, key=lambda p: abs(p["lap_m"].iloc[0] - med))
    rx, ry = ref["x"].to_numpy(), ref["y"].to_numpy()
    rs = np.r_[0, np.cumsum(np.hypot(np.diff(rx), np.diff(ry)))]
    ref_len = rs[-1] + np.hypot(rx[0] - rx[-1], ry[0] - ry[-1])
    pts = pd.concat(parts)
    s = _project(pts["x"].to_numpy(), pts["y"].to_numpy(), rx, ry, rs)
    # average the pooled points in STEP_M bins along the lap
    n = int(round(ref_len / STEP_M))
    b = np.minimum((s / ref_len * n).astype(int), n - 1)
    cnt = np.bincount(b, minlength=n).astype(float)
    sx = np.bincount(b, weights=pts["x"].to_numpy(), minlength=n)
    sy = np.bincount(b, weights=pts["y"].to_numpy(), minlength=n)
    have = cnt > 0
    idx = np.arange(n)
    x = np.interp(idx, idx[have], sx[have] / cnt[have], period=n)
    y = np.interp(idx, idx[have], sy[have] / cnt[have], period=n)
    w = max(1, int(round(SMOOTH_M / STEP_M)))
    x, y = _circular_smooth(x, w), _circular_smooth(y, w)
    # curvature = change of heading per metre
    dx, dy = np.roll(x, -1) - np.roll(x, 1), np.roll(y, -1) - np.roll(y, 1)
    heading = np.unwrap(np.arctan2(dy, dx))
    seg = np.hypot(np.roll(x, -1) - x, np.roll(y, -1) - y)
    total_turn = heading[-1] - heading[0]
    dh = np.diff(np.r_[heading, heading[0] + total_turn + (heading[1] - heading[0])])
    k = _circular_smooth(dh / np.maximum(seg, 1e-6), w)
    return Track(
        s=np.r_[0, np.cumsum(seg[:-1])],
        x=x,
        y=y,
        k=k,
        length_m=float(seg.sum()),
    )
