"""The AI news reader: turns FIA documents and headlines into structured facts.

Three readers, all on the fast model, each answer checked in code before it is kept:

* :func:`read_upgrades`: a "Car Presentation Submissions" document -> per team, every new
  part with its car area and the FIA's reason (performance / circuit specific /
  reliability). Check: every part name must appear in the document, every team must be on
  that season's grid, and part numbers must run 1..n per team.
* :func:`read_penalty`: a stewards' decision that mentions the grid or a pit-lane start ->
  who, what penalty, how many places, this race or the next. Check: the driver must be on
  the grid; the decision line quoted must be in the document; any number of places must
  appear in it.
* :func:`tag_headlines`: batches of headlines -> only the ones about an injury or illness,
  a driver change, a car upgrade, a grid penalty, a reliability problem or a team change,
  with the driver/team they're about. Check: ids from the batch, names from the grid.

A wrong answer gets one retry with the problems named; still wrong -> nothing is kept
(``None`` / no tag). Results are landed as Parquet next to the sources (``ai/...``), one
output file per input file, so nothing is read twice::

    ai/upgrades/<season>/<event>/<doc id>.parquet       one row per part (or a "none" row)
    ai/penalties/<season>/<event>/<doc id>.parquet      one row per decision
    ai/news_tags/<source>/<input file path>.parquet     one row per tagged headline
"""

from __future__ import annotations

import json
import logging
import re
from collections.abc import Callable
from typing import Any, Literal, TypeVar

from pydantic import BaseModel, Field

from f1_forecast.ai.llm import FAST_MODEL, Spend

log = logging.getLogger(__name__)

T = TypeVar("T", bound=BaseModel)

EXTRACT_VERSION = "x1"  # bump when a prompt or schema changes (outputs are re-made)

Area = Literal[
    "front_wing",
    "nose",
    "rear_wing",
    "beam_wing",
    "floor",
    "diffuser",
    "sidepods",
    "engine_cover",
    "bodywork",
    "cooling",
    "suspension",
    "brakes",
    "halo_mirrors",
    "other",
]
Reason = Literal["performance", "circuit_specific", "reliability", "other"]


def norm(s: str) -> str:
    """Lower case, one kind of dash and quote, single spaces (for "appears in" checks)."""
    s = s.lower().replace("–", "-").replace("—", "-").replace("’", "'").replace("*", "")
    return re.sub(r"\s+", " ", s).strip()


def ask(
    client: Any,
    spend: Spend,
    *,
    what: str,
    system: str,
    prompt: str,
    schema: type[T],
    problems: Callable[[T], list[str]],
    max_tokens: int = 8000,
) -> T | None:
    """One structured answer from the fast model, checked by ``problems``; one retry."""
    messages: list[dict] = [{"role": "user", "content": prompt}]
    for attempt in range(2):
        spend.check()
        resp = client.messages.parse(
            model=FAST_MODEL,
            max_tokens=max_tokens,
            system=system,
            messages=messages,
            output_format=schema,
            output_config={"effort": "low"},
        )
        spend.add(FAST_MODEL, resp.usage, what)
        out = resp.parsed_output
        if resp.stop_reason != "end_turn" or out is None:
            log.warning("%s: stopped with %s", what, resp.stop_reason)
            return None
        bad = problems(out)
        if not bad:
            return out
        log.info("%s: attempt %d rejected: %s", what, attempt + 1, bad[:5])
        messages = [
            *messages,
            {"role": "assistant", "content": out.model_dump_json()},
            {
                "role": "user",
                "content": "Problems with your answer:\n- "
                + "\n- ".join(bad[:20])
                + "\nAnswer again, fixing them. Use only what the document says.",
            },
        ]
    log.warning("%s: dropped after two attempts", what)
    return None


# --------------------------------------------------------------------------- upgrades


class Part(BaseModel):
    number: int = Field(description="The row number in the team's table (1, 2, ...)")
    component: str = Field(description="'Updated component' exactly as written")
    area: Area
    reason: Reason = Field(description="From 'Primary reason for update'")
    reason_detail: str = Field(description="'Primary reason for update' exactly as written")
    summary: str = Field(description="What changed and why, at most 20 words, own words")


class TeamParts(BaseModel):
    team_as_written: str
    constructor_id: str = Field(description="From the list given; 'unknown' if none fits")
    parts: list[Part] = Field(description="Empty if the team submitted no updates")


class CarPresentation(BaseModel):
    teams: list[TeamParts]


UPGRADES_SYSTEM = """You read the FIA's "Car Presentation Submissions" document for one \
Formula 1 race weekend. For each team it has a table of updated car parts with columns: \
updated component, primary reason for update, geometric differences, description. Some \
teams submitted no updates. Report every team in the document and every row of its table, \
copying the component name and the primary reason exactly as written. Map each team to \
one constructor_id from the list given. Classify each part's car area (brake ducts and \
"front/rear corner" parts are brakes; suspension fairings are suspension), and its reason: \
"Performance - ..." -> performance; "Circuit specific - ..." -> circuit_specific; \
"Reliability" -> reliability."""


def read_upgrades(
    client: Any, spend: Spend, pages: list[str], teams: list[dict], what: str
) -> CarPresentation | None:
    text = "\n\n".join(f"[page {i + 1}]\n{p.strip()}" for i, p in enumerate(pages) if p.strip())
    doc = norm(text)
    ids = {t["constructor_id"] for t in teams}

    def problems(out: CarPresentation) -> list[str]:
        bad = []
        for t in out.teams:
            if t.constructor_id not in ids:
                bad.append(f"constructor_id {t.constructor_id!r} is not in the list")
            for i, p in enumerate(t.parts, 1):
                if p.number != i:
                    bad.append(f"{t.team_as_written}: parts must be numbered 1..n in order")
                    break
            for p in t.parts:
                if norm(p.component) not in doc:
                    bad.append(f"{t.team_as_written}: component {p.component!r} not in the text")
        seen = [t.constructor_id for t in out.teams]
        dup = {c for c in seen if seen.count(c) > 1}
        if dup:
            bad.append(f"teams listed twice: {sorted(dup)}")
        return bad

    return ask(
        client,
        spend,
        what=what,
        system=UPGRADES_SYSTEM,
        prompt=f"Teams (constructor_id, name): {json.dumps(teams)}\n\n<document>\n{text}\n"
        "</document>",
        schema=CarPresentation,
        problems=problems,
        max_tokens=16000,
    )


def upgrade_rows(out: CarPresentation, meta: dict) -> list[dict]:
    """One row per part; a team without parts gets one row with ``n_parts`` 0."""
    rows = []
    for t in out.teams:
        base = {**meta, "constructor_id": t.constructor_id, "team_as_written": t.team_as_written}
        if not t.parts:
            rows.append({**base, "n_parts": 0})
        for p in t.parts:
            rows.append({**base, "n_parts": len(t.parts), **p.model_dump()})
    return rows


# --------------------------------------------------------------------------- penalties

PENALTY_HINT = re.compile(r"grid|pit ?lane start|start from the pit", re.I)


def may_be_grid_penalty(text: str) -> bool:
    """Cheap filter: only decisions whose Decision part mentions the grid / pit-lane start."""
    m = re.search(r"\bDecision\b(.*?)(\bReason\b|$)", text, re.S)
    return bool(PENALTY_HINT.search(m.group(1) if m else text))


class Penalty(BaseModel):
    driver_id: str = Field(description="From the list given; 'unknown' if none fits")
    kind: Literal[
        "grid_places",
        "back_of_grid",
        "pit_lane_start",
        "time_penalty",
        "reprimand",
        "fine",
        "no_action",
        "other",
    ]
    grid_places: int | None = Field(description="Number of grid places, only for grid_places")
    applies_to: Literal["next_race_start", "next_sprint_start", "not_a_grid_penalty"] = Field(
        description="The next start after this decision it applies to (this may be the "
        "race of this same weekend)"
    )
    reason: str = Field(description="Why, at most 12 words, own words")
    decision_quote: str = Field(description="The 'Decision' line copied exactly")


class Decision(BaseModel):
    penalties: list[Penalty] = Field(description="Usually one; one per driver penalised")


PENALTY_SYSTEM = """You read one FIA stewards' decision from a Formula 1 weekend. Report \
the decision for each driver it concerns: the penalty kind, the number of grid places if \
it is a grid place penalty, and whether it applies to the next race start or the next \
sprint start after the decision (the FIA's "the next Race in which the driver \
participates" is next_race_start, even if that race is later this same weekend). A \
penalty that is not about the starting grid (time penalty, fine, reprimand, no action) \
has applies_to = not_a_grid_penalty. Copy the Decision line exactly. Use driver_ids from \
the list given."""


def read_penalty(
    client: Any, spend: Spend, text: str, drivers: list[dict], what: str
) -> Decision | None:
    doc = norm(text)
    ids = {d["driver_id"] for d in drivers}

    def problems(out: Decision) -> list[str]:
        bad = []
        for p in out.penalties:
            if p.driver_id not in ids:
                bad.append(f"driver_id {p.driver_id!r} is not in the list")
            if norm(p.decision_quote)[:60] not in doc:
                bad.append(f"decision_quote {p.decision_quote!r} is not in the document")
            if p.kind == "grid_places" and (
                p.grid_places is None or str(p.grid_places) not in p.decision_quote
            ):
                bad.append("grid_places must be a number that appears in the decision")
        return bad

    return ask(
        client,
        spend,
        what=what,
        system=PENALTY_SYSTEM,
        prompt=f"Drivers (driver_id, name, car number, team): {json.dumps(drivers)}\n\n"
        f"<decision>\n{text}\n</decision>",
        schema=Decision,
        problems=problems,
        max_tokens=3000,
    )


# --------------------------------------------------------------------------- headlines

TAG_KINDS = (
    "injury_illness",
    "driver_change",
    "car_upgrade",
    "grid_penalty",
    "reliability_problem",
    "team_change",
)


class Tag(BaseModel):
    id: int
    kind: Literal[
        "injury_illness",
        "driver_change",
        "car_upgrade",
        "grid_penalty",
        "reliability_problem",
        "team_change",
    ]
    driver_id: str | None = Field(description="From the list, or null")
    constructor_id: str | None = Field(description="From the list, or null")


class Tags(BaseModel):
    tags: list[Tag] = Field(description="Only the headlines that fit a kind; skip the rest")


TAG_SYSTEM = """You sort Formula 1 news headlines. Tag ONLY headlines that report, for a \
current F1 driver or team: an injury or illness (injury_illness); a driver missing a race \
or being replaced, a stand-in or reserve driving (driver_change); new car parts or an \
upgrade package (car_upgrade); a grid penalty or pit-lane start, including engine/gearbox \
penalties (grid_penalty); an engine, gearbox or other reliability problem (\
reliability_problem); a team principal or key technical staff change (team_change). Skip \
everything else: opinion, interviews, results, rumours about future seasons, other \
series (F2, F3, IndyCar...). Use driver_id / constructor_id from the lists, or null. \
Most headlines get no tag."""

TAG_BATCH = 150


def tag_headlines(
    client: Any,
    spend: Spend,
    headlines: list[tuple[int, str]],
    drivers: list[dict],
    teams: list[dict],
    what: str,
) -> list[Tag]:
    """Tags for the headlines that fit a kind (batched; a failed batch tags nothing)."""
    dids = {d["driver_id"] for d in drivers}
    cids = {t["constructor_id"] for t in teams}
    out: list[Tag] = []
    for start in range(0, len(headlines), TAG_BATCH):
        batch = headlines[start : start + TAG_BATCH]
        valid = {i for i, _ in batch}

        def problems(res: Tags, valid=valid) -> list[str]:
            bad = []
            for t in res.tags:
                if t.id not in valid:
                    bad.append(f"id {t.id} is not in this batch")
                if t.driver_id is not None and t.driver_id not in dids:
                    bad.append(f"driver_id {t.driver_id!r} is not in the list")
                if t.constructor_id is not None and t.constructor_id not in cids:
                    bad.append(f"constructor_id {t.constructor_id!r} is not in the list")
            return bad

        lines = "\n".join(f"{i}\t{h}" for i, h in batch)
        res = ask(
            client,
            spend,
            what=f"{what}[{start}]",
            system=TAG_SYSTEM,
            prompt=f"Drivers: {json.dumps([[d['driver_id'], d['name']] for d in drivers])}\n"
            f"Teams: {json.dumps([[t['constructor_id'], t['name']] for t in teams])}\n\n"
            f"Headlines (id<TAB>headline):\n{lines}",
            schema=Tags,
            problems=problems,
            max_tokens=6000,
        )
        if res is not None:
            out += res.tags
    return out
