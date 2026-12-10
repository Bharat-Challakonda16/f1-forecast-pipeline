import { type CSSProperties, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { BarChart, Loading, Missing, Pct, Segmented, Team, pct } from "../components";
import { type DriverProfile, type Insights, type Meta, type NextRace as Race, type Season, type Tracks, raceKey, useData } from "../data";
import { RaceControl } from "../motion";
import { RacePicker } from "../racepick";
import FutureRace from "./FutureRace";
import { InfoTip, Podium, type PodiumEntry, TrackOutline } from "../ui";
import { Podium3D, Track3D } from "../race3d/Race3D";

const KINDS: Record<string, string> = {
  injury_illness: "Injury / illness",
  driver_change: "Driver change",
  car_upgrade: "Upgrade",
  grid_penalty: "Penalty",
  reliability_problem: "Reliability",
  team_change: "Team change",
};

const dayName = (iso: string) =>
  new Date(`${iso}T12:00:00Z`).toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short" });

export default function NextRace() {
  const race = useData<Race>("next_race");
  const insights = useData<Insights>("insights");
  const season = useData<Season>("season");
  const tracks = useData<Tracks>("tracks");
  const profiles = useData<DriverProfile[]>("drivers");
  const meta = useData<Meta>("meta");
  const navigate = useNavigate();
  const [picked, setPicked] = useState<string | null>(null);
  const [params] = useSearchParams();
  const [globe, setGlobe] = useState(false);
  if (race === undefined) return <Loading />;
  if (!race) return <Missing text="No forecast published yet." />;

  // another coming race picked on the globe (?race=2027-01)
  const nextKey = raceKey(race.event);
  const want = params.get("race");
  const picker = globe && <RacePicker current={want ?? nextKey} onClose={() => setGlobe(false)} />;
  if (want && want !== nextKey) {
    return (
      <>
        <FutureRace k={want} onPick={() => setGlobe(true)} />
        {picker}
      </>
    );
  }

  const ev = race.event;
  const stage = picked ?? race.latest_stage;
  const rows = [...(race.forecasts[stage] ?? [])].sort((a, b) => b.p_win - a.p_win);
  const names = season?.names ?? {};
  const nm = (id?: string) => (id ? names[id] ?? id : "");
  const number = (id: string) => profiles?.find((p) => p.driver_id === id)?.car_number ?? null;
  const eventKey = `${ev.season} ${ev.event_name}`;
  const why = insights?.podium_why?.event === eventKey ? insights.podium_why.stages?.[stage] : undefined;
  const brief = insights?.race_brief?.event === eventKey ? insights.race_brief.stages?.[stage] : undefined;
  const hasPole = rows.some((r) => r.p_pole != null);
  const strategies = stage === race.latest_stage ? race.strategies ?? {} : {};
  const wx = race.weather;
  const raceWx = wx?.sessions?.find((s) => s.session === "Race");
  const outline = tracks?.outlines?.[ev.circuit_id];
  const openDriver = (id: string) => navigate(`/season?view=drivers&driver=${id}`);
  // rain on the map for a likely wet race; heat haze over a dry, hot track
  const mood = (wx?.p_wet_race ?? 0) >= 0.35 ? "wet" : (wx?.p_wet_race ?? 1) < 0.15 && (wx?.track_temp_c ?? 0) >= 30 ? "hot" : undefined;
  const stageLabel = race.stages.find((s) => s.stage === stage)?.label ?? "";
  const updated = meta?.generated_at ? new Date(meta.generated_at).toLocaleString(undefined, { weekday: "short", hour: "2-digit", minute: "2-digit" }) : "";

  const podium: (PodiumEntry | null)[] = [0, 1, 2].map((i) => {
    const r = rows[i];
    if (!r) return null;
    return {
      id: r.driver_id,
      name: r.full_name,
      team: r.team_name,
      color: r.team_color,
      number: number(r.driver_id),
      big: pct(r.p_win),
      bigLabel: "to win",
      small: `podium ${pct(r.p_podium)}`,
      // P1 falls back to the race brief until the per-driver texts are written
      why: why?.[r.driver_id] ?? (i === 0 ? brief : null),
    };
  });

  return (
    <>
      <RaceControl id={stage}>
        {picked == null
          ? <>Forecast updated {stageLabel.toLowerCase()}{updated ? ` · ${updated}` : ""}</>
          : <>Showing the forecast made {stageLabel.toLowerCase()}</>}
      </RaceControl>
      <div className="card race-head">
        <div>
          <h1>{ev.event_name}</h1>
          <p className="sub">
            <strong>{ev.season} round {ev.round}</strong> · {ev.circuit_name ?? ev.circuit_id}
            {ev.country ? `, ${ev.country}` : ""} · race day <strong>{dayName(ev.race_date)}</strong>
            {ev.is_sprint ? " · sprint weekend" : ""}
          </p>
          <div className="race-switch">
            <button type="button" className="btn globe-btn" onClick={() => setGlobe(true)}>🌍 Pick another race</button>
          </div>
          {wx && (
            <div className="wx-strip">
              {wx.p_wet_quali != null && <span>☀ Wet qualifying <b>{pct(wx.p_wet_quali)}</b></span>}
              {wx.p_wet_race != null && <span>🌧 Wet race <b>{pct(wx.p_wet_race)}</b></span>}
              {wx.track_temp_c != null && <span>🌡 Track <b>{wx.track_temp_c.toFixed(0)} °C</b></span>}
              <InfoTip label="About the weather numbers" align="left">
                Wet = intermediate or wet tyres on at least 10% of laps. From{" "}
                {raceWx?.lead_days != null && raceWx.lead_days <= 7
                  ? `the weather forecast (${(raceWx.forecast_mm ?? 0).toFixed(1)} mm of rain expected around the race) and how often it rains here at this time of year`
                  : "how often it rains here at this time of year (too far ahead for a weather forecast)"}
                . Each simulated weekend is wet or dry with these chances.
              </InfoTip>
            </div>
          )}
          {(race.best_strategies?.length ?? 0) > 0 && (
            <div className="wx-strip tyre-strip">
              <span className="tyre-title">Best tyre plans</span>
              {race.best_strategies!.map((s, i) => (
                <span key={s.strategy} className="tyre-plan" style={{ "--i": i } as CSSProperties} title={`${s.stops}-stop · wins ${pct(s.win_share)} of simulated races · used in ${pct(s.use_share)}`}>
                  <b className="tyre-rank">{i + 1}</b>
                  {s.strategy.split("-").map((c, k) => (
                    <span key={k} className="tyre-seq" style={{ "--k": k } as CSSProperties}>{k > 0 && <span className="tyre-arrow">→</span>}<Tyre c={c} /></span>
                  ))}
                  <small>{s.stops}-stop</small>
                </span>
              ))}
              <InfoTip label="About the tyre plans" align="left">
                From our 10,000 simulated races: the plans where drivers finished highest compared with
                their own usual result (so a fast car doesn't make a plan look good).{" "}
                {race.best_strategies!.map((s) => `${planName(s.strategy)}: ${s.places_gained >= 0 ? "+" : ""}${s.places_gained.toFixed(2)} places on average, ${pct(s.win_share)} of the wins`).join("; ")}.
                {Math.abs(race.best_strategies![0].places_gained) < 0.3 ? " The differences are small here: the plan matters less than the car." : ""}
              </InfoTip>
            </div>
          )}
        </div>
        {outline && (
          <div className={`track-box${mood === "wet" ? " raining" : ""}`}>
            {mood === "wet" && <span className="rain" aria-hidden />}
            <Track3D outline={outline} label={`${ev.circuit_name ?? ev.circuit_id} layout`}
              wet={mood === "wet"} hot={mood === "hot"}
              night={["bahrain", "jeddah", "las_vegas", "marina_bay", "losail", "yas_marina"].includes(ev.circuit_id)}
              color={podium[0]?.color ?? "#e10600"}
              fallback={<TrackOutline outline={outline} label={`${ev.circuit_name ?? ev.circuit_id} layout`} weather={mood} />} />
            <p className="caption">
              {(outline.length_m / 1000).toFixed(2)} km{race.laps ? ` · ${race.laps} laps` : ""}
            </p>
          </div>
        )}
      </div>

      {race.stages.length > 1 && (
        <Segmented
          label="Forecast made"
          value={stage}
          onChange={setPicked}
          options={race.stages.map((s) => ({ value: s.stage, label: s.label }))}
        />
      )}

      <Podium3D era={ev.season >= 2026 ? "2026" : ev.season >= 2022 ? "2022" : "2021"} label="The three highest win chances as cars on a podium"
        cars={podium.map((e) => (e ? { color: e.color ?? "#888", label: `${e.name.split(" ").slice(-1)[0]} · ${e.big}` } : null))} />
      <Podium entries={podium} onPick={openDriver} label="The three highest win chances" />
      <p className="caption" style={{ textAlign: "center" }}>
        The three highest chances to win. Tap a driver for their profile, or ⓘ for why they're there.
      </p>

      <button type="button" className="cta" onClick={() => navigate("/?view=simulate")}>
        <span className="cta-icon" aria-hidden>▶<i className="speed-lines" /></span>
        <span>
          <strong>Watch this race simulated</strong>
          <span className="caption">One of 10,000 ways it could go, lap by lap, with commentary.</span>
        </span>
      </button>

      <h2>Chance to win</h2>
      <BarChart
        label="Chance to win"
        rows={rows.slice(0, 10).map((r) => ({
          key: r.driver_id,
          name: (
            <>
              {r.full_name}
              <small>{r.team_name}</small>
            </>
          ),
          value: r.p_win,
          text: pct(r.p_win, 1),
          tip: `${r.full_name}: win ${pct(r.p_win, 1)}, podium ${pct(r.p_podium, 1)}`,
        }))}
      />
      <p className="caption">
        25% means that in 10,000 simulated races this driver won about 2,500. Even a big
        favourite loses often.
      </p>

      <News news={race.news ?? {}} nm={nm} />

      <details className="fold">
        <summary>Every driver: pole, podium, points, retirement{Object.keys(strategies).length > 0 ? ", tyres" : ""}</summary>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Driver</th>
                <th>Team</th>
                {hasPole && <th className="num" title="Chance of qualifying fastest">Pole</th>}
                <th className="num">Win</th>
                <th className="num" title="Chance of finishing in the top 3">Podium</th>
                <th className="num" title="Chance of finishing in the top 10">Points</th>
                <th className="num" title="Chance of not finishing">Retire</th>
                <th className="num" title="Average finishing position when the driver finishes">Avg. finish</th>
                {Object.keys(strategies).length > 0 && (
                  <th title="Most likely compound sequences (S soft, M medium, H hard)">Likely tyres</th>
                )}
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.driver_id}>
                  <td>{r.full_name}</td>
                  <td><Team name={r.team_name} color={r.team_color} /></td>
                  {hasPole && <td className="num"><Pct v={r.p_pole} /></td>}
                  <td className="num"><Pct v={r.p_win} /></td>
                  <td className="num"><Pct v={r.p_podium} /></td>
                  <td className="num"><Pct v={r.p_points} /></td>
                  <td className="num"><Pct v={r.p_dnf} /></td>
                  <td className="num">{r.expected_position?.toFixed(1) ?? "–"}</td>
                  {Object.keys(strategies).length > 0 && (
                    <td>
                      {(strategies[r.driver_id] ?? []).slice(0, 2).map((s) => `${s.strategy} (${pct(s.share)})`).join(", ")}
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>

      {race.stages.length > 1 && <WeekendChange race={race} />}
      {picker}
    </>
  );
}

function News({ news, nm }: { news: NonNullable<Race["news"]>; nm: (id?: string) => string }) {
  if (!(news.grid_penalties?.length || news.upgrades?.length || news.headlines?.length)) return null;
  const parts = (news.upgrades ?? []).filter((u) => u.component);
  const byTeam = parts.reduce<Record<string, typeof parts>>((acc, u) => {
    (acc[u.constructor_id] ??= []).push(u);
    return acc;
  }, {});
  return (
    <>
      <h2>
        News this weekend{" "}
        <InfoTip label="Where the news comes from" align="left">
          From FIA documents and F1 news sites, read by AI and checked against the documents. Grid
          penalties are already in the forecast; upgrades and headlines are shown for context.
        </InfoTip>
      </h2>
      {news.grid_penalties?.length ? (
        <ul>
          {news.grid_penalties.map((p, i) => (
            <li key={i}>
              <strong>Grid penalty:</strong> {nm(p.driver_id)}, {p.places >= 99 ? "back of the grid" : `${p.places} places`}
              {p.reason ? `, ${p.reason}` : ""} (<a href={p.url}>FIA document</a>)
            </li>
          ))}
        </ul>
      ) : (
        <p className="caption">No grid penalties so far.</p>
      )}
      <div className="duo">
        {parts.length > 0 && (
          <details className="fold">
            <summary>New car parts ({Object.keys(byTeam).length} teams)</summary>
            <ul>
              {Object.entries(byTeam).map(([team, ps]) => (
                <li key={team}>
                  <strong>{nm(team)}</strong>: {ps.length} part(s), {ps.filter((p) => p.reason === "performance").length} for performance:{" "}
                  {ps.slice(0, 6).map((p) => p.component).join(", ")}
                  {ps.length > 6 ? ` and ${ps.length - 6} more` : ""} (<a href={ps[0].url}>FIA document</a>)
                </li>
              ))}
            </ul>
          </details>
        )}
        {news.headlines?.length ? (
          <details className="fold">
            <summary>Headlines ({news.headlines.length})</summary>
            <ul>
              {news.headlines.map((h, i) => {
                const who = nm(h.driver_id) || nm(h.constructor_id);
                return (
                  <li key={i}>
                    <strong>{KINDS[h.kind] ?? h.kind}</strong>
                    {who ? ` · ${who}` : ""}:{" "}
                    <a href={h.url} rel="noopener noreferrer">{h.title}</a> <span className="caption">{h.site}</span>
                  </li>
                );
              })}
            </ul>
          </details>
        ) : null}
      </div>
    </>
  );
}

function WeekendChange({ race }: { race: Race }) {
  const last = race.stages[race.stages.length - 1].stage;
  const leaders = new Map<string, number>();
  for (const s of race.stages)
    for (const r of race.forecasts[s.stage] ?? [])
      leaders.set(r.driver_id, Math.max(leaders.get(r.driver_id) ?? 0, r.p_win));
  const top = [...leaders.entries()].sort((a, b) => b[1] - a[1]).slice(0, 8).map(([d]) => d);
  const byStage = (s: string, d: string) => race.forecasts[s]?.find((r) => r.driver_id === d);
  top.sort((a, b) => (byStage(last, b)?.p_win ?? 0) - (byStage(last, a)?.p_win ?? 0));
  return (
    <details className="fold">
      <summary>How the picture changed over the weekend</summary>
      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Driver (chance to win)</th>
              {race.stages.map((s) => <th className="num" key={s.stage}>{s.label}</th>)}
            </tr>
          </thead>
          <tbody>
            {top.map((d) => (
              <tr key={d}>
                <td>{byStage(last, d)?.full_name ?? d}</td>
                {race.stages.map((s) => <td className="num" key={s.stage}>{pct(byStage(s.stage, d)?.p_win)}</td>)}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </details>
  );
}

const TYRES: Record<string, [string, string]> = {
  S: ["Soft", "tyre-s"], M: ["Medium", "tyre-m"], H: ["Hard", "tyre-h"], I: ["Intermediate", "tyre-i"], W: ["Wet", "tyre-w"],
};
const planName = (s: string) => s.split("-").map((c) => TYRES[c]?.[0] ?? c).join(" → ");

/** A tyre compound as a small coloured ring with its letter, like the TV graphics. */
function Tyre({ c }: { c: string }) {
  const [name, cls] = TYRES[c] ?? [c, ""];
  return <span className={`tyre ${cls}`} role="img" aria-label={name} title={name}>{c}</span>;
}
