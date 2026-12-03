import { useState } from "react";
import { AI_NOTE, Loading, Missing, Segmented } from "../components";
import { type AccuracyRow, type Insights, type TrackRecord, useData } from "../data";
import { useShowAll } from "../hub";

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
const SHORT: Record<string, string> = { pre_weekend: "Before the weekend", post_practice: "After practice", post_quali: "After qualifying" };

/** The re-prediction of past seasons: one season and one forecast stage at a time. */
export function Backtest() {
  const acc = useData<AccuracyRow[]>("accuracy");
  const [picked, setPicked] = useState<number | null>(null);
  const [stagePicked, setStage] = useState<string | null>(null);
  if (acc === undefined) return <Loading what="backtest" />;
  if (!acc?.length) return <Missing text="No backtest results published." />;

  const seasons = [...new Set(acc.map((r) => r.season))].sort((a, b) => b - a);
  const season = picked ?? seasons[0];
  const rows = acc.filter((r) => r.season === season && r.metric in METRICS);
  const stages = Object.keys(STAGES).filter((s) => rows.some((r) => r.stage === s));
  const stage = stagePicked && stages.includes(stagePicked) ? stagePicked : stages[0];
  const s = rows.filter((r) => r.stage === stage);
  const methods = Object.keys(METHODS).filter((m) => s.some((r) => r.method === m));
  const metrics = Object.keys(METRICS).filter((m) => s.some((r) => r.metric === m));
  const n = s.length ? Math.max(...s.map((r) => r.n_events)) : 0;
  const get = (metric: string, method: string) => s.find((r) => r.metric === metric && r.method === method)?.value;

  return (
    <>
      <h1>The backtest</h1>
      <p className="sub">
        Every race of the last two seasons predicted again <strong>using only data from before
        that weekend</strong>, then compared with what happened and with simple rules anyone could
        use. The settings were tuned on 2025 only, so <strong>2026 is the fair test.</strong>
      </p>
      <div className="row-actions">
        <Segmented label="Season" value={season} onChange={setPicked} options={seasons.map((y) => ({ value: y, label: String(y) }))} />
        <select aria-label="Forecast stage" value={stage} onChange={(e) => setStage(e.target.value)}>
          {stages.map((k) => <option key={k} value={k}>{STAGES[k]}</option>)}
        </select>
      </div>
      <h2 style={{ marginTop: "1rem" }}>{STAGES[stage]} ({n} races)</h2>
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
      <p className="caption">
        The other columns are the simple rules: the championship leader as favourite, last race's
        winner as favourite, and (after qualifying) the driver on pole.
      </p>
      <details className="fold">
        <summary>What the measures mean</summary>
        <ul>
          <li><em>Winner surprise</em> (log loss): how surprised the forecast was by the actual winner. If it gave the winner 50%, the surprise is 0.69; at 10% it is 2.3. Lower is better.</li>
          <li><em>Win-chance error</em> (Brier score): how far all the win chances were from what happened.</li>
          <li><em>Favourite won</em>: how often the driver with the highest chance won. With about 20 races a season, this moves a lot by luck.</li>
          <li><em>Order match</em>: how close the predicted order was to the real one (1 = exactly right).</li>
        </ul>
      </details>
    </>
  );
}

/** The forecasts people actually saw, scored after each race, and the race reviews. */
export function LiveRecordPage() {
  const live = useData<TrackRecord>("track_record");
  const insights = useData<Insights>("insights");
  const races = useShowAll(live?.races ?? [], 3);
  const reviews = useShowAll(insights?.reviews ?? [], 4);
  if (live === undefined) return <Loading what="live record" />;

  return (
    <>
      <h1>How accurate is it?</h1>
      <p className="sub">
        Every forecast published on this site before a race, scored against what happened. It
        grows with every race. The <em>Backtest</em> re-predicts whole past seasons.
      </p>
      {!live?.races?.length ? (
        <p className="notice">The live record starts after the first race forecast on this site.</p>
      ) : (
        <>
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
          {races.shown.map((r, i) => (
            <details key={r.race} className="fold" open={i === 0}>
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
          {races.button}
        </>
      )}

      {reviews.shown.length ? (
        <>
          <h2>Race reviews: what we got right and wrong</h2>
          {reviews.shown.map((r, i) => (
            <details key={i} className="fold">
              <summary>{r.race}: {r.headline}</summary>
              <p className="badge">{BADGE[r.verdict ?? ""] ?? r.verdict}</p>
              {(r.body ?? "").split(/\n\n+/).map((p, j) => <p key={j}>{p}</p>)}
              <p className="caption">{AI_NOTE}</p>
            </details>
          ))}
          {reviews.button}
        </>
      ) : null}
    </>
  );
}
