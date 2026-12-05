"""What-if scenarios: the next race re-simulated with changes, inside the app.

The daily forecast saves a *bundle* (``site_data/sim_inputs.json``): the event inputs, this
weekend's practice rows, the actual grid and qualifying pace when known, the grid-slot
history for the blend and the overtaking calibration. The app loads it, applies a
:class:`Scenario`, and runs :func:`sim.weekend.simulate_weekend`, the same code as the
published forecast, twice with the same random draws: as published and with the changes.
The difference is the scenario's effect.
"""

from __future__ import annotations

import copy
import dataclasses
import math
from dataclasses import dataclass, field
from typing import Any

import numpy as np
import pandas as pd

from f1_forecast.sim.inputs import EventInputs
from f1_forecast.sim.race import PassCalibration
from f1_forecast.sim.weekend import WeekendForecast, simulate_weekend

BUNDLE_VERSION = 1


# --------------------------------------------------------------------------- bundle


def _records(df: pd.DataFrame | None) -> list[dict] | None:
    if df is None:
        return None
    out = df.replace({np.nan: None}).to_dict("records")
    return [{k: (v.item() if hasattr(v, "item") else v) for k, v in r.items()} for r in out]


def _jsonable(x: Any) -> Any:
    if isinstance(x, dict):
        return {k: _jsonable(v) for k, v in x.items()}
    if isinstance(x, list | tuple):
        return [_jsonable(v) for v in x]
    if isinstance(x, float | np.floating):
        return None if not math.isfinite(float(x)) else float(x)
    if isinstance(x, np.integer):
        return int(x)
    if isinstance(x, np.bool_):
        return bool(x)
    return x


@dataclass
class Bundle:
    ev: EventInputs
    stage: str  # the latest stage: what the scenario starts from
    practice: pd.DataFrame | None = None
    grid: np.ndarray | None = None  # actual grid slot per driver (ev.drivers order)
    quali_pct: pd.Series | None = None
    grid_table: pd.DataFrame | None = None
    calibration: PassCalibration | None = None
    names: dict[str, str] = field(default_factory=dict)  # driver / team id -> name
    # grid penalties already known for this race (places; 99 = back / pit lane)
    grid_penalties: dict[str, int] = field(default_factory=dict)
    # the published chances for this stage (driver id -> p_win / p_podium / p_points): the
    # labs and replays start from these, so they agree with the Race page
    published: dict[str, dict[str, float]] = field(default_factory=dict)

    def to_dict(self) -> dict:
        ev = self.ev
        return _jsonable(
            {
                "version": BUNDLE_VERSION,
                "stage": self.stage,
                "season": ev.season,
                "round": ev.round,
                "as_of": str(ev.as_of),
                "circuit": ev.circuit,
                "drivers": _records(ev.drivers),
                "teams": _records(ev.teams),
                "tyres": _records(ev.tyres),
                "practice": _records(self.practice),
                "grid": None if self.grid is None else [int(g) for g in self.grid],
                "quali_pct": None if self.quali_pct is None else self.quali_pct.to_dict(),
                "grid_table": _records(self.grid_table),
                "calibration": None if self.calibration is None else vars(self.calibration),
                "names": self.names,
                "grid_penalties": self.grid_penalties,
                "published": self.published,
            }
        )

    @classmethod
    def from_dict(cls, d: dict) -> Bundle:
        from datetime import date

        ev = EventInputs(
            season=int(d["season"]),
            round=int(d["round"]),
            as_of=date.fromisoformat(d["as_of"]),
            circuit=dict(d["circuit"]),
            drivers=pd.DataFrame(d["drivers"]),
            teams=pd.DataFrame(d["teams"]),
            tyres=pd.DataFrame(d["tyres"]),
        )
        cal = d.get("calibration")
        return cls(
            ev=ev,
            stage=d["stage"],
            practice=pd.DataFrame(d["practice"]) if d.get("practice") is not None else None,
            grid=np.array(d["grid"], int) if d.get("grid") is not None else None,
            quali_pct=pd.Series(d["quali_pct"], dtype=float) if d.get("quali_pct") else None,
            grid_table=pd.DataFrame(d["grid_table"]) if d.get("grid_table") else None,
            calibration=PassCalibration(**cal) if cal else None,
            names=d.get("names") or {},
            grid_penalties={k: int(v) for k, v in (d.get("grid_penalties") or {}).items()},
            published={
                str(k): {c: float(x) for c, x in v.items()}
                for k, v in (d.get("published") or {}).items()
            },
        )


# --------------------------------------------------------------------------- scenario


@dataclass
class Scenario:
    """Changes to the race. Pace in seconds per lap (negative = faster)."""

    wet_race_pct: float | None = None  # chance of a wet race, 0-100
    wet_quali_pct: float | None = None
    driver_pace_s: dict[str, float] = field(default_factory=dict)
    team_pace_s: dict[str, float] = field(default_factory=dict)
    grid_penalty: dict[str, int] = field(default_factory=dict)  # places; 99 = pit lane
    not_starting: list[str] = field(default_factory=list)
    safety_car_factor: float | None = None  # x the circuit's safety-car / VSC chances
    track_temp_c: float | None = None
    overtaking_factor: float | None = None  # x the ease of passing (rules lab)
    tyre_wear_factor: float | None = None  # x every compound's wear rate (rules lab)

    def is_empty(self) -> bool:
        return self == Scenario()


LIMITS = {
    "pace_s": 3.0,
    "safety_car_factor": (0.0, 5.0),
    "track_temp_c": (5.0, 65.0),
    "overtaking_factor": (0.2, 5.0),
    "tyre_wear_factor": (0.2, 3.0),
}


def validate(sc: Scenario, b: Bundle) -> list[str]:
    """Problems that make the scenario impossible to run (unknown names, wild values)."""
    drivers = set(b.ev.drivers["driver_id"])
    teams = set(b.ev.teams["constructor_id"])
    errs = []
    for d in [*sc.driver_pace_s, *sc.grid_penalty, *sc.not_starting]:
        if d not in drivers:
            errs.append(f"unknown driver {d}")
    errs += [f"unknown team {t}" for t in sc.team_pace_s if t not in teams]
    for k, v in {**sc.driver_pace_s, **sc.team_pace_s}.items():
        if abs(v) > LIMITS["pace_s"]:
            errs.append(f"pace change for {k} beyond ±{LIMITS['pace_s']} s per lap")
    for name in ("wet_race_pct", "wet_quali_pct"):
        v = getattr(sc, name)
        if v is not None and not 0 <= v <= 100:
            errs.append(f"{name} must be 0-100")
    lo, hi = LIMITS["safety_car_factor"]
    if sc.safety_car_factor is not None and not lo <= sc.safety_car_factor <= hi:
        errs.append(f"safety-car factor must be {lo}-{hi}")
    lo, hi = LIMITS["track_temp_c"]
    if sc.track_temp_c is not None and not lo <= sc.track_temp_c <= hi:
        errs.append(f"track temperature must be {lo}-{hi} C")
    for name in ("overtaking_factor", "tyre_wear_factor"):
        lo, hi = LIMITS[name]
        v = getattr(sc, name)
        if v is not None and not lo <= v <= hi:
            errs.append(f"{name} must be {lo}-{hi}")
    if len(drivers - set(sc.not_starting)) < 10:
        errs.append("too few drivers left")
    return errs


def apply(b: Bundle, sc: Scenario) -> tuple[Bundle, dict[str, int]]:
    """A changed copy of the bundle, plus the grid penalties for the simulation."""
    nb = copy.deepcopy(b)
    ev = nb.ev
    c = ev.circuit
    if sc.wet_race_pct is not None:
        c["p_wet_race"] = sc.wet_race_pct / 100
    if sc.wet_quali_pct is not None:
        c["p_wet_quali"] = sc.wet_quali_pct / 100
    if sc.safety_car_factor is not None:
        for k in ("sc_prob", "vsc_prob"):
            if c.get(k) is not None:
                c[k] = min(0.95, c[k] * sc.safety_car_factor)
    if sc.track_temp_c is not None:
        c["track_temp_c"] = sc.track_temp_c
    if sc.overtaking_factor is not None and nb.calibration is not None:
        nb.calibration = dataclasses.replace(
            nb.calibration, k=nb.calibration.k * sc.overtaking_factor
        )
    if sc.tyre_wear_factor is not None:
        for col in ("wear_pct_per_lap_35c", "wear_pct_per_lap_per_10c"):
            if col in ev.tyres:
                ev.tyres[col] = ev.tyres[col].astype(float) * sc.tyre_wear_factor
    to_pct = 100 / (float(c["base_lap_ms"]) / 1000)  # seconds per lap -> % of lap time
    d, t = ev.drivers, ev.teams
    for drv, s in sc.driver_pace_s.items():
        m = d["driver_id"] == drv
        for col in ("quali_pace", "race_pace"):
            d.loc[m, col] = d.loc[m, col] + s * to_pct
    for team, s in sc.team_pace_s.items():
        m = t["constructor_id"] == team
        for col in ("car_quali", "car_race"):
            t.loc[m, col] = t.loc[m, col] + s * to_pct
    if sc.not_starting:
        keep = ~d["driver_id"].isin(sc.not_starting)
        if nb.grid is not None:
            nb.grid = (
                pd.Series(nb.grid[keep.to_numpy()]).rank(method="first").astype(int).to_numpy()
            )
        ev.drivers = d[keep].reset_index(drop=True)
        if nb.quali_pct is not None:
            nb.quali_pct = nb.quali_pct.drop(labels=sc.not_starting, errors="ignore")
    return nb, dict(sc.grid_penalty)


def merge_penalties(*many: dict[str, int] | None) -> dict[str, int]:
    """Places added up per driver; 99 (back of the grid / pit lane) stays 99."""
    out: dict[str, int] = {}
    for pen in many:
        for d, p in (pen or {}).items():
            out[d] = min(99, out.get(d, 0) + int(p))
    return out


def run(
    b: Bundle,
    sims: int,
    grid_penalties: dict[str, int] | None = None,
    *,
    replays: int = 0,
    seed: int = 2027,
) -> WeekendForecast:
    """The latest stage of the weekend, as the daily forecast runs it (with the grid
    penalties already known, plus any extra ``grid_penalties``)."""
    grid_penalties = merge_penalties(b.grid_penalties, grid_penalties) or None
    practice = b.practice if b.stage in ("post_practice", "post_quali") else None
    grid = b.grid if b.stage == "post_quali" else None
    return simulate_weekend(
        b.ev,
        sims,
        practice=(
            practice
            if practice is not None
            else (pd.DataFrame() if b.stage != "pre_weekend" else None)
        ),
        grid=grid,
        quali_pct=b.quali_pct if grid is not None else None,
        grid_table=b.grid_table,
        calibration=b.calibration,
        grid_penalties=grid_penalties,
        replays=replays,
        seed=seed,
    )


def compare(b: Bundle, sc: Scenario, sims: int = 2000) -> pd.DataFrame:
    """Per driver: chances as published vs with the scenario (same random draws)."""
    base = run(b, sims)
    nb, pen = apply(b, sc)
    new = run(nb, sims, pen)
    cols = ["driver_id", "p_win", "p_podium", "p_points", "p_dnf", "expected_position"]
    p0 = base.pred[base.pred["stage"] == b.stage][cols].set_index("driver_id")
    p1 = new.pred[new.pred["stage"] == b.stage][cols].set_index("driver_id")
    out = p0.join(p1, lsuffix="_before", rsuffix="_after", how="left")
    for c in cols[1:4]:
        out[f"{c}_after"] = out[f"{c}_after"].fillna(0.0)  # didn't start: no chance
    out["name"] = [b.names.get(i, i) for i in out.index]
    return out.reset_index().sort_values("p_win_after", ascending=False)
