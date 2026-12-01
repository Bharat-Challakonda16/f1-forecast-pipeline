"""Calibrate a track for the lap simulator (Phase 7) so the field-average car reproduces the
real qualifying speed trace; changes (a faster car, new rules) then act through physics.

Positions give the track's shape (``track.py``), but curvature from ~4 Hz positions is
noisy: too gentle in short chicanes, too tight in fast bends. So:

1. The real speed trace (median of the drivers' fastest laps, by distance) is aligned with
   the track (shifted until the slowest points sit in the tightest bends).
2. Each corner (around each speed minimum) gets an **effective tightness**: its curvature is
   scaled so the base car's corner limit equals the real apex speed. This also absorbs
   banking, camber, kerbs and the racing line.
3. Drag, engine power, traction and braking of this field-average car are fitted so the
   simulated straights and braking zones match the real ones (one median trace of ~20
   laps per track, far less noisy than one car's lap; per team they can't be separated).
"""

from __future__ import annotations

from dataclasses import dataclass

import numpy as np
import pandas as pd

from f1_forecast.sim.lapsim import RHO, Car, corner_limit, simulate_lap
from f1_forecast.sim.track import Track

G = 9.81
APEX_WINDOW_M = 30.0  # a speed minimum is the lowest point within +- this distance
MAX_APEX_KPH = 290.0  # faster minima are lifts on straights, not corners


@dataclass
class CalibratedTrack:
    track: Track
    k_eff: np.ndarray  # curvature after the per-corner scaling
    car: Car  # the field-average car at this track (mu, ClA fixed; CdA fitted)
    real_kph: np.ndarray  # aligned real speed trace
    corner_scale: list[float]  # one factor per corner (1 = geometry as measured)
    drs: np.ndarray | None = None  # share of drivers with DRS open, per slice (aligned)

    def lap(self, car: Car | None = None, drs: bool = True):
        return simulate_lap(self.track.s, self.k_eff, car or self.car, self.drs if drs else None)


def by_distance(
    laps: pd.DataFrame, length_m: float, s: np.ndarray
) -> tuple[np.ndarray, np.ndarray]:
    """From drivers' laps (driver_id, t_s, speed_kph, drs): the median speed (kph) and the
    share of drivers with DRS open, at distances ``s`` (distance = integrated speed, scaled
    to the track length)."""
    speeds, drs = [], []
    for _, g in laps.groupby("driver_id"):
        g = g.assign(t_s=g["t_s"].astype(float), speed_kph=g["speed_kph"].astype(float))
        g = g.sort_values("t_s").drop_duplicates("t_s")
        if len(g) < 50:
            continue
        v, t = g["speed_kph"].to_numpy() / 3.6, g["t_s"].to_numpy()
        d = np.r_[0, np.cumsum((v[1:] + v[:-1]) / 2 * np.diff(t))]
        d = d / d[-1] * length_m
        speeds.append(np.interp(s, d, g["speed_kph"].to_numpy()))
        if "low_drag" in g:  # given directly (2026 active aero: straight mode)
            drs.append(np.interp(s, d, g["low_drag"].astype(float).to_numpy()))
        elif "drs" in g:
            is_open = (g["drs"].astype(float).fillna(0) >= 10).astype(float).to_numpy()
            drs.append(np.interp(s, d, is_open))
    share = np.mean(np.array(drs), axis=0) if drs else np.zeros(len(s))
    return np.median(np.array(speeds), axis=0), share


def speed_by_distance(laps: pd.DataFrame, length_m: float, s: np.ndarray) -> np.ndarray:
    return by_distance(laps, length_m, s)[0]


def alignment_shift(real_kph: np.ndarray, k: np.ndarray, car: Car) -> int:
    """Slices to shift the trace so it lines up with the bends (best correlation with the
    corner limit of a generic car)."""
    lim = np.log(np.minimum(corner_limit(k, car) * 3.6, 350.0))
    n = len(real_kph)
    shifts = range(-n // 8, n // 8)
    return max(shifts, key=lambda sh: np.corrcoef(np.roll(real_kph, sh), lim)[0, 1])


def align(real_kph: np.ndarray, k: np.ndarray, car: Car) -> np.ndarray:
    return np.roll(real_kph, alignment_shift(real_kph, k, car))


def apexes(v_kph: np.ndarray, step_m: float) -> list[int]:
    w = max(1, int(APEX_WINDOW_M / step_m))
    n = len(v_kph)
    return [
        i
        for i in range(n)
        if v_kph[i] < MAX_APEX_KPH
        and v_kph[i] == np.take(v_kph, range(i - w, i + w + 1), mode="wrap").min()
    ]


def corner_regions(v_kph: np.ndarray, step_m: float) -> list[tuple[int, int, int]]:
    """(start, apex, end) per corner: from the speed maximum before the apex to the one
    after (indices may wrap around the lap)."""
    idx = apexes(v_kph, step_m)
    n = len(v_kph)
    out = []
    for j, a in enumerate(idx):
        prev_a = idx[j - 1] if j > 0 else idx[-1] - n
        next_a = idx[j + 1] if j + 1 < len(idx) else idx[0] + n
        seg_b = np.take(v_kph, range(prev_a, a), mode="wrap")
        seg_a = np.take(v_kph, range(a, next_a), mode="wrap")
        start = prev_a + int(np.argmax(seg_b)) if len(seg_b) else a
        end = a + int(np.argmax(seg_a)) if len(seg_a) else a
        out.append((start, a, end))
    return out


def calibrate(
    track: Track, real_kph: np.ndarray, base: Car, drs_share: np.ndarray | None = None
) -> CalibratedTrack:
    step = float(np.median(np.diff(track.s)))
    shift = alignment_shift(real_kph, track.k, base)
    real = np.roll(real_kph, shift)
    drs = None if drs_share is None else np.roll(drs_share, shift)
    k = track.k.copy()
    n = len(k)
    aero = base.mu * 0.5 * RHO * base.cla / base.mass_kg
    scales = []
    for start, apex, end in corner_regions(real, step):
        v = real[apex] / 3.6
        rng = np.arange(start, end + 1) % n
        # the tightest point anywhere in the corner must allow the real apex speed
        k_apex = np.abs(k[rng]).max()
        if k_apex <= 1e-5:
            continue
        need = base.mu * G / (v * v) + aero  # |k| at which the base car's limit is v
        c = float(np.clip(need / k_apex, 0.2, 5.0))
        k[rng] = k[rng] * c
        scales.append(c)
    # drag, traction and braking: match the straights (engine power fixed)
    from scipy.optimize import minimize

    # power and drag both free at track level (the median of ~20 laps is far less noisy
    # than one car's lap); the base car's power sets the starting point
    lo = np.array([0.4, 0.3, 0.3, 0.6, 0.5 * base.power_kw])
    hi = np.array([3.0, 1.0, 1.2, 1.0, 1.5 * base.power_kw])

    def car_of(x: np.ndarray) -> Car:
        return base.with_(
            cda=float(x[0]),
            traction=float(x[1]),
            braking=float(x[2]),
            drs_drag=float(x[3]),
            power_kw=float(x[4]),
        )

    def loss(x: np.ndarray) -> float:
        pen = 1e4 * float(np.sum(np.clip(lo - x, 0, None) ** 2 + np.clip(x - hi, 0, None) ** 2))
        lap = simulate_lap(track.s, k, car_of(np.clip(x, lo, hi)), drs)
        return float(np.mean((lap.kph - real) ** 2)) + pen

    res = minimize(
        loss,
        np.array([0.9, 0.7, 0.8, 0.85, base.power_kw]),
        method="Nelder-Mead",
        options={"maxiter": 600, "xatol": 1e-3, "fatol": 0.01},
    )
    return CalibratedTrack(
        track=track,
        k_eff=k,
        car=car_of(np.clip(res.x, lo, hi)),
        real_kph=real,
        corner_scale=scales,
        drs=drs,
    )
