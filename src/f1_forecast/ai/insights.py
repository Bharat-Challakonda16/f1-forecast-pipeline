"""Write the AI texts for the app (``site_data/insights.json``) from the published facts.

Run after ``predict.live`` (same ``--out`` folder)::

    python -m f1_forecast.ai.insights --out site_data --previous prev_insights.json

- A text is only (re)written when its facts changed: the previous run's texts are reused
  by fact hash, so a quiet day costs nothing.
- One run never spends more than ``llm.RUN_BUDGET_USD``; what doesn't fit keeps the old text.
- A text whose numbers don't match the facts (after one retry) is dropped, never shown.
- Without ``ANTHROPIC_API_KEY`` (or on any API error) the previous texts are kept and the
  site works as before.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import logging
import os
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

from pydantic import BaseModel, Field

from f1_forecast.ai import facts as fx
from f1_forecast.ai.llm import WRITER_MODEL, BudgetExceededError, Spend, write

log = logging.getLogger(__name__)
MAX_REVIEWS = 30


class RaceBrief(BaseModel):
    headline: str = Field(description="One punchy line, at most 12 words")
    body: str = Field(description="Two short paragraphs, 90-130 words in total")
    key_points: list[str] = Field(description="Exactly 3 short bullet points")


class PodiumWhy(BaseModel):
    headline: str = Field(description="One line, at most 10 words")
    body: str = Field(description="Two or three short sentences, 35-70 words in total")


class Review(BaseModel):
    headline: str = Field(description="One line, at most 12 words")
    verdict: str = Field(description="One of: good call, mixed, missed")
    body: str = Field(description="One or two short paragraphs, 80-130 words in total")


class TitleText(BaseModel):
    headline: str = Field(description="One line, at most 14 words")
    body: str = Field(description="One short paragraph, 50-110 words")


class DriverCard(BaseModel):
    summary: str = Field(description="One sentence describing the driver's profile")
    strengths: list[str] = Field(description="0-3 short phrases")
    weaknesses: list[str] = Field(description="0-3 short phrases")
    uncertainty: str = Field(description="One sentence on what the data can't tell yet")


BRIEF = """Write a race preview for the app's Next race page, from the forecast below \
("forecast_made" says what was known). Lead with the favourite and the main challengers, \
mention what the weather means if it matters (low wet chance: say rain is unlikely), and \
if "biggest_changes" is present explain who moved since the earlier stage. End with one \
driver worth watching. key_points: three short facts a fan would remember."""

WHY = """Explain to a fan, in a popup on the race podium, why this driver is where the \
model has them ("this_driver_is"). Use only the facts: compare with "driver_ahead" and \
"driver_behind" (e.g. a higher retirement risk, a better pole chance), and mention one \
strength or weakness from the traits by grid rank. These are chances from simulations, \
not certainties: never say the driver will finish in a position. Plain words, no lists."""

REVIEW = """Write an after-race review: how did the model's forecasts compare with what \
happened? Name the winner, say what the favourite at each stage did, whether the winner \
was rated highly, and the biggest surprise. verdict: "good call" if the latest stage's \
favourite won or the podium was mostly picked, "missed" if the winner was rated low at \
every stage, else "mixed". Honest, no excuses; luck is part of racing."""

TITLE = """Explain the state of this championship for fans. If it is decided, say who won \
it and then cover the places still open (2nd, 3rd) if any. Otherwise explain who can \
still win and what it takes, using the conditional chances (if they win / if they miss \
the podium at the next race). Places with "settled": true are effectively decided."""

CARD = """Write a short scouting card for this driver from their ratings. Strengths: the \
"strengths" traits, weaknesses: the "weaknesses" traits, each as a short phrase (you may add \
the rating or grid rank). Make the summary characterise the driver (e.g. "a qualifying \
specialist who is weaker on tyres"), not list traits. uncertainty: if few_races_of_data is \
true, say the ratings can still move a lot; otherwise say which rating is closest to the \
grid average. The only numbers you may use are ratings and grid ranks."""


def digest(obj: Any) -> str:
    return hashlib.sha256(json.dumps(obj, sort_keys=True, default=str).encode()).hexdigest()[:16]


def _load(path: Path) -> Any:
    return json.loads(path.read_text(encoding="utf-8")) if path.exists() else None


class Writer:
    """Writes one text if its facts changed, else reuses the previous one."""

    def __init__(self, client: Any, spend: Spend, previous: dict) -> None:
        self.client, self.spend, self.previous = client, spend, previous
        self.written = self.reused = self.failed = 0

    def get(self, key: str, facts: dict, instructions: str, schema: type[BaseModel]) -> dict | None:
        h = digest(facts)
        old = self.previous.get(key)
        if old and old.get("facts_hash") == h:
            self.reused += 1
            return old
        if self.client is None:
            return old  # no key: keep whatever we had
        try:
            out = write(
                self.client,
                self.spend,
                what=key,
                instructions=instructions,
                facts=facts,
                schema=schema,
            )
        except BudgetExceededError:
            log.warning("budget reached: keeping the previous text for %s", key)
            return old
        except Exception as exc:  # any API problem: keep the site working
            log.warning("%s: %s", key, exc)
            self.failed += 1
            return old
        if out is None:
            self.failed += 1
            return None  # couldn't be made correct: show nothing rather than something wrong
        self.written += 1
        return {
            **out.model_dump(),
            "facts_hash": h,
            "model": WRITER_MODEL,
            "written_at": datetime.now(UTC).isoformat(timespec="seconds"),
        }


def flatten(previous: dict | None) -> dict[str, dict]:
    """Previous insights.json -> {key: text} for reuse."""
    out: dict[str, dict] = {}
    if not previous:
        return out
    for stage, t in (previous.get("race_brief", {}).get("stages") or {}).items():
        out[f"brief:{previous['race_brief'].get('event')}:{stage}"] = t
    pw = previous.get("podium_why") or {}
    for stage, by_driver in (pw.get("stages") or {}).items():
        for d, t in by_driver.items():
            out[f"why:{pw.get('event')}:{stage}:{d}"] = t
    for r in previous.get("reviews") or []:
        out[f"review:{r.get('race')}"] = r
    for kind, t in (previous.get("title") or {}).items():
        out[f"title:{kind}"] = t
    for d, t in (previous.get("drivers") or {}).items():
        out[f"driver:{d}"] = t
    return out


def build(out_dir: Path, previous: dict | None, client: Any, spend: Spend) -> dict:
    race = _load(out_dir / "next_race.json")
    season = _load(out_dir / "season.json") or {}
    drivers = _load(out_dir / "drivers.json") or []
    reviews = _load(out_dir / "reviews.json") or []
    meta = _load(out_dir / "meta.json") or {}
    w = Writer(client, spend, flatten(previous))
    result: dict[str, Any] = {}

    # 1. race brief, one per stage
    if race:
        event = f"{race['event']['season']} {race['event']['event_name']}"
        stages = {}
        for s in race["stages"]:
            facts = fx.race_brief_facts(race, s["stage"], meta.get("sims", 10000))
            t = w.get(f"brief:{event}:{s['stage']}", facts, BRIEF, RaceBrief)
            if t:
                stages[s["stage"]] = t
        result["race_brief"] = {"event": event, "stages": stages}

        # 1b. the podium popups: why each of the top 3 (by win chance) is there, per stage
        why: dict[str, dict] = {}
        for s in race["stages"]:
            rows = sorted(race["forecasts"][s["stage"]], key=lambda r: -(r.get("p_win") or 0))
            for place in (1, 2, 3):
                facts = fx.podium_why_facts(race, s["stage"], place, drivers)
                if facts is None:
                    continue
                d = rows[place - 1]["driver_id"]
                t = w.get(f"why:{event}:{s['stage']}:{d}", facts, WHY, PodiumWhy)
                if t:
                    why.setdefault(s["stage"], {})[d] = t
        result["podium_why"] = {"event": event, "stages": why}

    # 2. after-race reviews: the newest is written, older ones carried over
    kept = [r for r in (previous or {}).get("reviews", []) if r.get("race")]
    for rf in reviews:
        facts = fx.review_text_facts(rf)
        t = w.get(f"review:{rf['race']}", facts, REVIEW, Review)
        if t:
            kept = [r for r in kept if r.get("race") != rf["race"]]
            kept.insert(0, {**t, "race": rf["race"], "race_date": rf.get("race_date")})
    result["reviews"] = sorted(kept, key=lambda r: r.get("race_date") or "", reverse=True)[
        :MAX_REVIEWS
    ]

    # 3. title scenarios
    names = season.get("names", {})
    result["title"] = {}
    for kind, scen in (season.get("scenarios") or {}).items():
        t = w.get(f"title:{kind}", fx.title_facts(scen, names), TITLE, TitleText)
        if t:
            result["title"][kind] = t

    # 4. driver cards
    result["drivers"] = {}
    for d in drivers:
        t = w.get(f"driver:{d['driver_id']}", fx.driver_card_facts(d), CARD, DriverCard)
        if t:
            result["drivers"][d["driver_id"]] = t

    result["generated_at"] = datetime.now(UTC).isoformat(timespec="seconds")
    result["run"] = {
        "written": w.written,
        "reused": w.reused,
        "failed": w.failed,
        "usd": round(spend.usd, 4),
        "calls": spend.calls,
    }
    return result


def make_client() -> Any:
    if not os.environ.get("ANTHROPIC_API_KEY"):
        log.warning("ANTHROPIC_API_KEY not set: keeping previous texts")
        return None
    import anthropic

    return anthropic.Anthropic(max_retries=3, timeout=120.0)


def main(argv: list[str] | None = None) -> None:
    p = argparse.ArgumentParser(description="Write the AI texts for the app.")
    p.add_argument("--out", type=Path, default=Path("site_data"))
    p.add_argument("--previous", type=Path, help="Last published insights.json, for reuse")
    args = p.parse_args(argv)
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
    from dotenv import load_dotenv

    load_dotenv()  # local runs: a gitignored .env in the repo; CI: GitHub secret
    previous = _load(args.previous) if args.previous else None
    result = build(args.out, previous, make_client(), Spend())
    (args.out / "insights.json").write_text(json.dumps(result, indent=1), encoding="utf-8")
    print(json.dumps(result["run"] | {"calls": len(result["run"]["calls"])}, indent=1))


if __name__ == "__main__":
    main()
