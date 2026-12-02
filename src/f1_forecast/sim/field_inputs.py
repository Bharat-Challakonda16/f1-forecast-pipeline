"""Turn a joint field-model fit (``gold.field_effects``) into simulator inputs for one event.

Per kind (``quali`` / ``race``):

    car pace      = car[team, latest round fitted]        (+ one round of upgrade uncertainty)
    track adj     = car_type[team, season, this track type]
    driver pace   = skill[driver, latest season] + driver_type[driver, type]
                  + driver_track[driver, this circuit]

Everything is % of lap time, lower = faster, on the same scale (relative to the session
median), so ``car + track adj + driver pace`` is a driver's expected pace this weekend.
A new season (no rounds yet) starts from last season's final car, its gap to the field
shrunk by the measured winter carry-over (``WINTER_CARRY``), with the measured winter
uncertainty (``WINTER_SD``); a renamed team continues its predecessor (``TEAM_LINEAGE``).
"""

from __future__ import annotations

import numpy as np
import pandas as pd

from f1_forecast.features.field_model import experience_index

# Winter carry-over (Phase 6, docs/methodology.md#constructor-development): next season's
# first car vs last season's final car, both relative to the field, 2011-2026 field-model
# fits. Normal winters keep ~71% (race) / ~78% (quali) of the gap; after a big regulation
# change the order carries over about as much but the swings are larger. Learned on
# 2011-2019 and checked on 2020-2026 starts: race-pace error 0.40% -> 0.35% of lap time.
REGULATION_RESETS = frozenset({2014, 2017, 2022, 2026})
WINTER_CARRY = {"quali": (0.78, 0.90), "race": (0.71, 0.90)}  # (normal, rule change)
WINTER_SD = {"quali": (0.59, 0.75), "race": (0.51, 0.65)}  # % lap, (normal, rule change)
# successor -> predecessor, so a renamed team starts from its old car
TEAM_LINEAGE = {
    "racing_point": "force_india",
    "aston_martin": "racing_point",
    "alphatauri": "toro_rosso",
    "rb": "alphatauri",
    "alfa": "sauber",
    "sauber": "alfa",
    "audi": "sauber",
    "alpine": "renault",
    "renault": "lotus_f1",
    "lotus_f1": "renault",
    "caterham": "lotus_racing",
    "marussia": "virgin",
    "manor": "marussia",
}
# Brand-new teams start slower than the field: Lotus / Virgin / HRT 2010 about +3%, Haas
# 2016 +0.2-0.4%, Cadillac 2026 +2.2-2.4% of lap time (first car, 2010-2026 fits).
NEW_TEAM_GAP = 2.0  # % lap slower than the field average
NEW_TEAM_SD = 1.2
ROOKIE_SKILL_SD = 0.3
# Pre-season testing (Phase 7, docs/methodology.md#pre-season-testing): how far a team's
# testing pace (gold.testing_pace.test_gap_pct) is from its first-race car, % of lap time,
# 2022-2026. Same noise every winter (fuel, engine modes, programmes). Combined with the
# carry-over by precision (each trusted by its measured accuracy). Used after a big rule
# change and for brand-new teams, where it roughly halved the first-race error in 2022 and
# 2026; in normal winters the carry-over alone was better (TESTING_IN_NORMAL_WINTERS).
TESTING_SD = {"quali": 0.51, "race": 0.51}
TESTING_IN_NORMAL_WINTERS = False
MIN_TESTING_TEAMS = 5
# Remaining weekend-to-weekend team form once car-per-round and car x track type are
# modelled: teammates' shared deviation (dry 2014-2026) is 0.34% (quali) / 0.28% (race)
# including upgrades and track type; the leftover is smaller.
FORM_SD = {"quali": 0.28, "race": 0.22}


def _hyper(e: pd.DataFrame, name: str, default: float) -> float:
    v = e.loc[e["effect"] == f"hyper:{name}", "value"]
    return float(v.iloc[0]) if len(v) else default


def season_end_field(car: pd.DataFrame, season: int) -> float:
    """Mean of every team's final car of ``season`` (the field level the gaps are taken from)."""
    s = car[car["season"] == season]
    if s.empty:
        return 0.0
    return float(s.sort_values("round").groupby("constructor_id")["value"].last().mean())


def team_inputs(
    e: pd.DataFrame,
    teams: list[str],
    season: int,
    speed_profile: str | None,
    kind: str = "race",
    testing: dict[str, float] | None = None,
):
    """(car, car_se, track_adj, source) per team for one kind's effects ``e``.

    ``testing``: this season's pre-season testing gap per team (``test_gap_pct``); only
    used before the season's first race (see :func:`add_testing`).
    """
    car = e[e["effect"] == "car"].copy()
    car["season"] = car["season"].astype(int)
    car["round"] = car["round"].astype(int)
    car["value"] = car["value"].astype(float)
    car["std_err"] = car["std_err"].astype(float)
    ctype = e[e["effect"] == "car_type"]
    upgrade = _hyper(e, "sigma_upgrade", 0.15)
    reset = int(season in REGULATION_RESETS)
    carry, winter_sd = WINTER_CARRY[kind][reset], WINTER_SD[kind][reset]
    rows = []
    for t in teams:
        c = car[(car["constructor_id"] == t) & (car["season"] <= season)]
        if (c.empty or int(c["season"].max()) < season - 1) and t in TEAM_LINEAGE:
            # renamed team without a car under this name last season: its predecessor's
            prev = car[(car["constructor_id"] == TEAM_LINEAGE[t]) & (car["season"] == season - 1)]
            c = pd.concat([c, prev]) if not prev.empty else c
        if c.empty:
            rows.append((t, np.nan, np.nan, 0.0, "missing"))
            continue
        last = c.sort_values(["season", "round"]).iloc[-1]
        same = int(last["season"]) == season
        if same:
            value, se = float(last["value"]), float(np.hypot(last["std_err"], upgrade))
        else:  # new season: last season's final gap to the field, partly carried over
            field = season_end_field(car, int(last["season"]))
            value = field + carry * (float(last["value"]) - field)
            se = float(np.hypot(carry * last["std_err"], winter_sd))
        ct = ctype[
            (ctype["constructor_id"] == t)
            & (ctype["season"] == last["season"])
            & (ctype["speed_profile"] == speed_profile)
        ]
        adj = float(ct["value"].iloc[0]) if same and len(ct) else 0.0
        rows.append((t, value, se, adj, "fitted" if same else "last_season"))
    out = pd.DataFrame(rows, columns=["constructor_id", "car", "car_se", "track_adj", "source"])
    missing = out["car"].isna()
    if missing.any():  # brand-new team: slower than the field on average, very uncertain
        field = out.loc[~missing, "car"].mean() if (~missing).any() else 0.0
        out.loc[missing, "car"] = field + NEW_TEAM_GAP
        out.loc[missing, "car_se"] = NEW_TEAM_SD
        out.loc[missing, "source"] = "new_team"
    if testing:
        out = add_testing(out, testing, kind, season in REGULATION_RESETS)
    return out


def add_testing(
    out: pd.DataFrame, testing: dict[str, float], kind: str, reset: bool
) -> pd.DataFrame:
    """Move season-start cars toward pre-season testing, each source trusted by its
    measured accuracy: weight on testing = sd_prior^2 / (sd_prior^2 + TESTING_SD^2).

    Both are compared relative to the teams that have both, so only the order and gaps
    change, never the field's level. After a rule change every team is updated; in a
    normal winter only brand-new teams (unless TESTING_IN_NORMAL_WINTERS).
    """
    out = out.copy()
    start = out["source"].isin(["last_season", "new_team"])
    test = out["constructor_id"].map(testing).astype(float)
    both = start & test.notna()
    if both.sum() < MIN_TESTING_TEAMS:
        return out
    use = both & ((reset or TESTING_IN_NORMAL_WINTERS) | (out["source"] == "new_team"))
    if not use.any():
        return out
    level = out.loc[both, "car"].mean()
    prior = out["car"] - level
    test = test - test[both].mean()
    sd_p, sd_t = out["car_se"], TESTING_SD[kind]
    w = sd_p**2 / (sd_p**2 + sd_t**2)
    out.loc[use, "car"] = level + prior[use] + w[use] * (test[use] - prior[use])
    out.loc[use, "car_se"] = np.sqrt(1 / (1 / sd_p[use] ** 2 + 1 / sd_t**2))
    out.loc[use, "source"] = out.loc[use, "source"] + "+testing"
    return out


def driver_inputs(
    e: pd.DataFrame, drivers: list[str], season: int, circuit_id: str, speed_profile: str | None
):
    """(pace, pace_se, skill, type bonus, track bonus, track visits) per driver."""
    skill = e[e["effect"] == "skill"]
    dtype = e[e["effect"] == "driver_type"].set_index(["driver_id", "speed_profile"])
    dtrack = e[e["effect"] == "driver_track"].set_index(["driver_id", "circuit_id"])
    # year-to-year step: general, into the 2nd season, into the 3rd (field_model)
    step_sd = [_hyper(e, "sigma_walk", 0.1)]
    step_sd += [_hyper(e, f"sigma_young[{i}]", step_sd[0]) for i in (0, 1)]
    step_mean = [0.0] + [_hyper(e, f"drift_young[{i}]", 0.0) for i in (0, 1)]
    debut = e[e["effect"] == "debut"].set_index("driver_id")["value"]
    rows = []
    for d in drivers:
        s = skill[(skill["driver_id"] == d) & (skill["season"] <= season)]
        if s.empty:
            sk, sk_se = 0.0, ROOKIE_SKILL_SD
        else:
            last = s.loc[s["season"].idxmax()]
            gap = season - int(last["season"])
            sk, sk_se = float(last["value"]), float(last["std_err"])
            if gap > 0:
                first = debut.get(d, last["season"])
                k = int(experience_index(np.array([season - first + 1]))[0])
                sk += step_mean[k]
                sk_se = float(np.hypot(sk_se, step_sd[k] * np.sqrt(gap)))
        ty, ty_se = _pick(dtype, (d, speed_profile))
        tr, tr_se = _pick(dtrack, (d, circuit_id))
        visits = dtrack["n_samples"].get((d, circuit_id), 0.0) if "n_samples" in dtrack else 0.0
        pace = sk + ty + tr
        se = float(np.sqrt(sk_se**2 + ty_se**2 + tr_se**2))
        rows.append((d, pace, se, sk, ty, tr, float(visits or 0.0)))
    return pd.DataFrame(
        rows,
        columns=[
            "driver_id",
            "pace",
            "pace_se",
            "skill",
            "track_type_bonus",
            "track_bonus",
            "track_visits",
        ],
    )


def _pick(frame: pd.DataFrame, key) -> tuple[float, float]:
    if key in frame.index:
        r = frame.loc[key]
        if isinstance(r, pd.DataFrame):
            r = r.iloc[0]
        return float(r["value"]), float(r["std_err"])
    return 0.0, 0.0


def apply_field_effects(
    effects: pd.DataFrame,
    drivers: pd.DataFrame,
    teams: pd.DataFrame,
    *,
    season: int,
    circuit_id: str,
    speed_profile: str | None,
    testing: dict[str, float] | None = None,
) -> tuple[pd.DataFrame, pd.DataFrame]:
    """Overwrite car / driver pace columns of the simulator frames with the field model:
    teams: car_quali(+_se), car_race(+_se), track_adj_quali, track_adj_race, car_source,
    form_sd, form_sd_race; drivers: quali_pace(+_se), race_pace(+_se) and the track bonus
    parts. ``testing``: this season's pre-season testing gap per team, if any."""
    teams, drivers = teams.copy(), drivers.copy()
    for kind in ("quali", "race"):
        e = effects[effects["kind"] == kind]
        if e.empty:
            continue
        ti = team_inputs(e, teams["constructor_id"].tolist(), season, speed_profile, kind, testing)
        ti = ti.set_index("constructor_id").reindex(teams["constructor_id"])
        if kind == "race":
            teams["car_source"] = ti["source"].to_numpy()
        teams[f"car_{kind}"] = ti["car"].to_numpy()
        teams[f"car_{kind}_se"] = ti["car_se"].to_numpy()
        teams[f"track_adj_{kind}"] = ti["track_adj"].to_numpy()
        di = driver_inputs(e, drivers["driver_id"].tolist(), season, circuit_id, speed_profile)
        di = di.set_index("driver_id").reindex(drivers["driver_id"])
        drivers[f"{kind}_pace"] = di["pace"].to_numpy()
        drivers[f"{kind}_pace_se"] = di["pace_se"].to_numpy()
        for col in ("track_type_bonus", "track_bonus", "track_visits"):
            drivers[f"{kind}_{col}"] = di[col].to_numpy()
    teams["form_sd"] = FORM_SD["quali"]
    teams["form_sd_race"] = FORM_SD["race"]
    return drivers, teams
