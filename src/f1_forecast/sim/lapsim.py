"""Lap simulator (Phase 7): a car's fastest lap around a track, from physics.

Quasi-steady-state, the standard quick lap-time method: the track is a line of short
slices with a curvature each (``track.py``); the car is a point mass with tyre grip,
downforce, drag and engine power:

1. **Corner limit**: in a bend of curvature k the car can go as fast as its grip allows,
   m v² k = mu (m g + ½ ρ ClA v²): grip from the tyres plus downforce growing with v².
2. **Accelerating** (forward pass): power and the grip left over from cornering push the
   car, drag and rolling resistance hold it back.
3. **Braking** (backward pass): from each corner back up the straight, the grip left over
   from cornering, plus drag, slows the car.

The speed at every point is the lowest of the three; lap time = sum of slice length /
speed. Units SI; ``Car`` numbers are for one car at one track (the wing level differs by
track: Monza low downforce / drag, Monaco high).
"""

from __future__ import annotations

from dataclasses import dataclass, replace

import numpy as np

G = 9.81
RHO = 1.20  # kg/m³ (sea level, ~20 °C)


@dataclass(frozen=True)
class Car:
    mass_kg: float = 800.0  # car + driver + qualifying fuel
    power_kw: float = 700.0  # at the wheels, ICE + ERS
    cda: float = 1.20  # drag area, m²
    cla: float = 4.00  # downforce area, m²
    mu: float = 1.70  # tyre grip (friction coefficient)
    crr: float = 0.015  # rolling resistance
    top_kph: float = 360.0  # hard cap (gearing / rev limit)
    traction: float = 1.0  # share of the grip usable to accelerate (wheelspin limits it)
    braking: float = 1.0  # share of the grip usable to brake (lock-ups, stability)
    drs_drag: float = 0.85  # drag with the DRS flap / low-drag mode open, x cda

    def with_(self, **kw) -> Car:
        return replace(self, **kw)


@dataclass
class Lap:
    s: np.ndarray
    v: np.ndarray  # m/s at every slice
    lap_time_s: float

    @property
    def kph(self) -> np.ndarray:
        return self.v * 3.6


def corner_limit(k: np.ndarray, car: Car) -> np.ndarray:
    """Highest speed (m/s) the car can take each slice at, from grip and downforce."""
    ak = np.abs(k)
    aero = car.mu * 0.5 * RHO * car.cla / car.mass_kg
    denom = ak - aero
    with np.errstate(divide="ignore", invalid="ignore"):
        v2 = np.where(denom > 1e-9, car.mu * G / denom, np.inf)
    return np.minimum(np.sqrt(v2), car.top_kph / 3.6)


def _grip_left(v: float, k: float, car: Car, share: float = 1.0) -> float:
    """Longitudinal acceleration the tyres can still give while cornering (friction circle),
    times the usable ``share`` (traction or braking)."""
    normal = G + 0.5 * RHO * car.cla * v * v / car.mass_kg  # per kg
    total = car.mu * normal
    lateral = v * v * abs(k)
    return share * float(np.sqrt(max(0.0, total * total - lateral * lateral)))


def simulate_lap(s: np.ndarray, k: np.ndarray, car: Car, drs: np.ndarray | None = None) -> Lap:
    """Fastest lap on a closed track (slices at distances ``s`` with curvature ``k``).
    ``drs``: share of each slice driven with DRS / low-drag mode open (0-1; None = never)."""
    n = len(s)
    ds = np.diff(np.r_[s, s[-1] + (s[-1] - s[-2])])
    vmax = corner_limit(k, car)
    m, p = car.mass_kg, car.power_kw * 1000
    open_ = np.zeros(n) if drs is None else np.clip(np.asarray(drs, float), 0, 1)
    drag_at = 0.5 * RHO * car.cda * (1 - open_ * (1 - car.drs_drag)) / m  # per slice

    # forward (accelerating), two laps so the start speed is right
    v = np.empty(n)
    v_prev = float(vmax.min())
    for lap in range(2):
        for i in range(n):
            if lap == 0 and i == 0:
                v[0] = v_prev
                continue
            j = i - 1 if i > 0 else n - 1
            vj = max(v[j], 1.0)
            a_power = p / (m * vj)
            a = (
                min(a_power, _grip_left(vj, k[j], car, car.traction))
                - drag_at[j] * vj * vj
                - car.crr * G
            )
            v_next = np.sqrt(max(vj * vj + 2 * a * ds[j], 1.0))
            if a < 0 and vj >= 0.999 * vmax[j]:
                # at the corner limit the engine holds the speed against drag (standard
                # quasi-steady-state treatment); otherwise the speed flickers slice to slice
                v_next = vj
            v[i] = min(vmax[i], v_next)
    # backward (braking), two laps around
    for _ in range(2):
        for i in range(n - 1, -1, -1):
            nxt = (i + 1) % n
            vn = v[nxt]
            decel = _grip_left(vn, k[nxt], car, car.braking) + drag_at[i] * vn * vn + car.crr * G
            v[i] = min(v[i], np.sqrt(vn * vn + 2 * decel * ds[i]))
    t = float(np.sum(ds / np.maximum(v, 1.0)))
    return Lap(s=s, v=v, lap_time_s=t)
