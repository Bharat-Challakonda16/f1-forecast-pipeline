"""What-if lab: ask a question, the simulator re-runs the next race with the change."""

from __future__ import annotations

import altair as alt
import streamlit as st
from lib import AI_NOTE, ai_client, allowance, footer, load, setup, sim_bundle

meta = setup("What-if lab")
st.title("What-if lab")
race = load("next_race")
st.markdown(
    f"Change something about the **{race['event']['event_name']}** and our simulator runs the "
    "race again, 2,000 times, with and without your change. An AI turns your question into "
    "simulator settings; every number below comes from the simulator."
)

bundle = sim_bundle(meta["generated_at"])
client = ai_client()
if bundle is None:
    st.info("The what-if lab opens after the next forecast run.")
    footer(meta)
    st.stop()

EXAMPLES = [
    "What if it rains during the race?",
    "Verstappen starts from the pit lane",
    "Ferrari bring a big upgrade",
    "What if there are lots of safety cars?",
]
st.caption("Try one:")
cols = st.columns(len(EXAMPLES))
for c, ex in zip(cols, EXAMPLES, strict=True):
    if c.button(ex):
        st.session_state["whatif_q"] = ex

with st.form("whatif"):
    question = st.text_input(
        "Your what-if",
        key="whatif_q",
        max_chars=300,
        placeholder="e.g. Norris gets a 5-place grid penalty and it's 10 degrees hotter",
    )
    go = st.form_submit_button("Simulate", type="primary")

if go and question.strip():
    if client is None:
        st.warning("The AI part of the what-if lab isn't set up on this copy of the site.")
        st.stop()
    if reason := allowance("whatif"):
        st.warning(reason)
        st.stop()

    from f1_forecast.ai.llm import Spend
    from f1_forecast.ai.whatif import explain, explanation_facts, interpret, to_scenario
    from f1_forecast.sim.scenario import compare, validate

    spend = Spend(limit_usd=0.05)
    with st.spinner("Reading your question..."):
        try:
            it = interpret(client, spend, bundle, question)
        except Exception:
            st.error("The AI service didn't answer. Please try again in a minute.")
            st.stop()
    if it is None or not it.understood:
        st.warning(
            (it.not_possible if it and it.not_possible else "That can't be simulated.")
            + " Try weather, pace, grid penalties, a driver not starting, safety cars or "
            "track temperature."
        )
        st.stop()
    sc, skipped = to_scenario(it, bundle)
    problems = validate(sc, bundle) + skipped
    if sc.is_empty() or validate(sc, bundle):
        st.warning("That can't be simulated: " + "; ".join(problems or ["no changes"]))
        st.stop()

    with st.container(border=True):
        st.markdown(f"**We simulated:** {it.summary}")
        if it.not_possible:
            st.caption(f"Left out: {it.not_possible}")
        with st.expander("Exact simulator settings"):
            st.json({k: v for k, v in vars(sc).items() if v not in (None, {}, [])}, expanded=True)

    with st.spinner("Running 2,000 races twice..."):
        df = compare(bundle, sc, sims=2000)

    show = df.head(10).copy()
    for c in ("p_win_before", "p_win_after", "p_podium_before", "p_podium_after"):
        show[c] = 100 * show[c]
    long = show.melt(id_vars=["name"], value_vars=["p_win_before", "p_win_after"], var_name="when")
    long["when"] = long["when"].map({"p_win_before": "As forecast", "p_win_after": "What-if"})
    chart = (
        alt.Chart(long)
        .mark_bar()
        .encode(
            y=alt.Y("name:N", sort=list(show["name"]), title=None, axis=alt.Axis(labelLimit=250)),
            x=alt.X("value:Q", title="Chance to win (%)"),
            yOffset="when:N",
            color=alt.Color(
                "when:N",
                scale=alt.Scale(range=["#9aa0a6", "#e10600"]),
                legend=alt.Legend(title=None, orient="bottom"),
            ),
            tooltip=["name:N", "when:N", alt.Tooltip("value:Q", format=".1f", title="Win %")],
        )
        .properties(height=46 * len(show))
    )
    st.altair_chart(chart, width="stretch")
    st.dataframe(
        show[["name", "p_win_before", "p_win_after", "p_podium_before", "p_podium_after"]],
        column_config={
            "name": "Driver",
            "p_win_before": st.column_config.NumberColumn("Win % (forecast)", format="%.0f"),
            "p_win_after": st.column_config.NumberColumn("Win % (what-if)", format="%.0f"),
            "p_podium_before": st.column_config.NumberColumn("Podium % (forecast)", format="%.0f"),
            "p_podium_after": st.column_config.NumberColumn("Podium % (what-if)", format="%.0f"),
        },
        hide_index=True,
        width="stretch",
    )

    with st.spinner("Explaining..."):
        try:
            ex = explain(
                client,
                spend,
                explanation_facts(
                    question, it.summary, df, bundle, wet=sc.wet_race_pct is not None
                ),
            )
        except Exception:
            ex = None
    if ex:
        st.subheader(ex.headline)
        st.markdown(ex.body)
        st.caption(AI_NOTE)
    st.caption(
        "'As forecast' re-runs the published forecast with 2,000 instead of 10,000 races, so "
        "it can differ by a point or two from the Next race page. Both columns use the same "
        "random draws, so the difference is your change."
    )

footer(meta)
