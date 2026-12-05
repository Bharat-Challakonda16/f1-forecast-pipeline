import { useState } from "react";
import { BarChart, Loading, Missing, Segmented } from "../components";
import { type AccuracyRow, type Insights, type TrackRecord, useData } from "../data";
import { useShowAll } from "../hub";
import { InfoTip } from "../ui";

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
  model: "Our model",
  simulator: "Simulator alone (old)",
  championship: "Championship leader",
  previous_race: "Last race's winner",
  grid: "Driver on pole",
  previous_quali: "Last qualifying",
};
const BADGE: Record<string, string> = { "good call": "✅ Good call", mixed: "➖ Mixed", missed: "❌ Missed" };
const SHORT: Record<string, string> = { pre_weekend: "Before the weekend", post_practice: "After practice", post_quali: "After qualifying" };

/** The re-prediction of past seasons: a headline chart, then the full table folded. */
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
  const quali = stage.startsWith("qualifying");
  const headMetric = quali ? "pole_hit" : "winner_hit";

  return (
    <>
      <h1>The backtest</h1>
      <p className="sub">
        Every race of five seasons (2022–2026) predicted again <strong>using only data from before
        that weekend</strong>, and compared with simple rules anyone could use. Our model mixes the
        race simulator with two other models; for each season the mix was tuned on the{" "}
        <strong>other four seasons only</strong>, so no season grades its own homework.
      </p>
      <div className="row-actions">
        <Segmented label="Season" value={season} onChange={setPicked} options={seasons.map((y) => ({ value: y, label: String(y) }))} />
        <select aria-label="Forecast stage" value={stage} onChange={(e) => setStage(e.target.value)}>
          {stages.map((k) => <option key={k} value={k}>{STAGES[k]}</option>)}
        </select>
      </div>

      <h2>{quali ? "How often does the favourite take pole?" : "How often does the favourite win?"}</h2>
      <p className="caption">{season}, {STAGES[stage].toLowerCase()}, {n} races.</p>
      <BarChart
        label="How often the favourite won"
        max={1}
        rows={methods.filter((m) => get(headMetric, m) != null).map((m) => ({
          key: m,
          name: m === "model" ? <strong>{METHODS[m]}</strong> : METHODS[m],
          value: get(headMetric, m) as number,
          text: `${Math.round(100 * (get(headMetric, m) as number))}%`,
          tip: `${METHODS[m]}: the favourite ${quali ? "took pole" : "won"} in ${Math.round(100 * (get(headMetric, m) as number))}% of races`,
        }))}
      />

      <details className="fold">
        <summary>All measures</summary>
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
      </details>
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

/** The forecasts people actually saw, scored after each race, with the AI review per race. */
export function LiveRecordPage() {
  const live = useData<TrackRecord>("track_record");
  const insights = useData<Insights>("insights");
  const races = useShowAll(live?.races ?? [], 4);
  if (live === undefined) return <Loading what="live record" />;

  const stagesScored = live?.races.reduce((n, r) => n + r.stages.length, 0) ?? 0;
  const favWon = live?.races.reduce((n, r) => n + r.stages.filter((s) => s.winner_hit).length, 0) ?? 0;
  const podiumPct = stagesScored ? Math.round((100 * (live?.races.reduce((n, r) => n + r.stages.reduce((m, s) => m + s.podium_hits, 0), 0) ?? 0)) / (3 * stagesScored)) : 0;
  const review = (race: string) => insights?.reviews?.find((r) => r.race === race);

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
          <div className="tiles">
            <div className="tile"><div className="label">Races forecast live</div><div className="value">{live.races.length}</div></div>
            <div className="tile"><div className="label">Favourite won</div><div className="value">{favWon} of {stagesScored}</div><div className="note">forecast stages</div></div>
            <div className="tile"><div className="label">Podium finishers picked</div><div className="value">{podiumPct}%</div><div className="note">of the top 3, across stages</div></div>
          </div>
          {races.shown.map((r) => {
            const rv = review(r.race);
            return (
              <div key={r.race} className="card race-card">
                <div className="race-card-head">
                  <div>
                    <strong>{r.race.toUpperCase()}</strong>
                    <span className="caption"> · won by {r.winner}</span>
                  </div>
                  <span>
                    {rv?.verdict && <span className="badge">{BADGE[rv.verdict] ?? rv.verdict}</span>}{" "}
                    {rv?.body && (
                      <InfoTip label="Race review" align="right">
                        {rv.headline && <strong className="pop-head">{rv.headline}</strong>}
                        {(rv.body ?? "").split(/\n\n+/).map((p, j) => <span className="pop-p" key={j}>{p}</span>)}
                      </InfoTip>
                    )}
                  </span>
                </div>
                <ul className="stage-list">
                  {r.stages.map((s) => (
                    <li key={s.stage}>
                      <span className="caption">{SHORT[s.stage] ?? s.stage}</span>
                      <span><strong>{s.favourite}</strong> {s.favourite_win_pct}% → {s.winner_hit ? <b className="won">WON ✅</b> : `finished P${s.favourite_finished}`}</span>
                      <span className="caption">podium {s.podium_hits}/3</span>
                    </li>
                  ))}
                </ul>
                <p className="caption">Podium: {r.podium.join(", ")}</p>
              </div>
            );
          })}
          {races.button}
          <ModelDuels models={live.models} />
        </>
      )}
    </>
  );
}

const MODEL_NAMES: Record<string, string> = {
  sim_v11: "Simulator alone (old forecast)",
  ai_v1: "AI forecaster (Claude)",
};

/** Models run in the background, each scored against the published forecast on the same races. */
function ModelDuels({ models }: { models?: TrackRecord["models"] }) {
  const stages = Object.keys(SHORT).filter((s) => models?.[s]?.length);
  if (!stages.length) return null;
  return (
    <details className="fold">
      <summary>Challengers: models running in the background</summary>
      <p className="caption">
        These forecasts are made before each race but not shown. Each is compared with the published
        forecast on the same races. A challenger earns a say in the forecast only if it keeps winning.
      </p>
      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Stage</th>
              <th>Model</th>
              <th className="num">Races</th>
              <th className="num">Favourite won</th>
              <th className="num">Podium picked</th>
              <th className="num">Winner surprise</th>
            </tr>
          </thead>
          <tbody>
            {stages.flatMap((s) =>
              models![s].flatMap((d) =>
                (["published", "shadow"] as const).map((side) => (
                  <tr key={`${s}-${d.model_version}-${side}`}>
                    <td>{side === "published" ? SHORT[s] : ""}</td>
                    <td style={side === "published" ? { fontWeight: 600 } : undefined}>
                      {side === "published" ? "Published forecast" : MODEL_NAMES[d.model_version] ?? d.model_version}
                    </td>
                    <td className="num">{d.races}</td>
                    <td className="num">{d[side].favourite_won}</td>
                    <td className="num">{d[side].podium_hits_pct}%</td>
                    <td className="num">{d[side].log_loss_win.toFixed(2)}</td>
                  </tr>
                )),
              ),
            )}
          </tbody>
        </table>
      </div>
    </details>
  );
}
