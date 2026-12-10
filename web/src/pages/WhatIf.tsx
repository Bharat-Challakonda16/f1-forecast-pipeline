/* eslint-disable @typescript-eslint/no-explicit-any */
import { type CSSProperties, useEffect, useState } from "react";
import { post, useAi } from "../api";
import { PairedBars } from "../charts";
import { pct } from "../components";
import { LoadingCar, useCrossFlip } from "../motion";
import { type DriverProfile, type NextRace, useData } from "../data";
import { call, type CompareRow, useSim } from "../sim/client";
import { DriverPic, InfoTip, Podium, type PodiumEntry, TeamPic, lastName } from "../ui";
import SimStatus from "./SimStatus";

type Kind = "penalty" | "pitlane" | "dns" | "pace";
interface DriverChange { driver: string; kind: Kind; amount: number }
interface AiPlan { understood: boolean; summary?: string; settings?: Record<string, any>; skipped?: string[]; not_possible?: string | null }

const SC_OPTIONS = [
  { v: 0, label: "None at all" },
  { v: 0.5, label: "Half as many" },
  { v: 1, label: "Usual for this track" },
  { v: 2, label: "Twice as many" },
  { v: 3, label: "Three times as many" },
];

// one-tap scenarios; "for" ones ask for a driver or team first
const QUICK = [
  { id: "rain", icon: "🌧", label: "Rain race", settings: { wet_race_pct: 100 }, summary: "A wet race" },
  { id: "sc", icon: "🚨", label: "Lots of safety cars", settings: { safety_car_factor: 3 }, summary: "Three times as many safety cars as usual" },
  { id: "penalty", icon: "⬇️", label: "Grid penalty for…", needs: "driver" as const },
  { id: "upgrade", icon: "🔧", label: "Big upgrade for…", needs: "team" as const },
  { id: "hot", icon: "🔥", label: "Hot track, 50 °C", settings: { track_temp_c: 50 }, summary: "Track temperature 50 °C" },
];

function changeCount(wet: number | null, baseWet: number, sc: number, temp: number | null, baseTemp: number, drivers: number, teamS: number) {
  return (wet != null && wet !== baseWet ? 1 : 0) + (sc !== 1 ? 1 : 0) + (temp != null && temp !== baseTemp ? 1 : 0) + drivers + (teamS !== 0 ? 1 : 0);
}

export default function WhatIf() {
  const race = useData<NextRace>("next_race");
  const profiles = useData<DriverProfile[]>("drivers");
  const { info, error, status } = useSim();
  const [wet, setWet] = useState<number | null>(null);
  const [sc, setSc] = useState(1);
  const [temp, setTemp] = useState<number | null>(null);
  const [changes, setChanges] = useState<DriverChange[]>([]);
  const [team, setTeam] = useState({ id: "", s: 0 });
  const [draft, setDraft] = useState<DriverChange>({ driver: "", kind: "penalty", amount: 5 });
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ rows?: CompareRow[]; problems?: string[] } | null>(null);
  const baRef = useCrossFlip<HTMLDivElement>(busy ? null : result);
  const ai = useAi();
  const [question, setQuestion] = useState("");
  const [summary, setSummary] = useState<string | null>(null);
  const [notPossible, setNotPossible] = useState<string | null>(null);
  const [aiError, setAiError] = useState<string | null>(null);
  const [asking, setAsking] = useState(false);
  const [why, setWhy] = useState<{ headline: string; body: string } | null>(null);
  const [needs, setNeeds] = useState<"driver" | "team" | null>(null);

  const name = (id: string) => info?.drivers.find((d) => d.id === id)?.name ?? id;
  const prof = (id: string) => profiles?.find((p) => p.driver_id === id);
  const baseWet = Math.round(100 * (info?.circuit.p_wet_race ?? 0));
  const baseTemp = Math.round(info?.circuit.track_temp_c ?? 35);
  // the garage's wind tunnel (behind the page) shows the weather you set
  useEffect(() => {
    window.dispatchEvent(new CustomEvent("pitwall-lab", { detail: { wet: (wet ?? baseWet) / 100, temp: temp ?? baseTemp } }));
  }, [wet, temp, baseWet, baseTemp]);
  const teamColor = (tid: string) => race?.forecasts?.[race.latest_stage]?.find((r) => r.constructor_id === tid)?.team_color;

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

  /** Run a scenario (from the AI, a quick card or the hand controls), then ask for the why. */
  const simulate = async (s: Record<string, any>, label: string, q: string) => {
    setSummary(label);
    applySettings(s);
    const out = await runIt(s);
    if (!out.rows || !ai) return;
    const ex = await post<{ text: { headline: string; body: string } | null }>("/api/whatif/explain", {
      question: q, summary: label, rows: out.rows.slice(0, 12), wet: s.wet_race_pct != null, kinds: Object.keys(s),
    });
    if (ex.data?.text) setWhy(ex.data.text);
  };

  const askAi = async (q: string) => {
    if (!q.trim()) return;
    setAsking(true);
    setAiError(null);
    setNotPossible(null);
    setWhy(null);
    const { data, error } = await post<AiPlan>("/api/whatif/interpret", { question: q });
    setAsking(false);
    if (error || !data) return setAiError(error);
    if (!data.understood || !data.settings || !Object.keys(data.settings).length) {
      setNotPossible(data.not_possible ?? "That can't be simulated.");
      return;
    }
    if (data.not_possible) setNotPossible(`Left out: ${data.not_possible}`);
    await simulate(data.settings, data.summary ?? q, q);
  };

  const quick = (id: string, who?: string) => {
    const card = QUICK.find((c) => c.id === id)!;
    setNeeds(null);
    setNotPossible(null);
    if (card.needs === "driver" && who) return simulate({ grid_penalty: { [who]: 10 } }, `${name(who)} gets a 10-place grid penalty`, card.label);
    if (card.needs === "team" && who) return simulate({ team_pace_s: { [who]: -0.3 } }, `${info?.teams.find((t) => t.id === who)?.name ?? who} bring a big upgrade (0.3 s a lap faster)`, card.label);
    if (card.settings) return simulate(card.settings, card.summary!, card.label);
    setNeeds(card.needs!);
  };

  const describe = (c: DriverChange) =>
    c.kind === "penalty" ? `${c.amount}-place grid penalty`
      : c.kind === "pitlane" ? "starts from the pit lane"
      : c.kind === "dns" ? "doesn't start"
      : `${c.amount > 0 ? "+" : ""}${c.amount.toFixed(1)} s per lap ${c.amount < 0 ? "faster" : "slower"}`;

  const rows = result?.rows ?? [];
  const top = (key: "p_win_before" | "p_win_after"): (PodiumEntry | null)[] =>
    [...rows].sort((a, b) => b[key] - a[key]).slice(0, 3).map((r) => ({
      id: r.driver_id, name: r.name, team: info?.teams.find((t) => t.id === prof(r.driver_id)?.constructor_id)?.name ?? prof(r.driver_id)?.team_name ?? "",
      color: prof(r.driver_id)?.team_color, number: prof(r.driver_id)?.car_number, big: pct(r[key]), bigLabel: "to win",
    }));
  const deltas = rows.map((r) => ({ r, d: r.p_win_after - r.p_win_before })).filter((x) => Math.abs(x.d) >= 0.005);
  const winners = [...deltas].sort((a, b) => b.d - a.d).filter((x) => x.d > 0).slice(0, 3);
  const losers = [...deltas].sort((a, b) => a.d - b.d).filter((x) => x.d < 0).slice(0, 3);

  return (
    <>
      <h1>What if…?</h1>
      <p className="sub">
        Change something about the <strong>{race?.event.event_name ?? "next race"}</strong> and our
        simulator runs the race again, 2,000 times, with and without your change. It runs in your browser.
      </p>
      {!info ? (
        <SimStatus status={status} error={error} />
      ) : (
        <>
          {ai && (
            <form className="ask-hero" onSubmit={(e) => { e.preventDefault(); askAi(question); }}>
              <label htmlFor="wi-q">Ask in your own words</label>
              <div className="ask-row">
                <input id="wi-q" type="text" value={question} maxLength={300} onChange={(e) => setQuestion(e.target.value)}
                  placeholder="e.g. Norris starts from the pit lane and it rains" />
                <button className="btn primary" disabled={asking || busy || !question.trim()}>
                  {asking ? <><span className="spinner" aria-hidden />Reading…</> : "Simulate"}
                </button>
              </div>
            </form>
          )}
          {aiError && <p className="notice">{aiError}</p>}

          <div className="quick-cards">
            {QUICK.map((c) => (
              <button key={c.id} type="button" className={`qcard${needs && c.needs === needs ? " active" : ""}`} onClick={() => quick(c.id)} disabled={busy || asking}>
                <span className="qcard-icon" aria-hidden>{c.icon}</span>
                <span>{c.label}</span>
              </button>
            ))}
          </div>
          {needs === "driver" && (
            <div className="who">
              <span className="caption">Who gets the penalty?</span>
              <div className="chip-grid">
                {info.drivers.map((d) => (
                  <button key={d.id} type="button" className="dchip" onClick={() => quick("penalty", d.id)} style={{ "--team": prof(d.id)?.team_color ?? "var(--brand)" } as CSSProperties}>
                    <DriverPic id={d.id} name={d.name} color={prof(d.id)?.team_color} kind="head" className="avatar" number={prof(d.id)?.car_number} />
                    <span className="dchip-name">{lastName(d.name)}</span>
                  </button>
                ))}
              </div>
            </div>
          )}
          {needs === "team" && (
            <div className="who">
              <span className="caption">Which team brings the upgrade?</span>
              <div className="chip-grid">
                {info.teams.map((t) => (
                  <button key={t.id} type="button" className="dchip" onClick={() => quick("upgrade", t.id)} style={{ "--team": teamColor(t.id) ?? "var(--brand)" } as CSSProperties}>
                    <TeamPic id={t.id} name={t.name} kind="logo" className="logo-sm" fallback={<span className="swatch big" style={{ background: teamColor(t.id) }} />} />
                    <span className="dchip-name">{t.name}</span>
                  </button>
                ))}
              </div>
            </div>
          )}

          <details className="fold">
            <summary>Or set things by hand{changeCount(wet, baseWet, sc, temp, baseTemp, changes.length, team.s) ? ` (${changeCount(wet, baseWet, sc, temp, baseTemp, changes.length, team.s)} set)` : ""}</summary>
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
            <div className="row-actions">
              <button className="btn primary" onClick={() => { setSummary("Your settings"); runIt(); }} disabled={busy}>
                {busy ? <><span className="spinner" aria-hidden />Running 2,000 races twice…</> : "Simulate"}
              </button>
              <button className="btn" onClick={() => { setWet(null); setSc(1); setTemp(null); setChanges([]); setTeam({ id: "", s: 0 }); setResult(null); setSummary(null); }}>Reset</button>
            </div>
          </details>

          {busy && <LoadingCar text="Running 2,000 races twice…" />}
          {notPossible && <p className="notice">{notPossible} Try weather, pace, grid penalties, a driver not starting, safety cars or track temperature.</p>}
          {result?.problems && <p className="notice">That can't be simulated: {result.problems.join("; ")}.</p>}
          {rows.length > 0 && !busy && (
            <>
              <h2>
                We simulated: {summary}{" "}
                {why && (
                  <InfoTip label="Why it changed" align="left">
                    <strong className="pop-head">{why.headline}</strong>
                    <span className="pop-p">{why.body}</span>
                  </InfoTip>
                )}
              </h2>
              <div className="before-after" ref={baRef}>
                <div><div className="sb-label">Before</div><Podium entries={top("p_win_before")} label="Podium before the change" /></div>
                <div className="ba-arrow" aria-hidden>→</div>
                <div><div className="sb-label">After</div><Podium entries={top("p_win_after")} label="Podium after the change" /></div>
              </div>
              <div className="duo movers">
                <div>
                  <div className="sb-label">Biggest winners</div>
                  {winners.length ? winners.map(({ r, d }) => <div key={r.driver_id} className="mover up">▲ {r.name} <b>+{Math.round(100 * d)}%</b></div>) : <p className="caption">No one gains much.</p>}
                </div>
                <div>
                  <div className="sb-label">Biggest losers</div>
                  {losers.length ? losers.map(({ r, d }) => <div key={r.driver_id} className="mover down">▼ {r.name} <b>{Math.round(100 * d)}%</b></div>) : <p className="caption">No one loses much.</p>}
                </div>
              </div>
              <h3>Chance to win, before → after</h3>
              <PairedBars
                before="As forecast"
                after="With your change"
                rows={rows.slice(0, 10).map((r) => ({ key: r.driver_id, name: r.name, a: r.p_win_before, b: r.p_win_after }))}
              />
              <details className="fold">
                <summary>Top 10: win and podium, before and after</summary>
                <div className="table-wrap">
                  <table>
                    <thead>
                      <tr><th>Driver</th><th className="num">Win (forecast)</th><th className="num">Win (what-if)</th><th className="num">Podium (forecast)</th><th className="num">Podium (what-if)</th></tr>
                    </thead>
                    <tbody>
                      {rows.slice(0, 10).map((r) => (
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
                Win chances in points (+5% = five points more). "As forecast" re-runs the published forecast with 2,000 instead of 10,000 races,
                with the same random draws, so the difference is your change.
              </p>
            </>
          )}
        </>
      )}
    </>
  );
}
