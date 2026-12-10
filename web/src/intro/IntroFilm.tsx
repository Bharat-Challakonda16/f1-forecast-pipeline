import { useEffect, useRef, useState } from "react";
import type { CineInput } from "./film";

export const INTRO_DAY_KEY = "pitwall_intro_v2_day"; // v2: the satellite + footage opening (everyone sees it once more)
const SOUND_KEY = "pitwall_sound";
export const today = () => new Date().toISOString().slice(0, 10);

/** Full film once a day; slow devices get the short cut. */
export function introPlan(): { full: boolean; short: boolean } {
  let seen = false;
  try { seen = localStorage.getItem(INTRO_DAY_KEY) === today(); } catch { /* no storage: play */ }
  const nav = navigator as Navigator & { deviceMemory?: number };
  const short = (nav.hardwareConcurrency ?? 8) <= 4 || (nav.deviceMemory ?? 8) <= 4 || Math.min(window.innerWidth, window.innerHeight) < 500;
  return { full: !seen, short };
}

export function markIntroSeen() {
  try { localStorage.setItem(INTRO_DAY_KEY, today()); } catch { /* fine */ }
}

/** Start loading the film's code and the car while the lights are on. */
export function preloadCinematic(era: CineInput["era"]) {
  return import("./film").then(async (m) => {
    const { loadCar } = await import("../learn/car3d/stage");
    await loadCar(era).catch(() => undefined);
    return m;
  });
}

/** The film, full-screen over the page. */
export default function Cinematic({ input, onRelease, onDone }: { input: Omit<CineInput, "sound">; onRelease: () => void; onDone: () => void }) {
  const host = useRef<HTMLDivElement>(null);
  const film = useRef<import("./film").Cinematic | null>(null);
  const [sound, setSound] = useState(() => { try { return localStorage.getItem(SOUND_KEY) === "1"; } catch { return false; } });
  const [leaving, setLeaving] = useState(false);
  const [ready, setReady] = useState(false);
  const cb = useRef({ onRelease, onDone });
  cb.current = { onRelease, onDone };

  useEffect(() => {
    let dead = false;
    import("./film").then(async ({ Cinematic: Film }) => {
      if (dead || !host.current) return;
      const f = new Film(host.current, { ...input, sound }, {
        onRelease: () => { setLeaving(true); cb.current.onRelease(); },
        onDone: () => cb.current.onDone(),
      });
      film.current = f;
      try {
        await f.init();
      } catch {
        cb.current.onRelease();
        cb.current.onDone();
        return;
      }
      if (dead) return;
      setReady(true);
      f.start();
    }).catch(() => { cb.current.onRelease(); cb.current.onDone(); });
    return () => { dead = true; film.current?.dispose(); film.current = null; };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const toggle = () => {
    const on = !sound;
    setSound(on);
    film.current?.setSound(on);
    try { localStorage.setItem(SOUND_KEY, on ? "1" : "0"); } catch { /* fine */ }
  };

  return (
    <div className={`cine${ready ? " ready" : ""}${leaving ? " leaving" : ""}`}>
      <div ref={host} className="cine-stage" aria-hidden />
      <div className="cine-flash" aria-hidden />
      <div className="cine-bars" aria-hidden><i /><i /></div>
      <button type="button" className="cine-sound" onClick={toggle} aria-pressed={sound} aria-label={sound ? "Sound off" : "Sound on"} title={sound ? "Sound off" : "Sound on"}>
        {sound ? "🔊" : "🔇"}
      </button>
    </div>
  );
}
