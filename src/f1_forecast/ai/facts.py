"""Fact sheets for the AI texts, built from the published site data (``site_data/*.json``).

Probabilities are turned into whole percentages here, so the AI copies numbers instead of
converting them (and the number check can compare like with like). Only what a text needs
goes in: fewer facts, fewer ways to go wrong.
"""

from __future__ import annotations

from typing import Any

STAGE_KEY = {
    "pre_weekend": "before_the_weekend",
    "post_practice": "after_practice",
    "post_quali": "after_qualifying",
}
STAGE_TEXT = {
    "pre_weekend": "before the weekend (model only)",
    "post_practice": "after practice (practice lap times included)",
    "post_quali": "after qualifying (from the actual grid)",
}
TRAIT_TEXT = {
    "quali_pace": "one-lap (qualifying) pace",
    "race_pace": "race pace",
    "starts": "starts (places gained or lost on lap 1)",
    "tyre_wear": "tyre management",
    "consistency": "lap-to-lap consistency",
    "error_rate": "avoiding crashes and spins",
    "wet_skill": "pace in the wet",
}


def pct(p: float | None) -> int | None:
    return None if p is None else round(100 * float(p))


def race_brief_facts(race: dict, stage: str, sims: int) -> dict[str, Any]:
    ev = race["event"]
    rows = race["forecasts"][stage]
    top = sorted(rows, key=lambda r: -(r.get("p_win") or 0))[:8]
    drivers = []
    for r in top:
        d = {
            "driver": r["full_name"],
            "team": r["team_name"],
            "win_pct": pct(r.get("p_win")),
            "podium_pct": pct(r.get("p_podium")),
            "points_pct": pct(r.get("p_points")),
            "retire_pct": pct(r.get("p_dnf")),
        }
        if stage != "post_quali" and r.get("p_pole") is not None:
            d["pole_pct"] = pct(r["p_pole"])
        if stage == "post_quali" and r.get("grid") is not None:
            d["starts_from"] = int(r["grid"])
        drivers.append(d)
    facts: dict[str, Any] = {
        "race": ev["event_name"],
        "season": ev["season"],
        "circuit": ev.get("circuit_name") or ev.get("circuit_id"),
        "race_day": ev["race_date"],
        "laps": race.get("laps"),
        "forecast_made": STAGE_TEXT[stage],
        "simulations": sims,
        "top_drivers": drivers,
    }
    # what changed since the previous stage
    stages = [s["stage"] for s in race["stages"]]
    i = stages.index(stage)
    if i > 0:
        prev = {r["driver_id"]: r for r in race["forecasts"][stages[i - 1]]}
        moves = []
        for r in rows:
            p = prev.get(r["driver_id"])
            if p is None:
                continue
            before, after = pct(p.get("p_win")), pct(r.get("p_win"))
            if before is not None and after is not None and abs(after - before) >= 3:
                moves.append(
                    {
                        "driver": r["full_name"],
                        f"win_pct_{STAGE_KEY[stages[i - 1]]}": before,
                        f"win_pct_{STAGE_KEY[stage]}": after,
                        "_size": abs(after - before),
                    }
                )
        facts["changes_since"] = STAGE_TEXT[stages[i - 1]]
        moves = sorted(moves, key=lambda m: -m["_size"])[:4]
        facts["biggest_changes"] = [{k: v for k, v in m.items() if k != "_size"} for m in moves]
    wx = race.get("weather") or {}
    if wx:
        facts["weather"] = {
            "wet_qualifying_pct": pct(wx.get("p_wet_quali")),
            "wet_race_pct": pct(wx.get("p_wet_race")),
            "track_temperature_c": (
                round(wx["track_temp_c"]) if wx.get("track_temp_c") is not None else None
            ),
        }
    return facts


def review_text_facts(review: dict) -> dict[str, Any]:
    """The review facts are already in the right form (see predict/review.py)."""
    out = {k: v for k, v in review.items() if k not in ("season", "round")}
    out["stages"] = [{**s, "stage": STAGE_TEXT.get(s["stage"], s["stage"])} for s in out["stages"]]
    return out


def title_facts(scen: dict, names: dict[str, str]) -> dict[str, Any]:
    def name(i: str) -> str:
        return names.get(i, i)

    out: dict[str, Any] = {
        "championship": "drivers'" if scen["kind"] == "drivers" else "constructors'",
        "races_left": scen["events_left"],
        "most_points_still_available": round(scen["max_points_left"]),
        "standings": [
            {
                "name": name(s["id"]),
                "points": round(s["points"]),
                "behind_leader": round(s["gap_to_leader"]),
            }
            for s in scen["standings"]
        ],
        "title_decided": scen.get("decided", False),
    }
    if scen.get("champion"):
        out["champion"] = name(scen["champion"])
    if scen.get("next_event"):
        out["next_race"] = scen["next_event"]
        out["chance_title_settled_at_next_race_pct"] = pct(scen.get("share_settled_at_next_event"))
    places = []
    for p in scen.get("places", []):
        cs = []
        for c in p["contenders"]:
            e = {"name": name(c["id"]), "chance_pct": pct(c["share"])}
            if c.get("share_if_wins_next") is not None:
                e["title_chance_if_wins_next_race_pct"] = pct(c["share_if_wins_next"])
            if c.get("share_if_off_podium_next") is not None:
                e["title_chance_if_off_podium_next_race_pct"] = pct(c["share_if_off_podium_next"])
            cs.append(e)
        places.append({"place": p["place"], "settled": p["settled"], "contenders": cs})
    out["places"] = places
    out["simulated_seasons"] = scen.get("sims")
    return out


def driver_card_facts(d: dict) -> dict[str, Any]:
    traits = []
    for t in d["traits"]:
        traits.append(
            {
                "trait": TRAIT_TEXT.get(t["trait"], t["trait"]),
                "grid_rank": t["grid_rank"],
                "grid_size": t["grid_size"],
                "verdict": t["verdict"],
                "data": t["data"],
            }
        )
    return {
        "driver": d["full_name"],
        "team": d["team_name"],
        "traits": traits,
        "note": "grid_rank 1 = best on the current grid. verdict compares with the grid "
        "average and already accounts for uncertainty: 'clearly' = 90% sure, 'probably' = "
        "80% sure, 'not clear' = the data can't tell. data says how much evidence there is.",
    }
