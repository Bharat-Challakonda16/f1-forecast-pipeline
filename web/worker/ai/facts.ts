// Fact sheets built from the published site data (port of src/f1_forecast/ai/facts.py).
// Probabilities become whole percentages so the AI copies numbers instead of converting.
/* eslint-disable @typescript-eslint/no-explicit-any */
type Row = Record<string, any>;

const STAGE_KEY: Record<string, string> = {
  pre_weekend: "before_the_weekend",
  post_practice: "after_practice",
  post_quali: "after_qualifying",
};
export const STAGE_TEXT: Record<string, string> = {
  pre_weekend: "before the weekend (model only)",
  post_practice: "after practice (practice lap times included)",
  post_quali: "after qualifying (from the actual grid)",
};
const TRAIT_TEXT: Record<string, string> = {
  quali_pace: "one-lap (qualifying) pace",
  race_pace: "race pace",
  starts: "starts (places gained or lost on lap 1)",
  tyre_wear: "tyre management",
  consistency: "lap-to-lap consistency",
  error_rate: "avoiding crashes and spins",
  wet_skill: "pace in the wet",
};

export const pct = (p: number | null | undefined) => (p == null ? null : Math.round(100 * p));

export function raceBriefFacts(race: Row, stage: string, sims: number): Row {
  const ev = race.event;
  const rows: Row[] = race.forecasts[stage];
  const top = [...rows].sort((a, b) => (b.p_win ?? 0) - (a.p_win ?? 0)).slice(0, 8);
  const drivers = top.map((r) => {
    const d: Row = {
      driver: r.full_name,
      team: r.team_name,
      win_pct: pct(r.p_win),
      podium_pct: pct(r.p_podium),
      points_pct: pct(r.p_points),
      retire_pct: pct(r.p_dnf),
    };
    if (stage !== "post_quali" && r.p_pole != null) d.pole_pct = pct(r.p_pole);
    if (stage === "post_quali" && r.grid != null) d.starts_from = Math.trunc(r.grid);
    return d;
  });
  const facts: Row = {
    race: ev.event_name,
    season: ev.season,
    circuit: ev.circuit_name ?? ev.circuit_id,
    race_day: ev.race_date,
    laps: race.laps,
    forecast_made: STAGE_TEXT[stage],
    simulations: sims,
    top_drivers: drivers,
  };
  const stages: string[] = race.stages.map((s: Row) => s.stage);
  const i = stages.indexOf(stage);
  if (i > 0) {
    const prevStage = stages[i - 1];
    const prev = new Map<string, Row>(race.forecasts[prevStage].map((r: Row) => [r.driver_id, r]));
    const moves: Row[] = [];
    for (const r of rows) {
      const p = prev.get(r.driver_id);
      if (!p) continue;
      const before = pct(p.p_win), after = pct(r.p_win);
      if (before != null && after != null && Math.abs(after - before) >= 3)
        moves.push({
          driver: r.full_name,
          [`win_pct_${STAGE_KEY[prevStage]}`]: before,
          [`win_pct_${STAGE_KEY[stage]}`]: after,
          _size: Math.abs(after - before),
        });
    }
    facts.changes_since = STAGE_TEXT[prevStage];
    facts.biggest_changes = moves
      .sort((a, b) => b._size - a._size)
      .slice(0, 4)
      .map(({ _size, ...m }) => m);
  }
  const wx = race.weather;
  if (wx)
    facts.weather = {
      wet_qualifying_pct: pct(wx.p_wet_quali),
      wet_race_pct: pct(wx.p_wet_race),
      track_temperature_c: wx.track_temp_c != null ? Math.round(wx.track_temp_c) : null,
    };
  return facts;
}

export function reviewTextFacts(review: Row): Row {
  const { season: _s, round: _r, ...out } = review;
  out.stages = (out.stages ?? []).map((s: Row) => ({ ...s, stage: STAGE_TEXT[s.stage] ?? s.stage }));
  return out;
}

export function titleFacts(scen: Row, names: Record<string, string>): Row {
  const name = (i: string) => names[i] ?? i;
  const out: Row = {
    championship: scen.kind === "drivers" ? "drivers'" : "constructors'",
    races_left: scen.events_left,
    most_points_still_available: Math.round(scen.max_points_left),
    standings: scen.standings.map((s: Row) => ({
      name: name(s.id),
      points: Math.round(s.points),
      behind_leader: Math.round(s.gap_to_leader),
    })),
    title_decided: scen.decided ?? false,
  };
  if (scen.champion) out.champion = name(scen.champion);
  if (scen.next_event) {
    out.next_race = scen.next_event;
    out.chance_title_settled_at_next_race_pct = pct(scen.share_settled_at_next_event);
  }
  out.places = (scen.places ?? []).map((p: Row) => ({
    place: p.place,
    settled: p.settled,
    contenders: p.contenders.map((c: Row) => {
      const e: Row = { name: name(c.id), chance_pct: pct(c.share) };
      if (c.share_if_wins_next != null) e.title_chance_if_wins_next_race_pct = pct(c.share_if_wins_next);
      if (c.share_if_off_podium_next != null)
        e.title_chance_if_off_podium_next_race_pct = pct(c.share_if_off_podium_next);
      return e;
    }),
  }));
  out.simulated_seasons = scen.sims;
  return out;
}

export function driverCardFacts(d: Row): Row {
  return {
    driver: d.full_name,
    team: d.team_name,
    traits: d.traits.map((t: Row) => ({
      trait: TRAIT_TEXT[t.trait] ?? t.trait,
      grid_rank: t.grid_rank,
      grid_size: t.grid_size,
      verdict: t.verdict,
      data: t.data,
    })),
    note:
      "grid_rank 1 = best on the current grid. verdict compares with the grid average and already " +
      "accounts for uncertainty: 'clearly' = 90% sure, 'probably' = 80% sure, 'not clear' = the data " +
      "can't tell. data says how much evidence there is.",
  };
}
