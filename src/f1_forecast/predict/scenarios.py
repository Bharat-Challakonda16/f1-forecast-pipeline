"""Title scenarios: who can still finish where in the championships, and what it takes.

Pure arithmetic on the season simulation (``sim/season.py``), no AI: every number here is
counted from the simulated seasons or follows from the points system. The AI layer only
puts these facts into words.

For each championship and each of the top three places still open:

- ``decided``: the leader can no longer be caught (lead > the most points anyone behind can
  still score), from the points system, not from the simulations.
- contenders with their chance of finishing in that place (>= ``MIN_SHARE``).
- for the title: each contender's chance if they win the next race / if they finish off the
  podium (or retire) there, and the chance the title is settled at the next event.
"""

from __future__ import annotations

import numpy as np

GP_MAX = {"drivers": 25.0, "constructors": 25.0 + 18.0}  # no fastest-lap point since 2025
SPRINT_MAX = {"drivers": 8.0, "constructors": 8.0 + 7.0}
MIN_SHARE = 0.01  # contenders below 1% are not listed
CERTAIN = 0.995


def max_points_left(events: list[dict], kind: str) -> float:
    return float(
        sum(GP_MAX[kind] + (SPRINT_MAX[kind] if e.get("is_sprint") else 0.0) for e in events)
    )


def final_ranks(totals: np.ndarray, seed: int = 7) -> np.ndarray:
    """(sims, n) championship place per simulated season; ties broken at random."""
    jitter = np.random.default_rng(seed).random(totals.shape) * 1e-6
    return (-(totals + jitter)).argsort(axis=1).argsort(axis=1) + 1


def championship_scenarios(
    ids: list[str],
    current: np.ndarray,
    event_points: list[np.ndarray],
    events: list[dict],
    kind: str,
    next_positions: np.ndarray | None = None,
) -> dict:
    """``event_points``: per remaining event, (sims, n) points scored there. ``next_positions``
    (drivers only): (sims, n) finishing place at the next race (99 = retired)."""
    current = np.asarray(current, float)
    order = np.argsort(-current, kind="stable")
    left = max_points_left(events, kind)
    standings = [
        {
            "id": ids[i],
            "points": float(current[i]),
            "gap_to_leader": float(current[order[0]] - current[i]),
        }
        for i in order[:6]
    ]
    out: dict = {
        "kind": kind,
        "events_left": len(events),
        "max_points_left": left,
        "standings": standings,
        "places": [],
    }
    if not event_points:
        out["decided"] = True
        return out
    sims = event_points[0].shape[0]
    totals = current[None, :] + np.sum(event_points, axis=0)
    rank = final_ranks(totals)

    lead = current[order[0]] - (current[order[1]] if len(order) > 1 else 0.0)
    out["decided"] = bool(lead > left)
    if out["decided"]:
        out["champion"] = ids[order[0]]

    for place in (1, 2, 3):
        share = (rank == place).mean(axis=0)
        contenders = [
            {"id": ids[i], "share": float(share[i])}
            for i in np.argsort(-share)
            if share[i] >= MIN_SHARE
        ]
        entry = {
            "place": place,
            "settled": bool(contenders and contenders[0]["share"] >= CERTAIN),
            "contenders": contenders,
        }
        out["places"].append(entry)

    # title details: conditional on the next race, and settled there?
    if not out["decided"]:
        title = out["places"][0]
        if next_positions is not None:
            win_next = next_positions == 1
            off_podium = next_positions > 3
            for c in title["contenders"]:
                i = ids.index(c["id"])
                won, lost = win_next[:, i], off_podium[:, i]
                c["share_if_wins_next"] = float((rank[won, i] == 1).mean()) if won.any() else None
                c["share_if_off_podium_next"] = (
                    float((rank[lost, i] == 1).mean()) if lost.any() else None
                )
                c["sims_winning_next"] = float(won.mean())
        after = current[None, :] + event_points[0]
        left_after = max_points_left(events[1:], kind)
        top2 = np.sort(after, axis=1)[:, -2:]
        out["share_settled_at_next_event"] = float(((top2[:, 1] - top2[:, 0]) > left_after).mean())
        out["next_event"] = events[0].get("event_name")
    out["sims"] = int(sims)
    return out
