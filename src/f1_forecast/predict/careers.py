"""Career numbers for the Driver profiles page (``drivers.json``): honours, totals, rates,
record badges and the rising-star note, from ``gold.driver_career_seasons`` (every season
since 1950) and ``gold.driver_bio``.

- Titles count seasons won outright: finished seasons with final position 1, plus the
  current season once the title is mathematically decided (``p_title`` = 1 in every
  simulated season).
- The current season row shows today's standings ("so far"), not the dump's last round.
- Records compare every driver since 1950 (totals) or every driver with at least
  ``MIN_STARTS_FOR_RATES`` starts (rates), so a one-race wonder can't top a rate list.
- "Best on the grid" compares the current drivers only, shown when there's no record.
- Rising star: under ``MIN_STARTS_FOR_RATES`` starts with a win, a pole or a podium in at
  least ``RISING_PODIUM_RATE`` of races.
"""

from __future__ import annotations

import json
from typing import Any

import pandas as pd

TRACK_POINTS = 260
MIN_STARTS_FOR_RATES = 50
RISING_PODIUM_RATE = 0.15
TOTALS = ("titles", "wins", "podiums", "poles", "sprint_wins", "starts")
RATES = {"win_rate": "wins", "podium_rate": "podiums", "pole_rate": "poles"}
CAREER_ROWS = (
    "season",
    "team",
    "position",
    "points",
    "starts",
    "wins",
    "podiums",
    "poles",
    "sprint_wins",
)


def _int(v: Any) -> int | None:
    return None if v is None or pd.isna(v) else int(float(v))


def _teams(v: Any) -> list[str]:
    """Team names of a season: arrays come back from SQL as JSON text."""
    if v is None or (isinstance(v, float) and pd.isna(v)):
        return []
    if isinstance(v, str):
        try:
            return [str(x) for x in json.loads(v)]
        except ValueError:
            return [v]
    return [str(x) for x in v]


def tracks_payload(
    models: pd.DataFrame, circuits: pd.DataFrame, points: int = TRACK_POINTS
) -> dict:
    """Circuit outlines for the track maps (latest season per circuit, ~``points`` x/y
    points in metres, starting at the start/finish line) plus every circuit's location."""
    out: dict[str, dict] = {"outlines": {}, "locations": {}}
    m = models.copy()
    for c in ("season", "i", "x_m", "y_m", "s_m"):
        m[c] = pd.to_numeric(m[c], errors="coerce")
    for cid, g in m.groupby("circuit_id"):
        g = g[g["season"] == g["season"].max()].sort_values("i")
        step = max(1, len(g) // points)
        g2 = g.iloc[::step]
        out["outlines"][str(cid)] = {
            "season": int(g["season"].iloc[0]),
            "length_m": round(float(g["s_m"].max())),
            "x": [round(float(v)) for v in g2["x_m"]],
            "y": [round(float(v)) for v in g2["y_m"]],
        }
    for r in circuits.itertuples():
        if pd.notna(r.latitude) and pd.notna(r.longitude):
            out["locations"][str(r.circuit_id)] = {
                "lat": round(float(r.latitude), 4),
                "lon": round(float(r.longitude), 4),
                "name": r.name,
                "country": r.country,
            }
    return out


def totals_table(
    seasons: pd.DataFrame, current_season: int, decided_champion: str | None
) -> pd.DataFrame:
    """Career totals for every driver since 1950 (one row per driver)."""
    s = seasons.copy()
    for c in ("season", "starts", "wins", "podiums", "poles", "sprint_wins", "final_position"):
        s[c] = pd.to_numeric(s[c], errors="coerce")
    finished = s["season"] < current_season
    s["title"] = (finished & (s["final_position"] == 1)) | (
        (s["season"] == current_season) & (s["driver_id"] == decided_champion)
    )
    t = s.groupby("driver_id").agg(
        titles=("title", "sum"),
        wins=("wins", "sum"),
        podiums=("podiums", "sum"),
        poles=("poles", "sum"),
        sprint_wins=("sprint_wins", "sum"),
        starts=("starts", "sum"),
    )
    for rate, stat in RATES.items():
        t[rate] = (t[stat] / t["starts"]).where(t["starts"] > 0)
    return t.astype({c: int for c in TOTALS})


def badges(driver_id: str, totals: pd.DataFrame, grid: list[str]) -> list[dict]:
    """Record / best-on-the-grid badges for one driver's totals and rates."""
    out: list[dict] = []
    me = totals.loc[driver_id]
    rated = totals[totals["starts"] >= MIN_STARTS_FOR_RATES]
    on_grid = totals[totals.index.isin(grid)]
    rated_grid = on_grid[on_grid["starts"] >= MIN_STARTS_FOR_RATES]
    for stat, basis, pool, grid_pool in [
        *[(s, "total", totals, on_grid) for s in TOTALS],
        *[(r, "rate", rated, rated_grid) for r in RATES],
    ]:
        v = me[stat]
        if pd.isna(v) or v <= 0 or (basis == "rate" and me["starts"] < MIN_STARTS_FOR_RATES):
            continue
        best = pool[stat].max()
        if v >= best - 1e-9:
            joint = int((pool[stat] >= best - 1e-9).sum()) > 1
            out.append(
                {"stat": stat, "basis": basis, "level": "joint_record" if joint else "record"}
            )
        elif v >= grid_pool[stat].max() - 1e-9:
            out.append({"stat": stat, "basis": basis, "level": "grid"})
    return out


def rising_star(me: pd.Series, champion_now: bool) -> str | None:
    starts = int(me["starts"])
    if starts <= 0 or starts >= MIN_STARTS_FOR_RATES:
        return None
    if me["titles"] > 0 or champion_now:
        return f"Champion in only {starts} starts"
    if me["wins"] > 0:
        return (
            f"Race winner in only {starts} starts"
            if me["wins"] == 1
            else f"{int(me['wins'])} wins in only {starts} starts"
        )
    if me["poles"] > 0:
        return f"Pole position in only {starts} starts"
    if me["podiums"] / starts >= RISING_PODIUM_RATE:
        return f"Podium in 1 of every {max(2, round(starts / me['podiums']))} races"
    return None


def career_payload(
    seasons: pd.DataFrame,
    bio: pd.DataFrame,
    grid: list[str],
    current_season: int,
    standings_now: dict[str, tuple[int, float]],
    decided_champion: str | None,
) -> dict[str, dict]:
    """{driver_id: {bio, honours, totals, rates, badges, rising, career}} for the current grid.

    ``standings_now``: {driver_id: (position, points)} today, for the current-season row."""
    totals = totals_table(seasons, current_season, decided_champion)
    s = seasons.copy()
    for c in (
        "season",
        "starts",
        "wins",
        "podiums",
        "poles",
        "sprint_wins",
        "final_position",
        "final_points",
    ):
        s[c] = pd.to_numeric(s[c], errors="coerce")
    bio = bio.set_index("driver_id")
    out: dict[str, dict] = {}
    for d in grid:
        mine = s[s["driver_id"] == d].sort_values("season", ascending=False)
        if mine.empty or d not in totals.index:
            out[d] = {
                "career": [],
                "honours": {"titles": [], "best": None},
                "badges": [],
                "rising": None,
            }
            continue
        rows = []
        for r in mine.itertuples():
            now = r.season == current_season
            pos, pts = (
                standings_now.get(d, (None, None)) if now else (r.final_position, r.final_points)
            )
            rows.append(
                {
                    "season": int(r.season),
                    "team": r.last_team,
                    "position": _int(pos),
                    "points": None if pts is None or pd.isna(pts) else round(float(pts), 1),
                    "starts": int(r.starts),
                    "wins": int(r.wins),
                    "podiums": int(r.podiums),
                    "poles": int(r.poles),
                    "sprint_wins": int(r.sprint_wins),
                    "so_far": bool(now),
                }
            )
        done = mine[(mine["season"] < current_season) & mine["final_position"].notna()]
        title_years = sorted(int(y) for y in done.loc[done["final_position"] == 1, "season"])
        if decided_champion == d:
            title_years.append(current_season)
        best = None
        if not done.empty:
            b = done.sort_values(["final_position", "season"], ascending=[True, False]).iloc[0]
            best = {"position": int(b["final_position"]), "season": int(b["season"])}
        me = totals.loc[d]
        teams: list[str] = []
        for r in mine.sort_values("season").itertuples():  # in the order driven for
            for t in _teams(r.teams):
                if t not in teams:
                    teams.append(t)
        b_row = bio.loc[d] if d in bio.index else None
        out[d] = {
            "bio": (
                None
                if b_row is None
                else {
                    "nationality": b_row.get("nationality"),
                    "country_code": b_row.get("country_code"),
                    "permanent_number": _int(b_row.get("permanent_number")),
                    "date_of_birth": (
                        None
                        if pd.isna(b_row.get("date_of_birth"))
                        else str(b_row.get("date_of_birth"))[:10]
                    ),
                }
            ),
            "honours": {"titles": title_years, "best": best},
            "totals": {k: int(me[k]) for k in TOTALS},
            "rates": {k: (None if pd.isna(me[k]) else round(float(me[k]), 4)) for k in RATES},
            "teams": teams,
            "badges": badges(d, totals, grid),
            "rising": rising_star(me, decided_champion == d),
            "career": rows,
        }
    return out
