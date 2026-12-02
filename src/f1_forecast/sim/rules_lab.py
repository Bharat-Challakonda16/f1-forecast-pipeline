"""Rules lab (Phase 7): change the cars (or the rules) and see lap times and races change.

A :class:`RuleChange` scales the physics of every car (downforce, drag, power, grip,
weight, DRS / straight mode) and two race knobs (overtaking ease, tyre wear). Then:

* :func:`circuit_effects`: the field-average car's lap time at every calibrated track,
  before and after (``sim/lapsim.py``, tracks from ``features/run_tracks.py``). This is the
  solid part: the simulated laps match real qualifying speed traces at r = 0.93-0.99.
* :func:`team_effects`: each team's car (``sim/team_cars.py``) before and after; who gains
  and who loses compared with the field. **Illustration only**: from each car's measured
  strengths, not a validated prediction (the track-suitability test found no useful
  signal, docs/methodology.md#lap-simulator-phase-7).
* :func:`race_scenario`: the change as settings for the race simulator
  (``sim/scenario.py``): team pace from the lap-time changes at that track, overtaking and
  tyre wear factors.

Presets are rule packages written as RuleChanges; their numbers are our assumptions (from
the FIA's published targets where there are some), shown to the user.
"""

from __future__ import annotations

from dataclasses import asdict, dataclass, field

import numpy as np
import pandas as pd

from f1_forecast.sim.lapsim import Car, simulate_lap
from f1_forecast.sim.team_cars import team_car

LIMITS = {
    "downforce_pct": (-60.0, 60.0),
    "drag_pct": (-60.0, 60.0),
    "power_pct": (-50.0, 50.0),
    "grip_pct": (-30.0, 30.0),
    "mass_kg": (-150.0, 150.0),
    "drs_effect_pct": (-100.0, 100.0),
    "overtaking_pct": (-80.0, 200.0),
    "tyre_wear_pct": (-80.0, 200.0),
}


@dataclass
class RuleChange:
    """Changes to every car, in % of today's value (mass in kg)."""

    downforce_pct: float = 0.0
    drag_pct: float = 0.0
    power_pct: float = 0.0
    grip_pct: float = 0.0  # tyre grip
    mass_kg: float = 0.0
    drs_effect_pct: float = 0.0  # -100 = no DRS / straight mode; +50 = half as strong again
    overtaking_pct: float = 0.0  # race: ease of passing
    tyre_wear_pct: float = 0.0  # race: tyre wear rate
    notes: list[str] = field(default_factory=list)  # assumptions behind it (shown)

    def problems(self) -> list[str]:
        out = []
        for name, (lo, hi) in LIMITS.items():
            v = getattr(self, name)
            if not lo <= v <= hi:
                out.append(f"{name} must be between {lo:g} and {hi:g}")
        return out

    def is_empty(self) -> bool:
        return all(getattr(self, n) == 0 for n in LIMITS)

    def to_dict(self) -> dict:
        return asdict(self)


# Starting point: 2025 cars (every track is calibrated on the 2025 season; see run_tracks).
PRESETS: dict[str, RuleChange] = {
    "2026 rules, as the FIA described them": RuleChange(
        downforce_pct=-30,
        drag_pct=-30,
        mass_kg=-30,
        notes=[
            "The FIA's 2026 targets: about 30% less downforce, much less drag (we use -30% "
            "averaged over corners and straights), 30 kg lighter.",
            "Tested against what happened (17 dry qualifying sessions, 2025 -> 2026): it "
            "predicted +2.6% slower on average (real: +3.5%) but got the track-by-track "
            "pattern mostly wrong (r = 0.14), above all on long straights (Monza: +0.5% vs "
            "+4.0% real). It doesn't know about the 2026 battery running short there.",
        ],
    ),
    "2026 cars as they turned out (fitted, not a prediction)": RuleChange(
        downforce_pct=-15,
        drag_pct=-10,
        power_pct=-15,
        mass_kg=-30,
        notes=[
            "Fitted to the real 2025 -> 2026 qualifying changes (17 dry sessions): +3.4% "
            "slower on average (real +3.5%), track pattern r = 0.50, error 1.0% per track. "
            "The power loss stands in for the battery running short on straights.",
        ],
    ),
    "2022-style ground effect: easier to follow, heavier": RuleChange(
        overtaking_pct=30,
        mass_kg=45,
        notes=[
            "2022: cars lost far less downforce following another car (FIA: ~18% instead of "
            "~47%); we treat that as passing being 30% easier. Minimum weight rose ~45 kg.",
        ],
    ),
    "No DRS": RuleChange(
        drs_effect_pct=-100,
        overtaking_pct=-30,
        notes=["Without DRS, passing is assumed 30% harder (our assumption)."],
    ),
    "Much lighter cars (-50 kg)": RuleChange(mass_kg=-50),
    "Harder, longer-lasting tyres": RuleChange(
        grip_pct=-5,
        tyre_wear_pct=-50,
        notes=["5% less grip, wear halved (our assumption)."],
    ),
}
BASELINE = "2025 cars"


def apply(car: Car, rc: RuleChange) -> Car:
    """``car`` under the rule change (DRS strength changes the drag saved when open)."""
    saving = (1 - car.drs_drag) * (1 + rc.drs_effect_pct / 100)
    return car.with_(
        cla=car.cla * (1 + rc.downforce_pct / 100),
        cda=car.cda * (1 + rc.drag_pct / 100),
        power_kw=car.power_kw * (1 + rc.power_pct / 100),
        mu=car.mu * (1 + rc.grip_pct / 100),
        mass_kg=car.mass_kg + rc.mass_kg,
        drs_drag=float(np.clip(1 - saving, 0.3, 1.0)),
    )


@dataclass
class LabTrack:
    circuit_id: str
    s: np.ndarray
    k: np.ndarray  # effective curvature
    drs: np.ndarray  # share with DRS / straight mode open
    car: Car  # calibrated field-average car
    real_lap_s: float | None = None

    def lap(self, car: Car | None = None):
        return simulate_lap(self.s, self.k, car or self.car, self.drs)


def circuit_effects(tracks: dict[str, LabTrack], rc: RuleChange) -> pd.DataFrame:
    """Per track: lap time and top speed of the field-average car, before and after."""
    rows = []
    for c, t in tracks.items():
        before, after = t.lap(), t.lap(apply(t.car, rc))
        rows.append(
            {
                "circuit_id": c,
                "lap_before_s": before.lap_time_s,
                "lap_after_s": after.lap_time_s,
                "delta_s": after.lap_time_s - before.lap_time_s,
                "delta_pct": 100 * (after.lap_time_s / before.lap_time_s - 1),
                "top_before_kph": float(before.kph.max()),
                "top_after_kph": float(after.kph.max()),
                "slowest_corner_before_kph": float(before.kph.min()),
                "slowest_corner_after_kph": float(after.kph.min()),
            }
        )
    return pd.DataFrame(rows).sort_values("delta_s").reset_index(drop=True)


def team_effects(track: LabTrack, fingerprints: dict[str, dict], rc: RuleChange) -> pd.DataFrame:
    """Per team at one track: lap-time change under the rules, and its gain compared with
    the field-average car's change (negative = gains). Illustration only."""
    field_before = track.lap().lap_time_s
    field_change = track.lap(apply(track.car, rc)).lap_time_s - field_before
    rows = []
    for team, fp in fingerprints.items():
        car = team_car(track.car, fp)
        before = track.lap(car).lap_time_s
        after = track.lap(apply(car, rc)).lap_time_s
        rows.append(
            {
                "constructor_id": team,
                "gap_before_s": before - field_before,
                "change_s": after - before,
                "gain_vs_field_s": (after - before) - field_change,
            }
        )
    return pd.DataFrame(rows).sort_values("gain_vs_field_s").reset_index(drop=True)


def race_scenario(rc: RuleChange, team_gain_s: dict[str, float] | None = None):
    """The change as race-simulator settings (``sim.scenario.Scenario``)."""
    from f1_forecast.sim.scenario import Scenario

    return Scenario(
        team_pace_s={t: round(float(v), 3) for t, v in (team_gain_s or {}).items()},
        overtaking_factor=(1 + rc.overtaking_pct / 100) if rc.overtaking_pct else None,
        tyre_wear_factor=(1 + rc.tyre_wear_pct / 100) if rc.tyre_wear_pct else None,
    )


# --------------------------------------------------------------------------- site data


def tracks_payload(models: pd.DataFrame, calib: pd.DataFrame) -> dict:
    """Compact JSON for the app: per circuit the effective track and the calibrated car."""
    out = {}
    car_fields = ("mass_kg", "power_kw", "mu", "cla", "cda", "traction", "braking", "drs_drag")
    for c, g in models.groupby("circuit_id"):
        cal = calib[calib["circuit_id"] == c]
        if cal.empty:
            continue
        r = cal.iloc[0]
        g = g.sort_values("i")
        out[c] = {
            "season": int(r["season"]),
            "real_lap_s": float(r["real_lap_s"]),
            "trace_r": float(r["trace_r"]),
            "car": {f: float(r[f]) for f in car_fields},
            "s": [round(float(v), 1) for v in g["s_m"]],
            "k": [round(float(v), 6) for v in g["k_eff"]],
            "drs": [round(float(v), 2) for v in g["drs_share"]],
        }
    return out


def tracks_from_payload(p: dict) -> dict[str, LabTrack]:
    return {
        c: LabTrack(
            circuit_id=c,
            s=np.asarray(t["s"], float),
            k=np.asarray(t["k"], float),
            drs=np.asarray(t["drs"], float),
            car=Car(**t["car"]),
            real_lap_s=t.get("real_lap_s"),
        )
        for c, t in p.items()
    }
