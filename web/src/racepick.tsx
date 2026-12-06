// The globe in use: the opening (after the five lights, spin to the next race and dive into
// its page) and the race picker (spin the globe, pick any coming race).
import { useEffect, useMemo, useRef, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { type CalendarRace, type Future, type NextRace, type Tracks, raceKey, useData } from "./data";
import { Globe, type GlobeHandle, type GlobePin, easeIn, easeInOut, loadEarth } from "./globe";
import { holdForIntro, lightsOn, reduced, releaseIntro } from "./motion";

export type PlacedRace = CalendarRace & { key: string; lat: number; lon: number; next: boolean };

const short = (name: string) => name.replace(/ Grand Prix$/, " GP");
export const raceDay = (iso: string, year = false) =>
  new Date(`${iso}T12:00:00Z`).toLocaleDateString(undefined, { day: "numeric", month: "short", ...(year ? { year: "numeric" } : {}) });

/** The next race, then every coming race with a known location (undefined while loading). */
export function useCalendar(): PlacedRace[] | undefined {
  const race = useData<NextRace>("next_race");
  const future = useData<Future>("future");
  const tracks = useData<Tracks>("tracks");
  return useMemo(() => {
    if (race === undefined || future === undefined || tracks === undefined) return undefined;
    if (!race) return [];
    const at = (r: CalendarRace) =>
      r.lat != null && r.lon != null ? { lat: r.lat, lon: r.lon } : tracks?.locations?.[r.circuit_id] ?? null;
    const nextKey = raceKey(race.event);
    const all: CalendarRace[] = [
      { ...race.event },
      // a file from an earlier day may still list races already run: keep only later ones
      ...(future?.races ?? []).filter((r) => r.race_date > race.event.race_date && raceKey(r) !== nextKey),
    ];
    return all.flatMap((r, i) => {
      const p = at(r);
      return p ? [{ ...r, key: raceKey(r), lat: p.lat, lon: p.lon, next: i === 0 }] : [];
    });
  }, [race, future, tracks]);
}

const pinsOf = (cal: PlacedRace[]): GlobePin[] =>
  cal.map((r) => ({ id: r.key, lat: r.lat, lon: r.lon, label: short(r.event_name), kind: r.next ? "next" : "future" }));

/** Longitude to fly to: the same place, the short way round from where the globe is. */
const near = (lon: number, from: number) => lon + 360 * Math.round((from - lon) / 360);

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

// ------------------------------------------------------------------ the opening

/** After the lights go out (first visit of a session, on the Race page): the globe spins to
 *  the next race, locks on to its pin, then dives in as the page appears. */
export function GlobeIntro() {
  const loc = useLocation();
  const [on, setOn] = useState(() => {
    const go = lightsOn() && loc.pathname === "/" && !/[?&](view|race)=/.test(loc.search) && !reduced();
    if (go) { holdForIntro(); loadEarth(); } // the Earth photo loads while the lights are on
    return go;
  });
  const [phase, setPhase] = useState<"wait" | "spin" | "lock" | "leave">("wait");
  const [gone, setGone] = useState(false); // the lights are out
  const race = useData<NextRace>("next_race");
  const tracks = useData<Tracks>("tracks");
  const cal = useCalendar();
  const g = useRef<GlobeHandle>(null);
  const done = useRef(false);
  const finish = () => {
    if (done.current) return;
    done.current = true;
    releaseIntro();
    setOn(false);
  };

  useEffect(() => {
    if (!on) return;
    const f = () => setGone(true);
    window.addEventListener("lights-gone", f);
    return () => window.removeEventListener("lights-gone", f);
  }, [on]);

  const ev = race?.event;
  const spot = ev ? tracks?.locations?.[ev.circuit_id] : undefined;

  // nothing to fly to (or the files are slow): show the page
  useEffect(() => {
    if (!on || !gone) return;
    if (race === null || tracks === null || (race && tracks && !spot)) { finish(); return; }
    const t = setTimeout(() => { if (!spot) finish(); }, 2500);
    return () => clearTimeout(t);
  }, [on, gone, race, tracks, spot]);

  useEffect(() => {
    if (!on || !gone || !spot) return;
    let dead = false;
    (async () => {
      const G = g.current;
      if (!G) return finish();
      // carry on the idle turn (west to east) for half a turn or more, ending over the race
      const cur = G.view().lon;
      const lon = spot.lon + 360 * Math.floor((cur - spot.lon - 160) / 360);
      setPhase("spin");
      await G.fly({ lon, lat: Math.max(-35, Math.min(45, spot.lat * 0.85)), zoom: 1.05 }, 2600, easeInOut);
      if (dead) return;
      setPhase("lock");
      await wait(1100);
      if (dead) return;
      setPhase("leave");
      releaseIntro(); // the page animates in behind the dive
      await G.fly({ lon, lat: spot.lat, zoom: 9 }, 800, easeIn);
      if (dead) return;
      done.current = true;
      setOn(false);
    })();
    return () => { dead = true; };
  }, [on, gone, spot]);

  useEffect(() => {
    if (!on || !gone) return;
    const k = () => finish();
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, [on, gone]);

  if (!on) return null;
  return (
    <div className={`globe-intro ${phase}`} aria-hidden>
      <Globe
        ref={g}
        pins={cal ? pinsOf(cal).map((p) => (p.kind === "next" ? p : { ...p, label: "" })) : []}
        initial={{ lon: (spot?.lon ?? 0) + 200, lat: 15, zoom: 0.85 }}
        spin={phase === "wait"}
        labels={phase === "lock" ? "next" : "none"}
        label=""
      />
      {ev && (
        <div className="globe-card">
          <span className="globe-kicker">Next race · Round {ev.round}</span>
          <strong>{ev.event_name}</strong>
          <span>{ev.circuit_name ?? ev.circuit_id} · {raceDay(ev.race_date)}</span>
        </div>
      )}
      <button type="button" className="globe-skip" onClick={finish} tabIndex={-1}>Skip ›</button>
    </div>
  );
}

// ------------------------------------------------------------------ the picker

/** Full-screen globe: spin it, tap a pin (or pick from the list), open that race's forecast. */
export function RacePicker({ current, onClose }: { current: string; onClose: () => void }) {
  const cal = useCalendar();
  const navigate = useNavigate();
  const g = useRef<GlobeHandle>(null);
  const [sel, setSel] = useState(current);
  const chosen = cal?.find((r) => r.key === sel);
  const start = useRef(chosen);
  if (!start.current && chosen) start.current = chosen;

  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", k);
    const was = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => { window.removeEventListener("keydown", k); document.body.style.overflow = was; };
  }, [onClose]);

  // fly to the chosen race
  useEffect(() => {
    const G = g.current;
    if (!G || !chosen) return;
    const v = G.view();
    G.fly({ lon: near(chosen.lon, v.lon), lat: Math.max(-40, Math.min(55, chosen.lat * 0.85)), zoom: Math.max(v.zoom, 1.35) }, 900, easeInOut);
  }, [chosen?.key]);

  const open = (r: PlacedRace) => {
    navigate(r.next ? "/" : `/?race=${r.key}`);
    onClose();
    window.scrollTo({ top: 0 });
  };
  const seasons = [...new Set((cal ?? []).map((r) => r.season))];

  return (
    <div className="picker" role="dialog" aria-modal="true" aria-label="Pick a race">
      <div className="picker-head">
        <div>
          <h2>Pick a race</h2>
          <p className="caption">Drag the globe to spin it, then tap a pin. Or choose from the list.</p>
        </div>
        <button type="button" className="picker-close" onClick={onClose} aria-label="Close">✕</button>
      </div>
      <div className="picker-body">
        <div className="picker-globe">
          {cal && (
            <Globe
              ref={g}
              pins={pinsOf(cal)}
              initial={{ lon: (start.current?.lon ?? 0) + 40, lat: 15, zoom: 1 }}
              interactive
              spin={false}
              selected={sel}
              labels="all"
              onPick={setSel}
              label="Globe with every coming race. Use the list to choose one."
            />
          )}
          {chosen && (
            <div className="picker-card" key={chosen.key}>
              <span className="globe-kicker">{chosen.next ? "Next race" : "Early forecast"} · {chosen.season} round {chosen.round}</span>
              <strong>{chosen.event_name}</strong>
              <span className="caption">{chosen.circuit_name ?? chosen.circuit_id} · {raceDay(chosen.race_date, true)}</span>
              <button type="button" className="btn primary" onClick={() => open(chosen)}>See the forecast →</button>
            </div>
          )}
        </div>
        <div className="picker-list">
          {cal === undefined && <p className="caption">Loading the calendar…</p>}
          {seasons.map((s) => (
            <div key={s}>
              <h3>{s}</h3>
              <ol>
                {cal!.filter((r) => r.season === s).map((r) => (
                  <li key={r.key}>
                    <button type="button" aria-current={r.key === sel} className={r.next ? "is-next" : ""} onClick={() => (r.key === sel ? open(r) : setSel(r.key))}>
                      <b>R{r.round}</b>
                      <span>{short(r.event_name)}{r.next && <em> next</em>}</span>
                      <small>{raceDay(r.race_date)}</small>
                    </button>
                  </li>
                ))}
              </ol>
            </div>
          ))}
          {cal && cal.length <= 1 && <p className="caption">The coming races' forecasts aren't published yet. They appear after the next daily forecast run.</p>}
        </div>
      </div>
    </div>
  );
}
