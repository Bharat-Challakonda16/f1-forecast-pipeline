import { useState } from "react";
import { AI_NOTE, Loading, Missing, Team } from "../components";
import { type DriverProfile, type Insights, useData } from "../data";

const TRAITS: Record<string, string> = {
  quali_pace: "Qualifying pace",
  race_pace: "Race pace",
  starts: "Starts",
  tyre_wear: "Tyre management",
  consistency: "Consistency",
  error_rate: "Avoiding crashes",
  wet_skill: "Wet weather",
};
// diverging: blue = better than the average driver, grey = can't tell, red = worse
const VERDICTS: Record<string, string> = {
  "clearly better": "var(--div-strong-good)",
  "probably better": "var(--div-good)",
  "not clear": "var(--div-mid)",
  "probably worse": "var(--div-bad)",
  "clearly worse": "var(--div-strong-bad)",
};

export default function Drivers() {
  const drivers = useData<DriverProfile[]>("drivers");
  const insights = useData<Insights>("insights");
  const [id, setId] = useState<string | null>(null);
  if (drivers === undefined) return <Loading what="drivers" />;
  if (!drivers?.length) return <Missing text="Driver profiles appear after the next forecast run." />;

  const sorted = [...drivers].sort((a, b) => a.full_name.localeCompare(b.full_name));
  const d = sorted.find((x) => x.driver_id === id) ?? sorted[0];
  const card = insights?.drivers?.[d.driver_id];
  const rows = Object.keys(TRAITS)
    .map((k) => d.traits.find((t) => t.trait === k))
    .filter((t): t is DriverProfile["traits"][number] => !!t && t.grid_rank != null);

  return (
    <>
      <h1>Drivers</h1>
      <p className="sub">
        How the model rates each driver, trait by trait, against the rest of the current grid.
        These are the numbers the simulator uses.
      </p>
      <label>
        <span className="caption" style={{ display: "block" }}>Driver</span>
        <select value={d.driver_id} onChange={(e) => setId(e.target.value)}>
          {sorted.map((x) => (
            <option key={x.driver_id} value={x.driver_id}>{x.full_name}</option>
          ))}
        </select>
      </label>
      <h2>
        {d.full_name} <span className="caption" style={{ fontSize: "1rem" }}><Team name={d.team_name} color={d.team_color} /></span>
      </h2>

      {card && (
        <div className="card">
          <p>{card.summary}</p>
          <div className="tiles" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(240px, 1fr))" }}>
            <div>
              <strong>Strengths</strong>
              <ul>{(card.strengths?.length ? card.strengths : ["Nothing stands out clearly yet"]).map((s, i) => <li key={i}>{s}</li>)}</ul>
            </div>
            <div>
              <strong>Weaknesses</strong>
              <ul>{(card.weaknesses?.length ? card.weaknesses : ["Nothing stands out clearly yet"]).map((s, i) => <li key={i}>{s}</li>)}</ul>
            </div>
          </div>
          {card.uncertainty && <p><em>{card.uncertainty}</em></p>}
          <p className="caption">{AI_NOTE}</p>
        </div>
      )}

      <h3>Rank on the current grid (longer bar = better)</h3>
      <div className="bars" role="list" aria-label="Driver traits">
        {rows.map((t) => {
          const score = (t.grid_size - (t.grid_rank as number) + 1) / t.grid_size;
          const tip = `${TRAITS[t.trait]}: ${t.grid_rank} of ${t.grid_size}, ${t.verdict} (${t.data})`;
          return (
            <div key={t.trait} style={{ display: "contents" }} role="listitem">
              <div className="name">{TRAITS[t.trait]}</div>
              <div className="row" tabIndex={0} aria-label={tip} title={tip}>
                <div className="bar" style={{ width: `${80 * score}%`, background: VERDICTS[t.verdict] ?? "var(--div-mid)" }} />
                <span className="val">
                  {t.grid_rank} of {t.grid_size} · {t.verdict}
                </span>
              </div>
            </div>
          );
        })}
      </div>
      <div className="legend" aria-label="Compared with an average driver">
        {Object.entries(VERDICTS).map(([k, c]) => (
          <span key={k}><i style={{ background: c }} />{k}</span>
        ))}
      </div>
      <p className="caption">
        Compared with the average of the current grid: "clearly" = 90% sure, "probably" = 80%
        sure, grey = the data can't tell yet. Rookies start from the average and move as data
        arrives.
      </p>
    </>
  );
}
