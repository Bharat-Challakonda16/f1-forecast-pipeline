"""Car fingerprints from a lap trace (synthetic laps)."""

from __future__ import annotations

import numpy as np
import pandas as pd

from f1_forecast.features.fingerprint import lap_measures, session_fingerprint


def lap(top: float, straight_boost: float = 0.0, drs_gain: float = 10.0, n: int = 300):
    """A lap: a slow corner, a straight with DRS on its second half, a braking zone."""
    t = np.arange(n) * 0.25
    phase = np.linspace(0, 1, n)
    speed = np.where(phase < 0.2, 120.0, 0.0)
    straight = (phase >= 0.2) & (phase < 0.8)
    speed = np.where(straight, 120 + (top - drs_gain - 120) * (phase - 0.2) / 0.6, speed)
    speed = np.where(straight, speed + straight_boost, speed)
    drs = np.where((phase >= 0.5) & (phase < 0.8), 12, 0)
    # real straights level off: the non-DRS part plateaus just before DRS opens, the DRS part
    # reaches top speed halfway and holds it
    speed = np.where(straight & (phase >= 0.42) & (phase < 0.5), top - drs_gain, speed)
    speed = np.where(drs == 12, speed + drs_gain * np.minimum(1, (phase - 0.5) / 0.15), speed)
    speed = np.where(drs == 12, np.minimum(speed, top), speed)
    braking = phase >= 0.8
    speed = np.where(braking, top - (top - 100) * (phase - 0.8) / 0.2, speed)
    return pd.DataFrame(
        {
            "t_s": t,
            "speed_kph": speed,
            "throttle_pct": np.where(braking | (phase < 0.2), 20.0, 100.0),
            "brake": np.where(braking, "true", "false"),
            "drs": drs,
        }
    )


def test_lap_measures_top_speed_and_drs_gain():
    m = lap_measures(lap(top=330, drs_gain=12))
    assert abs(m["top_kph"] - 330) < 4  # 99th percentile of a ramp: just under the peak
    assert 8 < m["drs_gain_kph"] <= 12  # percentiles of a short DRS stretch: a bit under
    assert m["straight_kph"] > 200
    assert lap_measures(lap(330).head(50)) is None  # too few samples


def test_session_fingerprint_is_relative_to_the_field():
    laps = []
    for team, drv, top, boost in [
        ("fast", "a", 335, 3),
        ("fast", "b", 335, 3),
        ("mid", "c", 330, 0),
        ("mid", "d", 330, 0),
        ("slow", "e", 325, -3),
        ("slow", "f", 325, -3),
    ]:
        laps.append(lap(top, boost).assign(driver_id=drv, constructor_id=team))
    fp = session_fingerprint(pd.concat(laps)).set_index("constructor_id")
    assert fp.loc["mid", "top_kph"] == 0  # the median car
    assert fp.loc["fast", "top_kph"] > 3 and fp.loc["slow", "top_kph"] < -3
    assert fp.loc["fast", "straight_kph"] > fp.loc["slow", "straight_kph"]
    assert fp.loc["fast", "drivers"] == 2
