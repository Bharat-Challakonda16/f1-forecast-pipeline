"""Watch one simulated race lap by lap, with commentary on the key moments."""

from __future__ import annotations

import random
import time

import altair as alt
import pandas as pd
import streamlit as st
from lib import AI_NOTE, ai_client, allowance, footer, load, setup, sim_bundle

meta = setup("Watch a race")
race = load("next_race")
st.title("Watch a simulated race")
st.markdown(
    f"One of thousands of ways the **{race['event']['event_name']}** could go, as our "
    "simulator plays it out: starts, pit stops, safety cars, crashes and overtakes. Press "
    "the button again for a different race."
)

bundle = sim_bundle(meta["generated_at"])
if bundle is None:
    st.info("Race replays open after the next forecast run.")
    footer(meta)
    st.stop()


@st.cache_resource
def sample_races(generated_at: str, n: int = 200):
    from f1_forecast.sim.scenario import run

    return run(bundle, n, replays=n).races[bundle.stage].replays


colors = {
    r["driver_id"]: "#" + str(r.get("team_color") or "888888").lstrip("#")
    for r in race["forecasts"][race["latest_stage"]]
}

if st.button("🏁 Simulate a race", type="primary"):
    st.session_state["replay_i"] = random.randrange(200)
    st.session_state.pop("replay_commentary", None)
if "replay_i" not in st.session_state:
    st.stop()

from f1_forecast.sim.replay import key_events, positions_table  # noqa: E402

with st.spinner("Simulating..."):
    reps = sample_races(meta["generated_at"])
rep = reps[st.session_state["replay_i"]]
ids = rep["driver_ids"]
names = {i: bundle.names.get(i, i) for i in ids}
events = key_events(rep, bundle.names)
laps = len(rep["positions"]) + 1

# commentary: AI once per race (within the visitor's limit), else simple lines
if "replay_commentary" not in st.session_state:
    from f1_forecast.ai.commentary import commentary_facts, commentate, plain_lines

    lines, headline, by_ai = plain_lines(events), None, False
    client = ai_client()
    if client is not None and allowance("replay") is None:
        from f1_forecast.ai.llm import Spend

        try:
            c = commentate(
                client,
                Spend(limit_usd=0.02),
                commentary_facts(race["event"]["event_name"], laps, events),
            )
        except Exception:
            c = None
        if c:
            lines, headline, by_ai = [(x.lap, x.text) for x in c.lines], c.headline, True
    st.session_state["replay_commentary"] = (lines, headline, by_ai)
lines, headline, by_ai = st.session_state["replay_commentary"]
if headline:
    st.subheader(headline)

table = pd.DataFrame(positions_table(rep))
table["driver"] = table["i"].map(lambda i: names[ids[i]])
table["team_color"] = table["i"].map(lambda i: colors.get(ids[i], "#888888"))
order = [names[ids[i]] for i in sorted(range(len(ids)), key=lambda i: rep["final"][i])]

lap = st.slider("Lap", 0, laps, value=st.session_state.get("replay_lap", laps), key="replay_lap")
play = st.button("▶ Play the race")
chart_box, info_box = st.empty(), st.container()


def draw(upto: int) -> None:
    shown = table[(table["lap"] <= upto) & table["running"]]
    chart = (
        alt.Chart(shown)
        .mark_line(point=alt.OverlayMarkDef(size=12))
        .encode(
            x=alt.X("lap:Q", title="Lap", scale=alt.Scale(domain=[0, laps])),
            y=alt.Y("pos:Q", title="Position", scale=alt.Scale(domain=[len(ids), 1])),
            color=alt.Color(
                "driver:N",
                sort=order,
                scale=alt.Scale(
                    domain=order,
                    range=[
                        colors.get(i, "#888888")
                        for i in sorted(ids, key=lambda d: rep["final"][ids.index(d)])
                    ],
                ),
                legend=alt.Legend(title=None, orient="right", symbolLimit=30),
            ),
            detail="driver:N",
            tooltip=["driver:N", "lap:Q", "pos:Q"],
        )
        .properties(height=480)
    )
    chart_box.altair_chart(chart, width="stretch")


if play:
    for upto in range(0, laps + 1, 2):
        draw(upto)
        time.sleep(0.12)
    lap = laps
draw(lap)

with info_box:
    c1, c2 = st.columns([1, 2])
    with c1:
        st.markdown(f"**Order after lap {lap}**" if lap else "**Starting grid**")
        now = table[table["lap"] == min(lap, laps)].sort_values("pos")
        now = now[now["running"]].head(10)
        st.dataframe(
            now[["pos", "driver"]].rename(columns={"pos": "Pos", "driver": "Driver"}),
            hide_index=True,
            width="stretch",
        )
    with c2:
        st.markdown("**Race commentary**")
        for lap_no, text in lines:
            if lap_no <= max(lap, 1):
                st.markdown(f"**Lap {lap_no}** · {text}")
        if by_ai:
            st.caption(AI_NOTE + " This is a simulated race, not a real one.")
footer(meta)
