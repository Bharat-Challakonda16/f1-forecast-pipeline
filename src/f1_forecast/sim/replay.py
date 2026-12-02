"""Key moments of one simulated race (from a lap-by-lap replay), for the app's race
replay and its AI commentary. Pure bookkeeping: every event is read off the simulation.

Positions in a replay are 0-based ranks per lap (retired cars sink to the back); laps in
the events are race laps (lap 1 = the start).
"""

from __future__ import annotations

from typing import Any

MAX_EVENTS = 14


def positions_table(rep: dict) -> list[dict]:
    """Long table for the chart: lap, driver index, position (1 = leader), running."""
    n = len(rep["driver_ids"])
    rows = [{"lap": 0, "i": i, "pos": int(rep["grid"][i]), "running": True} for i in range(n)]
    out_lap = {i: 1 for i in rep.get("out_lap1", [])}
    rows += [
        {"lap": 1, "i": i, "pos": int(rep["lap1"][i]) + 1, "running": i not in out_lap}
        for i in range(n)
    ]
    for k, out in enumerate(rep["out"]):
        for i in out:
            out_lap.setdefault(i, k + 2)
    for k, pos in enumerate(rep["positions"]):
        lap = k + 2
        for i in range(n):
            running = out_lap.get(i, 10**6) > lap
            rows.append({"lap": lap, "i": i, "pos": int(pos[i]) + 1, "running": running})
    return rows


def key_events(rep: dict, names: dict[str, str]) -> list[dict[str, Any]]:
    """The race's main moments, in lap order, at most ``MAX_EVENTS`` (the finish and the
    start always kept)."""
    ids = rep["driver_ids"]

    def nm(i: int) -> str:
        return names.get(ids[i], ids[i])

    ev: list[dict[str, Any]] = []
    grid = rep["grid"]
    lap1 = [p + 1 for p in rep["lap1"]]
    pole = grid.index(1)
    leader1 = lap1.index(1)
    ev.append(
        {
            "lap": 1,
            "type": "start",
            "text_facts": {
                "pole_sitter": nm(pole),
                "leader_after_lap_1": nm(leader1),
                "big_starts": [
                    {"driver": nm(i), "grid": grid[i], "after_lap_1": lap1[i]}
                    for i in range(len(ids))
                    if grid[i] - lap1[i] >= 3 and lap1[i] <= 10
                ][:3],
            },
            "weight": 10,
        }
    )
    if rep.get("wet"):
        ev.append(
            {"lap": 1, "type": "weather", "text_facts": {"conditions": "wet race"}, "weight": 9}
        )

    pos_by_lap = [lap1] + [[p + 1 for p in ps] for ps in rep["positions"]]
    leaders = [row.index(1) for row in pos_by_lap]
    sc, vsc = rep["sc"], rep.get("vsc", [False] * len(rep["sc"]))
    k = 0
    while k < len(sc):  # neutralisation periods
        if sc[k]:
            start = k
            while k < len(sc) and sc[k]:
                k += 1
            kind = "virtual safety car" if vsc[start] else "safety car"
            ev.append(
                {
                    "lap": start + 2,
                    "type": "neutralised",
                    "text_facts": {"kind": kind, "from_lap": start + 2, "to_lap": k + 1},
                    "weight": 8,
                }
            )
        k += 1
    for k in range(1, len(leaders)):
        if leaders[k] != leaders[k - 1]:
            lap = k + 1
            # the lap of leaders[k] is k + 1; pit stops are recorded from lap 2 (index 0)
            pitted = leaders[k - 1] in rep["pits"][k - 1]
            ev.append(
                {
                    "lap": lap,
                    "type": "lead_change",
                    "text_facts": {
                        "new_leader": nm(leaders[k]),
                        "previous_leader": nm(leaders[k - 1]),
                        "because_previous_leader_pitted": pitted,
                    },
                    "weight": 7 if not pitted else 4,
                }
            )
    cause = {1: "mechanical failure", 2: "crash"}
    for i in rep.get("out_lap1", []):
        ev.append(
            {
                "lap": 1,
                "type": "retirement",
                "text_facts": {"driver": nm(i), "cause": "first-lap crash", "was_running": None},
                "weight": 6,
            }
        )
    for k, out in enumerate(rep["out"]):
        for i in out:
            ev.append(
                {
                    "lap": k + 2,
                    "type": "retirement",
                    "text_facts": {
                        "driver": nm(i),
                        "cause": cause.get(rep["dnf_cause"][i], "retired"),
                        "was_running": pos_by_lap[k][i] if k < len(pos_by_lap) else None,
                    },
                    "weight": 6 if pos_by_lap[min(k, len(pos_by_lap) - 1)][i] <= 6 else 3,
                }
            )
    for k, pits in enumerate(rep["pits"]):
        for i in pits:
            before = pos_by_lap[k][i]
            if before <= 3:
                ev.append(
                    {
                        "lap": k + 2,
                        "type": "pit_stop",
                        "text_facts": {
                            "driver": nm(i),
                            "running": before,
                            "under_safety_car": bool(sc[k]),
                        },
                        "weight": 5 if sc[k] else 3,
                    }
                )
    final = rep["final"]
    podium = sorted(range(len(ids)), key=lambda i: final[i])[:3]
    ev.append(
        {
            "lap": len(pos_by_lap),
            "type": "finish",
            "text_facts": {
                "winner": nm(podium[0]),
                "winner_started": grid[podium[0]],
                "podium": [nm(i) for i in podium],
                "winner_strategy": rep["strategy"][podium[0]],
            },
            "weight": 10,
        }
    )
    keep = sorted(ev, key=lambda e: -e["weight"])[:MAX_EVENTS]
    return sorted(keep, key=lambda e: (e["lap"], -e["weight"]))


def plain_lines(events: list[dict]) -> list[tuple[int, str]]:
    """Template commentary (no AI): the site uses it when AI commentary is off."""
    out = []
    for e in events:
        f, lap = e["text_facts"], e["lap"]
        t = e["type"]
        if t == "start":
            out.append(
                (
                    lap,
                    f"Lights out! {f['pole_sitter']} starts from pole; "
                    f"{f['leader_after_lap_1']} leads after lap 1.",
                )
            )
        elif t == "weather":
            out.append((lap, "It's a wet race."))
        elif t == "neutralised":
            out.append(
                (lap, f"{f['kind'].capitalize()} from lap {f['from_lap']} to " f"{f['to_lap']}.")
            )
        elif t == "lead_change":
            why = " as the leader pits" if f["because_previous_leader_pitted"] else ""
            out.append(
                (lap, f"{f['new_leader']} takes the lead from " f"{f['previous_leader']}{why}.")
            )
        elif t == "retirement":
            out.append((lap, f"{f['driver']} is out: {f['cause']}."))
        elif t == "pit_stop":
            sc = " under the safety car" if f["under_safety_car"] else ""
            out.append((lap, f"{f['driver']} pits from P{f['running']}{sc}."))
        elif t == "finish":
            out.append(
                (
                    lap,
                    f"Chequered flag: {f['winner']} wins from P{f['winner_started']}! "
                    f"Podium: {', '.join(f['podium'])}.",
                )
            )
    return out
