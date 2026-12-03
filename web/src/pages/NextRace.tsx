import { type CSSProperties, useState } from "react";
import {
  AiCard,
  BarChart,
  Loading,
  Missing,
  Pct,
  Segmented,
  Team,
  pct,
} from "../components";
import { type Insights, type NextRace as Race, type Season, useData } from "../data";

const KINDS: Record<string, string> = {
  injury_illness: "Injury / illness",
  driver_change: "Driver change",
  car_upgrade: "Upgrade",
  grid_penalty: "Penalty",
  reliability_problem: "Reliability",
  team_change: "Team change",
};

export default function NextRace() {
  const race = useData<Race>("next_race");
  const insights = useData<Insights>("insights");
  const season = useData<Season>("season");
  const [picked, setPicked] = useState<string | null>(null);
  if (race === undefined) return <Loading />;
  if (!race) return <Missing text="No forecast published yet." />;

  const ev = race.event;
  const stage = picked ?? race.latest_stage;
  const rows = [...(race.forecasts[stage] ?? [])].sort((a, b) => b.p_win - a.p_win);
  const names = season?.names ?? {};
  const nm = (id?: string) => (id ? names[id] ?? id : "");
  const brief = insights?.race_brief;
  const briefText =
    brief?.event === `${ev.season} ${ev.event_name}` ? brief.stages?.[stage] : undefined;
  const hasPole = rows.some((r) => r.p_pole != null);
  const strategies = stage === race.latest_stage ? race.strategies ?? {} : {};
  const wx = race.weather;
  const raceWx = wx?.sessions?.find((s) => s.session === "Race");
  const news = race.news ?? {};

  return (
    <>
      <h1>{ev.event_name}</h1>
      <p className="sub">
        <strong>
          {ev.season} round {ev.round}
        </strong>{" "}
        · {ev.circuit_name ?? ev.circuit_id}
        {ev.country ? `, ${ev.country}` : ""} · race day <strong>{ev.race_date}</strong>
        {ev.is_sprint ? " · sprint weekend" : ""}
      </p>

      {race.stages.length > 1 && (
        <Segmented
          label="Forecast made"
          value={stage}
          onChange={setPicked}
          options={race.stages.map((s) => ({ value: s.stage, label: s.label }))}
        />
      )}

      <div className="tiles compact">
        {rows.slice(0, 3).map((r) => (
          <div className="tile" key={r.driver_id} style={r.team_color ? ({ "--stripe": r.team_color } as CSSProperties) : undefined}>
            <div className="label">{r.full_name}</div>
            <div className="value">{pct(r.p_win)}</div>
            <div className="note">chance to win</div>
          </div>
        ))}
      </div>

      <AiCard t={briefText} />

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

      <div className="duo">
      {wx && (
        <div>
          <h2>Weather</h2>
          <div className="tiles compact">
            {wx.p_wet_quali != null && (
              <div className="tile">
                <div className="label">Wet qualifying</div>
                <div className="value">{pct(wx.p_wet_quali)}</div>
              </div>
            )}
            {wx.p_wet_race != null && (
              <div className="tile">
                <div className="label">Wet race</div>
                <div className="value">{pct(wx.p_wet_race)}</div>
              </div>
            )}
            {wx.track_temp_c != null && (
              <div className="tile">
                <div className="label">Track temp.</div>
                <div className="value">{wx.track_temp_c.toFixed(0)} °C</div>
              </div>
            )}
          </div>
          <p className="caption">
            Wet = intermediate or wet tyres on at least 10% of laps. From{" "}
            {raceWx?.lead_days != null && raceWx.lead_days <= 7
              ? `the weather forecast (${(raceWx.forecast_mm ?? 0).toFixed(1)} mm of rain expected around the race) and how often it rains here at this time of year`
              : "how often it rains here at this time of year (too far ahead for a weather forecast)"}
            .
          </p>
        </div>
      )}
      <News news={news} nm={nm} />
      </div>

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
              <th className="num" title="Average finishing position when the driver finishes">
                Avg. finish
              </th>
              {Object.keys(strategies).length > 0 && (
                <th title="Most likely compound sequences (S soft, M medium, H hard)">
                  Likely tyres
                </th>
              )}
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.driver_id}>
                <td>{r.full_name}</td>
                <td>
                  <Team name={r.team_name} color={r.team_color} />
                </td>
                {hasPole && (
                  <td className="num">
                    <Pct v={r.p_pole} />
                  </td>
                )}
                <td className="num"><Pct v={r.p_win} /></td>
                <td className="num"><Pct v={r.p_podium} /></td>
                <td className="num"><Pct v={r.p_points} /></td>
                <td className="num"><Pct v={r.p_dnf} /></td>
                <td className="num">{r.expected_position?.toFixed(1) ?? "–"}</td>
                {Object.keys(strategies).length > 0 && (
                  <td>
                    {(strategies[r.driver_id] ?? [])
                      .slice(0, 2)
                      .map((s) => `${s.strategy} (${pct(s.share)})`)
                      .join(", ")}
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      </details>

      {race.stages.length > 1 && <WeekendChange race={race} />}
    </>
  );
}

function News({ news, nm }: { news: NonNullable<Race["news"]>; nm: (id?: string) => string }) {
  if (!(news.grid_penalties?.length || news.upgrades?.length || news.headlines?.length)) return null;
  return (
        <div>
          <h2>News this weekend</h2>
          {news.grid_penalties?.length ? (
            <>
              <h3>Grid penalties (in the forecast)</h3>
              <ul>
                {news.grid_penalties.map((p, i) => (
                  <li key={i}>
                    {nm(p.driver_id)}: {p.places >= 99 ? "back of the grid" : `${p.places} places`}
                    {p.reason ? `, ${p.reason}` : ""} (<a href={p.url}>FIA document</a>)
                  </li>
                ))}
              </ul>
            </>
          ) : (
            <p className="caption">No grid penalties so far.</p>
          )}
          {news.upgrades?.some((u) => u.component) ? (
            <details className="fold">
              <summary>New car parts ({new Set(news.upgrades.filter((u) => u.component).map((u) => u.constructor_id)).size} teams)</summary>
              <ul>
                {Object.entries(
                  news.upgrades
                    .filter((u) => u.component)
                    .reduce<Record<string, typeof news.upgrades>>((acc, u) => {
                      (acc[u.constructor_id] ??= []).push(u);
                      return acc;
                    }, {}),
                ).map(([team, parts]) => (
                  <li key={team}>
                    <strong>{nm(team)}</strong>: {parts!.length} part(s),{" "}
                    {parts!.filter((p) => p.reason === "performance").length} for performance:{" "}
                    {parts!.slice(0, 6).map((p) => p.component).join(", ")}
                    {parts!.length > 6 ? ` and ${parts!.length - 6} more` : ""} (
                    <a href={parts![0].url}>FIA document</a>)
                  </li>
                ))}
              </ul>
              <p className="caption">From the FIA's official list.</p>
            </details>
          ) : null}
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
                      <a href={h.url} rel="noopener noreferrer">
                        {h.title}
                      </a>{" "}
                      <span className="caption">{h.site}</span>
                    </li>
                  );
                })}
              </ul>
            </details>
          ) : null}
          <p className="caption">
            From FIA documents and F1 news sites, read by AI and checked against the documents.
            Grid penalties are in the forecast; the rest is for context.
          </p>
        </div>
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
              {race.stages.map((s) => (
                <th className="num" key={s.stage}>{s.label}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {top.map((d) => (
              <tr key={d}>
                <td>{byStage(last, d)?.full_name ?? d}</td>
                {race.stages.map((s) => (
                  <td className="num" key={s.stage}>{pct(byStage(s.stage, d)?.p_win)}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </details>
  );
}
