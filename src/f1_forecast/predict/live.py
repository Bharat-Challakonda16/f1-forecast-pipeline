"""Forecast the next race from today's data, plus the championship, and publish the results.

Picks the first event that hasn't happened yet (race day today or later) and runs every
stage the data allows (same model as the backtest, ``sim/weekend.py``):

- always ``pre_weekend``
- ``post_practice`` once practice lap times are in ``gold.driver_practice_pace``
- ``post_quali`` once the qualifying result is in ``silver.qualifying`` (grid = qualifying
  order; grid penalties are not known yet)

Then the championship odds from today's standings and every remaining event.

Outputs:
- ``gold.predictions`` rows (``snapshot_id`` starting with ``live:``)
- small JSON files for the app in ``--out`` (default ``site_data/``): ``next_race.json``,
  ``season.json``, ``accuracy.json``, ``meta.json``

    python -m f1_forecast.predict.live [--today 2026-11-27] [--sims 10000] [--out site_data]
"""

from __future__ import annotations

import argparse
import json
import logging
import math
import time
from datetime import UTC, date, datetime
from pathlib import Path
from typing import Any

import numpy as np
import pandas as pd

from f1_forecast.backtest.race_backtest import (
    CATALOG,
    MODEL_VERSION,
    Ctx,
    frequency_tables,
    history,
    quali_priors,
    store,
)
from f1_forecast.predict.drivers import driver_profiles
from f1_forecast.predict.review import (
    last_completed_race,
    race_result,
    review_facts,
    stage_predictions,
)
from f1_forecast.predict.scenarios import championship_scenarios
from f1_forecast.predict.track_record import track_record
from f1_forecast.sim.blend import QUALI_BLEND, QUALI_COLS, blend_many
from f1_forecast.sim.inputs import load_event_inputs
from f1_forecast.sim.scenario import Bundle, merge_penalties
from f1_forecast.sim.season import simulate_season
from f1_forecast.sim.weekend import apply_grid_penalties, simulate_weekend

log = logging.getLogger(__name__)

STAGE_LABELS = {
    "pre_weekend": "Before the weekend",
    "post_practice": "After practice",
    "post_quali": "After qualifying",
}
TOP_STRATEGIES = 3


# --------------------------------------------------------------------------- data


def next_event(ctx: Ctx, today: date) -> dict[str, Any]:
    ev = ctx.q(f"""
        SELECT e.season, e.round, e.event_name, e.circuit_id, e.race_date, e.race_start_utc,
               e.is_sprint, c.name AS circuit_name, c.country
        FROM {CATALOG}.silver.events e LEFT JOIN {CATALOG}.silver.circuits c USING (circuit_id)
        WHERE e.status <> 'cancelled' AND e.race_date >= DATE'{today}'
        ORDER BY e.race_date LIMIT 1""")
    if ev.empty:
        raise ValueError(f"No upcoming event after {today}")
    r = ev.iloc[0].to_dict()
    r["season"], r["round"] = int(r["season"]), int(r["round"])
    r["race_date"] = str(r["race_date"])[:10]
    r["is_sprint"] = str(r["is_sprint"]).lower() == "true"
    return r


def practice_rows(ctx: Ctx, season: int, rnd: int) -> pd.DataFrame | None:
    fp = ctx.q(f"""
        SELECT round, session_code, driver_id, best_pct, long_pct, long_laps
        FROM {CATALOG}.gold.driver_practice_pace
        WHERE season = {season} AND round = {rnd} AND NOT is_outlier""")
    if fp.empty:
        return None
    for c in ("round", "best_pct", "long_pct", "long_laps"):
        fp[c] = pd.to_numeric(fp[c])
    return fp


def quali_result(ctx: Ctx, season: int, rnd: int) -> pd.DataFrame | None:
    q = ctx.q(f"""
        SELECT driver_id, position, least(q1_ms, q2_ms, q3_ms) AS best_ms
        FROM {CATALOG}.silver.qualifying
        WHERE season = {season} AND round = {rnd} AND session_code = 'Q'""")
    if q.empty:
        # Jolpica is only fetched after the weekend; on race day the official order comes
        # from OpenF1 (driver numbers mapped through this season's latest entries).
        q = ctx.q(f"""
            WITH e AS (
              SELECT driver_id, car_number FROM {CATALOG}.silver.entries
              WHERE season = {season} AND is_race_entry
              QUALIFY row_number() OVER (PARTITION BY car_number ORDER BY round DESC) = 1)
            SELECT e.driver_id, int(r.position) AS position,
                   1000 * array_min(filter(from_json(r.duration, 'array<double>'),
                                           x -> x IS NOT NULL)) AS best_ms
            FROM {CATALOG}.bronze.openf1_session_result r
            JOIN {CATALOG}.silver.sessions s ON s.openf1_session_key = int(r.session_key)
            JOIN e ON e.car_number = int(r.driver_number)
            WHERE s.season = {season} AND s.round = {rnd} AND s.session_code = 'Q'
              AND r.position IS NOT NULL""")
    q["position"] = pd.to_numeric(q["position"])
    q["best_ms"] = pd.to_numeric(q["best_ms"])
    return q if q["best_ms"].notna().sum() >= 10 else None


def latest_review(ctx: Ctx, today: date, dn: pd.DataFrame) -> list[dict]:
    """Facts for the last completed race (empty if its result isn't published yet)."""
    race = last_completed_race(ctx, today)
    if race is None:
        return []
    result = race_result(ctx, race["season"], race["round"])
    if result["position"].notna().sum() < 10:
        return []
    preds = stage_predictions(ctx, race["season"], race["round"], MODEL_VERSION)
    wet = ctx.q(f"""
        SELECT is_wet FROM {CATALOG}.gold.session_rain
        WHERE season = {race["season"]} AND round = {race["round"]} AND session_code = 'R'""")
    was_wet = None if wet.empty or wet.iloc[0, 0] is None else str(wet.iloc[0, 0]) == "true"
    names_map = dict(zip(dn["driver_id"], dn["full_name"], strict=False))
    facts = review_facts(race, result, preds, names_map, was_wet=was_wet)
    return [facts] if facts else []


def season_progress(ctx: Ctx, season: int, today: date) -> dict:
    """Points after every round so far (race + sprint), for the site's season replay:
    ``rounds`` in order, and per driver / team the running total after each one."""
    res = ctx.q(f"""
        SELECT e.round, e.event_name, r.driver_id, r.constructor_id, sum(r.points) AS points
        FROM {CATALOG}.silver.results r
        JOIN {CATALOG}.silver.events e ON e.season = r.season AND e.round = r.round
        WHERE r.season = {season} AND e.race_date < DATE'{today}'
        GROUP BY e.round, e.event_name, r.driver_id, r.constructor_id""")
    if res.empty:
        return {"rounds": [], "drivers": {}, "constructors": {}}
    res = res.astype({"round": int, "points": float})
    rounds = res[["round", "event_name"]].drop_duplicates("round").sort_values("round")

    def running(key: str) -> dict[str, list[float]]:
        per = res.pivot_table(index="round", columns=key, values="points", aggfunc="sum")
        per = per.reindex(rounds["round"]).fillna(0).cumsum()
        return {c: [round(float(v), 1) for v in per[c]] for c in per.columns}

    return {
        "rounds": [
            {"round": int(r.round), "event_name": r.event_name} for r in rounds.itertuples()
        ],
        "drivers": running("driver_id"),
        "constructors": running("constructor_id"),
    }


def names(ctx: Ctx) -> tuple[pd.DataFrame, pd.DataFrame]:
    d = ctx.q(f"SELECT driver_id, code, full_name FROM {CATALOG}.silver.drivers")
    t = ctx.q(f"SELECT constructor_id, name, color_hex FROM {CATALOG}.silver.constructors")
    return d, t


# --------------------------------------------------------------------------- forecast


def weekend_news(ctx: Ctx, season: int, rnd: int) -> dict[str, list[dict]]:
    """What is known before this race (silver, Phase 6): grid penalties from the stewards,
    car upgrades from the FIA upgrade lists, headlines the AI tagged. Empty lists if the
    news tables aren't there."""
    where = f"season = {int(season)} AND round = {int(rnd)}"
    queries = {
        "grid_penalties": f"""
            SELECT driver_id, kind, places, reason, title, url, published_utc
            FROM {CATALOG}.silver.grid_penalties
            WHERE {where} AND target_session = 'R' ORDER BY published_utc""",
        "upgrades": f"""
            SELECT constructor_id, n_parts, part_no, component, area, reason, summary,
                   published_utc, url
            FROM {CATALOG}.silver.car_upgrades WHERE {where}
            ORDER BY constructor_id, part_no""",
        "headlines": f"""
            SELECT kind, driver_id, constructor_id, title, url, site, seen_utc
            FROM {CATALOG}.silver.news_headlines WHERE {where}
            ORDER BY seen_utc DESC LIMIT 40""",
    }
    out: dict[str, list[dict]] = {}
    for k, sql in queries.items():
        try:
            df = ctx.q(sql)
        except Exception as exc:  # news must never stop the forecast
            log.warning("news %s: %s", k, exc)
            df = pd.DataFrame()
        out[k] = [{c: _clean(v) for c, v in r.items()} for r in df.to_dict("records")]
    return out


def rules_lab_data(ctx: Ctx, season: int, circuit_id: str) -> dict | None:
    """Everything the rules lab page needs (Phase 7): the calibrated tracks (2025 cars),
    each team's latest car fingerprint and the presets. None if the tables aren't there."""
    from f1_forecast.sim.rules_lab import BASELINE, PRESETS, tracks_payload

    try:
        models = ctx.q(
            f"SELECT circuit_id, i, s_m, k_eff, drs_share FROM {CATALOG}.gold.track_models"
        )
        calib = ctx.q(f"SELECT * FROM {CATALOG}.gold.track_calibration")
        fp = ctx.q(
            f"""
            SELECT * FROM {CATALOG}.gold.car_fingerprints
            WHERE season = (SELECT max(season) FROM {CATALOG}.gold.car_fingerprints
                            WHERE season <= {int(season)})
            QUALIFY row_number() OVER (PARTITION BY constructor_id ORDER BY as_of_round DESC) = 1"""
        )
    except Exception as exc:  # the lab must never stop the forecast
        log.warning("rules lab data: %s", exc)
        return None
    for df in (models, calib, fp):
        for c in df.columns:
            if c not in ("circuit_id", "constructor_id", "session_id", "computed_at"):
                df[c] = pd.to_numeric(df[c], errors="coerce")
    fp_cols = [
        "low_speed_corner_kph",
        "medium_speed_corner_kph",
        "high_speed_corner_kph",
        "straight_kph",
        "top_kph",
        "drs_gain_kph",
        "brake_kph",
    ]
    return {
        "baseline": BASELINE,
        "next_circuit": circuit_id,
        "tracks": tracks_payload(models, calib),
        "fingerprints": {
            r["constructor_id"]: {c: _clean(r.get(c)) for c in fp_cols}
            for r in fp.to_dict("records")
        },
        "fingerprint_season": int(fp["season"].max()) if len(fp) else None,
        "presets": {name: rc.to_dict() for name, rc in PRESETS.items()},
    }


def known_penalties(news: dict[str, list[dict]]) -> dict[str, int]:
    """Grid places per driver from the stewards' decisions published so far."""
    return merge_penalties(
        *({r["driver_id"]: int(r["places"])} for r in news.get("grid_penalties", []))
    )


def forecast_next(
    ctx: Ctx,
    ev_info: dict,
    today: date,
    sims: int,
    grid_penalties: dict[str, int] | None = None,
):
    season, rnd = ev_info["season"], ev_info["round"]
    ev = load_event_inputs(season, rnd, today)
    hist = history(ctx, season)
    freq = frequency_tables(hist, season)

    practice = practice_rows(ctx, season, rnd)
    q = quali_result(ctx, season, rnd)
    grid = quali_pct = None
    if q is not None:
        qi = q.set_index("driver_id")
        grid = (
            qi["position"]
            .reindex(ev.drivers["driver_id"])
            .fillna(99)
            .rank(method="first")
            .to_numpy()
            .astype(int)
        )
        best = qi["best_ms"].astype(float)
        quali_pct = 100 * np.log(best / best.median())

    # known grid penalties: the after-qualifying grid is the qualifying order, so they move
    # drivers back there too (and in the simulated grids of the earlier stages)
    pen = {d: p for d, p in (grid_penalties or {}).items() if d in set(ev.drivers["driver_id"])}
    wf = simulate_weekend(
        ev,
        sims,
        practice=practice,
        grid=grid,
        quali_pct=quali_pct,
        grid_table=freq["grid"],
        grid_penalties=pen or None,
    )
    pred = wf.pred
    for stage, weights in QUALI_BLEND.items():
        m = pred["stage"] == stage
        if not m.any():
            continue
        priors = quali_priors(hist, freq, season, rnd, pred.loc[m, "driver_id"].tolist())
        pred.loc[m, list(QUALI_COLS)] = blend_many(
            pred.loc[m].reset_index(drop=True), priors, weights, QUALI_COLS
        )[list(QUALI_COLS)].to_numpy()
    # everything the app needs to re-run the latest stage (what-if lab, race replays)
    order = ["pre_weekend", "post_practice", "post_quali"]
    latest = max(set(pred["stage"]), key=order.index)
    bundle = Bundle(
        ev=ev,
        stage=latest,
        practice=practice,
        grid=grid,
        quali_pct=quali_pct,
        grid_table=freq["grid"],
        calibration=wf.calibration,
        grid_penalties=pen,
    )
    return ev, wf, pred, bundle


def best_strategies(race, top: int = 3, min_share: float = 0.03) -> list[dict]:
    """The tyre strategies that work best in the simulated races: for each plan, the places
    a driver gains with it compared with their own average finish (finishers only, so the
    car's pace doesn't count), and the share of simulated wins it took. Plans used in fewer
    than ``min_share`` of the drive-throughs are left out."""
    pos = np.asarray(race.position, float)
    ok = ~np.asarray(race.dnf, bool)
    lab = np.asarray(race.strategy).astype(str)
    if pos.size == 0 or not ok.any():
        return []
    own = np.where(ok, pos, np.nan)
    gain = np.nanmean(own, axis=0, keepdims=True) - own  # + = better than the driver's usual
    won = ok & (pos == 1)
    rows = []
    for s in np.unique(lab[ok]):
        if "wet" in str(s).lower():  # rain races: the plan follows the weather
            continue
        m = ok & (lab == s)
        if m.sum() < min_share * ok.sum():
            continue
        rows.append(
            {
                "strategy": str(s),
                "stops": max(0, str(s).count("-")),
                "places_gained": round(float(np.nanmean(gain[m])), 2),
                "win_share": round(float(won[m].sum() / max(won.sum(), 1)), 3),
                "use_share": round(float(m.sum() / ok.sum()), 3),
            }
        )
    rows.sort(key=lambda r: (-r["places_gained"], -r["win_share"]))
    return rows[:top]


def strategies(race) -> dict[str, list[dict]]:
    s = race.strategy_summary().sort_values("share", ascending=False)
    out: dict[str, list[dict]] = {}
    for d, g in s.groupby("driver_id", sort=False):
        out[d] = [
            {"strategy": r.strategy, "share": round(float(r.share), 3)}
            for r in g.head(TOP_STRATEGIES).itertuples()
        ]
    return out


def weather_summary(ev) -> dict:
    """What the forecast assumed about the weather, for the app."""
    c = ev.circuit
    sessions = [
        {
            "session": {
                "Q": "Qualifying",
                "SQ": "Sprint qualifying",
                "S": "Sprint",
                "R": "Race",
            }.get(r["session_code"], r["session_code"]),
            "p_wet": _clean(r.get("p_wet")),
            "p_climate": _clean(r.get("p_climate")),
            "forecast_mm": _clean(r.get("forecast_mm")),
            "lead_days": _clean(r.get("lead_days")),
            "source": (
                r.get("forecast_source") if isinstance(r.get("forecast_source"), str) else None
            ),
        }
        for r in (ev.meta.get("weather") or [])
    ]
    order = {"Sprint qualifying": 0, "Sprint": 1, "Qualifying": 2, "Race": 3}
    return {
        "p_wet_quali": _clean(c.get("p_wet_quali")),
        "p_wet_race": _clean(c.get("p_wet_race")),
        "track_temp_c": _clean(c.get("track_temp_c")),
        "track_temp_source": c.get("track_temp_source") or "circuit history",
        "sessions": sorted(sessions, key=lambda r: order.get(r["session"], 9)),
    }


# --------------------------------------------------------------------------- output


def _clean(v):
    if isinstance(v, float | np.floating):
        return None if not math.isfinite(float(v)) else round(float(v), 4)
    if isinstance(v, np.integer):
        return int(v)
    if isinstance(v, np.ndarray):
        return [_clean(x) for x in v.tolist()]
    if isinstance(v, list):
        return [_clean(x) for x in v]
    if isinstance(v, dict):
        return {k: _clean(x) for k, x in v.items()}
    return v


def records(df: pd.DataFrame, cols: list[str]) -> list[dict]:
    keep = [c for c in cols if c in df.columns]
    return [_clean(r) for r in df[keep].to_dict("records")]


def with_names(df: pd.DataFrame, dn: pd.DataFrame, tn: pd.DataFrame) -> pd.DataFrame:
    out = df.copy()
    if "driver_id" in out:
        out = out.merge(dn, on="driver_id", how="left")
    if "constructor_id" in out:
        out = out.merge(
            tn.rename(columns={"name": "team_name", "color_hex": "team_color"}),
            on="constructor_id",
            how="left",
        )
    return out


def career_data(
    ctx: Ctx, season: int, grid: list[str], sr_drivers: pd.DataFrame
) -> dict[str, dict]:
    """Honours, career totals, records and the season-by-season table for every current
    driver (Driver profiles page). Empty if the career tables aren't built yet."""
    from f1_forecast.predict.careers import career_payload

    try:
        seasons = ctx.q(f"""
            SELECT driver_id, season, starts, wins, podiums, poles, sprint_wins, teams, last_team,
                   final_position, final_points
            FROM {CATALOG}.gold.driver_career_seasons""")
        ids = ", ".join(f"'{d}'" for d in grid)
        bio = ctx.q(f"SELECT * FROM {CATALOG}.gold.driver_bio WHERE driver_id IN ({ids})")
    except Exception as exc:  # the profiles must never stop the forecast
        log.warning("career data: %s", exc)
        return {}
    cur = sr_drivers.assign(current_points=pd.to_numeric(sr_drivers["current_points"]))
    cur = cur.sort_values("current_points", ascending=False).reset_index(drop=True)
    standings_now = {
        r.driver_id: (i + 1, float(r.current_points)) for i, r in enumerate(cur.itertuples())
    }
    decided = cur.loc[pd.to_numeric(cur["p_title"]) >= 0.9999, "driver_id"]
    return career_payload(
        seasons, bio, grid, season, standings_now, decided.iloc[0] if len(decided) else None
    )


def tracks_data(ctx: Ctx) -> dict:
    """Circuit outlines (from the lap simulator's track models) and circuit locations."""
    from f1_forecast.predict.careers import tracks_payload

    try:
        models = ctx.q(f"""
            SELECT circuit_id, season, i, s_m, x_m, y_m FROM {CATALOG}.gold.track_models
            QUALIFY season = max(season) OVER (PARTITION BY circuit_id)""")
        circuits = ctx.q(
            f"SELECT circuit_id, latitude, longitude, name, country FROM {CATALOG}.silver.circuits"
        )
    except Exception as exc:
        log.warning("tracks data: %s", exc)
        return {}
    # pit lanes: positions around race pit stops, same circuit and season as the outline;
    # one circuit per query (all at once is too big for one response)
    parts = []
    latest = models.assign(season=pd.to_numeric(models["season"])).groupby("circuit_id")["season"]
    for cid, season in latest.max().items():
        try:
            parts.append(ctx.q(f"""
                SELECT circuit_id, season, car_number, lap, round(dt, 2) AS dt,
                       int(x) AS x, int(y) AS y
                FROM {CATALOG}.gold.race_pit_positions
                WHERE circuit_id = '{cid}' AND season = {int(season)}"""))
        except Exception as exc:  # no pit lane for this circuit is fine
            log.warning("pit lane %s: %s", cid, exc)
    pits = pd.concat(parts, ignore_index=True) if parts else None
    if pits is not None and not pits.empty:
        for c in ("season", "car_number", "lap", "dt", "x", "y"):
            pits[c] = pd.to_numeric(pits[c])
    return tracks_payload(models, circuits, pits=pits)


ENSEMBLE_VERSION = "sim_v12"


def ensemble_forecast(
    ev, info: dict, bundle, pred: pd.DataFrame, facts_out: dict | None = None
) -> pd.DataFrame:
    """The simulator's chances blended with the gradient-boosting and Elo models
    (``ensemble/live.py``); this weekend's grid and qualifying gaps come from the bundle.
    ``facts_out`` is filled with each stage's plain facts (for the AI forecaster)."""
    from f1_forecast.ensemble import live as ens
    from f1_forecast.ensemble.evaluate import load as load_tables

    ids = ev.drivers["driver_id"].tolist()
    grid = (
        dict(zip(ids, np.asarray(bundle.grid, float), strict=True))
        if bundle.grid is not None
        else None
    )
    gap = None
    if bundle.quali_pct is not None:  # % from the median -> % from the fastest
        qp = pd.Series(bundle.quali_pct).astype(float)
        gap = (qp - qp.min()).dropna().to_dict()
    log.info("ensemble: blending the simulator with gradient boosting and Elo")
    return ens.apply(
        pred,
        load_tables(None),
        info,
        ev.drivers[["driver_id", "constructor_id"]],
        grid,
        gap,
        facts_out=facts_out,
    )


def ai_shadow(ctx: Ctx, info: dict, ev, facts: dict, names_map: dict) -> pd.DataFrame:
    """The AI forecaster's chances (``ai/forecaster.py``) for stages whose facts are new;
    empty without ``ANTHROPIC_API_KEY``."""
    import os

    if not facts or not os.environ.get("ANTHROPIC_API_KEY"):
        return pd.DataFrame()
    import anthropic

    from f1_forecast.ai import forecaster

    key = f"{info['season']}_{info['round']:02d}"
    try:
        known = set(
            ctx.q(f"""
                SELECT DISTINCT facts_hash FROM {CATALOG}.gold.predictions
                WHERE snapshot_id LIKE 'shadow:%:{key}:%:{forecaster.AI_VERSION}'""")[
                "facts_hash"
            ].dropna()
        )
    except Exception:  # first run: the column doesn't exist yet
        known = set()
    client = anthropic.Anthropic(max_retries=3, timeout=600.0)
    return forecaster.forecast(
        client, info, facts, ev.drivers[["driver_id", "constructor_id"]], names_map, known
    )


def accuracy(ctx: Ctx) -> list[dict]:
    """Backtest scores: the ensemble's (sim_v12, ``ensemble/backtest.py``) for the race
    stages it covers, the simulator's (sim_v11) for the rest (qualifying)."""
    a = ctx.q(f"""
        SELECT model_version, season, stage, method, metric, value, n_events
        FROM {CATALOG}.gold.backtest_results
        WHERE model_version IN ('{MODEL_VERSION}', '{ENSEMBLE_VERSION}')""")
    a["value"] = pd.to_numeric(a["value"])
    a["season"] = pd.to_numeric(a["season"])
    a["n_events"] = pd.to_numeric(a["n_events"])
    new = a[a["model_version"] == ENSEMBLE_VERSION]
    covered = set(zip(new["season"], new["stage"], strict=True))
    old = a[(a["model_version"] == MODEL_VERSION)]
    old = old[[(s, g) not in covered for s, g in zip(old["season"], old["stage"], strict=True)]]
    a = pd.concat([new, old], ignore_index=True)
    return records(a, ["season", "stage", "method", "metric", "value", "n_events"])


DRIVER_COLS = [
    "driver_id",
    "code",
    "full_name",
    "constructor_id",
    "team_name",
    "team_color",
    "p_pole",
    "p_top3_grid",
    "expected_grid",
    "p_win",
    "p_podium",
    "p_points",
    "p_dnf",
    "expected_position",
    "expected_points",
    "grid",
]


def run(today: date, sims: int, out: Path, *, season_sims: int | None = None) -> dict:
    from databricks.sdk import WorkspaceClient

    t0 = time.monotonic()
    w = WorkspaceClient()
    ctx = Ctx(w, next(iter(w.warehouses.list())).id)
    created = datetime.now(UTC).replace(tzinfo=None)
    info = next_event(ctx, today)
    log.info("next event: %s %d/%d", info["event_name"], info["season"], info["round"])
    dn, tn = names(ctx)

    news = weekend_news(ctx, info["season"], info["round"])
    ev, wf, pred, bundle = forecast_next(ctx, info, today, sims, known_penalties(news))
    sim_pred, version = pred.copy(), MODEL_VERSION
    facts: dict = {}
    try:  # the ensemble (sim_v12); on any problem the simulator's chances are published
        pred, version = ensemble_forecast(ev, info, bundle, pred, facts), ENSEMBLE_VERSION
    except Exception as exc:
        log.warning("ensemble failed, publishing the simulator's chances: %s", exc)
    stages = [s for s in STAGE_LABELS if s in set(pred["stage"])]
    latest = stages[-1]
    named = with_names(pred, dn, tn)
    if bundle.grid is not None:  # the starting grid (qualifying order + known penalties)
        ids = ev.drivers["driver_id"].tolist()
        start = apply_grid_penalties(np.asarray(bundle.grid, int), ids, bundle.grid_penalties)
        slot = dict(zip(ids, start, strict=True))
        is_pq = named["stage"] == "post_quali"
        named.loc[is_pq, "grid"] = named.loc[is_pq, "driver_id"].map(slot)

    next_race = {
        "event": {k: _clean(v) for k, v in info.items()},
        "speed_profile": ev.circuit.get("speed_profile"),
        "laps": _clean(ev.circuit.get("laps")),
        "stages": [{"stage": s, "label": STAGE_LABELS[s]} for s in stages],
        "latest_stage": latest,
        "forecasts": {
            s: records(
                named[named["stage"] == s].sort_values("p_win", ascending=False), DRIVER_COLS
            )
            for s in stages
        },
        "strategies": strategies(wf.races[latest]),
        "best_strategies": best_strategies(wf.races[latest]),
        "weather": weather_summary(ev),
        "news": news,
    }

    log.info("season simulation")
    sr = simulate_season(info["season"], today, sims=season_sims or sims)
    season = {
        "season": info["season"],
        "drivers": records(
            with_names(sr.drivers, dn, tn.iloc[0:0]),
            [
                "driver_id",
                "code",
                "full_name",
                "current_points",
                "expected_points",
                "points_p05",
                "points_p95",
                "p_title",
                "p_top3",
                "expected_rank",
                "rank_distribution",
            ],
        ),
        "constructors": records(
            with_names(sr.constructors, dn.iloc[0:0], tn),
            [
                "constructor_id",
                "team_name",
                "team_color",
                "current_points",
                "expected_points",
                "points_p05",
                "points_p95",
                "p_title",
                "p_top3",
                "expected_rank",
                "rank_distribution",
            ],
        ),
        "remaining_events": [
            {"round": e["round"], "event_name": e["event_name"]} for e in sr.events
        ],
    }
    team_of = ev.drivers.set_index("driver_id")["constructor_id"]
    for d in season["drivers"]:
        d["constructor_id"] = team_of.get(d["driver_id"])
    # title scenarios: counted from the simulated seasons (the AI only words them)
    nxt = sr.event_positions[0] if sr.event_positions else None
    season["scenarios"] = {
        "drivers": _clean(
            championship_scenarios(
                sr.driver_ids,
                sr.current_drivers,
                sr.event_points_drivers,
                sr.events,
                "drivers",
                next_positions=nxt,
            )
        ),
        "constructors": _clean(
            championship_scenarios(
                sr.team_ids, sr.current_teams, sr.event_points_teams, sr.events, "constructors"
            )
        ),
    }
    try:  # the season replay on the site; the rest of the page works without it
        season["progress"] = season_progress(ctx, info["season"], today)
    except Exception as exc:
        log.warning("season progress failed: %s", exc)
    season["names"] = {
        **dict(zip(dn["driver_id"], dn["full_name"], strict=False)),
        **dict(zip(tn["constructor_id"], tn["name"], strict=False)),
    }

    drivers_page = driver_profiles(ev.drivers, dn, tn)
    careers = career_data(ctx, info["season"], [d["driver_id"] for d in drivers_page], sr.drivers)
    numbers = {d["driver_id"]: d.get("car_number") for d in bundle.to_dict().get("drivers", [])}
    for d in drivers_page:
        d.update(careers.get(d["driver_id"], {}))
        d["car_number"] = numbers.get(d["driver_id"])
    bundle.names = season["names"]
    pub = pred[pred["stage"] == bundle.stage].set_index("driver_id")
    bundle.published = {
        d: {c: float(r[c]) for c in ("p_win", "p_podium", "p_points") if pd.notna(r[c])}
        for d, r in pub.iterrows()
    }
    reviews = latest_review(ctx, today, dn)
    record = track_record(ctx, today, MODEL_VERSION, season["names"], backtest_version=version)

    meta = {
        "generated_at": created.isoformat(timespec="seconds") + "Z",
        "today": str(today),
        "model_version": version,
        "sims": sims,
        "data_cutoff": str(today),
        "event": f"{info['season']} round {info['round']}: {info['event_name']}",
        "latest_stage": latest,
    }
    out.mkdir(parents=True, exist_ok=True)
    for name, obj in (
        ("next_race", next_race),
        ("season", season),
        ("accuracy", accuracy(ctx)),
        ("drivers", [_clean(d) for d in drivers_page]),
        ("sim_inputs", bundle.to_dict()),
        ("reviews", [_clean(r) for r in reviews]),
        ("track_record", _clean(record)),
        ("rules_lab", rules_lab_data(ctx, info["season"], info["circuit_id"]) or {}),
        ("tracks", tracks_data(ctx)),
        ("meta", meta),
    ):
        # the track arrays are big: written compact
        text = (
            json.dumps(obj, separators=(",", ":"))
            if name in ("rules_lab", "tracks")
            else json.dumps(obj, indent=1)
        )
        (out / f"{name}.json").write_text(text, encoding="utf-8")

    # versioned record of what we predicted, when: the published chances ("live:") and,
    # when the ensemble published, the simulator's own as a shadow for comparison
    def record(frame: pd.DataFrame, prefix: str, model: str) -> pd.DataFrame:
        p = frame.copy()
        p["season"], p["round"], p["data_cutoff"] = info["season"], info["round"], today
        p["circuit_id"] = info["circuit_id"]
        p["pass_k"], p["slipstream"] = wf.pass_k, wf.slipstream
        p["snapshot_id"] = (
            f"{prefix}:" + p["stage"] + f":{info['season']}_{info['round']:02d}:{today}:{model}"
        )
        p["model_version"], p["created_at"] = model, created
        keep = [
            "snapshot_id",
            "model_version",
            "stage",
            "season",
            "round",
            "circuit_id",
            "data_cutoff",
            "created_at",
            "driver_id",
            "constructor_id",
            *[c for c in DRIVER_COLS if c.startswith(("p_", "expected_"))],
            "p_front_row",
            "p_top10",
            "pass_k",
            "slipstream",
            "p_wet_quali",
            "p_wet_race",
            "track_temp_c",
            "facts_hash",
        ]
        return p[[c for c in dict.fromkeys(keep) if c in p.columns]]

    rows = [record(pred, "live", version)]
    if version != MODEL_VERSION:
        rows.append(record(sim_pred, "shadow", MODEL_VERSION))
    try:  # the AI's own opinion, scored later; never stops the forecast
        ai = ai_shadow(ctx, info, ev, facts, season["names"])
        if not ai.empty:
            from f1_forecast.ai.forecaster import AI_VERSION

            rows.append(record(ai, "shadow", AI_VERSION))
            meta["ai_shadow_stages"] = sorted(set(ai["stage"]))
    except Exception as exc:
        log.warning("AI forecaster failed: %s", exc)
    store(
        ctx,
        pd.concat(rows, ignore_index=True),
        "predictions",
        ["snapshot_id", "driver_id"],
        f"live_{today}",
    )
    meta["seconds"] = round(time.monotonic() - t0)
    return meta


def main(argv: list[str] | None = None) -> None:
    p = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    p.add_argument("--today", type=date.fromisoformat, default=datetime.now(UTC).date())
    p.add_argument("--sims", type=int, default=10_000)
    p.add_argument("--season-sims", type=int, default=None)
    p.add_argument("--out", type=Path, default=Path("site_data"))
    args = p.parse_args(argv)
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
    meta = run(args.today, args.sims, args.out, season_sims=args.season_sims)
    print(json.dumps(meta, indent=1))


if __name__ == "__main__":
    main()
