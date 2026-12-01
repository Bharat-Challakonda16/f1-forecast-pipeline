"""Lap simulator physics, track shapes and calibration (Phase 7)."""

from __future__ import annotations

import numpy as np
import pandas as pd

from f1_forecast.sim.calibrate import apexes, calibrate
from f1_forecast.sim.lapsim import RHO, Car, corner_limit, simulate_lap
from f1_forecast.sim.track import build_track

G = 9.81


def oval(straight_m: float = 1500.0, radius_m: float = 100.0, step: float = 5.0):
    """Two straights joined by two half circles: (s, k)."""
    arc = np.pi * radius_m
    parts = [(straight_m, 0.0), (arc, 1 / radius_m), (straight_m, 0.0), (arc, 1 / radius_m)]
    k = np.concatenate([np.full(int(length / step), curv) for length, curv in parts])
    return np.arange(len(k)) * step, k


def test_corner_limit_matches_grip_and_downforce():
    car = Car(mass_kg=800, mu=1.8, cla=4.0)
    r = 100.0
    v = corner_limit(np.array([1 / r]), car)[0]
    # m v² / r = mu (m g + ½ ρ ClA v²)
    assert np.isclose(car.mass_kg * v**2 / r, car.mu * (car.mass_kg * G + 0.5 * RHO * 4.0 * v**2))
    assert corner_limit(np.array([0.0]), car)[0] == car.top_kph / 3.6  # straight: capped


def test_top_speed_on_a_long_straight_is_power_over_drag():
    car = Car(power_kw=700, cda=1.2, crr=0.0, top_kph=500)
    s, k = oval(straight_m=6000)
    lap = simulate_lap(s, k, car)
    v_top = (700e3 / (0.5 * RHO * 1.2)) ** (1 / 3)
    assert abs(lap.v.max() - v_top) / v_top < 0.01


def test_constant_circle_runs_at_the_corner_limit():
    car = Car()
    s = np.arange(0, 2 * np.pi * 50, 5.0)  # tight enough that grip, not power, limits
    k = np.full(len(s), 1 / 50)
    lap = simulate_lap(s, k, car)
    assert np.allclose(lap.v, corner_limit(k, car), rtol=1e-6)


def test_more_grip_power_or_less_drag_is_faster():
    s, k = oval()
    base = simulate_lap(s, k, Car()).lap_time_s
    assert simulate_lap(s, k, Car(mu=1.9)).lap_time_s < base
    assert simulate_lap(s, k, Car(power_kw=760)).lap_time_s < base
    assert simulate_lap(s, k, Car(cda=1.1)).lap_time_s < base
    assert simulate_lap(s, k, Car(mass_kg=820)).lap_time_s > base


def test_drs_lowers_drag_on_its_zone_only():
    s, k = oval()
    zone = (k == 0).astype(float)  # DRS on both straights
    with_drs = simulate_lap(s, k, Car(drs_drag=0.8), zone)
    without = simulate_lap(s, k, Car(drs_drag=0.8))
    assert with_drs.lap_time_s < without.lap_time_s
    assert with_drs.v.max() > without.v.max()


def circle_positions(radius_m: float = 300.0, laps: int = 8, n: int = 400) -> pd.DataFrame:
    rng = np.random.default_rng(1)
    rows = []
    for d in range(laps):
        ang = np.sort(rng.uniform(0, 2 * np.pi, n))  # each lap sampled at different points
        x = radius_m * np.cos(ang) / 0.1 + rng.normal(0, 3, n)  # tenths of a metre, ~0.3 m noise
        y = radius_m * np.sin(ang) / 0.1 + rng.normal(0, 3, n)
        rows.append(
            pd.DataFrame({"driver_id": f"d{d}", "t_s": np.arange(n) * 0.25, "x": x, "y": y})
        )
    return pd.concat(rows)


def test_track_from_positions_recovers_length_and_radius():
    tr = build_track(circle_positions(300.0))
    assert abs(tr.length_m - 2 * np.pi * 300) / (2 * np.pi * 300) < 0.01
    assert abs(np.median(np.abs(tr.k)) - 1 / 300) / (1 / 300) < 0.05


def corners_track(step: float = 5.0):
    """Straights and corners that tighten to an apex and open again (like real ones)."""
    parts = [(800, 0), (150, 1 / 60), (500, 0), (200, 1 / 120), (1000, 0), (120, 1 / 40)]
    k = []
    for length, peak in parts:
        n = int(length / step)
        k += [0.0] * n if peak == 0 else list(peak * (1 - np.abs(np.linspace(-1, 1, n))))
    k = np.array(k)
    return np.arange(len(k)) * step, k


def test_calibration_reproduces_a_known_car():
    s, k = corners_track()
    truth = Car(mass_kg=800, power_kw=700, mu=1.8, cla=4.5, cda=1.1, traction=0.6, braking=0.7)
    real = simulate_lap(s, k, truth).kph

    class Tr:  # minimal Track
        pass

    tr = Tr()
    tr.s, tr.k, tr.length_m = s, k * 1.3, float(s[-1] + 5)  # geometry 30% too tight
    ct = calibrate(tr, real, Car(mass_kg=800, power_kw=700, mu=1.8, cla=4.5))
    lap = ct.lap()
    a = apexes(real, 5.0)
    assert np.max(np.abs(lap.kph[a] - real[a])) < 2  # apex speeds restored
    assert np.corrcoef(lap.kph, real)[0, 1] > 0.99


def test_team_car_follows_its_fingerprint_and_stays_realistic():
    from f1_forecast.sim.team_cars import team_car

    base = Car(mass_kg=800, power_kw=700, mu=1.8, cla=4.5, cda=1.2)
    s, k = corners_track()
    t0 = simulate_lap(s, k, base).lap_time_s
    better = team_car(
        base,
        {
            "low_speed_corner_kph": 3,
            "medium_speed_corner_kph": 3,
            "high_speed_corner_kph": 3,
            "straight_kph": 2,
        },
    )
    worse = team_car(
        base,
        {
            "low_speed_corner_kph": -3,
            "medium_speed_corner_kph": -3,
            "high_speed_corner_kph": -3,
            "straight_kph": -2,
        },
    )
    assert simulate_lap(s, k, better).lap_time_s < t0 < simulate_lap(s, k, worse).lap_time_s
    # contradictory, partly missing fingerprint: still a sensible car (no wild values)
    odd = team_car(
        base,
        {
            "low_speed_corner_kph": 0.7,
            "medium_speed_corner_kph": -4.0,
            "high_speed_corner_kph": None,
            "straight_kph": float("nan"),
        },
    )
    assert 1.6 < odd.mu < 2.0 and 3.5 < odd.cla < 5.5 and odd.power_kw == base.power_kw
    # a straight-line car gains more where straights matter
    fast_straight = team_car(base, {"straight_kph": 4})
    s2, k2 = oval(straight_m=2500)  # long straights
    gain_long = (
        1 - simulate_lap(s2, k2, fast_straight).lap_time_s / simulate_lap(s2, k2, base).lap_time_s
    )
    gain_twisty = 1 - simulate_lap(s, k, fast_straight).lap_time_s / t0
    assert gain_long > gain_twisty > 0
