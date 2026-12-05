"""The simulator for the website (Phase 8): JSON in, JSON out.

The React site runs this module in the visitor's browser (Pyodide, in a web worker), so
the labs need no server. It only wraps the functions the forecast already uses:
``scenario.compare`` (what-if), ``scenario.run`` replays (watch a race) and the rules lab
(``rules_lab``). Inputs come from the published ``sim_inputs.json`` / ``rules_lab.json``.
Everything a visitor sends is checked (``scenario.validate``, the rules lab's limits)
before it runs.
"""

from __future__ import annotations

import json
from typing import Any

import numpy as np

from f1_forecast.sim import rules_lab as lab
from f1_forecast.sim.replay import key_events, plain_lines
from f1_forecast.sim.scenario import LIMITS, Bundle, Scenario, compare, run, validate

REPLAYS = 200
MAX_SIMS = 5000

_state: dict[str, Any] = {}


def _bundle() -> Bundle:
    if "bundle" not in _state:
        raise RuntimeError("call load() first")
    return _state["bundle"]


def _clean(v: Any) -> Any:
    """numpy / NaN -> plain JSON values."""
    if isinstance(v, dict):
        return {str(k): _clean(x) for k, x in v.items()}
    if isinstance(v, list | tuple):
        return [_clean(x) for x in v]
    if isinstance(v, np.integer):
        return int(v)
    if isinstance(v, np.floating | float):
        f = float(v)
        return None if f != f else round(f, 5)
    if isinstance(v, np.bool_):
        return bool(v)
    return v


def _out(v: Any) -> str:
    return json.dumps(_clean(v))


def load(sim_inputs: str, rules_lab: str | None = None) -> str:
    """Load the published inputs. Returns what the pages need to build their controls."""
    b = Bundle.from_dict(json.loads(sim_inputs))
    _state.clear()
    _state["bundle"] = b
    drivers = [
        {"id": d, "name": b.names.get(d, d), "team": t}
        for d, t in zip(b.ev.drivers["driver_id"], b.ev.drivers["constructor_id"], strict=True)
    ]
    teams = [{"id": t, "name": b.names.get(t, t)} for t in b.ev.teams["constructor_id"]]
    info: dict[str, Any] = {
        "stage": b.stage,
        "drivers": drivers,
        "teams": teams,
        "limits": {"scenario": LIMITS, "rules": lab.LIMITS},
        "circuit": {
            k: b.ev.circuit.get(k) for k in ("circuit_id", "p_wet_race", "track_temp_c", "laps")
        },
    }
    if rules_lab:
        rl = json.loads(rules_lab)
        _state["tracks"] = lab.tracks_from_payload(rl["tracks"])
        _state["fingerprints"] = rl.get("fingerprints") or {}
        _state["next_circuit"] = rl.get("next_circuit")
        info["rules"] = {"tracks": sorted(_state["tracks"]), "next_circuit": rl.get("next_circuit")}
    return _out(info)


# --------------------------------------------------------------------------- what-if


def scenario_from(d: dict) -> Scenario:
    """A Scenario from the page's settings (unknown keys ignored, types coerced)."""

    def num(k: str) -> float | None:
        v = d.get(k)
        return None if v is None or v == "" else float(v)

    return Scenario(
        wet_race_pct=num("wet_race_pct"),
        wet_quali_pct=num("wet_quali_pct"),
        driver_pace_s={str(k): float(v) for k, v in (d.get("driver_pace_s") or {}).items()},
        team_pace_s={str(k): float(v) for k, v in (d.get("team_pace_s") or {}).items()},
        grid_penalty={str(k): int(v) for k, v in (d.get("grid_penalty") or {}).items()},
        not_starting=[str(x) for x in d.get("not_starting") or []],
        safety_car_factor=num("safety_car_factor"),
        track_temp_c=num("track_temp_c"),
        overtaking_factor=num("overtaking_factor"),
        tyre_wear_factor=num("tyre_wear_factor"),
    )


TOTALS = {"p_win": 1, "p_podium": 3, "p_points": 10}
EPS = 0.002  # keeps "0 out of 2,000 simulations" from wiping out a published chance


def _cap_scale(p: np.ndarray, total: float) -> np.ndarray:
    """Scale to ``total`` with no driver above 1 (the excess goes to the others)."""
    p = np.clip(np.asarray(p, float), 1e-9, None)
    out = p * total / p.sum()
    for _ in range(20):
        over = out > 1
        if not over.any():
            break
        excess = (out[over] - 1).sum()
        out[over] = 1
        rest = ~over & (out < 1)
        out[rest] += excess * out[rest] / out[rest].sum()
    return out


def align(df, published: dict[str, dict[str, float]]):
    """Start from the published chances instead of the simulator's own: "before" becomes
    the published chance and "after" the published chance moved by the simulator's change
    (after / before, from the same random draws). Without published chances, unchanged."""
    if not published:
        return df
    df = df.copy()
    ids = df["driver_id"].astype(str)
    for col, total in TOTALS.items():
        b, a = f"{col}_before", f"{col}_after"
        if b not in df or a not in df:
            continue
        pub = ids.map(lambda d, c=col: published.get(d, {}).get(c))
        if pub.isna().all():
            continue
        pub = pub.fillna(df[b]).to_numpy(float)
        ratio = (df[a].to_numpy(float) + EPS) / (df[b].to_numpy(float) + EPS)
        ratio = np.where(df[a].to_numpy(float) <= 0, 0.0, ratio)  # e.g. not starting
        df[b] = _cap_scale(pub, total)
        df[a] = _cap_scale(pub * ratio, total)
    return df


def _rows(df) -> list[dict]:
    cols = [
        "driver_id",
        "name",
        "p_win_before",
        "p_win_after",
        "p_podium_before",
        "p_podium_after",
        "p_points_before",
        "p_points_after",
    ]
    return df[[c for c in cols if c in df.columns]].to_dict("records")


def whatif(settings: str, sims: int = 2000) -> str:
    """Run the next race with and without the change (same random draws)."""
    b = _bundle()
    sc = scenario_from(json.loads(settings))
    problems = validate(sc, b)
    if sc.is_empty():
        problems.append("no changes")
    if problems:
        return _out({"problems": problems})
    df = align(compare(b, sc, min(int(sims), MAX_SIMS)), b.published)
    return _out({"rows": _rows(df), "sims": min(int(sims), MAX_SIMS)})


# --------------------------------------------------------------------------- replays


def winner(rep: dict) -> str:
    final = rep["final"]
    return rep["driver_ids"][min(range(len(final)), key=lambda i: final[i])]


def pick_replays(reps: list[dict], published: dict, seed: int = 7) -> list[dict]:
    """Reorder (resample) the simulated races so their winners follow the published win
    chances: each race is weighted by published chance / how often its winner won among
    the simulated races. Drivers who never won a simulated race can't appear (their
    published chance is small). Without published chances, unchanged."""
    pub = {d: v.get("p_win") for d, v in (published or {}).items()}
    if not reps or not any(pub.values()):
        return reps
    wins = [winner(r) for r in reps]
    freq = {d: wins.count(d) / len(wins) for d in set(wins)}
    w = np.array([(pub.get(d) or 0.0) / freq[d] for d in wins])
    if w.sum() <= 0:
        return reps
    rng = np.random.default_rng(seed)
    idx = rng.choice(len(reps), size=len(reps), replace=True, p=w / w.sum())
    return [reps[i] for i in idx]


def predicted_index(reps: list[dict], published: dict) -> int:
    """The simulated race that best matches the published forecast: our favourite wins,
    then as many of our top 3 on the podium as possible (in our order), then the closest
    finishing order to ours. Without published chances, the first race."""
    pub = {d: v.get("p_win", 0.0) for d, v in (published or {}).items()}
    if not reps or not pub:
        return 0
    order = sorted(
        pub, key=lambda d: -(published[d].get("p_win", 0) + published[d].get("p_podium", 0) / 10)
    )
    our_rank = {d: k for k, d in enumerate(order)}
    top3 = order[:3]

    def fit(rep: dict) -> tuple:
        ids, final = rep["driver_ids"], rep["final"]
        finish = [ids[i] for i in sorted(range(len(ids)), key=lambda i: final[i])]
        same_spot = sum(a == b for a, b in zip(finish[:3], top3, strict=False))
        on_podium = len(set(finish[:3]) & set(top3))
        dist = sum(abs(k - our_rank.get(d, len(order))) for k, d in enumerate(finish[:10]))
        return (finish[0] == order[0], on_podium, same_spot, -dist)

    return max(range(len(reps)), key=lambda i: fit(reps[i]))


def _replays() -> list[dict]:
    b = _bundle()
    if "replays" not in _state:
        reps = run(b, REPLAYS, replays=REPLAYS).races[b.stage].replays
        _state["replays"] = pick_replays(reps, b.published)
    return _state["replays"]


def predicted() -> str:
    """Index of the replay that plays out our forecast (see ``predicted_index``)."""
    return _out({"i": predicted_index(_replays(), _bundle().published)})


def replay(i: int) -> str:
    """One of REPLAYS simulated races, lap by lap, with template commentary."""
    b = _bundle()
    reps = _replays()
    rep = reps[int(i) % len(reps)]
    ids = rep["driver_ids"]
    n = len(ids)
    out_lap = {d: 1 for d in rep.get("out_lap1", [])}
    for k, out in enumerate(rep["out"]):
        for d in out:
            out_lap.setdefault(d, k + 2)
    laps = [[int(g) for g in rep["grid"]], [int(p) + 1 for p in rep["lap1"]]]
    laps += [[int(p) + 1 for p in ps] for ps in rep["positions"]]
    # position per lap per driver; None once retired (lap 0 = the grid)
    pos = [
        [p if out_lap.get(d, 10**6) > lap else None for d, p in enumerate(row)]
        for lap, row in enumerate(laps)
    ]
    events = key_events(rep, b.names)
    # race time after each lap (lap 1 = index 0), None once a car is out: the track map
    # places every car by its gap to the leader
    cum = [
        [t if out_lap.get(d, 10**6) > lap else None for d, t in enumerate(row)]
        for lap, row in enumerate(rep.get("cum") or [], start=1)
    ]
    dr = b.ev.drivers.set_index("driver_id")
    info = []
    for d in ids:
        r = dr.loc[d] if d in dr.index else None
        num = r.get("car_number") if r is not None else None
        info.append(
            {
                "id": d,
                "name": b.names.get(d, d),
                "team": None if r is None else r.get("constructor_id"),
                "number": None if num is None or num != num else int(num),
            }
        )
    return _out(
        {
            "i": int(i) % len(reps),
            "drivers": info,
            "cum": cum,
            "base_lap_s": rep.get("base_lap_s"),
            "sc": [False, False, *rep.get("sc", [])],  # per lap from the grid (lap 0)
            "vsc": [False, False, *rep.get("vsc", [])],
            "pits": [[], [], *rep.get("pits", [])],
            "final": [int(x) for x in rep["final"]],
            "laps": len(laps) - 1,
            "pos": pos,
            "wet": bool(rep.get("wet")),
            "events": events,
            "lines": [{"lap": lap, "text": t} for lap, t in plain_lines(events)],
            "n": n,
            "winner": winner(rep),
        }
    )


# --------------------------------------------------------------------------- rules lab


def rule_change(d: dict) -> lab.RuleChange:
    rc = lab.RuleChange(**{k: float(d.get(k) or 0.0) for k in lab.LIMITS})
    return rc


def _rules_checked(settings: str) -> tuple[lab.RuleChange | None, list[str]]:
    if "tracks" not in _state:
        return None, ["the rules lab data isn't loaded"]
    rc = rule_change(json.loads(settings))
    return rc, rc.problems()


def rules_effects(settings: str) -> str:
    """Lap time before / after at every calibrated track."""
    rc, problems = _rules_checked(settings)
    if problems or rc is None:
        return _out({"problems": problems})
    return _out({"rows": lab.circuit_effects(_state["tracks"], rc).to_dict("records")})


def rules_teams(settings: str, circuit: str) -> str:
    """Illustration: each team's change at one track, relative to the field."""
    rc, problems = _rules_checked(settings)
    if problems or rc is None:
        return _out({"problems": problems})
    if circuit not in _state["tracks"]:
        return _out({"problems": [f"unknown track {circuit}"]})
    te = lab.team_effects(_state["tracks"][circuit], _state["fingerprints"], rc)
    return _out({"rows": te.to_dict("records")})


def rules_race(settings: str, sims: int = 2000) -> str:
    """The next race with the new rules: team gains at its track plus the race knobs."""
    rc, problems = _rules_checked(settings)
    nxt = _state.get("next_circuit")
    if not problems and nxt not in _state.get("tracks", {}):
        problems = ["the next race's track has no lap-simulator model"]
    if problems or rc is None:
        return _out({"problems": problems})
    b = _bundle()
    te = lab.team_effects(_state["tracks"][nxt], _state["fingerprints"], rc)
    teams = set(b.ev.teams["constructor_id"])
    gains = {t: float(v) for t, v in zip(te["constructor_id"], te["gain_vs_field_s"], strict=True)}
    sc = lab.race_scenario(rc, {t: v for t, v in gains.items() if t in teams})
    df = align(compare(b, sc, min(int(sims), MAX_SIMS)), b.published)
    return _out({"rows": _rows(df)})
