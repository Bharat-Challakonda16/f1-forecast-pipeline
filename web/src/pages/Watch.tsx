import { useEffect, useRef, useState } from "react";
import { AI_NOTE, post, useAi } from "../api";
import { PositionsChart } from "../charts";
import { type NextRace, useData } from "../data";
import { call, useSim } from "../sim/client";
import SimStatus from "./SimStatus";

interface Replay {
  i: number;
  drivers: { id: string; name: string }[];
  final: number[];
  laps: number;
  pos: (number | null)[][];
  wet: boolean;
  lines: { lap: number; text: string }[];
  events: unknown[];
}

export default function Watch() {
  const race = useData<NextRace>("next_race");
  const { info, error, status } = useSim();
  const [rep, setRep] = useState<Replay | null>(null);
  const [lap, setLap] = useState(0);
  const [busy, setBusy] = useState(false);
  const [playing, setPlaying] = useState(false);
  const timer = useRef<number | null>(null);
  const ai = useAi();
  const [aiLines, setAiLines] = useState<{ headline: string; lines: { lap: number; text: string }[] } | null>(null);
  const [writing, setWriting] = useState(false);

  const newRace = async () => {
    setBusy(true);
    setPlaying(false);
    try {
      const r = await call<Replay>("replay", Math.floor(Math.random() * 200));
      setRep(r);
      setLap(r.laps);
      setAiLines(null);
      if (ai) {
        setWriting(true);
        post<{ commentary: { headline: string; lines: { lap: number; text: string }[] } | null }>("/api/commentary", { events: r.events, laps: r.laps })
          .then(({ data }) => setAiLines(data?.commentary ?? null))
          .finally(() => setWriting(false));
      }
    } finally {
      setBusy(false);
    }
  };

  useEffect(() => {
    if (!playing || !rep) return;
    timer.current = window.setInterval(() => {
      setLap((l) => {
        if (l >= rep.laps) {
          setPlaying(false);
          return l;
        }
        return l + 1;
      });
    }, 110);
    return () => {
      if (timer.current) window.clearInterval(timer.current);
    };
  }, [playing, rep]);

  const names = rep?.drivers.map((d) => d.name) ?? [];
  const order = rep
    ? [...names.keys()]
        .filter((d) => rep.pos[lap][d] != null)
        .sort((a, b) => (rep.pos[lap][a] as number) - (rep.pos[lap][b] as number))
    : [];

  return (
    <>
      <h1>Watch a simulated race</h1>
      <p className="sub">
        One of thousands of ways the <strong>{race?.event.event_name ?? "next race"}</strong> could
        go, as our simulator plays it out: starts, pit stops, safety cars, crashes and overtakes.
        Press the button again for a different race.
      </p>
      {!info ? (
        <SimStatus status={status} error={error} />
      ) : (
        <>
          <div className="row-actions">
            <button className="btn primary" onClick={newRace} disabled={busy}>
              {busy ? <><span className="spinner" aria-hidden />Simulating…</> : rep ? "Simulate another race" : "Simulate a race"}
            </button>
            {rep && (
              <button className="btn" onClick={() => { if (lap >= rep.laps) setLap(0); setPlaying(!playing); }}>
                {playing ? "Pause" : "Play the race"}
              </button>
            )}
          </div>
          {rep && (
            <>
              <div className="control" style={{ margin: "8px 0 14px" }}>
                <label htmlFor="lap">{lap === 0 ? "Starting grid" : `After lap ${lap}`} <output>{lap} / {rep.laps}</output></label>
                <input id="lap" type="range" min={0} max={rep.laps} value={lap} onChange={(e) => { setPlaying(false); setLap(+e.target.value); }} />
              </div>
              {rep.wet && <p className="notice">A wet race.</p>}
              <PositionsChart pos={rep.pos} names={names} final={rep.final} upto={lap} />
              <div className="split" style={{ marginTop: 16 }}>
                <div>
                  <h3>{lap === 0 ? "Starting grid" : `Order after lap ${lap}`}</h3>
                  <div className="table-wrap">
                    <table>
                      <tbody>
                        {order.slice(0, 10).map((d) => (
                          <tr key={d}>
                            <td style={{ width: 52 }}><span className={`pos${rep.pos[lap][d] === 1 ? " lead" : ""}`}>P{rep.pos[lap][d]}</span></td>
                            <td>{names[d]}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
                <div>
                  <h3>Race commentary</h3>
                  {aiLines && <p><strong>{aiLines.headline}</strong></p>}
                  {writing && <p className="caption"><span className="spinner" aria-hidden />The commentator is writing…</p>}
                  <div className="card commentary" aria-live="polite">
                    {(aiLines?.lines ?? rep.lines).filter((l) => l.lap <= Math.max(lap, 1)).map((l, k) => (
                      <p key={k}><strong>Lap {l.lap}</strong> · {l.text}</p>
                    ))}
                  </div>
                  <p className="caption">A simulated race, not a real one.{aiLines ? ` ${AI_NOTE}` : ""}</p>
                </div>
              </div>
            </>
          )}
        </>
      )}
    </>
  );
}
