/* eslint-disable @typescript-eslint/no-explicit-any */
import { useState } from "react";
import { AI_NOTE, post, useAi } from "../api";
import { PairedBars } from "../charts";
import { pct } from "../components";
import { type NextRace, useData } from "../data";
import { call, type CompareRow, useSim } from "../sim/client";
import SimStatus from "./SimStatus";

type Kind = "penalty" | "pitlane" | "dns" | "pace";
interface DriverChange { driver: string; kind: Kind; amount: number }

const EXAMPLES = [
  "What if it rains during the race?",
  "Verstappen starts from the pit lane",
  "Ferrari bring a big upgrade",
  "What if there are lots of safety cars?",
];

interface AiPlan { understood: boolean; summary?: string; settings?: Record<string, any>; skipped?: string[]; not_possible?: string | null }

const SC_OPTIONS = [
  { v: 0, label: "None at all" },
  { v: 0.5, label: "Half as many" },
  { v: 1, label: "Usual for this track" },
  { v: 2, label: "Twice as many" },
  { v: 3, label: "Three times as many" },
];

/** How many hand settings differ from the forecast (shown on the folded controls). */
function changeCount(wet: number | null, baseWet: number, sc: number, temp: number | null, baseTemp: number, drivers: number, teamS: number) {
  return (wet != null && wet !== baseWet ? 1 : 0) + (sc !== 1 ? 1 : 0) + (temp != null && temp !== baseTemp ? 1 : 0) + drivers + (teamS !== 0 ? 1 : 0);
}

export default function WhatIf() {
  const race = useData<NextRace>("next_race");
  const { info, error, status } = useSim();
  const [wet, setWet] = useState<number | null>(null);
  const [sc, setSc] = useState(1);
  const [temp, setTemp] = useState<number | null>(null);
  const [changes, setChanges] = useState<DriverChange[]>([]);
  const [team, setTeam] = useState({ id: "", s: 0 });
  const [draft, setDraft] = useState<DriverChange>({ driver: "", kind: "penalty", amount: 5 });
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ rows?: CompareRow[]; problems?: string[] } | null>(null);
  const ai = useAi();
  const [question, setQuestion] = useState("");
  const [plan, setPlan] = useState<AiPlan | null>(null);
  const [aiError, setAiError] = useState<string | null>(null);
  const [asking, setAsking] = useState(false);
  const [why, setWhy] = useState<{ headline: string; body: string } | null>(null);

  const name = (id: string) => info?.drivers.find((d) => d.id === id)?.name ?? id;
  const baseWet = Math.round(100 * (info?.circuit.p_wet_race ?? 0));
  const baseTemp = Math.round(info?.circuit.track_temp_c ?? 35);

  const settings = () => {
    const s: Record<string, unknown> = {};
    if (wet != null && wet !== baseWet) s.wet_race_pct = wet;
    if (sc !== 1) s.safety_car_factor = sc;
    if (temp != null && temp !== baseTemp) s.track_temp_c = temp;
    const pen: Record<string, number> = {}, pace: Record<string, number> = {}, dns: string[] = [];
    for (const c of changes) {
      if (c.kind === "penalty") pen[c.driver] = Math.min(99, (pen[c.driver] ?? 0) + c.amount);
      if (c.kind === "pitlane") pen[c.driver] = 99;
      if (c.kind === "dns") dns.push(c.driver);
      if (c.kind === "pace") pace[c.driver] = c.amount;
    }
    if (Object.keys(pen).length) s.grid_penalty = pen;
    if (Object.keys(pace).length) s.driver_pace_s = pace;
    if (dns.length) s.not_starting = dns;
    if (team.id && team.s !== 0) s.team_pace_s = { [team.id]: team.s };
    return s;
  };

  const runIt = async (s?: Record<string, unknown>) => {
    setBusy(true);
    setWhy(null);
    let out: { rows?: CompareRow[]; problems?: string[] };
    try {
      out = await call("whatif", JSON.stringify(s ?? settings()), 2000);
    } catch (e) {
      out = { problems: [(e as Error).message] };
    }
    setResult(out);
    setBusy(false);
    return out;
  };

  // the AI's settings into the controls, so the visitor can see and adjust them
  const applySettings = (s: Record<string, any>) => {
    setWet(s.wet_race_pct ?? null);
    const f = s.safety_car_factor;
    setSc(f == null ? 1 : SC_OPTIONS.reduce((b, o) => (Math.abs(o.v - f) < Math.abs(b - f) ? o.v : b), 1));
    setTemp(s.track_temp_c ?? null);
    const ch: DriverChange[] = [];
    for (const [d, p] of Object.entries<number>(s.grid_penalty ?? {}))
      ch.push(p >= 99 ? { driver: d, kind: "pitlane", amount: 99 } : { driver: d, kind: "penalty", amount: p });
    for (const d of s.not_starting ?? []) ch.push({ driver: d, kind: "dns", amount: 0 });
    for (const [d, v] of Object.entries<number>(s.driver_pace_s ?? {})) ch.push({ driver: d, kind: "pace", amount: v });
    setChanges(ch);
    const [t] = Object.entries<number>(s.team_pace_s ?? {});
    setTeam(t ? { id: t[0], s: t[1] } : { id: "", s: 0 });
  };

  const askAi = async (q: string) => {
    if (!q.trim()) return;
    setAsking(true);
    setAiError(null);
    setPlan(null);
    setWhy(null);
    const { data, error } = await post<AiPlan>("/api/whatif/interpret", { question: q });
    setAsking(false);
    if (error || !data) return setAiError(error);
    setPlan(data);
    if (!data.understood || !data.settings || !Object.keys(data.settings).length) return;
    applySettings(data.settings);
    const out = await runIt(data.settings);
    if (!out.rows) return;
    const ex = await post<{ text: { headline: string; body: string } | null }>("/api/whatif/explain", {
      question: q, summary: data.summary, rows: out.rows.slice(0, 12), wet: data.settings.wet_race_pct != null, kinds: Object.keys(data.settings),
    });
    if (ex.data?.text) setWhy(ex.data.text);
  };

  const describe = (c: DriverChange) =>
    c.kind === "penalty" ? `${c.amount}-place grid penalty`
      : c.kind === "pitlane" ? "starts from the pit lane"
      : c.kind === "dns" ? "doesn't start"
      : `${c.amount > 0 ? "+" : ""}${c.amount.toFixed(1)} s per lap ${c.amount < 0 ? "faster" : "slower"}`;

  return (
    <>
      <h1>What-if lab</h1>
      <p className="sub">
        Change something about the <strong>{race?.event.event_name ?? "next race"}</strong> and our
        simulator runs the race again, 2,000 times, with and without your change. It runs in
        your browser.
      </p>
      {!info ? (
        <SimStatus status={status} error={error} />
      ) : (
        <>
          {ai && (
            <div className="card">
              <h3 style={{ marginTop: 0 }}>Ask in your own words</h3>
              <div className="chips">
                {EXAMPLES.map((e) => (
                  <button key={e} className="chip" onClick={() => { setQuestion(e); askAi(e); }} disabled={asking || busy}>{e}</button>
                ))}
              </div>
              <form className="row-actions" onSubmit={(e) => { e.preventDefault(); askAi(question); }}>
                <input type="text" aria-label="Your what-if" value={question} maxLength={300} onChange={(e) => setQuestion(e.target.value)}
                  placeholder="e.g. Norris gets a 5-place grid penalty and it's 10 degrees hotter" style={{ flex: 1, minWidth: 220 }} />
                <button className="btn primary" disabled={asking || busy || !question.trim()}>
                  {asking ? <><span className="spinner" aria-hidden />Reading…</> : "Simulate"}
                </button>
              </form>
              {aiError && <p className="notice">{aiError}</p>}
              {plan && !plan.understood && <p className="notice">{plan.not_possible ?? "That can't be simulated."} Try weather, pace, grid penalties, a driver not starting, safety cars or track temperature.</p>}
              {plan?.understood && (
                <p><strong>We simulated:</strong> {plan.summary}{plan.not_possible ? <span className="caption"> Left out: {plan.not_possible}</span> : null}</p>
              )}
              <p className="caption">An AI turns your question into the settings below; every number comes from the simulator. Or set things by hand.</p>
            </div>
          )}

          <details className="fold" open={!ai}>
          <summary>{ai ? "Or set things by hand" : "Set the conditions"}{changeCount(wet, baseWet, sc, temp, baseTemp, changes.length, team.s) ? ` (${changeCount(wet, baseWet, sc, temp, baseTemp, changes.length, team.s)} set)` : ""}</summary>
          <h3>Conditions</h3>
          <div className="controls">
            <div className="control">
              <label htmlFor="wet">Chance of a wet race <output>{wet ?? baseWet}%</output></label>
              <input id="wet" type="range" min={0} max={100} step={5} value={wet ?? baseWet} onChange={(e) => setWet(+e.target.value)} />
              <span className="caption">Forecast: {baseWet}%. 100% = it definitely rains.</span>
            </div>
            <div className="control">
              <label htmlFor="sc">Safety cars</label>
              <select id="sc" value={sc} onChange={(e) => setSc(+e.target.value)}>
                {SC_OPTIONS.map((o) => <option key={o.v} value={o.v}>{o.label}</option>)}
              </select>
            </div>
            <div className="control">
              <label htmlFor="temp">Track temperature <output>{temp ?? baseTemp} °C</output></label>
              <input id="temp" type="range" min={5} max={65} value={temp ?? baseTemp} onChange={(e) => setTemp(+e.target.value)} />
              <span className="caption">Forecast: {baseTemp} °C. Hotter tracks wear tyres faster.</span>
            </div>
          </div>

          <h3>Drivers and teams</h3>
          <div className="row-actions">
            <select aria-label="Driver" value={draft.driver} onChange={(e) => setDraft({ ...draft, driver: e.target.value })}>
              <option value="">Pick a driver…</option>
              {[...info.drivers].sort((a, b) => a.name.localeCompare(b.name)).map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
            </select>
            <select aria-label="Change" value={draft.kind} onChange={(e) => setDraft({ ...draft, kind: e.target.value as Kind, amount: e.target.value === "pace" ? -0.3 : 5 })}>
              <option value="penalty">grid penalty</option>
              <option value="pitlane">starts from the pit lane</option>
              <option value="dns">doesn't start</option>
              <option value="pace">faster / slower</option>
            </select>
            {draft.kind === "penalty" && (
              <select aria-label="Places" value={draft.amount} onChange={(e) => setDraft({ ...draft, amount: +e.target.value })}>
                {[3, 5, 10, 15, 20].map((p) => <option key={p} value={p}>{p} places</option>)}
              </select>
            )}
            {draft.kind === "pace" && (
              <select aria-label="Seconds per lap" value={draft.amount} onChange={(e) => setDraft({ ...draft, amount: +e.target.value })}>
                {[-1, -0.5, -0.3, -0.1, 0.1, 0.3, 0.5, 1].map((s) => (
                  <option key={s} value={s}>{s > 0 ? "+" : ""}{s} s per lap ({s < 0 ? "faster" : "slower"})</option>
                ))}
              </select>
            )}
            <button className="btn" disabled={!draft.driver} onClick={() => { setChanges([...changes.filter((c) => !(c.driver === draft.driver && c.kind === draft.kind)), draft]); setDraft({ ...draft, driver: "" }); }}>
              Add
            </button>
          </div>
          {changes.length > 0 && (
            <ul className="change-list">
              {changes.map((c, i) => (
                <li key={i}>
                  <span><strong>{name(c.driver)}</strong>: {describe(c)}</span>
                  <button className="chip" onClick={() => setChanges(changes.filter((_, j) => j !== i))} aria-label={`Remove ${name(c.driver)}`}>Remove</button>
                </li>
              ))}
            </ul>
          )}
          <div className="controls">
            <div className="control">
              <label htmlFor="team">A team brings an upgrade (or loses pace)</label>
              <select id="team" value={team.id} onChange={(e) => setTeam({ ...team, id: e.target.value })}>
                <option value="">No team change</option>
                {info.teams.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
              </select>
            </div>
            <div className="control">
              <label htmlFor="teams">Team pace change <output>{team.s > 0 ? "+" : ""}{team.s.toFixed(1)} s/lap</output></label>
              <input id="teams" type="range" min={-1} max={1} step={0.1} value={team.s} disabled={!team.id} onChange={(e) => setTeam({ ...team, s: +e.target.value })} />
              <span className="caption">Negative = faster. 0.3 s per lap is a big upgrade.</span>
            </div>
          </div>
          </details>

          <div className="row-actions">
            <button className="btn primary" onClick={() => runIt()} disabled={busy}>
              {busy ? <><span className="spinner" aria-hidden />Running 2,000 races twice…</> : "Simulate"}
            </button>
            <button className="btn" onClick={() => { setWet(null); setSc(1); setTemp(null); setChanges([]); setTeam({ id: "", s: 0 }); setResult(null); }}>Reset</button>
          </div>

          {result?.problems && <p className="notice">That can't be simulated: {result.problems.join("; ")}.</p>}
          {result?.rows && (
            <>
              {why && (
                <div className="card ai-card">
                  <h3>{why.headline}</h3>
                  <p>{why.body}</p>
                  <p className="caption">{AI_NOTE}</p>
                </div>
              )}
              <h2>Chance to win</h2>
              <PairedBars
                before="As forecast"
                after="With your change"
                rows={result.rows.slice(0, 10).map((r) => ({ key: r.driver_id, name: r.name, a: r.p_win_before, b: r.p_win_after }))}
              />
              <details className="fold">
              <summary>Top 10: win and podium, before and after</summary>
              <div className="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>Driver</th>
                      <th className="num">Win (forecast)</th>
                      <th className="num">Win (what-if)</th>
                      <th className="num">Podium (forecast)</th>
                      <th className="num">Podium (what-if)</th>
                    </tr>
                  </thead>
                  <tbody>
                    {result.rows.slice(0, 10).map((r) => (
                      <tr key={r.driver_id}>
                        <td>{r.name}</td>
                        <td className="num">{pct(r.p_win_before)}</td>
                        <td className="num"><strong>{pct(r.p_win_after)}</strong></td>
                        <td className="num">{pct(r.p_podium_before)}</td>
                        <td className="num"><strong>{pct(r.p_podium_after)}</strong></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              </details>
              <p className="caption">
                "As forecast" re-runs the published forecast with 2,000 instead of 10,000 races, so it
                can differ by a point or two from the Race page. Both use the same random draws, so
                the difference is your change.
              </p>
            </>
          )}
        </>
      )}
    </>
  );
}
