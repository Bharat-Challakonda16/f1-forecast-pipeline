import { useEffect, useRef, useState } from "react";
import { useLocation } from "react-router-dom";
import { type NextRace, useData } from "../data";
import { useLivery } from "../learn/common";
import { lightsOn, reduced } from "../motion";
import type { Monitor, Station, World as WorldEngine } from "./garage";

const stationOf = (path: string): Station =>
  path.startsWith("/season") ? "season" : path.startsWith("/play") ? "play" : path.startsWith("/lab") ? "lab"
    : path.startsWith("/learn") ? "learn" : path.startsWith("/trust") ? "trust" : "race";

/** The garage world behind the pages (dark theme, larger screens). */
export default function World() {
  const host = useRef<HTMLDivElement>(null);
  const eng = useRef<WorldEngine | null>(null);
  const loc = useLocation();
  const livery = useLivery();
  const race = useData<NextRace>("next_race");
  const monitor = useRef<Monitor | null>(null);
  const [on] = useState(() => {
    try {
      const c = document.createElement("canvas");
      if (!(c.getContext("webgl2") || c.getContext("webgl"))) return false;
    } catch { return false; }
    const nav = navigator as Navigator & { deviceMemory?: number };
    return window.innerWidth >= 900 && (nav.deviceMemory ?? 8) > 2;
  });
  const [dark, setDark] = useState(() => document.documentElement.dataset.theme !== "light");

  useEffect(() => {
    const mo = new MutationObserver(() => setDark(document.documentElement.dataset.theme !== "light"));
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
    return () => mo.disconnect();
  }, []);

  // start after the opening is over (it has its own 3D)
  useEffect(() => {
    if (!on || !dark) return;
    let dead = false;
    const start = () => {
      import("./garage").then(({ World: W }) => {
        if (dead || !host.current) return;
        const w = new W(host.current, reduced());
        eng.current = w;
        w.go(stationOf(window.location.pathname), true);
        w.addCars(livery).catch(() => undefined);
        if (monitor.current) w.setMonitor(monitor.current);
        host.current.classList.add("ready");
      });
    };
    if (lightsOn()) window.addEventListener("lights-out", start, { once: true });
    else start();
    return () => { dead = true; window.removeEventListener("lights-out", start); eng.current?.dispose(); eng.current = null; };
  }, [on, dark]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const w = eng.current;
    if (!w) return;
    w.go(stationOf(loc.pathname));
    // a chapter has its own 3D car: rest the garage while it runs
    w.setPaused(/^\/learn\/.+/.test(loc.pathname) || document.hidden);
  }, [loc.pathname]);

  useEffect(() => {
    const lab = (e: Event) => { const d = (e as CustomEvent<{ wet: number; temp: number }>).detail; eng.current?.setLab(d.wet, d.temp); };
    window.addEventListener("pitwall-lab", lab);
    return () => window.removeEventListener("pitwall-lab", lab);
  }, []);

  useEffect(() => {
    const vis = () => eng.current?.setPaused(document.hidden || /^\/learn\/.+/.test(window.location.pathname));
    document.addEventListener("visibilitychange", vis);
    return () => document.removeEventListener("visibilitychange", vis);
  }, []);

  useEffect(() => {
    if (!race) return;
    const rows = race.forecasts?.[race.latest_stage] ?? [];
    monitor.current = {
      title: race.event.event_name.toUpperCase(),
      lines: [...rows].sort((a, b) => b.p_win - a.p_win).slice(0, 5).map((r) => ({ name: r.code || r.full_name, color: r.team_color ?? "#888", value: `${Math.round(r.p_win * 100)}%` })),
    };
    eng.current?.setMonitor(monitor.current);
  }, [race]);

  if (!on || !dark) return null;
  return (
    <>
      <div ref={host} className="world" aria-hidden />
      <div className="world-veil" aria-hidden />
    </>
  );
}
