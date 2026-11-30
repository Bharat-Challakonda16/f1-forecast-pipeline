"""Grid Oracle: the next race."""

from __future__ import annotations

import altair as alt
import pandas as pd
import streamlit as st
from lib import ai_text, footer, frame, insights, load, pct_column, setup

meta = setup("Next race")
race = load("next_race")
ev = race["event"]

st.title(ev["event_name"])
st.markdown(
    f"**{ev['season']} round {ev['round']}** · {ev.get('circuit_name') or ev['circuit_id']}, "
    f"{ev.get('country') or ''} · race day **{ev['race_date']}**"
    + (" · sprint weekend" if ev.get("is_sprint") else "")
)

# ------------------------------------------------------------------ weather
wx = race.get("weather")
if wx:
    with st.container(border=True):
        w1, w2, w3 = st.columns(3)
        if wx.get("p_wet_quali") is not None:
            w1.metric("Chance of a wet qualifying", f"{100 * wx['p_wet_quali']:.0f}%")
        if wx.get("p_wet_race") is not None:
            w2.metric("Chance of a wet race", f"{100 * wx['p_wet_race']:.0f}%")
        if wx.get("track_temp_c") is not None:
            w3.metric(
                "Track temperature",
                f"{wx['track_temp_c']:.0f} °C",
                help="From the forecast air temperature and sunshine when the race is a week "
                "or less away; otherwise the usual temperature at this circuit.",
            )
        race_row = next((r for r in wx.get("sessions", []) if r["session"] == "Race"), None)
        if race_row and race_row.get("lead_days") is not None and race_row["lead_days"] <= 7:
            how = (
                f"the weather forecast {race_row['lead_days']:.0f} day(s) ahead "
                f"({race_row['forecast_mm'] or 0:.1f} mm of rain expected around the race) "
                "combined with how often it rains here at this time of year"
            )
        else:
            how = (
                "how often it rains here at this time of year (the race is too far away "
                "for a useful forecast)"
            )
        st.caption(
            f"Wet = intermediate or wet tyres on at least 10% of laps. Based on {how}. "
            "Each simulated weekend is wet or dry with these chances."
        )

stages = {s["label"]: s["stage"] for s in race["stages"]}
labels = list(stages)
choice = st.radio(
    "Forecast made",
    labels,
    index=len(labels) - 1,
    horizontal=True,
    help="Each stage uses what was known at that point of the weekend: the model alone, "
    "then practice lap times, then the qualifying result.",
)
stage = stages[choice]
df = frame(race["forecasts"][stage])
for c in ("p_win", "p_podium", "p_points", "p_dnf", "p_pole", "p_top3_grid"):
    if c in df:
        df[c] = 100 * df[c]

# ------------------------------------------------------------------ AI race brief
brief = insights().get("race_brief", {})
ev_key = f"{ev['season']} {ev['event_name']}"
if brief.get("event") == ev_key:
    ai_text(brief.get("stages", {}).get(stage))

# ------------------------------------------------------------------ headline
top = df.sort_values("p_win", ascending=False).head(3)
cols = st.columns(3)
for col, (_, r) in zip(cols, top.iterrows(), strict=False):
    col.metric(f"{r['full_name']} ({r['team_name']})", f"{r['p_win']:.0f}% to win")

# ------------------------------------------------------------------ win chart
chart_df = df.sort_values("p_win", ascending=False).head(12)
colors = chart_df.drop_duplicates("team_name")
chart = (
    alt.Chart(chart_df)
    .mark_bar()
    .encode(
        x=alt.X("p_win:Q", title="Chance to win (%)"),
        y=alt.Y(
            "full_name:N",
            sort="-x",
            title=None,
            axis=alt.Axis(labelOverlap=False, labelLimit=250),
        ),
        color=alt.Color(
            "team_name:N",
            scale=alt.Scale(
                domain=colors["team_name"].tolist(),
                range=["#" + str(c).lstrip("#") if c else "#888888" for c in colors["team_color"]],
            ),
            legend=alt.Legend(title="Team", orient="bottom"),
        ),
        tooltip=[
            alt.Tooltip("full_name:N", title="Driver"),
            alt.Tooltip("team_name:N", title="Team"),
            alt.Tooltip("p_win:Q", title="Win %", format=".1f"),
            alt.Tooltip("p_podium:Q", title="Podium %", format=".1f"),
        ],
    )
    .properties(height=32 * len(chart_df))
)
st.altair_chart(chart, width="stretch")

# ------------------------------------------------------------------ table
strategies = race.get("strategies", {})
latest = race["latest_stage"]
if stage == latest and strategies:
    df["strategy"] = df["driver_id"].map(
        lambda d: ", ".join(
            f"{s['strategy']} ({100 * s['share']:.0f}%)" for s in strategies.get(d, [])[:2]
        )
    )

show = ["full_name", "team_name"]
config = {
    "full_name": st.column_config.TextColumn("Driver"),
    "team_name": st.column_config.TextColumn("Team"),
}
if "p_pole" in df and df["p_pole"].notna().any():
    show += ["p_pole"]
    config["p_pole"] = pct_column("Pole", "Chance of qualifying fastest")
show += ["p_win", "p_podium", "p_points", "p_dnf"]
config.update(
    {
        "p_win": pct_column("Win"),
        "p_podium": pct_column("Podium", "Chance of finishing in the top 3"),
        "p_points": pct_column("Points", "Chance of finishing in the top 10"),
        "p_dnf": pct_column("Retire", "Chance of not finishing"),
    }
)
if "expected_position" in df:
    show += ["expected_position"]
    config["expected_position"] = st.column_config.NumberColumn(
        "Avg. finish",
        help="Average finishing position in the simulations where the driver finishes",
        format="%.1f",
    )
if "strategy" in df:
    show += ["strategy"]
    config["strategy"] = st.column_config.TextColumn(
        "Likely tyres",
        help="Most likely compound sequences (S = soft, M = medium, H = hard; "
        "wet = a wet race with one change between wet and dry tyres)",
    )

st.subheader("Every driver")
st.dataframe(
    df.sort_values("p_win", ascending=False)[show],
    column_config=config,
    hide_index=True,
    width="stretch",
)

# ------------------------------------------------------------------ news
news = race.get("news") or {}
if any(news.get(k) for k in ("grid_penalties", "upgrades", "headlines")):
    names = (load("season") or {}).get("names", {})

    def nm(i: str | None) -> str:
        return names.get(i, i) if i else ""

    def md(s: str) -> str:  # headline text as plain text in markdown
        return s.replace("\\", "\\\\").replace("$", "\\$").replace("[", "(").replace("]", ")")

    st.subheader("News this weekend")
    st.caption(
        "From official FIA documents and F1 news sites, read by AI (Claude) and checked "
        "against the documents. Grid penalties are already in the forecast; upgrades and "
        "headlines are shown for context."
    )
    pens = news.get("grid_penalties") or []
    if pens:
        st.markdown("**Grid penalties** (applied in the forecast)")
        for p in pens:
            what = "back of the grid" if p["places"] >= 99 else f"{p['places']} places"
            st.markdown(
                f"- {nm(p['driver_id'])}: {what}, {md(p.get('reason') or '')} "
                f"([FIA document]({p['url']}))"
            )
    ups = news.get("upgrades") or []
    if ups:
        st.markdown("**New car parts** (the FIA's official list for this race)")
        teams: dict[str, list[dict]] = {}
        for u in ups:
            teams.setdefault(u["constructor_id"], []).append(u)
        none = [nm(t) for t, parts in teams.items() if not parts[0].get("component")]
        for t, parts in sorted(teams.items(), key=lambda kv: -len(kv[1])):
            parts = [p for p in parts if p.get("component")]
            if not parts:
                continue
            perf = sum(p.get("reason") == "performance" for p in parts)
            listed = ", ".join(md(p["component"]) for p in parts[:6])
            more = f" and {len(parts) - 6} more" if len(parts) > 6 else ""
            st.markdown(
                f"- **{nm(t)}**: {len(parts)} part(s), {perf} for performance: {listed}{more} "
                f"([FIA document]({parts[0]['url']}))"
            )
        if none:
            st.caption("No new parts: " + ", ".join(sorted(none)))
    heads = news.get("headlines") or []
    if heads:
        kinds = {
            "injury_illness": "Injury / illness",
            "driver_change": "Driver change",
            "car_upgrade": "Upgrade",
            "grid_penalty": "Penalty",
            "reliability_problem": "Reliability",
            "team_change": "Team change",
        }
        with st.expander(f"Headlines ({len(heads)})", expanded=not (pens or ups)):
            for h in heads:
                who = nm(h.get("driver_id")) or nm(h.get("constructor_id"))
                st.markdown(
                    f"- **{kinds.get(h['kind'], h['kind'])}**"
                    + (f" · {who}" if who else "")
                    + f": [{md(h['title'])}]({h['url']}) · {h.get('site') or ''}"
                )

# ------------------------------------------------------------------ how it changed
if len(labels) > 1:
    st.subheader("How the picture changed over the weekend")
    rows = []
    for lab, st_key in stages.items():
        for r in race["forecasts"][st_key]:
            rows.append({"stage": lab, "driver": r["full_name"], "win": 100 * r["p_win"]})
    ch = pd.DataFrame(rows)
    leaders = ch.groupby("driver")["win"].max().nlargest(8).index
    pivot = ch[ch["driver"].isin(leaders)].pivot(index="driver", columns="stage", values="win")
    pivot = pivot[labels].sort_values(labels[-1], ascending=False)
    st.dataframe(pivot.round(0), width="stretch")

st.caption(
    "How to read this: 25% means that in 10,000 simulated races this driver won about 2,500. "
    "Even a big favourite loses often."
)
footer(meta)
