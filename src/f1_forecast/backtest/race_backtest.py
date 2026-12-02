"""Season backtest: predict every completed race with only the data known before it.

For each round (cutoff = race date - 3 days, i.e. before the weekend starts):

1. Make sure all driver traits are fitted with exactly that ``data_cutoff`` (fit if not).
2. Load event inputs as of the cutoff (circuit parameters from earlier races only).
3. Predict qualifying, the race from the simulated grid ("pre_weekend"), and the race
   from the actual grid ("post_quali"). Store all predictions in ``gold.predictions``.
4. Score them, and three simple baselines, against what happened.

Baselines turn a ranking into probabilities with frequencies from the four seasons before
(e.g. "the championship leader wins x% of races"), so they're scored with the same metrics:

- ``championship``: order of the drivers' standings before the race
- ``previous_race``: order of the previous race's result
- ``grid``: the actual starting grid (only for the post-qualifying comparison)

    python -m f1_forecast.backtest.race_backtest --season 2026 [--rounds 5 6] [--sims 10000]
"""

from __future__ import annotations

import argparse
import io
import json
import logging
import time
import uuid
from dataclasses import dataclass
from datetime import UTC, date, datetime, timedelta

import numpy as np
import pandas as pd

from f1_forecast.backtest.metrics import calibration_table, event_scores, rank_baseline_probs
from f1_forecast.features.run_field import MODEL_VERSION as FIELD_VERSION
from f1_forecast.features.run_field import run as fit_field
from f1_forecast.features.run_traits import CATALOG, OUTPUT_VOLUME, TRAITS, execute, query_df
from f1_forecast.features.run_traits import run as fit_trait
from f1_forecast.sim.blend import QUALI_BLEND, QUALI_COLS, blend_many
from f1_forecast.sim.inputs import load_event_inputs
from f1_forecast.sim.weekend import simulate_weekend

log = logging.getLogger(__name__)
# sim_v2: shared estimate draws for qualifying and race, qualifying surprise carried into
# race pace, race-wide strategy consensus and undercut cover.
# sim_v3: + joint field model (car per round incl. upgrades, driver x track bonuses).
# sim_v4: + lap-1 spread growing down the grid, retirement rates scaled to the field level.
# sim_v5: + race-pace spread x0.7, blended with grid-slot frequencies (both tuned on 2025).
# sim_v6: + young drivers' faster year-to-year change (field_rw_v2), pole blend.
# sim_v7: + after-practice stage (practice pace shifts car / driver pace, tuned on 2025).
# sim_v8: + weather: wet chance of qualifying / race (climate + forecast as known on the
#         cutoff), wet sessions simulated, track temperature from the forecast.
# sim_v9: + grid penalties from the stewards' decisions (AI-read FIA documents), each stage
#         using only those published before its cutoff (first session / qualifying).
#         Races without a known penalty are identical to sim_v8.
# sim_v10: + winter carry-over: a new season's first car keeps the measured share of last
#         season's gap to the field (more after a regulation change, with more
#         uncertainty); renamed teams continue their predecessor. Only first races change.
# sim_v11: + pre-season testing after a big rule change and for new teams (season openers
#          only; precision-weighted with the carry-over). Other races identical to sim_v10.
MODEL_VERSION = "sim_v11"


@dataclass
class Ctx:
    w: object
    wh: str

    def q(self, sql: str) -> pd.DataFrame:
        return query_df(self.w, self.wh, sql)

    def x(self, sql: str) -> None:
        execute(self.w, self.wh, sql)


# --------------------------------------------------------------------------- data


def ensure_traits(ctx: Ctx, as_of: date, draws: int) -> list[str]:
    have = ctx.q(
        f"SELECT DISTINCT trait FROM {CATALOG}.gold.driver_traits WHERE data_cutoff = DATE'{as_of}'"
    )["trait"].tolist()
    fitted = []
    for name in TRAITS:  # dict order: wet_skill last (uses the dry traits)
        if name not in have:
            fit_trait(name, as_of, draws=draws, tune=draws, chains=4)
            fitted.append(name)
    return fitted


def ensure_field(ctx: Ctx, as_of: date) -> list[str]:
    """Fit the joint field model at exactly this cutoff if it isn't stored yet."""
    exists = ctx.q(f"SHOW TABLES IN {CATALOG}.gold LIKE 'field_effects'")
    have = []
    if not exists.empty:
        have = ctx.q(f"""
            SELECT DISTINCT kind FROM {CATALOG}.gold.field_effects
            WHERE model_version = '{FIELD_VERSION}' AND data_cutoff = DATE'{as_of}'""")[
            "kind"
        ].tolist()
    missing = [k for k in ("quali", "race") if k not in have]
    if missing:
        fit_field(as_of, missing)
    return [f"field_{k}" for k in missing]


def history(ctx: Ctx, season: int) -> pd.DataFrame:
    """Race and sprint results for the season and the four before (for baselines)."""
    df = ctx.q(f"""
        SELECT r.season, r.round, r.session_code, r.driver_id, r.grid, r.position, r.points,
               q.position AS quali_position, least(q.q1_ms, q.q2_ms, q.q3_ms) AS quali_best_ms
        FROM {CATALOG}.silver.results r
        LEFT JOIN {CATALOG}.silver.qualifying q
          ON q.season = r.season AND q.round = r.round AND q.session_code = 'Q'
         AND q.driver_id = r.driver_id AND r.session_code = 'R'
        WHERE r.season BETWEEN {season - 4} AND {season}""")
    for c in ("season", "round", "grid", "position", "points", "quali_position", "quali_best_ms"):
        df[c] = pd.to_numeric(df[c])
    return df


def baseline_ranks(hist: pd.DataFrame, season: int, rnd: int, drivers: list[str]) -> dict:
    """Per baseline, a rank (1 = favourite) for each driver in ``drivers``."""
    races = hist[hist["session_code"] == "R"]
    before = hist[(hist["season"] < season) | ((hist["season"] == season) & (hist["round"] < rnd))]
    if rnd == 1:  # standings carry over from the end of last season
        standings = before[before["season"] == season - 1].groupby("driver_id")["points"].sum()
    else:
        standings = before[before["season"] == season].groupby("driver_id")["points"].sum()
    key = races["season"] * 100 + races["round"]
    this_key = season * 100 + rnd
    prev_races = races[key < this_key]
    last = (
        prev_races[key[key < this_key] == key[key < this_key].max()]
        if len(prev_races)
        else prev_races
    )
    this = races[key == this_key].set_index("driver_id")

    def rank_by(score: pd.Series, ascending: bool) -> np.ndarray:
        s = score.reindex(drivers).astype(float)
        if s.isna().all():
            s = pd.Series(0.0, index=drivers)  # nothing known: everyone equal
        s = s.fillna(s.max() + 1 if ascending else s.min() - 1)
        # ties (e.g. equal points) broken by driver id, so every stage ranks alike
        order = pd.DataFrame({"s": s.to_numpy(), "d": drivers}).sort_values(
            ["s", "d"], ascending=[ascending, True]
        )
        ranks = np.empty(len(drivers), dtype=int)
        ranks[order.index.to_numpy()] = np.arange(1, len(drivers) + 1)
        return ranks

    out = {
        "championship": rank_by(standings, ascending=False),
        "previous_race": rank_by(last.set_index("driver_id")["position"], ascending=True),
    }
    grid = this["grid"].where(this["grid"] > 0, 99) if len(this) else pd.Series(dtype=float)
    out["grid"] = rank_by(grid, ascending=True)
    prev_q = prev_races[prev_races["quali_position"].notna()]
    if len(prev_q):
        qkey = prev_q["season"] * 100 + prev_q["round"]
        lq = prev_q[qkey == qkey.max()]
        out["previous_quali"] = rank_by(lq.set_index("driver_id")["quali_position"], ascending=True)
    return out


def frequency_tables(hist: pd.DataFrame, season: int) -> dict[str, pd.DataFrame]:
    """P(win / podium / points | baseline rank) from the four seasons before ``season``.
    ``previous_quali`` and ``championship_quali`` are about qualifying (pole / top 3 /
    top 10), the others about the race."""
    tables: dict[str, list] = {
        "championship": [],
        "previous_race": [],
        "grid": [],
        "previous_quali": [],
        "championship_quali": [],
    }
    races = hist[
        (hist["session_code"] == "R") & (hist["season"] < season) & (hist["season"] >= season - 4)
    ]
    for (s, r), g in races.groupby(["season", "round"]):
        drivers = g["driver_id"].tolist()
        ranks = baseline_ranks(hist, int(s), int(r), drivers)
        pos = g["position"].to_numpy()
        qpos = g["quali_position"].to_numpy()
        ranks["championship_quali"] = ranks["championship"]
        for name, rk in ranks.items():
            if name.endswith("_quali"):
                tables[name] += [
                    (k, float(q == 1), float(q <= 3), float(q <= 10))
                    for k, q in zip(rk, qpos, strict=True)
                    if q == q
                ]
            else:
                tables[name] += [
                    (k, float(p == 1), float(p <= 3), float(p <= 10))
                    for k, p in zip(rk, pos, strict=True)
                ]
    out = {}
    for name, rows in tables.items():
        df = pd.DataFrame(rows, columns=["rank", "p_win", "p_podium", "p_points"])
        out[name] = df.groupby("rank").mean().reset_index()
    return out


def quali_priors(
    hist: pd.DataFrame, freq: dict, season: int, rnd: int, drivers: list[str]
) -> dict[str, pd.DataFrame]:
    """Qualifying baselines as probabilities (p_pole, p_top3_grid, p_top10, expected_grid)
    for ``drivers`` in that order: last qualifying order, championship order."""
    ranks = baseline_ranks(hist, season, rnd, drivers)
    out = {}
    for name, table in (
        ("championship", "championship_quali"),
        ("previous_quali", "previous_quali"),
    ):
        if name in ranks:
            out[name] = rank_baseline_probs(ranks[name], freq[table]).rename(
                columns={
                    "p_win": "p_pole",
                    "p_podium": "p_top3_grid",
                    "p_points": "p_top10",
                    "expected_position": "expected_grid",
                }
            )
    return out


# --------------------------------------------------------------------------- predict


def stage_penalties(ctx: Ctx, season: int) -> dict[int, dict[str, dict[str, int]]]:
    """Round -> stage -> grid places per driver, from ``silver.grid_penalties``: the
    before-the-weekend stage gets the penalties published before the first session, the
    after-practice stage those published before qualifying. (After qualifying the actual
    starting grid already includes every penalty.)"""
    df = ctx.q(f"""
        WITH s AS (
          SELECT season, round, min(start_utc) AS first_start,
                 min(CASE WHEN session_code = 'Q' THEN start_utc END) AS quali_start
          FROM {CATALOG}.silver.sessions WHERE season = {season} GROUP BY 1, 2)
        SELECT g.round, g.driver_id, g.places,
               g.published_utc < s.first_start AS before_first,
               g.published_utc < s.quali_start AS before_quali
        FROM {CATALOG}.silver.grid_penalties g JOIN s USING (season, round)
        WHERE g.season = {season} AND g.target_session = 'R'""")
    out: dict[int, dict[str, dict[str, int]]] = {}
    for r in df.itertuples():
        stages = out.setdefault(int(r.round), {"pre_weekend": {}, "post_practice": {}})
        for stage, known in (
            ("pre_weekend", str(r.before_first) == "true"),
            ("post_practice", str(r.before_quali) == "true"),
        ):
            if known:
                d = stages[stage]
                d[r.driver_id] = min(99, d.get(r.driver_id, 0) + int(r.places))
    return out


def predict_round(
    ctx: Ctx,
    season: int,
    rnd: int,
    as_of: date,
    sims: int,
    actual: pd.DataFrame,
    use_field: bool = True,
    grid_table: pd.DataFrame | None = None,
    practice: pd.DataFrame | None = None,
    use_weather: bool = True,
    penalties: dict[str, dict[str, int]] | None = None,
):
    """``grid_table``: frequencies by grid slot from earlier seasons; if given, the race
    probabilities are blended with them (``sim/blend.py``). ``practice``: this weekend's
    rows of ``gold.driver_practice_pace`` for the after-practice stage."""
    ev = load_event_inputs(season, rnd, as_of, use_field=use_field, use_weather=use_weather)
    # Score only drivers who actually raced (the entry list is known before a weekend).
    ev.drivers = ev.drivers[ev.drivers["driver_id"].isin(actual["driver_id"])].reset_index(
        drop=True
    )
    ev.teams = ev.teams[ev.teams["constructor_id"].isin(ev.drivers["constructor_id"])].reset_index(
        drop=True
    )
    best = actual.set_index("driver_id")["quali_best_ms"].astype(float)
    grid_actual = (
        actual.set_index("driver_id")["grid"]
        .reindex(ev.drivers["driver_id"])
        .fillna(99)
        .replace(0, 99)
        .rank(method="first")
        .to_numpy()
        .astype(int)
    )
    wf = simulate_weekend(
        ev,
        sims,
        practice=practice if practice is not None else pd.DataFrame(),
        grid=grid_actual,
        quali_pct=100 * np.log(best / best.median()),
        grid_table=grid_table,
        stage_penalties=penalties,
    )
    pred = wf.pred
    pred["season"], pred["round"], pred["data_cutoff"] = season, rnd, as_of
    pred["circuit_id"] = ev.circuit["circuit_id"]
    pred["pass_k"], pred["slipstream"] = wf.pass_k, wf.slipstream
    return pred, ev


def store(ctx: Ctx, df: pd.DataFrame, table: str, keys: list[str], name: str) -> None:
    ctx.x(f"CREATE VOLUME IF NOT EXISTS {CATALOG}.gold.model_outputs")
    path = f"{OUTPUT_VOLUME}/backtest/{table}/{name}.parquet"
    buf = io.BytesIO()
    df.to_parquet(buf, index=False)
    ctx.w.files.upload(path, io.BytesIO(buf.getvalue()), overwrite=True)
    src = f"read_files('{path}', format => 'parquet')"
    exists = ctx.q(f"SHOW TABLES IN {CATALOG}.gold LIKE '{table}'")
    if exists.empty:
        ctx.x(f"CREATE TABLE {CATALOG}.gold.{table} AS SELECT * FROM {src}")
        return
    on = " AND ".join(f"t.{k} <=> s.{k}" for k in keys)
    # Columns the table has but this frame lacks (e.g. written by a newer model version)
    # are filled with NULL; columns only the frame has are added to the table. Either way
    # an older and a newer writer can share the table.
    desc = ctx.q(f"DESCRIBE TABLE {CATALOG}.gold.{table}")
    target = {}
    for r in desc.itertuples():
        if not r.col_name or r.col_name.startswith("#"):
            break
        target[r.col_name] = r.data_type
    fill = "".join(
        f", CAST(NULL AS {t}) AS `{c}`"
        for c, t in target.items()
        if c not in df.columns and not c.startswith("_")
    )
    ctx.x(
        f"MERGE WITH SCHEMA EVOLUTION INTO {CATALOG}.gold.{table} t "
        f"USING (SELECT *{fill} FROM {src}) s ON {on} "
        "WHEN MATCHED THEN UPDATE SET * WHEN NOT MATCHED THEN INSERT *"
    )


# --------------------------------------------------------------------------- run


def run(
    season: int,
    rounds: list[int] | None,
    sims: int,
    fit_draws: int,
    *,
    use_field: bool = True,
    use_weather: bool = True,
    use_penalties: bool = True,
    penalty_rounds_only: bool = False,
    model_version: str = MODEL_VERSION,
) -> dict:
    from databricks.sdk import WorkspaceClient

    w = WorkspaceClient()
    ctx = Ctx(w, next(iter(w.warehouses.list())).id)
    events = ctx.q(f"""
        SELECT round, race_date FROM {CATALOG}.silver.events
        WHERE season = {season} AND status = 'completed' ORDER BY round""").astype({"round": int})
    if rounds:
        events = events[events["round"].isin(rounds)]
    if penalty_rounds_only:
        known = {r for r, st in stage_penalties(ctx, season).items() if any(st.values())}
        events = events[events["round"].isin(known)]
    hist = history(ctx, season)
    freq = frequency_tables(hist, season)
    practice = ctx.q(f"""
        SELECT round, session_code, driver_id, best_pct, long_pct, long_laps
        FROM {CATALOG}.gold.driver_practice_pace WHERE season = {season} AND NOT is_outlier""")
    for c in ("round", "best_pct", "long_pct", "long_laps"):
        practice[c] = pd.to_numeric(practice[c])
    pens = stage_penalties(ctx, season) if use_penalties else {}
    created = datetime.now(UTC).replace(tzinfo=None)
    run_id = uuid.uuid4().hex[:8]

    all_scores, all_preds = [], []
    for row in events.itertuples():
        t0 = time.monotonic()
        rnd = int(row.round)
        as_of = date.fromisoformat(str(row.race_date)[:10]) - timedelta(days=3)
        fitted = ensure_traits(ctx, as_of, fit_draws)
        if use_field:
            fitted += ensure_field(ctx, as_of)
        races = hist[
            (hist["season"] == season) & (hist["round"] == rnd) & (hist["session_code"] == "R")
        ]
        actual = races[["driver_id", "grid", "position", "quali_position", "quali_best_ms"]].copy()
        pred, ev = predict_round(
            ctx,
            season,
            rnd,
            as_of,
            sims,
            actual,
            use_field,
            grid_table=freq["grid"],
            practice=practice[practice["round"] == rnd],
            use_weather=use_weather,
            penalties=pens.get(rnd) if use_penalties else None,
        )
        for stage, weights in QUALI_BLEND.items():
            m = pred["stage"] == stage
            priors = quali_priors(hist, freq, season, rnd, pred.loc[m, "driver_id"].tolist())
            pred.loc[m, list(QUALI_COLS)] = blend_many(
                pred.loc[m].reset_index(drop=True), priors, weights, QUALI_COLS
            )[list(QUALI_COLS)].to_numpy()
        pred["snapshot_id"] = pred["stage"] + f":{season}_{rnd:02d}:{as_of}:{model_version}"
        pred["model_version"], pred["created_at"] = model_version, created
        all_preds.append(pred)

        a = actual.set_index("driver_id")
        for stage in ("pre_weekend", "post_practice", "post_quali"):
            p = pred[pred["stage"] == stage].copy()
            p["actual_rank"] = a["position"].reindex(p["driver_id"]).to_numpy()
            all_scores.append(
                {"round": rnd, "stage": stage, "method": "model", "kind": "race", **event_scores(p)}
            )
            drivers = p["driver_id"].tolist()
            ranks = baseline_ranks(hist, season, rnd, drivers)
            for name in ("championship", "previous_race") + (
                ("grid",) if stage == "post_quali" else ()
            ):
                b = rank_baseline_probs(ranks[name], freq[name])
                b["actual_rank"] = p["actual_rank"].to_numpy()
                all_scores.append(
                    {
                        "round": rnd,
                        "stage": stage,
                        "method": name,
                        "kind": "race",
                        **event_scores(b),
                    }
                )
        # qualifying: before the weekend and after practice
        for stage, label in (
            ("pre_weekend", "qualifying"),
            ("post_practice", "qualifying_post_practice"),
        ):
            p = pred[pred["stage"] == stage].copy()
            p["actual_rank"] = a["quali_position"].reindex(p["driver_id"]).to_numpy()
            if p["actual_rank"].notna().sum() < 10:
                continue
            p["actual_rank"] = p["actual_rank"].fillna(99).rank(method="first")
            all_scores.append(
                {
                    "round": rnd,
                    "stage": label,
                    "method": "model",
                    "kind": "quali",
                    **event_scores(p, kind="quali"),
                }
            )
            priors = quali_priors(hist, freq, season, rnd, p["driver_id"].tolist())
            for name, b in priors.items():
                b = b.assign(actual_rank=p["actual_rank"].to_numpy())
                all_scores.append(
                    {
                        "round": rnd,
                        "stage": label,
                        "method": name,
                        "kind": "quali",
                        **event_scores(b, kind="quali"),
                    }
                )
        log.info(
            "round %d (%s) done in %.0fs; fitted %s",
            rnd,
            ev.circuit["circuit_id"],
            time.monotonic() - t0,
            fitted or "nothing",
        )

    preds = pd.concat(all_preds, ignore_index=True)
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
        "p_pole",
        "p_front_row",
        "p_top3_grid",
        "p_top10",
        "expected_grid",
        "p_win",
        "p_podium",
        "p_points",
        "p_dnf",
        "expected_position",
        "expected_points",
        "pass_k",
        "slipstream",
        "p_wet_quali",
        "p_wet_race",
        "track_temp_c",
    ]
    preds = preds[[c for c in keep if c in preds.columns]]
    store(ctx, preds, "predictions", ["snapshot_id", "driver_id"], f"predictions_{season}_{run_id}")

    scores = pd.DataFrame(all_scores)
    long = scores.melt(
        id_vars=["round", "stage", "method", "kind"], var_name="metric", value_name="value"
    ).dropna()
    long["season"], long["model_version"], long["created_at"] = season, model_version, created
    store(
        ctx,
        long,
        "backtest_events",
        ["model_version", "season", "round", "stage", "method", "metric"],
        f"events_{season}_{run_id}",
    )
    summary = (
        long.groupby(["stage", "method", "metric"])["value"].agg(["mean", "count"]).reset_index()
    )
    summary = summary.rename(columns={"mean": "value", "count": "n_events"})
    summary["season"], summary["model_version"], summary["created_at"] = (
        season,
        model_version,
        created,
    )
    store(
        ctx,
        summary,
        "backtest_results",
        ["model_version", "season", "stage", "method", "metric"],
        f"results_{season}_{run_id}",
    )

    cal = []
    for stage, col, outcome in (
        ("pre_weekend", "p_podium", 3),
        ("pre_weekend", "p_win", 1),
        ("post_practice", "p_win", 1),
        ("post_practice", "p_podium", 3),
        ("post_quali", "p_podium", 3),
    ):
        p = preds[preds["stage"] == stage].merge(
            hist[(hist["season"] == season) & (hist["session_code"] == "R")][
                ["round", "driver_id", "position"]
            ],
            on=["round", "driver_id"],
        )
        t = calibration_table(p[col].to_numpy(), (p["position"] <= outcome).to_numpy())
        t["stage"], t["prediction"] = stage, col
        cal.append(t)
    calib = pd.concat(cal, ignore_index=True)
    calib["season"], calib["model_version"], calib["created_at"] = season, model_version, created
    store(
        ctx,
        calib,
        "backtest_calibration",
        ["model_version", "season", "stage", "prediction", "bin_low"],
        f"calibration_{season}_{run_id}",
    )
    return {"rounds": len(events), "predictions": len(preds), "summary": summary.to_dict("records")}


def main(argv: list[str] | None = None) -> None:
    p = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    p.add_argument("--season", type=int, required=True)
    p.add_argument("--rounds", type=int, nargs="+")
    p.add_argument("--sims", type=int, default=10_000)
    p.add_argument("--fit-draws", type=int, default=500)
    p.add_argument("--no-field", action="store_true", help="old car/driver inputs (sim_v2)")
    p.add_argument("--no-weather", action="store_true", help="weather-blind (sim_v7)")
    p.add_argument(
        "--no-penalties", action="store_true", help="without known grid penalties (sim_v8)"
    )
    p.add_argument(
        "--penalty-rounds",
        action="store_true",
        help="only the rounds with a grid penalty known before qualifying",
    )
    args = p.parse_args(argv)
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
    out = run(
        args.season,
        args.rounds,
        args.sims,
        args.fit_draws,
        use_field=not args.no_field,
        use_weather=not args.no_weather,
        use_penalties=not (args.no_penalties or args.no_weather or args.no_field),
        penalty_rounds_only=args.penalty_rounds,
        model_version=(
            "sim_v2"
            if args.no_field
            else ("sim_v7" if args.no_weather else "sim_v8" if args.no_penalties else MODEL_VERSION)
        ),
    )
    print(json.dumps({k: v for k, v in out.items() if k != "summary"}, indent=1))
    s = pd.DataFrame(out["summary"]).pivot_table(
        index=["stage", "metric"], columns="method", values="value"
    )
    print(s.round(3).to_string())


if __name__ == "__main__":
    main()
