"""One race weekend, forecast at every stage the data allows.

Shared by the backtest and the live forecasts so both run exactly the same model:

- ``pre_weekend``: qualifying and race simulated from the model alone
- ``post_practice``: car / driver pace shifted by practice (``sim/practice.py``)
- ``post_quali``: the race from the actual grid, with the observed qualifying surprise

The uncertainty of our estimates (is this car or driver faster than we think?) is drawn
once and shared by every stage and by qualifying and the race. Race probabilities are then
blended with grid-slot history (``sim/blend.py``).

Weather: each simulated weekend's qualifying and race are wet or dry, drawn from the wet
chances in ``ev.circuit`` (``p_wet_quali``, ``p_wet_race``; see ``features/rain.py``) with
their own random stream, so a dry forecast is exactly the weather-blind one. The same
draws are used at every stage. A wet qualifying's surprise says little about race pace, so
it is not carried into the race.
"""

from __future__ import annotations

from dataclasses import dataclass, field

import numpy as np
import pandas as pd

from f1_forecast.sim.blend import GRID_BLEND, blend, grid_prior
from f1_forecast.sim.inputs import EventInputs
from f1_forecast.sim.practice import apply_practice, practice_surprise
from f1_forecast.sim.quali import QualiResult, observed_team_surprise, simulate_qualifying
from f1_forecast.sim.race import PassCalibration, RaceResult, calibrate_pass_k, simulate_race


@dataclass
class WeekendForecast:
    pred: pd.DataFrame  # one row per driver per stage: race (+ qualifying) probabilities
    races: dict[str, RaceResult] = field(default_factory=dict)
    qualis: dict[str, QualiResult] = field(default_factory=dict)
    pass_k: float = 0.0
    slipstream: float = 0.0
    calibration: PassCalibration | None = None


def apply_grid_penalties(
    grid: np.ndarray, driver_ids: list[str], penalties: dict[str, int] | None
) -> np.ndarray:
    """Move penalised drivers back ``places`` on the grid (99 = pit lane: last), the
    others moving up; works on one grid (n,) or simulated grids (sims, n)."""
    if not penalties:
        return grid
    g = np.atleast_2d(np.asarray(grid, float))
    pen = np.array([penalties.get(d, 0) for d in driver_ids], float)
    # sort key: dropped places, then a penalised car behind an unpenalised one in the same slot
    key = g + pen[None, :] + 0.5 * (pen > 0)[None, :]
    out = key.argsort(axis=1).argsort(axis=1) + 1
    return out.reshape(np.shape(grid)).astype(int)


def _quali_summary(q: QualiResult) -> pd.DataFrame:
    s = q.summary().drop(columns="grid_distribution")
    return s.rename(columns={"p_top3": "p_top3_grid"})


def simulate_weekend(
    ev: EventInputs,
    sims: int,
    *,
    practice: pd.DataFrame | None = None,
    grid: np.ndarray | None = None,
    quali_pct: pd.Series | None = None,
    grid_table: pd.DataFrame | None = None,
    seed: int = 2027,
    calibration: PassCalibration | None = None,
    grid_penalties: dict[str, int] | None = None,
    replays: int = 0,
    stage_penalties: dict[str, dict[str, int]] | None = None,
) -> WeekendForecast:
    """``practice``: this weekend's rows of ``gold.driver_practice_pace`` (None: no
    post_practice stage). ``grid``: actual grid slot per driver in ``ev.drivers`` order and
    ``quali_pct``: qualifying pace (% vs the median) by driver id (None: no post_quali
    stage). ``grid_table``: grid-slot frequencies for the blend (None: no blend).
    ``calibration``: overtaking calibration to reuse (skips the slow calibration; the what-if
    lab passes the daily forecast's). ``grid_penalties``: places by driver id (99 = pit
    lane), applied to the race's starting grid (simulated or actual), never to the
    qualifying result itself. ``stage_penalties``: penalties per stage instead (backtests:
    only those published before each stage's cutoff). ``replays``: sample races recorded lap
    by lap, for every stage."""

    def pen(stage: str) -> dict[str, int] | None:
        if stage_penalties is not None:
            return stage_penalties.get(stage) or None
        return grid_penalties

    rng = np.random.default_rng(seed)
    car_z = rng.standard_normal((sims, len(ev.teams)))
    skill_z = rng.standard_normal((sims, len(ev.drivers)))
    sp = ev.circuit["speed_profile"]
    weather_rng = np.random.default_rng(seed + 1)
    q_wet = weather_rng.random(sims) < float(ev.circuit.get("p_wet_quali") or 0.0)
    r_wet = weather_rng.random(sims) < float(ev.circuit.get("p_wet_race") or 0.0)

    q = simulate_qualifying(
        ev.drivers, ev.teams, speed_profile=sp, sims=sims, car_z=car_z, skill_z=skill_z, wet=q_wet
    )
    ids = ev.drivers["driver_id"].tolist()
    # q.grid stays the qualifying order (pole, top-10 chances); the race starts from the
    # grid after penalties
    start = apply_grid_penalties(q.grid, ids, pen("pre_weekend"))
    calib = calibration or calibrate_pass_k(ev.drivers, ev.teams, ev.tyres, ev.circuit, start)
    common = dict(n_replays=replays, car_z=car_z, skill_z=skill_z, wet=r_wet, **calib.race_kwargs())
    q_surprise = np.where(q_wet[:, None], 0.0, q.team_surprise)
    pre = simulate_race(
        ev.drivers, ev.teams, ev.tyres, ev.circuit, start, quali_surprise=q_surprise, **common
    )
    stages: list[tuple[str, RaceResult, np.ndarray, QualiResult | None]] = [
        ("pre_weekend", pre, start, q)
    ]

    if practice is not None:
        surprise = practice_surprise(ev.drivers, ev.teams, practice)
        dp, tp = apply_practice(ev.drivers, ev.teams, surprise)
        qp = simulate_qualifying(
            dp, tp, speed_profile=sp, sims=sims, car_z=car_z, skill_z=skill_z, wet=q_wet
        )
        start_p = apply_grid_penalties(qp.grid, ids, pen("post_practice"))
        qp_surprise = np.where(q_wet[:, None], 0.0, qp.team_surprise)
        pp = simulate_race(
            dp, tp, ev.tyres, ev.circuit, start_p, seed=9, quali_surprise=qp_surprise, **common
        )
        stages.append(("post_practice", pp, start_p, qp))

    if grid is not None and quali_pct is not None:
        grid = apply_grid_penalties(np.asarray(grid, int), ids, pen("post_quali"))
        obs = observed_team_surprise(ev.drivers, ev.teams, quali_pct, sp)
        if ev.circuit.get("quali_was_wet"):
            obs = np.zeros_like(obs)
        post = simulate_race(
            ev.drivers,
            ev.teams,
            ev.tyres,
            ev.circuit,
            np.tile(np.asarray(grid, int), (sims, 1)),
            seed=7,
            quali_surprise=obs,
            **common,
        )
        stages.append(("post_quali", post, np.asarray(grid, int), None))

    rows = []
    for stage, res, g, qr in stages:
        s = res.summary()
        if grid_table is not None:
            prior = grid_prior(g, grid_table)
            prior["driver_id"] = res.driver_ids
            prior = prior.set_index("driver_id").reindex(s["driver_id"]).reset_index()
            s = blend(s, prior, GRID_BLEND[stage])
        if qr is not None:
            s = s.merge(_quali_summary(qr), on="driver_id", how="left")
        s["stage"] = stage
        # the weather this forecast assumed (stored with every prediction)
        for key in ("p_wet_quali", "p_wet_race", "track_temp_c"):
            s[key] = ev.circuit.get(key)
        rows.append(s)
    return WeekendForecast(
        pred=pd.concat(rows, ignore_index=True),
        races={st: r for st, r, _, _ in stages},
        qualis={st: qr for st, _, _, qr in stages if qr is not None},
        pass_k=calib.k,
        slipstream=calib.slipstream,
        calibration=calib,
    )
