import { useEffect, useState } from "react";
import { post, useAi } from "../api";
import { DivergingBars, PairedBars } from "../charts";
import { Segmented } from "../components";
import { type NextRace, type Season, useData } from "../data";
import { call, type CompareRow, useSim } from "../sim/client";
import { TRACKS } from "../tracks";
import SimStatus from "./SimStatus";

const KNOBS: Record<string, [string, string, number]> = {
  downforce_pct: ["Downforce", "%", 5],
  drag_pct: ["Drag", "%", 5],
  power_pct: ["Engine power", "%", 5],
  grip_pct: ["Tyre grip", "%", 1],
  mass_kg: ["Weight", "kg", 5],
  drs_effect_pct: ["DRS strength", "% (−100 = no DRS)", 10],
  overtaking_pct: ["Overtaking (races)", "% easier", 10],
  tyre_wear_pct: ["Tyre wear (races)", "%", 10],
};
const ZERO = Object.fromEntries(Object.keys(KNOBS).map((k) => [k, 0]));

interface LabFile {
  baseline: string;
  next_circuit: string;
  fingerprint_season?: number;
  presets: Record<string, Record<string, number | string[]>>;
}
interface Effect { circuit_id: string; delta_s: number; lap_before_s: number; lap_after_s: number; top_before_kph: number; top_after_kph: number }
interface IdeaPlan {
  understood: boolean;
  summary?: string;
  assumptions?: string[];
  needs_amount?: boolean;
  not_possible?: string | null;
  sizes?: Record<string, { knobs: Record<string, number>; clipped: string[] }>;
}
interface TeamFx { constructor_id: string; change_s: number; gain_vs_field_s: number }

export default function RulesLab() {
  const file = useData<LabFile>("rules_lab");
  const season = useData<Season>("season");
  const race = useData<NextRace>("next_race");
  const { info, error, status } = useSim();
  const [knobs, setKnobs] = useState<Record<string, number>>(ZERO);
  const [notes, setNotes] = useState<string[]>([]);
  const [preset, setPreset] = useState("");
  const [effects, setEffects] = useState<Effect[] | null>(null);
  const [track, setTrack] = useState("");
  const [teams, setTeams] = useState<TeamFx[] | null>(null);
  const [raceRows, setRaceRows] = useState<CompareRow[] | null>(null);
  const [busyRace, setBusyRace] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const ai = useAi();
  const [idea, setIdea] = useState("");
  const [plan, setPlan] = useState<IdeaPlan | null>(null);
  const [size, setSize] = useState("medium");
  const [asking, setAsking] = useState(false);
  const [ideaError, setIdeaError] = useState<string | null>(null);
  const [view, setView] = useState<"laps" | "teams" | "race">("laps");

  const askIdea = async () => {
    if (!idea.trim()) return;
    setAsking(true);
    setIdeaError(null);
    setPlan(null);
    const { data, error } = await post<IdeaPlan>("/api/rules/interpret", { idea });
    setAsking(false);
    if (error || !data) return setIdeaError(error);
    setPlan(data);
    setSize("medium");
  };
  const applyIdea = () => {
    const chosen = plan?.sizes?.[size];
    if (!chosen) return;
    setKnobs(Object.fromEntries(Object.keys(KNOBS).map((k) => [k, Math.round(chosen.knobs[k] ?? 0)])));
    setNotes([...(plan?.assumptions ?? []), ...chosen.clipped]);
    setPlan(null);
  };

  const names = season?.names ?? {};
  const nm = (id: string) => TRACKS[id] ?? names[id] ?? id.replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
  const empty = Object.values(knobs).every((v) => v === 0);
  const key = JSON.stringify(knobs);
  const pick = track || info?.rules?.next_circuit || "";

  useEffect(() => {
    setRaceRows(null);
    if (!info?.rules || empty) { setEffects(null); setTeams(null); return; }
    const t = window.setTimeout(async () => {
      const fx = await call<{ rows?: Effect[]; problems?: string[] }>("rules_effects", key);
      setProblem(fx.problems?.join("; ") ?? null);
      setEffects(fx.rows ? [...fx.rows].sort((a, b) => a.delta_s - b.delta_s) : null);
    }, 350);
    return () => window.clearTimeout(t);
  }, [key, info, empty]);

  useEffect(() => {
    if (!info?.rules || empty || !pick) return;
    call<{ rows?: TeamFx[] }>("rules_teams", key, pick).then((r) =>
      setTeams(r.rows ? [...r.rows].sort((a, b) => a.gain_vs_field_s - b.gain_vs_field_s) : null),
    );
  }, [key, pick, info, empty]);

  const load = (name: string) => {
    const p = file?.presets[name];
    if (!p) return;
    const lim = info?.limits.rules ?? {};
    setKnobs(Object.fromEntries(Object.keys(KNOBS).map((k) => {
      const [lo, hi] = lim[k] ?? [-1e9, 1e9];
      return [k, Math.round(Math.min(hi, Math.max(lo, Number(p[k] ?? 0))))];
    })));
    setNotes(Array.isArray(p.notes) ? p.notes : []);
  };

  const runRace = async () => {
    setBusyRace(true);
    const r = await call<{ rows?: CompareRow[]; problems?: string[] }>("rules_race", key, 2000);
    setRaceRows(r.rows ?? null);
    if (r.problems) setProblem(r.problems.join("; "));
    setBusyRace(false);
  };

  const avg = effects?.length ? effects.reduce((s, e) => s + e.delta_s, 0) / effects.length : 0;

  return (
    <>
      <h1>Rules lab</h1>
      <p className="sub">
        What if F1 changed the rules? Change every car (starting from{" "}
        <strong>{file?.baseline ?? "2025 cars"}</strong>) and our physics lap simulator drives it
        around every track, then the race simulator shows what it does to the next race.
      </p>
      {!info ? (
        <SimStatus status={status} error={error} />
      ) : !info.rules ? (
        <p className="notice">The rules lab opens after the next forecast run.</p>
      ) : (
        <>
          <div className="row-actions">
            <select aria-label="Rule package" value={preset} onChange={(e) => setPreset(e.target.value)}>
              <option value="">Start from a rule package…</option>
              {Object.keys(file?.presets ?? {}).map((p) => <option key={p} value={p}>{p}</option>)}
            </select>
            <button className="btn" disabled={!preset} onClick={() => load(preset)}>Load package</button>
            <button className="btn" onClick={() => { setKnobs(ZERO); setNotes([]); setPreset(""); }}>Reset all</button>
          </div>

          {ai && (
            <div className="card">
              <h3 style={{ marginTop: 0 }}>Or describe your own idea</h3>
              <form className="row-actions" onSubmit={(e) => { e.preventDefault(); askIdea(); }}>
                <input type="text" aria-label="Your idea" value={idea} maxLength={300} onChange={(e) => setIdea(e.target.value)}
                  placeholder="e.g. What if refuelling came back? What if cars were narrower?" style={{ flex: 1, minWidth: 220 }} />
                <button className="btn primary" disabled={asking || !idea.trim()}>
                  {asking ? <><span className="spinner" aria-hidden />Reading…</> : "Translate into settings"}
                </button>
              </form>
              {ideaError && <p className="notice">{ideaError}</p>}
              {plan && !plan.understood && <p className="notice">{plan.not_possible ?? "That idea can't be expressed with the lab's settings."}</p>}
              {plan?.understood && (
                <>
                  <p>{plan.summary}</p>
                  {plan.not_possible && <p className="caption">Not modelled: {plan.not_possible}</p>}
                  {plan.needs_amount && (
                    <div className="row-actions">
                      <span className="caption">How big a change?</span>
                      <div className="seg" role="group" aria-label="How big a change">
                        {["small", "medium", "large"].map((z) => (
                          <button key={z} aria-pressed={size === z} onClick={() => setSize(z)}>{z}</button>
                        ))}
                      </div>
                    </div>
                  )}
                  <button className="btn" onClick={applyIdea}>Use these settings</button>
                </>
              )}
              <p className="caption">An AI translates your idea into the settings and says what it assumed; you can adjust every setting.</p>
            </div>
          )}

          <h2>Settings</h2>
          <p className="caption">Changes to every car, compared with today's.</p>
          <div className="controls pair">
            {Object.entries(KNOBS).map(([k, [label, unit, step]]) => {
              const [lo, hi] = info.limits.rules[k];
              return (
                <div className="control" key={k}>
                  <label htmlFor={k}>{label} ({unit}) <output>{knobs[k] > 0 ? "+" : ""}{knobs[k]}</output></label>
                  <input id={k} type="range" min={lo} max={hi} step={step} value={knobs[k]} onChange={(e) => setKnobs({ ...knobs, [k]: +e.target.value })} />
                </div>
              );
            })}
          </div>
          {notes.length > 0 && (
            <details className="card">
              <summary>What these settings assume</summary>
              <ul>{notes.map((n, i) => <li key={i}>{n}</li>)}</ul>
            </details>
          )}
          {problem && <p className="notice">{problem}</p>}

          {empty ? (
            <p className="caption" style={{ marginTop: 20 }}>Move a slider or load a package to see what changes.</p>
          ) : (
            <>
              <h2>What changes</h2>
              <Segmented
                label="Results"
                value={view}
                onChange={setView}
                options={[
                  { value: "laps", label: "Lap times" },
                  { value: "teams", label: "Who gains" },
                  ...(race && info.rules.tracks.includes(info.rules.next_circuit) ? [{ value: "race" as const, label: "Next race" }] : []),
                ]}
              />
              {view === "laps" && (<>
              <p className="caption">The average car's qualifying lap at every track, before and after.</p>
              {effects ? (
                <>
                  <p>
                    {effects[effects.length - 1].delta_s <= 0
                      ? `Faster everywhere: most at ${nm(effects[0].circuit_id)} (${effects[0].delta_s.toFixed(2)} s), least at ${nm(effects[effects.length - 1].circuit_id)}.`
                      : effects[0].delta_s >= 0
                        ? `Slower everywhere: least at ${nm(effects[0].circuit_id)}, most at ${nm(effects[effects.length - 1].circuit_id)} (+${effects[effects.length - 1].delta_s.toFixed(2)} s).`
                        : `Faster at some tracks (most: ${nm(effects[0].circuit_id)}), slower at others (most: ${nm(effects[effects.length - 1].circuit_id)}).`}{" "}
                    Average {avg > 0 ? "+" : ""}{avg.toFixed(2)} s.
                  </p>
                  <DivergingBars
                    unit=" s"
                    negLabel="Faster"
                    posLabel="Slower"
                    rows={effects.map((e) => ({
                      key: e.circuit_id,
                      name: nm(e.circuit_id),
                      v: e.delta_s,
                      tip: `${nm(e.circuit_id)}: ${e.lap_before_s.toFixed(2)} s → ${e.lap_after_s.toFixed(2)} s, top speed ${e.top_before_kph.toFixed(0)} → ${e.top_after_kph.toFixed(0)} kph`,
                    }))}
                  />
                </>
              ) : (
                <p className="loading"><span className="spinner" aria-hidden />Driving 26 tracks…</p>
              )}
              </>)}

              {view === "teams" && (<>
              <p className="caption">Which teams gain or lose on the field at a track (an illustration).</p>
              <select aria-label="Track" value={pick} onChange={(e) => setTrack(e.target.value)}>
                {[...info.rules.tracks].sort((a, b) => nm(a).localeCompare(nm(b))).map((t) => <option key={t} value={t}>{nm(t)}</option>)}
              </select>
              {teams && (
                <div style={{ marginTop: 12 }}>
                  <DivergingBars
                    unit=" s"
                    negLabel="Gains on the field"
                    posLabel="Loses to the field"
                    rows={teams.map((t) => ({
                      key: t.constructor_id,
                      name: nm(t.constructor_id),
                      v: t.gain_vs_field_s,
                      tip: `${nm(t.constructor_id)}: lap time ${t.change_s > 0 ? "+" : ""}${t.change_s.toFixed(3)} s, ${t.gain_vs_field_s > 0 ? "+" : ""}${t.gain_vs_field_s.toFixed(3)} s vs the field`,
                    }))}
                  />
                </div>
              )}
              <p className="caption">
                From each car's measured strengths ({file?.fingerprint_season} qualifying: corner
                speeds and straight-line speed). An illustration, not a prediction: in our tests
                these strengths did not reliably say which team does better at which track, and
                teams also react to new rules in ways no physics can know.
              </p>
              </>)}

              {view === "race" && race && info.rules.tracks.includes(info.rules.next_circuit) && (
                <>
                  <p className="caption">What these rules would do to the {race.event.event_name}.</p>
                  <button className="btn primary" onClick={runRace} disabled={busyRace}>
                    {busyRace ? <><span className="spinner" aria-hidden />Simulating…</> : "Run the race 2,000 times with these rules"}
                  </button>
                  {raceRows && (
                    <div style={{ marginTop: 14 }}>
                      <PairedBars before="Now" after="With these rules" rows={raceRows.slice(0, 10).map((r) => ({ key: r.driver_id, name: r.name, a: r.p_win_before, b: r.p_win_after }))} />
                      <p className="caption">
                        Team pace changes come from "Who gains" (that part is uncertain);
                        overtaking and tyre wear change the race simulator directly. Lap-time changes
                        the whole field shares don't change who wins.
                      </p>
                    </div>
                  )}
                </>
              )}
            </>
          )}

          <details className="card" style={{ marginTop: 24 }}>
            <summary>How the rules lab works, and its limits</summary>
            <ul>
              <li>The lap simulator is physics (grip, downforce, drag, power, weight). Every track is rebuilt from car positions and calibrated so the average 2025 car matches the real qualifying speed trace; the settings then act through physics.</li>
              <li><strong>Tested on 2026:</strong> the FIA's 2026 targets predicted cars +2.6% slower on average (real +3.5%) but got the track-by-track pattern mostly wrong, above all on long straights: the 2026 battery runs short there, which the physics doesn't model. The "2026 cars as they turned out" package is fitted to what happened.</li>
              <li>Engine power and drag can't be told apart per team from the data, and team-by-team effects are illustrations.</li>
            </ul>
          </details>
        </>
      )}
    </>
  );
}
