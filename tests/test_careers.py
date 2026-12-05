import pandas as pd

from f1_forecast.ai.facts import podium_why_facts
from f1_forecast.predict.careers import (
    MIN_STARTS_FOR_RATES,
    badges,
    career_payload,
    rising_star,
    totals_table,
    tracks_payload,
)
from f1_forecast.predict.drivers import rating, tier


def seasons():
    rows = [
        # driver, season, starts, wins, podiums, poles, sprint_wins, teams, last_team, pos, pts
        ("veteran", 2020, 30, 10, 20, 10, 0, '["A"]', "A", 1, 400),
        ("veteran", 2021, 30, 9, 18, 9, 0, '["A", "B"]', "B", 1, 380),
        ("veteran", 2026, 22, 1, 5, 1, 0, '["B"]', "B", 4, 150),
        ("fast", 2025, 20, 8, 14, 6, 3, '["C"]', "C", 2, 350),
        ("fast", 2026, 22, 9, 15, 7, 4, '["C"]', "C", 1, 390),
        ("rookie", 2026, 22, 0, 4, 0, 0, '["D"]', "D", 9, 60),
        ("legend", 1960, 80, 30, 50, 30, 0, '["E"]', "E", 1, 60),
    ]
    cols = [
        "driver_id",
        "season",
        "starts",
        "wins",
        "podiums",
        "poles",
        "sprint_wins",
        "teams",
        "last_team",
        "final_position",
        "final_points",
    ]
    return pd.DataFrame(rows, columns=cols)


def test_titles_count_finished_seasons_and_a_decided_current_one():
    t = totals_table(seasons(), 2026, decided_champion="fast")
    assert t.loc["veteran", "titles"] == 2
    assert t.loc["fast", "titles"] == 1  # 2026 decided
    assert t.loc["rookie", "titles"] == 0


def test_badges_records_grid_bests_and_rates_need_enough_starts():
    t = totals_table(seasons(), 2026, decided_champion=None)
    grid = ["veteran", "fast", "rookie"]
    vet = {(b["stat"], b["level"]) for b in badges("veteran", t, grid)}
    assert ("starts", "record") in vet  # 82 starts beats the legend's 80
    assert ("titles", "record") in vet  # 2 titles beat the legend's 1
    assert ("wins", "grid") in vet  # 20 wins: best on the grid, the legend has 30
    fast = badges("fast", t, grid)
    assert all(b["basis"] == "total" for b in fast)  # 42 starts: no rate badges
    assert t.loc["fast", "starts"] < MIN_STARTS_FOR_RATES
    leg = {(b["stat"], b["level"]) for b in badges("legend", t, grid)}
    assert ("wins", "record") in leg and ("win_rate", "record") in leg


def test_rising_star_only_under_fifty_starts():
    t = totals_table(seasons(), 2026, decided_champion="fast")
    assert rising_star(t.loc["fast"], champion_now=True) == "Champion in only 42 starts"
    assert rising_star(t.loc["rookie"], champion_now=False) == "Podium in 1 of every 6 races"
    assert rising_star(t.loc["veteran"], champion_now=False) is None


def test_career_payload_current_season_uses_todays_standings():
    bio = pd.DataFrame(
        {
            "driver_id": ["fast"],
            "nationality": ["Dutch"],
            "country_code": ["NLD"],
            "permanent_number": [3],
            "date_of_birth": ["1997-09-30"],
        }
    )
    out = career_payload(seasons(), bio, ["fast", "veteran"], 2026, {"fast": (1, 400.0)}, None)
    row = out["fast"]["career"][0]
    assert row["season"] == 2026 and row["so_far"] and row["points"] == 400.0
    assert out["fast"]["honours"] == {"titles": [], "best": {"position": 2, "season": 2025}}
    assert out["veteran"]["teams"] == ["A", "B"]
    assert out["fast"]["bio"]["country_code"] == "NLD"


def test_tracks_payload_takes_the_latest_season_and_downsamples():
    m = pd.DataFrame(
        {
            "circuit_id": ["x"] * 20,
            "season": [2024] * 10 + [2025] * 10,
            "i": list(range(10)) * 2,
            "s_m": list(range(10)) * 2,
            "x_m": [0.0] * 10 + [1.0] * 10,
            "y_m": [0.0] * 20,
        }
    )
    c = pd.DataFrame(
        {
            "circuit_id": ["x"],
            "latitude": [1.5],
            "longitude": [2.5],
            "name": ["X"],
            "country": ["Y"],
        }
    )
    t = tracks_payload(m, c, points=5)
    assert t["outlines"]["x"]["season"] == 2025 and len(t["outlines"]["x"]["x"]) == 5
    assert t["locations"]["x"]["lat"] == 1.5


def test_rating_scale_and_tiers():
    assert rating(0.0, 1.0) == 75
    assert rating(-2.0, 1.0) == 91  # two grid SDs better
    assert rating(-10.0, 1.0) == 99 and rating(10.0, 1.0) == 40
    assert tier(91) == "Elite" and tier(75) == "Good" and tier(55) == "Below average"


def test_podium_why_facts_compare_neighbours():
    rows = [
        {
            "driver_id": d,
            "full_name": d.title(),
            "team_name": "T",
            "p_win": w,
            "p_podium": 0.5,
            "p_dnf": 0.1,
        }
        for d, w in [("a", 0.3), ("b", 0.25), ("c", 0.2), ("d", 0.1)]
    ]
    race = {"event": {"event_name": "GP"}, "forecasts": {"post_quali": rows}}
    traits = [
        {
            "driver_id": "b",
            "traits": [
                {"trait": "race_pace", "grid_rank": 2, "grid_size": 22},
                {"trait": "starts", "grid_rank": 15, "grid_size": 22},
            ],
        }
    ]
    f = podium_why_facts(race, "post_quali", 2, traits)
    assert f["driver"]["driver"] == "B" and f["driver_ahead"]["driver"] == "A"
    assert f["driver_behind"]["driver"] == "C"
    assert f["best_traits_by_grid_rank"][0]["grid_rank"] == 2
    assert podium_why_facts(race, "post_quali", 3, traits)["this_driver_is"] == "third favourite"


def test_pit_lane_traced_from_stops():
    import numpy as np

    from f1_forecast.predict.careers import pit_lane

    # a square-ish track 1000 m round (metres); pit lane 15 m inside the straight y = 0
    s = np.arange(0, 1000, 5.0)
    x = np.where(s < 250, s, np.where(s < 500, 250, np.where(s < 750, 750 - s, 0)))
    y = np.where(s < 250, 0, np.where(s < 500, s - 250, np.where(s < 750, 250, 1000 - s)))
    track = pd.DataFrame({"s_m": s, "x_m": x, "y_m": y})
    rows = []
    for car in range(5):
        for k, px in enumerate(np.arange(-20, 230, 2.0)):
            off = 15 if 20 <= px <= 200 else 0  # on track before and after the lane
            rows.append({"car_number": car, "lap": 10, "dt": k, "x": px * 10, "y": off * 10})
    lane = pit_lane(pd.DataFrame(rows), track)
    assert lane and lane["stops"] == 5
    mid = len(lane["y"]) // 2
    assert 13 <= lane["y"][mid] <= 17  # the lane, not the straight
    for i in (0, -1):  # joined to the track at both ends
        assert np.hypot(x - lane["x"][i], y - lane["y"][i]).min() < 1
    assert pit_lane(pd.DataFrame(rows[:10]), track) is None  # too few stops
