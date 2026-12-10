// The globe in use: the opening (after the five lights, spin to the next race and dive into
// its page) and the race picker (spin the globe, pick any coming race).
import { lazy, Suspense, useEffect, useMemo, useRef, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { type CalendarRace, type Future, type NextRace, type Tracks, raceKey, useData } from "./data";
import { Globe, type GlobeHandle, type GlobePin, easeIn, easeInOut, loadEarth } from "./globe";
import { holdForIntro, lightsOn, reduced, releaseIntro } from "./motion";
import { introPlan, markIntroSeen, preloadCinematic } from "./intro/IntroFilm";
import type { CineInput } from "./intro/film";
import type { CineRace } from "./intro2/CineIntro";

const Cinematic = lazy(() => import("./intro/IntroFilm"));
const CineIntro = lazy(() => import("./intro2/CineIntro"));
// the first drawn film (intro/film.ts), kept switchable while the new opening settles
const OLD_FILM = false as boolean;

const eraOf = (season: number): CineInput["era"] => (season >= 2026 ? "2026" : season >= 2022 ? "2022" : "2021");
const darker = (hex: string, k = 0.35) => {
  const n = parseInt(hex.replace("#", ""), 16);
  const c = (v: number) => Math.round(v * k).toString(16).padStart(2, "0");
  return `#${c((n >> 16) & 255)}${c((n >> 8) & 255)}${c(n & 255)}`;
};

/** Everything the film needs, from the published files (null if something is missing). */
function filmInput(race: NextRace, tracks: Tracks, short: boolean): Omit<CineInput, "sound"> | null {
  const ev = race.event;
  const outline = tracks.outlines?.[ev.circuit_id];
  const spot = tracks.locations?.[ev.circuit_id];
  const rows = race.forecasts?.[race.latest_stage] ?? [];
  if (!outline || outline.x.length < 20 || !rows.length) return null;
  const top = [...rows].sort((a, b) => (b.p_win ?? 0) - (a.p_win ?? 0));
  const fav = top[0];
  // local start time: night if the race starts after dusk
  const startUtc = (ev as { race_start_utc?: string }).race_start_utc;
  // races run after dark (used when the start time isn't published yet)
  let night = ["bahrain", "jeddah", "las_vegas", "marina_bay", "losail", "yas_marina"].includes(ev.circuit_id);
  if (startUtc && spot) {
    const d = new Date(startUtc);
    const local = (d.getUTCHours() + d.getUTCMinutes() / 60 + spot.lon / 15 + 48) % 24;
    night = local >= 17.5 || local < 6;
  }
  const color = fav.team_color && /^#[0-9a-f]{6}$/i.test(fav.team_color) ? fav.team_color : "#e10600";
  return {
    outline: { x: outline.x, y: outline.y },
    era: eraOf(ev.season),
    colors: { primary: color, secondary: darker(color), accent: "#ffffff" },
    night,
    rain: (race.weather?.p_wet_race ?? 0) >= 0.4,
    short,
    screen: {
      race: ev.event_name,
      round: `ROUND ${ev.round}`,
      date: raceDay(ev.race_date, true),
      top: top.slice(0, 3).map((r) => ({
        code: r.code ?? "", name: r.full_name, team: r.team_name ?? "", color: r.team_color ?? "#888",
        pct: `${Math.round((r.p_win ?? 0) * 100)}%`,
      })),
    },
  };
}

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

export const pinsOf = (cal: PlacedRace[]): GlobePin[] =>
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
  const [phase, setPhase] = useState<"wait" | "spin" | "lock" | "leave" | "film">("wait");
  const plan = useRef(introPlan());
  const [film, setFilm] = useState<Omit<CineInput, "sound"> | null>(null);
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
  // the old drawn film is retired; the satellite + footage opening (CineIntro) plays instead
  const filmIn = useMemo(() => (OLD_FILM && race && tracks ? filmInput(race, tracks, plan.current.short) : null), [race, tracks]);
  const cine = useMemo<CineRace | null>(() => {
    if (!on || !plan.current.full || !race || !spot) return null;
    const rows = [...(race.forecasts[race.latest_stage] ?? [])].sort((a, b) => b.p_win - a.p_win);
    if (!rows.length) return null;
    return {
      name: race.event.event_name, round: `ROUND ${race.event.round}`, date: raceDay(race.event.race_date, true), lat: spot.lat, lon: spot.lon,
      top: rows.slice(0, 3).map((r) => ({ name: r.full_name, team: r.team_name, color: r.team_color ?? "#888", pct: `${Math.round(r.p_win * 100)}%` })),
    };
  }, [on, race, spot]);
  useEffect(() => {
    if (!cine) return;
    markIntroSeen();
    import("./intro2/CineIntro").catch(() => undefined); // load it while the lights are on
  }, [cine]);
  const preloaded = useRef<Promise<unknown> | null>(null);
  useEffect(() => {
    if (filmIn && !preloaded.current) preloaded.current = preloadCinematic(filmIn.era).catch(() => undefined);
  }, [filmIn]);

  // nothing to fly to (or the files are slow): show the page
  useEffect(() => {
    if (!on || !gone || cine) return;
    if (race === null || tracks === null || (race && tracks && !spot)) { finish(); return; }
    const t = setTimeout(() => { if (!spot) finish(); }, 2500);
    return () => clearTimeout(t);
  }, [on, gone, race, tracks, spot]);

  useEffect(() => {
    if (!on || !gone || !spot || cine) return;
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
      if (filmIn) {
        // dive through the clouds onto the track; the film takes over
        markIntroSeen();
        await Promise.race([preloaded.current, wait(1500)]);
        if (dead) return;
        setPhase("film");
        setFilm(filmIn);
        await G.fly({ lon, lat: spot.lat, zoom: 9 }, 700, easeIn);
        return;
      }
      setPhase("leave");
      releaseIntro(); // the page animates in behind the dive
      await G.fly({ lon, lat: spot.lat, zoom: 9 }, 800, easeIn);
      if (dead) return;
      done.current = true;
      setOn(false);
    })();
    return () => { dead = true; };
  }, [on, gone, spot]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!on || !gone || cine) return;
    const k = () => finish();
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, [on, gone]);

  if (!on) return null;
  if (cine) {
    if (!gone) return null; // the lights are still on
    return (
      <Suspense fallback={null}>
        <CineIntro race={cine} onRelease={() => releaseIntro()} onDone={() => { done.current = true; setOn(false); }} />
      </Suspense>
    );
  }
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
      {film && (
        <Suspense fallback={null}>
          <Cinematic input={film} onRelease={() => releaseIntro()} onDone={() => { done.current = true; setOn(false); }} />
        </Suspense>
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
