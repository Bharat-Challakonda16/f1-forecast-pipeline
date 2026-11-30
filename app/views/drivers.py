"""Drivers: each driver's traits as the model sees them, with an AI scouting card."""

from __future__ import annotations

import altair as alt
import pandas as pd
import streamlit as st
from lib import AI_NOTE, footer, insights, load, setup

meta = setup("Drivers")
st.title("Drivers")
st.markdown(
    "How the model rates each driver, trait by trait, against the rest of the current grid. "
    "These are the numbers the simulator uses."
)

TRAIT_LABEL = {
    "quali_pace": "Qualifying pace",
    "race_pace": "Race pace",
    "starts": "Starts",
    "tyre_wear": "Tyre management",
    "consistency": "Consistency",
    "error_rate": "Avoiding crashes",
    "wet_skill": "Wet weather",
}
COLOR = {
    "clearly better": "#1e7d45",
    "probably better": "#7cc49a",
    "not clear": "#9aa0a6",
    "probably worse": "#eea29d",
    "clearly worse": "#c0392b",
}

drivers = load("drivers") or []
if not drivers:
    st.info("Driver profiles appear after the next forecast run.")
    footer(meta)
    st.stop()

by_name = {d["full_name"]: d for d in drivers}
name = st.selectbox("Driver", sorted(by_name), index=0)
d = by_name[name]
st.markdown(f"**{d['full_name']}** · {d['team_name']}")

card = insights().get("drivers", {}).get(d["driver_id"])
if card:
    with st.container(border=True):
        st.markdown(card.get("summary", ""))
        c1, c2 = st.columns(2)
        with c1:
            st.markdown("**Strengths**")
            for s in card.get("strengths") or ["Nothing stands out clearly yet"]:
                st.markdown(f"- {s}")
        with c2:
            st.markdown("**Weaknesses**")
            for s in card.get("weaknesses") or ["Nothing stands out clearly yet"]:
                st.markdown(f"- {s}")
        if card.get("uncertainty"):
            st.markdown(f"*{card['uncertainty']}*")
        st.caption(AI_NOTE)

rows = []
for t in d["traits"]:
    if t.get("grid_rank") is None:
        continue
    n = t["grid_size"]
    rows.append(
        {
            "trait": TRAIT_LABEL.get(t["trait"], t["trait"]),
            "score": (n - t["grid_rank"] + 1) / n,  # 1 = best on the grid
            "rank": f"{t['grid_rank']} of {n}",
            "verdict": t["verdict"],
            "data": t["data"],
        }
    )
df = pd.DataFrame(rows)
chart = (
    alt.Chart(df)
    .mark_bar()
    .encode(
        x=alt.X(
            "score:Q",
            title="Rank on the current grid (right = best)",
            scale=alt.Scale(domain=[0, 1]),
            axis=alt.Axis(labels=False, ticks=False),
        ),
        y=alt.Y(
            "trait:N", sort=list(TRAIT_LABEL.values()), title=None, axis=alt.Axis(labelLimit=200)
        ),
        color=alt.Color(
            "verdict:N",
            scale=alt.Scale(domain=list(COLOR), range=list(COLOR.values())),
            legend=alt.Legend(title="Compared with an average driver", orient="bottom"),
        ),
        tooltip=[
            alt.Tooltip("trait:N", title="Trait"),
            alt.Tooltip("rank:N", title="Grid rank"),
            alt.Tooltip("verdict:N", title="Verdict"),
            alt.Tooltip("data:N", title="Evidence"),
        ],
    )
    .properties(height=32 * max(len(df), 1))
)
st.altair_chart(chart, width="stretch")
st.caption(
    "Compared with the average of the current grid: 'clearly' = 90% sure, 'probably' = 80% "
    "sure, grey = the data can't tell yet. Rookies start from the average and move as data "
    "arrives."
)
footer(meta)
