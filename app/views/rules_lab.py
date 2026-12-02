"""Rules lab: change the cars or the rules; the lap simulator and the race simulator show
what happens."""

from __future__ import annotations

import altair as alt
import pandas as pd
import streamlit as st
from lib import AI_NOTE, ai_client, allowance, footer, load, setup, sim_bundle

meta = setup("Rules lab")
st.title("Rules lab")
lab = load("rules_lab") or {}
if not lab.get("tracks"):
    st.info("The rules lab opens after the next forecast run.")
    footer(meta)
    st.stop()

from f1_forecast.sim import rules_lab as lab_sim  # noqa: E402

names = (load("season") or {}).get("names", {})
st.markdown(
    f"What if F1 changed the rules? Change every car (starting from **{lab['baseline']}**) "
    "and our lap simulator drives it around every track; the race simulator shows what it "
    "does to the next race. The lap simulator is physics (grip, downforce, drag, power, "
    "weight), calibrated so its laps match real qualifying speed traces (r = 0.93-0.99)."
)

KNOBS = {
    "downforce_pct": ("Downforce", "%", 5),
    "drag_pct": ("Drag", "%", 5),
    "power_pct": ("Engine power", "%", 5),
    "grip_pct": ("Tyre grip", "%", 1),
    "mass_kg": ("Weight", "kg", 5),
    "drs_effect_pct": ("DRS strength", "% (-100 = no DRS)", 10),
    "overtaking_pct": ("Overtaking (races)", "% easier", 10),
    "tyre_wear_pct": ("Tyre wear (races)", "%", 10),
}
state = st.session_state
for k in KNOBS:
    state.setdefault(f"rl_{k}", 0)
state.setdefault("rl_notes", [])


def set_knobs(values: dict, notes: list[str]) -> None:
    for k in KNOBS:
        lo, hi = lab_sim.LIMITS[k]
        state[f"rl_{k}"] = int(round(min(max(float(values.get(k) or 0), lo), hi)))
    state["rl_notes"] = notes


# ------------------------------------------------------------------ presets + free text
c1, c2 = st.columns([1, 1])
with c1:
    st.markdown("**Start from a rule package**")
    preset = st.selectbox("Rule package", ["(none)", *lab["presets"]], label_visibility="collapsed")
    if st.button("Load package") and preset != "(none)":
        p = lab["presets"][preset]
        set_knobs(p, p.get("notes", []))
        st.rerun()
with c2:
    st.markdown("**Or describe your own idea**")
    with st.form("rules_idea"):
        idea = st.text_input(
            "Your idea",
            max_chars=300,
            label_visibility="collapsed",
            placeholder="e.g. What if refuelling came back? What if cars were narrower?",
        )
        go = st.form_submit_button("Translate into settings")
    if go and idea.strip():
        client = ai_client()
        if client is None:
            st.warning("The AI part isn't set up on this copy of the site.")
        elif reason := allowance("rules"):
            st.warning(reason)
        else:
            from f1_forecast.ai.llm import Spend
            from f1_forecast.ai.rules import interpret

            with st.spinner("Reading your idea..."):
                try:
                    it = interpret(client, Spend(limit_usd=0.02), idea)
                except Exception:
                    it = None
            state["rl_idea"] = it.model_dump() if it is not None else None

    if state.get("rl_idea"):
        from f1_forecast.ai.rules import RuleIdea, to_rule_change

        it = RuleIdea(**state["rl_idea"])
        if not it.understood:
            st.warning(it.not_possible or "That idea can't be expressed with the lab's settings.")
        else:
            st.info(it.summary)
            strength = "medium"
            if it.needs_amount:
                strength = st.radio(
                    "How big a change?", ["small", "medium", "large"], index=1, horizontal=True
                )
            if it.not_possible:
                st.caption(f"Not modelled: {it.not_possible}")
            if st.button("Use these settings"):
                rc, clipped = to_rule_change(it, strength)
                set_knobs(rc.to_dict(), [*it.assumptions, *clipped])
                state["rl_idea"] = None
                st.rerun()
            st.caption(AI_NOTE + " You can adjust every setting below.")

# ------------------------------------------------------------------ sliders
st.markdown("**Settings** (changes to every car, compared with today's)")
cols = st.columns(4)
for i, (k, (label, unit, step)) in enumerate(KNOBS.items()):
    lo, hi = lab_sim.LIMITS[k]
    cols[i % 4].slider(f"{label} ({unit})", int(lo), int(hi), step=step, key=f"rl_{k}")
if state["rl_notes"]:
    with st.expander("What these settings assume"):
        for n in state["rl_notes"]:
            st.markdown(f"- {n}")
if st.button("Reset all"):
    set_knobs({}, [])
    state["rl_idea"] = None
    st.rerun()

rc = lab_sim.RuleChange(**{k: float(state[f"rl_{k}"]) for k in KNOBS})
if rc.is_empty():
    st.caption("Move a slider, load a package or describe an idea to see what changes.")
    footer(meta)
    st.stop()


@st.cache_resource
def tracks(generated_at: str):
    return lab_sim.tracks_from_payload(lab["tracks"])


@st.cache_data(max_entries=64)
def effects(generated_at: str, key: tuple) -> pd.DataFrame:
    return lab_sim.circuit_effects(tracks(generated_at), lab_sim.RuleChange(**dict(key)))


key = tuple(sorted((k, float(state[f"rl_{k}"])) for k in KNOBS))
ce = effects(meta["generated_at"], key)
ce["track"] = ce["circuit_id"].map(lambda c: names.get(c, c.replace("_", " ").title()))

# ------------------------------------------------------------------ lap times
st.subheader("Lap time at every track")
st.caption("The average car's qualifying lap, before and after. Negative = faster.")
chart = (
    alt.Chart(ce)
    .mark_bar()
    .encode(
        x=alt.X("delta_s:Q", title="Change in lap time (s)"),
        y=alt.Y("track:N", sort="x", title=None, axis=alt.Axis(labelLimit=200)),
        color=alt.condition(alt.datum.delta_s < 0, alt.value("#2e7d32"), alt.value("#c62828")),
        tooltip=[
            alt.Tooltip("track:N", title="Track"),
            alt.Tooltip("lap_before_s:Q", title="Before (s)", format=".2f"),
            alt.Tooltip("lap_after_s:Q", title="After (s)", format=".2f"),
            alt.Tooltip("top_before_kph:Q", title="Top speed before", format=".0f"),
            alt.Tooltip("top_after_kph:Q", title="Top speed after", format=".0f"),
        ],
    )
    .properties(height=18 * len(ce))
)
st.altair_chart(chart, width="stretch")
fast, slow = ce.iloc[0], ce.iloc[-1]


def _say(row) -> str:
    return f"**{row['track']}** ({row['delta_s']:+.2f} s)"


if slow["delta_s"] <= 0:
    summary = f"Faster everywhere: most at {_say(fast)}, least at {_say(slow)}."
elif fast["delta_s"] >= 0:
    summary = f"Slower everywhere: least at {_say(fast)}, most at {_say(slow)}."
else:
    summary = f"Faster at some tracks (most: {_say(fast)}), slower at others (most: {_say(slow)})."
st.markdown(f"{summary} Average {ce['delta_s'].mean():+.2f} s.")

# ------------------------------------------------------------------ teams (illustration)
st.subheader("Who gains, who loses (illustration)")
circuits = sorted(lab["tracks"], key=lambda c: names.get(c, c))
default = lab.get("next_circuit") if lab.get("next_circuit") in lab["tracks"] else circuits[0]
pick = st.selectbox(
    "Track",
    circuits,
    index=circuits.index(default),
    format_func=lambda c: names.get(c, c.replace("_", " ").title()),
)
fps = lab.get("fingerprints") or {}
te = lab_sim.team_effects(tracks(meta["generated_at"])[pick], fps, rc)
te["team"] = te["constructor_id"].map(lambda c: names.get(c, c))
st.altair_chart(
    alt.Chart(te)
    .mark_bar()
    .encode(
        x=alt.X("gain_vs_field_s:Q", title="Change compared with the field (s), negative = gains"),
        y=alt.Y("team:N", sort="x", title=None),
        color=alt.condition(
            alt.datum.gain_vs_field_s < 0, alt.value("#2e7d32"), alt.value("#c62828")
        ),
        tooltip=[
            alt.Tooltip("team:N", title="Team"),
            alt.Tooltip("change_s:Q", title="Lap time change (s)", format="+.3f"),
            alt.Tooltip("gain_vs_field_s:Q", title="vs the field (s)", format="+.3f"),
        ],
    )
    .properties(height=24 * len(te)),
    width="stretch",
)
st.caption(
    f"From each car's measured strengths ({lab.get('fingerprint_season')} qualifying: corner "
    "speeds and straight-line speed). An illustration, not a prediction: in our tests these "
    "strengths did not reliably say which team does better at which track, and teams also "
    "react to new rules in ways no physics can know."
)

# ------------------------------------------------------------------ the next race
bundle = sim_bundle(meta["generated_at"])
race = load("next_race")
if bundle is not None and race and lab.get("next_circuit") in lab["tracks"]:
    st.subheader(f"What it would do to the {race['event']['event_name']}")
    if st.button("Run the race 2,000 times with these rules"):
        from f1_forecast.sim.scenario import compare

        here = te.set_index("constructor_id")["gain_vs_field_s"].to_dict()
        if pick != lab["next_circuit"]:
            here = (
                lab_sim.team_effects(tracks(meta["generated_at"])[lab["next_circuit"]], fps, rc)
                .set_index("constructor_id")["gain_vs_field_s"]
                .to_dict()
            )
        teams = set(bundle.ev.teams["constructor_id"])
        sc = lab_sim.race_scenario(rc, {t: v for t, v in here.items() if t in teams})
        with st.spinner("Simulating..."):
            cmp = compare(bundle, sc, 2000)
        top = cmp.head(10)
        show = pd.DataFrame(
            {
                "Driver": top["name"],
                "Win now (%)": (100 * top["p_win_before"]).round(1),
                "Win with these rules (%)": (100 * top["p_win_after"]).round(1),
                "Podium now (%)": (100 * top["p_podium_before"]).round(0),
                "Podium with these rules (%)": (100 * top["p_podium_after"]).round(0),
            }
        )
        st.dataframe(show, hide_index=True, width="stretch")
        st.caption(
            "Team pace changes come from the illustration above (that part is uncertain); "
            "overtaking and tyre wear change the race simulator directly. Lap-time changes "
            "the whole field shares don't change who wins."
        )

with st.expander("How the rules lab works, and its limits"):
    st.markdown(
        "- Every track is rebuilt from car positions and calibrated so the average 2025 car "
        "matches the real qualifying speed trace; the settings then act through physics.\n"
        "- **Tested on 2026:** the FIA's 2026 targets predicted cars +2.6% slower on average "
        "(real +3.5%) but got the track-by-track pattern mostly wrong, above all on long "
        "straights: the 2026 battery runs short there, which the physics doesn't model. The "
        "'2026 cars as they turned out' package is fitted to what happened.\n"
        "- Engine power and drag can't be told apart per team from the data, and team-by-team "
        "effects are illustrations.\n"
        "- Free-text ideas are translated by AI into the settings; check them before trusting "
        "the result."
    )
footer(meta)
