import { lazy, Suspense, useState } from "react";
import { Link } from "react-router-dom";
import { type NextRace, type Tracks, useData } from "../data";
import { raceDay } from "../racepick";
import type { CineRace } from "./CineIntro";

const CineIntro = lazy(() => import("./CineIntro"));

/** A page to watch the new opening before it replaces the current one. */
export default function IntroPreview() {
  const race = useData<NextRace>("next_race");
  const tracks = useData<Tracks>("tracks");
  const [play, setPlay] = useState(0);
  const [on, setOn] = useState(false);
  const ev = race?.event;
  const spot = ev ? tracks?.locations?.[ev.circuit_id] : undefined;
  const rows = race ? [...(race.forecasts[race.latest_stage] ?? [])].sort((a, b) => b.p_win - a.p_win) : [];
  const input: CineRace | null = ev && spot ? {
    name: ev.event_name, round: `ROUND ${ev.round}`, date: raceDay(ev.race_date, true), lat: spot.lat, lon: spot.lon,
    top: rows.slice(0, 3).map((r) => ({ name: r.full_name, team: r.team_name, color: r.team_color ?? "#888", pct: `${Math.round(r.p_win * 100)}%` })),
  } : null;
  return (
    <div className="intro-preview">
      <h1>New opening: preview</h1>
      <p className="sub">Real satellite globe → dive onto the {ev?.event_name ?? "next race"} circuit → footage → the forecast on the steering wheel → the Race page.</p>
      <button className="btn primary" disabled={!input} onClick={() => { setPlay((n) => n + 1); setOn(true); }}>▶ Play the new intro</button>
      <p className="caption">Watch it full screen on your laptop and phone. Tap 🔇 for sound. <Link to="/">Back to the site</Link></p>
      {on && input && (
        <Suspense fallback={null}>
          <CineIntro key={play} race={input} onRelease={() => undefined} onDone={() => setOn(false)} />
        </Suspense>
      )}
    </div>
  );
}
