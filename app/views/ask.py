"""Ask the model: questions about the forecasts, answered from our data."""

from __future__ import annotations

import streamlit as st
from lib import ai_client, allowance, footer, load, setup

meta = setup("Ask the model")
st.title("Ask the model")
st.markdown(
    "Ask about the next race, the championship, a driver, the weather or how accurate we "
    "are. The AI looks the answer up in our forecasts; every number it gives is checked "
    "against our data first."
)


@st.cache_resource
def chat_data(generated_at: str):
    from f1_forecast.ai.chat import ChatData

    return ChatData(
        race=load("next_race"),
        season=load("season"),
        drivers=load("drivers") or [],
        accuracy=load("accuracy") or [],
        reviews=load("reviews") or [],
        sims=meta.get("sims", 10000),
    )


client = ai_client()
if client is None:
    st.info("The chat isn't set up on this copy of the site.")
    footer(meta)
    st.stop()

history = st.session_state.setdefault("chat", [])  # (question, answer, lookups, ok)
for q, a, _, _ in history:
    st.chat_message("user").markdown(q)
    st.chat_message("assistant").markdown(a)

SUGGESTIONS = [
    "Who is the favourite and why?",
    "How good is Hamilton in the rain?",
    "Who can still win the title?",
    "How accurate were you this season?",
]
picked = None
if not history:
    cols = st.columns(2)
    for i, s in enumerate(SUGGESTIONS):
        if cols[i % 2].button(s, key=f"sugg{i}"):
            picked = s

question = st.chat_input("Ask a question about the forecasts", max_chars=400) or picked
if question:
    st.chat_message("user").markdown(question)
    with st.chat_message("assistant"):
        if reason := allowance("chat"):
            st.markdown(reason)
            st.stop()
        from f1_forecast.ai.chat import FALLBACK, ask
        from f1_forecast.ai.llm import Spend

        with st.spinner("Looking it up..."):
            try:
                ans = ask(
                    client,
                    Spend(limit_usd=0.03),
                    chat_data(meta["generated_at"]),
                    question,
                    [(q, a, r) for q, a, r, ok in history if ok],
                )
                text, results, ok = ans.text, ans.results, ans.ok
            except Exception:
                text, results, ok = FALLBACK, [], False
        st.markdown(text)
    history.append((question, text, results, ok))

if history:
    st.caption(
        "Answers are written by AI (Claude) from our forecast data and checked against it. "
        "It's a statistical model: chances, not certainties."
    )
    if st.button("Start over"):
        st.session_state["chat"] = []
        st.rerun()
footer(meta)
