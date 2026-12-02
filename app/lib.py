"""Shared helpers for the Streamlit app: load the published JSON, common page furniture."""

from __future__ import annotations

import json
import sys
from datetime import UTC, datetime
from pathlib import Path

import pandas as pd
import streamlit as st

ROOT = Path(__file__).resolve().parent.parent
DATA_DIR = ROOT / "site_data"
# the simulator and AI code (src/f1_forecast) run inside the app for the what-if lab
if str(ROOT / "src") not in sys.path:
    sys.path.insert(0, str(ROOT / "src"))

DISCLAIMER = (
    "Unofficial fan project, not affiliated with Formula 1, the FIA or any team. "
    "Probabilities from a statistical model: for fun, not for betting."
)


@st.cache_data(ttl=600)
def load(name: str):
    f = DATA_DIR / f"{name}.json"
    if not f.exists():
        return None
    return json.loads(f.read_text(encoding="utf-8"))


def setup(title: str) -> dict | None:
    st.set_page_config(page_title=f"{title} · Grid Oracle", layout="wide")
    meta = load("meta")
    if meta is None:
        st.error("No forecast published yet. Run `python -m f1_forecast.predict.live`.")
        st.stop()
    return meta


def footer(meta: dict) -> None:
    st.divider()
    st.caption(
        f"Updated {meta['generated_at'].replace('T', ' ').rstrip('Z')} UTC · model "
        f"{meta['model_version']} · {meta['sims']:,} simulations per stage. {DISCLAIMER}"
    )


def pct_column(label: str, help_text: str | None = None):
    return st.column_config.ProgressColumn(
        label, help=help_text, format="%.0f%%", min_value=0, max_value=100
    )


def frame(rows: list[dict]) -> pd.DataFrame:
    return pd.DataFrame(rows)


AI_NOTE = (
    "Written by AI (Claude) from the forecast's own numbers. Every number in the text is "
    "checked against our data before it is published."
)


def insights() -> dict:
    """AI texts (empty if not written yet or the AI step was skipped)."""
    return load("insights") or {}


def ai_text(t: dict | None, *, headline_level: str = "subheader") -> bool:
    """Show one AI text block (headline, body, optional bullet points). False if none."""
    if not t:
        return False
    with st.container(border=True):
        if t.get("headline"):
            getattr(st, headline_level)(t["headline"])
        st.markdown(t.get("body", ""))
        for k in t.get("key_points") or []:
            st.markdown(f"- {k}")
        st.caption(AI_NOTE)
    return True


# ---------------------------------------------------------------------- live AI features
SESSION_LIMIT = {"whatif": 5, "chat": 10, "replay": 10, "rules": 8}  # per visitor session
DAILY_LIMIT = {
    "whatif": 150,
    "chat": 300,
    "replay": 300,
    "rules": 200,
}  # whole site, per UTC day (per app process)


@st.cache_resource
def _daily_counter() -> dict:
    return {}


def allowance(feature: str) -> str | None:
    """None if this visitor may use ``feature`` once more (and counts it), else the reason."""
    used = st.session_state.setdefault(f"used_{feature}", 0)
    if used >= SESSION_LIMIT[feature]:
        return (
            f"You've used your {SESSION_LIMIT[feature]} tries for this visit. Thanks for playing!"
        )
    day = datetime.now(UTC).date().isoformat()
    counter = _daily_counter()
    if counter.get((feature, day), 0) >= DAILY_LIMIT[feature]:
        return "The site's daily limit for this feature is reached. Try again tomorrow."
    counter[(feature, day)] = counter.get((feature, day), 0) + 1
    st.session_state[f"used_{feature}"] = used + 1
    return None


def ai_client():
    """Anthropic client from the app's secrets, or None if AI is not set up here."""
    import os

    try:
        key = st.secrets["ANTHROPIC_API_KEY"]
    except Exception:
        # local runs: the project's gitignored .env
        from dotenv import load_dotenv

        load_dotenv(ROOT / ".env")
        key = os.environ.get("ANTHROPIC_API_KEY")
    if not key:
        return None
    import anthropic

    return anthropic.Anthropic(api_key=key, max_retries=2, timeout=60.0)


@st.cache_resource
def sim_bundle(generated_at: str):
    """The next race's simulation inputs (cached per forecast run)."""
    from f1_forecast.sim.scenario import Bundle

    d = load("sim_inputs")
    return Bundle.from_dict(d) if d else None
