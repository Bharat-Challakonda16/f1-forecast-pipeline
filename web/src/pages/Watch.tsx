import { type CSSProperties, useEffect, useMemo, useRef, useState } from "react";
import { post, useAi } from "../api";
import { PositionsChart } from "../charts";
import { type NextRace, type Tracks, useData } from "../data";
import { Champagne, ChequeredFlag, Odo, useFlip } from "../motion";
import { call, useSim } from "../sim/client";
import { outlinePath, pitPath, pointAt } from "../ui";
import SimStatus from "./SimStatus";

interface Replay {
  i: number;
  drivers: { id: string; name: string; team: string | null; number: number | null }[];
  final: number[];
  laps: number;
  pos: (number | null)[][];
  cum?: (number | null)[][];
  base_lap_s?: number;
  sc?: boolean[];
  vsc?: boolean[];
  pits?: number[][];
  wet: boolean;
  lines: { lap: number; text: string }[];
  events: unknown[];
  winner?: string;
}

const LAP_SECONDS = 8.8; // real seconds per race lap at 1x
const SPEEDS = [1, 2, 3, 4, 5, 6, 7, 8]; // 8x = 1.1 s a lap, the original speed

/** Each car's progress in laps (e.g. 12.4) at race clock ``t`` seconds; null once retired. */
function progressAt(rep: Replay, t: number): (number | null)[] {
  const cum = rep.cum ?? [];
  const n = rep.drivers.length;
  const out: (number | null)[] = [];
  for (let d = 0; d < n; d++) {
    const first = cum[0]?.[d];
    if (first == null) { out.push(null); continue; }
    if (t <= first) {
      // lap 1, from a grid slot just behind the line
      const gridSlot = (rep.pos[0][d] ?? n) - 1;
      out.push(-gridSlot * 0.006 + (t / first) * (1 + gridSlot * 0.006));
      continue;
    }
    let k = 0;
    while (k + 1 < cum.length && cum[k + 1]?.[d] != null && (cum[k + 1][d] as number) <= t) k++;
    const a = cum[k][d] as number, b = cum[k + 1]?.[d];
    if (b == null) {
      // finished (k = last lap) or retired after lap k + 1
      out.push(k + 1 >= rep.laps ? rep.laps : k + 1 < cum.length ? null : k + 1);
      continue;
    }
    out.push(k + 1 + Math.min(1, (t - a) / (b - a)));
  }
  return out;
}

export default function Watch() {
  const race = useData<NextRace>("next_race");
  const tracks = useData<Tracks>("tracks");
  const { info, error, status } = useSim();
  const [rep, setRep] = useState<Replay | null>(null);
  const [clock, setClock] = useState(0);
  const [busy, setBusy] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState(1);
  const ai = useAi();
  const [aiLines, setAiLines] = useState<{ headline: string; lines: { lap: number; text: string }[] } | null>(null);
  const [writing, setWriting] = useState(false);
  const raf = useRef<number | null>(null);

  const rows = race?.forecasts?.[race.latest_stage] ?? [];
  const color = (team: string | null) => rows.find((r) => r.constructor_id === team)?.team_color ?? "#888";
  const code = (id: string, name: string) => rows.find((r) => r.driver_id === id)?.code ?? name.split(" ").slice(-1)[0].slice(0, 3).toUpperCase();
  const outline = race ? tracks?.outlines?.[race.event.circuit_id] : undefined;
  const geo = useMemo(() => (outline ? outlinePath(outline, 1000, 60, true) : null), [outline]);
  const pit = useMemo(() => (geo && outline?.pit ? pitPath(geo, outline.pit) : null), [geo, outline]);
  // the laps each car pits at the end of (rep.pits[lap] lists the cars, by index)
  const pitLaps = useMemo(() => {
    const m = new Map<number, number[]>();
    rep?.pits?.forEach((cars, lap) => cars.forEach((d) => m.set(d, [...(m.get(d) ?? []), lap])));
    return m;
  }, [rep]);
  /** A car's map position: through the pit lane while it stops, else on the track. */
  const carAt = (d: number, p: number): [number, number] => {
    if (pit && geo) {
      const span = (((pit.exit - pit.entry) % 1) + 1) % 1 || 1;
      for (const lap of pitLaps.get(d) ?? []) {
        const start = lap - 1 + pit.entry;
        if (p >= start && p <= start + span) return pit.at((p - start) / span);
      }
    }
    return pointAt(geo!, p);
  };

  // race clock: the leader's race time; ends when the leader takes the flag
  const endTime = useMemo(() => {
    if (!rep?.cum?.length) return 0;
    const lastLap = rep.cum[rep.cum.length - 1].filter((x): x is number => x != null);
    return lastLap.length ? Math.min(...lastLap) : 0;
  }, [rep]);
  const lapTime = rep?.base_lap_s ?? 90;

  const [kind, setKind] = useState<"predicted" | "possible">("predicted");
  const newRace = async (which: "predicted" | "possible") => {
    setBusy(true);
    setPlaying(false);
    try {
      let i = Math.floor(Math.random() * 200);
      if (which === "predicted") i = (await call<{ i: number }>("predicted")).i;
      else if (rep && i === rep.i) i = (i + 1) % 200;
      setKind(which);
      const r = await call<Replay>("replay", i);
      setRep(r);
      setClock(0);
      setAiLines(null);
      if (ai) {
        setWriting(true);
        post<{ commentary: { headline: string; lines: { lap: number; text: string }[] } | null }>("/api/commentary", { events: r.events, laps: r.laps })
          .then(({ data }) => setAiLines(data?.commentary ?? null))
          .finally(() => setWriting(false));
      }
      setPlaying(true);
    } finally {
      setBusy(false);
    }
  };

  useEffect(() => {
    if (!playing || !rep) return;
    let prev = performance.now();
    const tick = (now: number) => {
      const dt = (now - prev) / 1000;
      prev = now;
      setClock((c) => {
        const next = c + ((dt * speed) / LAP_SECONDS) * lapTime;
        if (next >= endTime) { setPlaying(false); return endTime; }
        return next;
      });
      raf.current = requestAnimationFrame(tick);
    };
    raf.current = requestAnimationFrame(tick);
    return () => { if (raf.current) cancelAnimationFrame(raf.current); };
  }, [playing, rep, endTime, lapTime, speed]);

  const prog = rep ? progressAt(rep, clock) : [];
  // the tower's gaps update a few times a second (like real timing), so their digits roll
  const [gapClock, setGapClock] = useState(0);
  const gapAt = useRef(0);
  useEffect(() => {
    const now = performance.now();
    if (!playing || now - gapAt.current > 600) { gapAt.current = now; setGapClock(clock); }
  }, [clock, playing]);
  const gapProg = rep ? progressAt(rep, gapClock) : [];
  const gapLead = rep ? Math.max(...gapProg.map((p) => p ?? -1e9)) : 0;
  // the lap the leader is on (lap 3.4 done = running lap 4); 0 = on the grid
  const leaderLap = rep ? Math.min(rep.laps, Math.max(0, Math.ceil(Math.max(...prog.map((p) => p ?? -1)) - 1e-9))) : 0;
  const lapIdx = Math.min(leaderLap, rep?.laps ?? 0);
  const order = rep ? [...rep.drivers.keys()].sort((a, b) => (prog[b] ?? -1e9) - (prog[a] ?? -1e9)) : [];
  const neutral = rep?.sc?.[lapIdx] ? (rep.vsc?.[lapIdx] ? "VIRTUAL SAFETY CAR" : "SAFETY CAR") : null;
  const pitting = new Set(rep?.pits?.[lapIdx] ?? []);
  const finished = rep != null && clock >= endTime && endTime > 0;
  const names = rep?.drivers.map((d) => d.name) ?? [];

  // timing tower: rows slide past each other, and a ▲/▼ shows briefly after a place change
  const orderKey = rep ? `${rep.i}:${order.map((d) => (prog[d] == null ? `x${d}` : d)).join(",")}` : "";
  const towerRef = useFlip<HTMLOListElement>(orderKey, 350);
  const lastPlace = useRef<{ race: number; at: Map<string, number> } | null>(null);
  const [moves, setMoves] = useState<Record<string, { up: boolean; n: number }>>({});
  // a spark on the map where one car passes another on track (not in the pits)
  const [sparks, setSparks] = useState<{ n: number; x: number; y: number }[]>([]);
  const sparkN = useRef(0);
  useEffect(() => {
    if (!rep) return;
    const now = new Map(order.map((d, k) => [rep.drivers[d].id, k]));
    const prev = lastPlace.current?.race === rep.i ? lastPlace.current.at : null;
    lastPlace.current = { race: rep.i, at: now };
    if (!prev) { setMoves({}); setSparks([]); return; }
    if (geo && playing) {
      const fresh: { n: number; x: number; y: number }[] = [];
      order.forEach((d, k) => {
        const behind = order[k + 1];
        if (behind == null || prog[d] == null || prog[behind] == null || prog[d]! < 1) return;
        const id = rep.drivers[d].id, other = rep.drivers[behind].id;
        if (prev.get(id) !== k + 1 || prev.get(other) !== k || pitting.has(d) || pitting.has(behind)) return;
        const [x, y] = carAt(d, prog[d]!);
        fresh.push({ n: ++sparkN.current, x, y });
      });
      if (fresh.length) {
        setSparks((sp) => [...sp, ...fresh].slice(-4));
        const last = sparkN.current;
        window.setTimeout(() => setSparks((sp) => sp.filter((x) => x.n > last)), 900);
      }
    }
    setMoves((mv) => {
      const next = { ...mv };
      now.forEach((k, id) => {
        const was = prev.get(id);
        if (was != null && was !== k) next[id] = { up: k < was, n: (mv[id]?.n ?? 0) + 1 };
      });
      return next;
    });
  }, [orderKey]); // eslint-disable-line react-hooks/exhaustive-deps

  const setLap = (lap: number) => {
    if (!rep?.cum?.length) return;
    setPlaying(false);
    if (lap <= 0) return setClock(0);
    const row = rep.cum[Math.min(lap, rep.cum.length) - 1].filter((x): x is number => x != null);
    setClock(row.length ? Math.min(...row) : 0);
  };

  return (
    <>
      <h1>Watch a simulated race</h1>
      <p className="sub">
        One of thousands of ways the <strong>{race?.event.event_name ?? "next race"}</strong> could
        go, as our simulator plays it out: starts, pit stops, safety cars, crashes and overtakes.
      </p>
      {!info ? (
        <SimStatus status={status} error={error} />
      ) : (
        <>
          <div className="row-actions">
            <button className="btn primary" onClick={() => newRace("predicted")} disabled={busy}>
              {busy ? <><span className="spinner" aria-hidden />Simulating…</> : "▶ Our predicted race"}
            </button>
            <button className="btn" onClick={() => newRace("possible")} disabled={busy}>
              Another possible race
            </button>
            {rep && (
              <button className="btn" onClick={() => { if (finished) setClock(0); setPlaying(!playing); }}>
                {playing ? "⏸ Pause" : finished ? "↺ Replay" : "▶ Play"}
              </button>
            )}
            {rep && (
              <label className="speed-pick">
                Speed{" "}
                <select aria-label="Replay speed" value={speed} onChange={(e) => setSpeed(+e.target.value)}>
                  {SPEEDS.map((s) => <option key={s} value={s}>{s}×</option>)}
                </select>
              </label>
            )}
            {rep && (
              <div className="control lap-slider">
                <label htmlFor="lap">{lapIdx === 0 ? "Starting grid" : finished ? "Chequered flag" : `Lap ${lapIdx}`} <output>{lapIdx} / {rep.laps}</output></label>
                <input id="lap" type="range" min={0} max={rep.laps} value={lapIdx} onChange={(e) => setLap(+e.target.value)} />
              </div>
            )}
          </div>

          {rep && (
            <>
              <RaceNote kind={kind} rep={rep} rows={rows} />
              <div className="watch-grid">
                <div className={`chart-box track-map${neutral ? " sc-on" : ""}`}>
                  <div className="map-head">
                    <strong>{race?.event.circuit_name ?? ""}</strong>
                    {rep.wet && <span className="flag-pill wet">WET RACE</span>}
                    {neutral && <span className="flag-pill sc">⚠ {neutral}</span>}
                    {finished && <span className="flag-pill fin">FINISHED</span>}
                    {pit && <span className="pit-key">Pit lane</span>}
                  </div>
                  {finished && <ChequeredFlag />}
                  {geo ? (
                    <svg viewBox={`${geo.box.x} ${geo.box.y} ${geo.box.w} ${geo.box.h}`} role="img" aria-label={`Track map, lap ${lapIdx}`}>
                      <path d={geo.d} className="track-line-under draw" pathLength={1} />
                      {pit && <path d={pit.d} className="pit-line pit-in"><title>Pit lane</title></path>}
                      <path d={geo.d} className="track-line thin draw" pathLength={1} />
                      <circle cx={geo.pts[0][0]} cy={geo.pts[0][1]} r={14} className="track-sf pop" />
                      {/* the safety car, just ahead of the leader while it's out */}
                      {neutral === "SAFETY CAR" && !finished && order.length > 0 && prog[order[0]] != null && (() => {
                        const [sx, sy] = pointAt(geo, (prog[order[0]] as number) + 0.03);
                        return (
                          <g className="sc-car" transform={`translate(${sx.toFixed(1)},${sy.toFixed(1)})`}>
                            <rect x={-26} y={-16} width={52} height={32} rx={8} />
                            <text y={8}>SC</text>
                          </g>
                        );
                      })()}
                      {/* short fading tails in team colours behind each moving car */}
                      {!finished && order.map((d) => {
                        const p = prog[d];
                        if (p == null || p < 0.05) return null;
                        const pts = [0, 1, 2, 3, 4, 5].map((k) => carAt(d, Math.max(0, p - k * 0.006)));
                        const c = color(rep.drivers[d].team);
                        return (
                          <g key={`trail-${rep.drivers[d].id}`} className="trail" stroke={c}>
                            {pts.slice(1).map((q, k) => (
                              <line key={k} x1={pts[k][0]} y1={pts[k][1]} x2={q[0]} y2={q[1]} strokeOpacity={0.55 * (1 - k / 5)} strokeWidth={14 - 2 * k} />
                            ))}
                          </g>
                        );
                      })}
                      {(() => {
                        // positions first, then labels: a code is skipped when a car just
                        // ahead on the road is already labelled there (packs stay readable)
                        const placed = order
                          .map((d) => ({ d, p: prog[d] }))
                          .filter((x): x is { d: number; p: number } => x.p != null)
                          .map((x) => ({ ...x, xy: carAt(x.d, x.p) }));
                        const labelled: [number, number][] = [];
                        const show = new Set<number>();
                        for (const c of placed) {
                          if (labelled.every(([lx, ly]) => Math.hypot(lx - c.xy[0], ly - c.xy[1]) > 70)) {
                            labelled.push(c.xy);
                            show.add(c.d);
                          }
                        }
                        return [...placed].reverse().map(({ d, xy: [cx, cy] }) => {
                          const dr = rep.drivers[d];
                          const lead = d === order[0];
                          return (
                            <g key={dr.id} className="car" style={{ "--c": color(dr.team) } as CSSProperties} transform={`translate(${cx.toFixed(1)},${cy.toFixed(1)})`}>
                              <circle r={lead ? 24 : 20} className="car-dot" />
                              <text className="car-num" y={7}>{dr.number ?? ""}</text>
                              {show.has(d) && <text className="car-code" x={28} y={-14}>{code(dr.id, dr.name)}</text>}
                            </g>
                          );
                        });
                      })()}
                      {sparks.map((sp) => (
                        <g key={sp.n} className="spark" transform={`translate(${sp.x.toFixed(1)},${sp.y.toFixed(1)})`} aria-hidden>
                          <circle r={10} />
                          {[0, 45, 90, 135, 180, 225, 270, 315].map((a) => <line key={a} x1={0} y1={0} x2={0} y2={-34} transform={`rotate(${a})`} />)}
                        </g>
                      ))}
                      {finished && order.length > 0 && prog[order[0]] != null && (() => {
                        const [wx, wy] = carAt(order[0], prog[order[0]] as number);
                        return <Champagne key={rep.i} x={wx} y={wy} />;
                      })()}
                    </svg>
                  ) : (
                    <p className="caption">No track map for this circuit yet.</p>
                  )}
                </div>
                <div className="tower" aria-live="off">
                  <div className="tower-head">LAP <Odo text={String(lapIdx)} /> / {rep.laps}</div>
                  <ol ref={towerRef}>
                    {order.map((d, k) => {
                      const dr = rep.drivers[d];
                      const p = prog[d];
                      const g = gapProg[d];
                      const behind = g == null ? 0 : Math.max(0, gapLead - g);
                      const gap = p == null ? "OUT" : k === 0 ? "Leader" : behind >= 1 ? `+${Math.floor(behind)} lap` : `+${(behind * lapTime).toFixed(1)}s`;
                      const mv = moves[dr.id];
                      const cls = [p == null ? "out" : "", finished && k === 0 ? "winner" : ""].join(" ").trim();
                      return (
                        <li key={dr.id} data-flip={dr.id} className={cls} style={{ "--c": color(dr.team) } as CSSProperties}>
                          <span className="t-pos">{p == null ? "–" : k + 1}</span>
                          <span className="t-num">{dr.number ?? ""}</span>
                          <span className="t-code">
                            {code(dr.id, dr.name)}
                            {mv && p != null && !finished && <span key={mv.n} className={`t-move ${mv.up ? "up" : "down"}`}>{mv.up ? "▲" : "▼"}</span>}
                          </span>
                          <span className="t-gap">{pitting.has(d) && p != null ? <b className="pit"><i className="pit-tyre" aria-hidden />PIT</b> : <Odo text={gap} />}</span>
                        </li>
                      );
                    })}
                  </ol>
                </div>
              </div>

              <h3>Race commentary</h3>
              {aiLines && <p><strong>{aiLines.headline}</strong></p>}
              {writing && <p className="caption"><span className="spinner" aria-hidden />The commentator is writing…</p>}
              <div className="card commentary" aria-live="polite">
                {(aiLines?.lines ?? rep.lines).filter((l) => l.lap <= Math.max(lapIdx, 1)).map((l, k) => (
                  <p key={k}><strong>Lap {l.lap}</strong> · {l.text}</p>
                ))}
              </div>
              <p className="caption">A simulated race, not a real one.</p>

              <details className="fold">
                <summary>The whole race at a glance</summary>
                <PositionsChart
                  pos={rep.pos}
                  names={names}
                  final={rep.final}
                  upto={rep.laps}
                  colors={rep.drivers.map((d) => color(d.team))}
                  numbers={rep.drivers.map((d) => d.number)}
                  dashed={rep.drivers.map((d, i) => rep.drivers.findIndex((x) => x.team === d.team) !== i)}
                  out={rep.drivers.map((_, i) => rep.pos[rep.laps]?.[i] == null)}
                />
              </details>
            </>
          )}
        </>
      )}
    </>
  );
}

/** How the race on screen relates to the published forecast. */
function RaceNote({ kind, rep, rows }: { kind: "predicted" | "possible"; rep: Replay; rows: NextRace["forecasts"][string] }) {
  const fav = [...rows].sort((a, b) => b.p_win - a.p_win)[0];
  const w = rows.find((r) => r.driver_id === rep.winner);
  const name = rep.drivers.find((d) => d.id === rep.winner)?.name ?? w?.full_name ?? "";
  if (!w) return null;
  const pct = `${Math.round(100 * w.p_win)}%`;
  return (
    <p className="notice">
      {kind === "predicted" && fav?.driver_id === rep.winner ? (
        <>Our predicted race: <strong>{name}</strong> wins, as in our forecast ({pct} to win).</>
      ) : (
        <>One possible race: <strong>{name}</strong> wins this one. In our forecast {name} wins {pct} of races{fav && fav.driver_id !== rep.winner ? <>; our favourite is {fav.full_name} ({Math.round(100 * fav.p_win)}%)</> : null}.</>
      )}
    </p>
  );
}
