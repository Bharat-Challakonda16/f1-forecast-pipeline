"""Team cars for the lap simulator (Phase 7): the field-average car at a track, changed by a
team's fingerprint (``features/fingerprint.py``: kph above / below the field).

* **Corners**: grip (mu, matters most in slow corners) and downforce (ClA, matters most in
  fast ones) are moved so the car's corner limit at typical slow / medium / fast apex
  speeds shifts by the team's measured amounts (least squares over the three classes).
* **Straights**: straight-line efficiency can't be split into power and drag, so both move
  together: top speed ~ (P / CdA)^(1/3), so a speed difference dv at ~``V_STRAIGHT``
  becomes power x (1 + x/2) and drag x (1 - x/2), with x = 3 dv / v.

Braking (least reliable fingerprint) is not used.
"""

from __future__ import annotations

import numpy as np

from f1_forecast.sim.lapsim import RHO, Car

G = 9.81
CLASS_KPH = {"low": 95.0, "medium": 170.0, "high": 245.0}  # typical apex speeds per class
V_STRAIGHT_KPH = 250.0  # typical full-throttle speed
FP_COLS = {
    "low": "low_speed_corner_kph",
    "medium": "medium_speed_corner_kph",
    "high": "high_speed_corner_kph",
}


def _corner_speed(v_kph: float, car: Car, base: Car) -> float:
    """Corner limit of ``car`` (m/s) in the bend where ``base`` reaches ``v_kph``."""
    v = v_kph / 3.6
    k = base.mu * (G + 0.5 * RHO * base.cla * v * v / base.mass_kg) / (v * v)
    denom = k - car.mu * 0.5 * RHO * car.cla / car.mass_kg
    return float(np.sqrt(car.mu * G / denom)) if denom > 0 else np.inf


def corner_sensitivity(base: Car) -> np.ndarray:
    """d(corner speed kph) / d(mu, ClA) at the three typical apex speeds (3 x 2)."""
    out = np.zeros((3, 2))
    for i, v in enumerate(CLASS_KPH.values()):
        v0 = _corner_speed(v, base, base) * 3.6
        out[i, 0] = (_corner_speed(v, base.with_(mu=base.mu + 0.01), base) * 3.6 - v0) / 0.01
        out[i, 1] = (_corner_speed(v, base.with_(cla=base.cla + 0.05), base) * 3.6 - v0) / 0.05
    return out


# Grip and downforce both raise corner speeds, in similar ways, so three noisy corner
# numbers can't pin them down alone: a gentle pull towards small changes (ridge) keeps the
# answer realistic (one "unit" = this change in mu / ClA; a team is rarely more than a few
# units away from the field).
RIDGE_SCALE = {"mu": 0.05, "cla": 0.5}
RIDGE_WEIGHT = 1.0  # kph² per unit²


def _num(v) -> float | None:
    try:
        f = float(v)
    except (TypeError, ValueError):
        return None
    return None if np.isnan(f) else f


def team_car(base: Car, fp: dict) -> Car:
    """``base`` changed by one team's fingerprint (dict with the FP_COLS and straight_kph;
    missing values are left out: no information, not "field average")."""
    sens = corner_sensitivity(base)
    rows, dv = [], []
    for i, col in enumerate(FP_COLS.values()):
        v = _num(fp.get(col))
        if v is not None:
            rows.append(sens[i])
            dv.append(v)
    a = np.array(rows).reshape(-1, 2)
    w = np.sqrt(RIDGE_WEIGHT)
    a_aug = np.vstack([a, np.diag([w / RIDGE_SCALE["mu"], w / RIDGE_SCALE["cla"]])])
    d_mu, d_cla = np.linalg.lstsq(a_aug, np.r_[dv, 0.0, 0.0], rcond=None)[0]
    x = 3 * (_num(fp.get("straight_kph")) or 0.0) / V_STRAIGHT_KPH
    return base.with_(
        mu=max(0.5, base.mu + d_mu),
        cla=max(0.0, base.cla + d_cla),
        power_kw=base.power_kw * (1 + x / 2),
        cda=base.cda * (1 - x / 2),
    )
