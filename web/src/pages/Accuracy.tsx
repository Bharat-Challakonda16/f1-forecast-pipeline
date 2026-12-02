import { useState } from "react";
import { AI_NOTE, Loading, Missing, Segmented } from "../components";
import { type AccuracyRow, type Insights, type TrackRecord, useData } from "../data";

const STAGES: Record<string, string> = {
  pre_weekend: "Before the weekend",
  post_practice: "After practice",
  post_quali: "After qualifying",
  qualifying: "Qualifying, before the weekend",
  qualifying_post_practice: "Qualifying, after practice",
};
const METRICS: Record<string, [string, boolean]> = {
  log_loss_win: ["Winner surprise (lower is better)", false],
  brier_win: ["Win-chance error (lower is better)", false],
  winner_hit: ["Favourite won", true],
  podium_hits: ["Podium finishers picked", true],
  spearman: ["Order match (1 = perfect)", false],
  log_loss_pole: ["Pole surprise (lower is better)", false],
  pole_hit: ["Favourite took pole", true],
  top3_hits: ["Top 3 in qualifying picked", true],
};
const METHODS: Record<string, string> = {
  model: "Model",
  championship: "Championship order",
  previous_race: "Previous race",
  grid: "Grid order",
  previous_quali: "Previous qualifying",
};
const BADGE: Record<string, string> = { "good call": "✅ Good call", mixed: "➖ Mixed", missed: "❌ Missed" };

export default function Accuracy() {
  const acc = useData<AccuracyRow[]>("accuracy");
  const insights = useData<Insights>("insights");
  const [picked, setPicked] = useState<number | null>(null);
  const live = useData<TrackRecord>("track_record");
  if (acc === undefined) return <Loading what="backtest" />;
  if (!acc?.length) return <Missing text="No backtest results published." />;

  const seasons = [...new Set(acc.map((r) => r.season))].sort((a, b) => b - a);
  const season = picked ?? seasons[0];
  const rows = acc.filter((r) => r.season === season && r.metric in METRICS);

  return (
    <>
      <h1>How accurate is it?</h1>
      <p className="sub">
        Every race of the last two seasons was predicted again <strong>using only data from
        before that race weekend</strong>, then compared with what happened and with simple
        rules anyone could use: the championship leader as favourite, last race's winner as
        favourite, and (after qualifying) the driver on pole. The model's settings were tuned
        on 2025 only. <strong>2026 is the fair test.</strong>
      </p>
      {live?.races?.length ? <LiveRecord live={live} /> : null}

      <h2>The backtest</h2>
      <Segmented label="Season" value={season} onChange={setPicked} options={seasons.map((s) => ({ value: s, label: String(s) }))} />

      {Object.entries(STAGES).map(([stage, label]) => {
        const s = rows.filter((r) => r.stage === stage);
        if (!s.length) return null;
        const methods = Object.keys(METHODS).filter((m) => s.some((r) => r.method === m));
        const metrics = Object.keys(METRICS).filter((m) => s.some((r) => r.metric === m));
        const n = Math.max(...s.map((r) => r.n_events));
        const get = (metric: string, method: string) =>
          s.find((r) => r.metric === metric && r.method === method)?.value;
        return (
          <section key={stage}>
            <h2>{label} ({n} races)</h2>
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Measure</th>
                    {methods.map((m) => <th className="num" key={m}>{METHODS[m]}</th>)}
                  </tr>
                </thead>
                <tbody>
                  {metrics.map((metric) => {
                    const [name, isPct] = METRICS[metric];
                    return (
                      <tr key={metric}>
                        <td>{name}</td>
                        {methods.map((m) => {
                          const v = get(metric, m);
                          return (
                            <td className="num" key={m} style={m === "model" ? { fontWeight: 600 } : undefined}>
                              {v == null ? "–" : isPct ? `${(100 * v).toFixed(0)}%` : v.toFixed(2)}
                            </td>
                          );
                        })}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </section>
        );
      })}

      {insights?.reviews?.length ? (
        <>
          <h2>Race by race: what we got right and wrong</h2>
          {insights.reviews.map((r, i) => (
            <details key={i} open={i === 0} className="card">
              <summary>{r.race}: {r.headline}</summary>
              <p className="badge">{BADGE[r.verdict ?? ""] ?? r.verdict}</p>
              {(r.body ?? "").split(/\n\n+/).map((p, j) => <p key={j}>{p}</p>)}
              <p className="caption">{AI_NOTE}</p>
            </details>
          ))}
        </>
      ) : null}

      <h2>What the measures mean</h2>
      <ul>
        <li><em>Winner surprise</em> (log loss): how surprised the forecast was by the actual winner. If it gave the winner 50%, the surprise is 0.69; at 10% it is 2.3. Lower is better.</li>
        <li><em>Win-chance error</em> (Brier score): how far all the win chances were from what happened.</li>
        <li><em>Favourite won</em>: how often the driver with the highest chance won. With about 20 races a season, this moves a lot by luck.</li>
      </ul>
    </>
  );
}

const SHORT: Record<string, string> = { pre_weekend: "Before the weekend", post_practice: "After practice", post_quali: "After qualifying" };

function LiveRecord({ live }: { live: TrackRecord }) {
  return (
    <section>
      <h2>Live record: the forecasts people saw</h2>
      <p className="caption">
        Every forecast published on this site before a race, scored against what happened. The backtest below
        re-predicts past races; this is the real-time record, and it grows with every race.
      </p>
      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Forecast made</th>
              <th className="num">Races</th>
              <th className="num">Favourite won</th>
              <th className="num">Podium finishers picked</th>
              <th className="num" title="How surprised the forecast was by the winner; lower is better">Winner surprise</th>
              <th className="num" title="The backtest's average for this stage (2026)">Backtest expects</th>
            </tr>
          </thead>
          <tbody>
            {Object.entries(live.summary).map(([stage, s]) => (
              <tr key={stage}>
                <td>{SHORT[stage] ?? stage}</td>
                <td className="num">{s.races}</td>
                <td className="num">{s.favourite_won} of {s.races}</td>
                <td className="num">{s.podium_hits_pct}%</td>
                <td className="num"><strong>{s.log_loss_win.toFixed(2)}</strong></td>
                <td className="num">{s.backtest.log_loss_win?.toFixed(2) ?? "–"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {live.races.map((r) => (
        <details key={r.race} className="card" open={r === live.races[0]}>
          <summary>{r.race}: won by {r.winner}</summary>
          <p className="caption">Podium: {r.podium.join(", ")}</p>
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Forecast made</th>
                  <th>Our favourite</th>
                  <th className="num">Favourite finished</th>
                  <th className="num">Winner's chance</th>
                  <th className="num">Podium picked</th>
                </tr>
              </thead>
              <tbody>
                {r.stages.map((s) => (
                  <tr key={s.stage}>
                    <td>{SHORT[s.stage] ?? s.stage}</td>
                    <td>{s.favourite} ({s.favourite_win_pct}%)</td>
                    <td className="num">{s.winner_hit ? "✅ won" : `P${s.favourite_finished}`}</td>
                    <td className="num">{s.winner_win_pct}% (our no. {s.winner_model_rank})</td>
                    <td className="num">{s.podium_hits} of 3</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </details>
      ))}
    </section>
  );
}
