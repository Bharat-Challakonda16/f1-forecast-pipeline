// The new opening: a real satellite globe (MapLibre + MapTiler, NASA night lights from orbit)
// spins to the next race and dives onto the real circuit, then real-looking footage (drone
// chase, braking, cockpit) plays, the wheel's screen shows the live forecast, and the camera
// pushes into that screen, which becomes the page.
import "maplibre-gl/dist/maplibre-gl.css";
import maplibregl from "maplibre-gl";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

export interface CineRace {
  name: string;
  round: string;
  date: string;
  lat: number;
  lon: number;
  top: { name: string; team: string; color: string; pct: string }[];
}

const CLIPS = ["drone", "brake", "cockpit", "screen"] as const;
type Clip = (typeof CLIPS)[number];
const FADE = 0.28; // seconds of cross-fade between shots
const KEY = (import.meta.env as Record<string, string | undefined>).VITE_MAPTILER_KEY;
// NASA's Black Marble city lights (public domain), shown from orbit and faded out as we dive
const NIGHT = "https://gibs.earthdata.nasa.gov/wmts/epsg3857/best/VIIRS_Black_Marble/default/2016-01-01/GoogleMapsCompatible_Level8/{z}/{y}/{x}.png";

type Boxes = Record<string, number[][]>;
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** go: false while the red lights are still on (the globe, its landing photos and the
 *  footage all load behind the lights), true when they go out. */
export default function CineIntro({ race, onRelease, onDone, go = true }: { race: CineRace; onRelease: () => void; onDone: () => void; go?: boolean }) {
  const goRef = useRef(go);
  goRef.current = go;
  const untilGo = () => new Promise<void>((r) => { const t = () => (goRef.current ? r() : setTimeout(t, 50)); t(); });
  // all four clips buffered and their decoders warm, so the cuts never stall
  const vidsReady = useRef<Promise<unknown>>(Promise.resolve());
  const mapBox = useRef<HTMLDivElement>(null);
  const vids = useRef<Record<string, HTMLVideoElement | null>>({});
  const screen = useRef<HTMLDivElement>(null);
  const [stage, setStage] = useState<"globe" | "pin" | "dive" | "film" | "out">(KEY ? "globe" : "film");
  const [clip, setClip] = useState<Clip>("drone");
  const [sound, setSound] = useState(() => { try { return localStorage.getItem("pitwall_sound") === "1"; } catch { return false; } });
  const boxes = useRef<Boxes | null>(null);
  const stopMaps = useRef<() => void>(() => undefined);
  const done = useRef(false);
  const portrait = typeof window !== "undefined" && window.innerHeight > window.innerWidth;
  const sfx = portrait ? "-v" : "";

  const finish = () => {
    if (done.current) return;
    done.current = true;
    onRelease();
    setStage("out");
    setTimeout(onDone, 650);
  };

  // footage and screen positions load while the lights are on and the globe flies
  useEffect(() => {
    fetch("/video/screens.json").then((r) => r.json()).then((j) => { boxes.current = j.boxes; }).catch(() => undefined);
    vidsReady.current = Promise.all(CLIPS.map((c) => {
      const v = vids.current[c];
      if (!v) return Promise.resolve();
      v.preload = "auto";
      v.load();
      return new Promise<void>((resolve) => {
        const ok = () => {
          // play a moment muted, then rewind: the decoder is ready when the shot starts
          v.muted = true;
          v.play().then(() => { v.pause(); v.currentTime = 0; }).catch(() => undefined).finally(resolve);
        };
        if (v.readyState >= 4) ok(); else v.addEventListener("canplaythrough", ok, { once: true });
      });
    }));
  }, []);

  // ---------------------------------------------------------------- the satellite globe
  useEffect(() => {
    if (!KEY || !mapBox.current) return;
    let dead = false;
    const map = new maplibregl.Map({
      container: mapBox.current,
      style: `https://api.maptiler.com/maps/satellite/style.json?key=${KEY}`,
      center: [race.lon + 110, 18],
      zoom: portrait ? 0.9 : 1.5,
      interactive: false,
      attributionControl: { compact: true },
      fadeDuration: 150,
      pixelRatio: Math.min(window.devicePixelRatio || 1, 1.5),
      renderWorldCopies: false,
    });
    // a hidden second map visits the landing spot at several zoom levels first, so the
    // close-up satellite photos are already downloaded when the camera dives
    const warmBox = document.createElement("div");
    warmBox.style.cssText = "position:fixed;left:-9999px;top:0;width:640px;height:400px;pointer-events:none;";
    document.body.appendChild(warmBox);
    const warm = new maplibregl.Map({
      container: warmBox, style: `https://api.maptiler.com/maps/satellite/style.json?key=${KEY}`,
      center: [race.lon, race.lat], zoom: 5, interactive: false, attributionControl: false, pixelRatio: 1,
    });
    let warmStopped = false;
    const stopWarm = () => { warmStopped = true; };
    (async () => {
      await Promise.race([new Promise((r) => warm.once("load", r)), wait(4000)]);
      for (const z of [7, 9.5, 11.5, 13, 14.2, 15.4]) {
        if (dead || warmStopped) return;
        warm.jumpTo({ center: [race.lon, race.lat], zoom: z, pitch: z > 13 ? 62 : 30, bearing: 32 });
        await Promise.race([new Promise((r) => warm.once("idle", r)), wait(1800)]);
      }
    })().finally(() => { try { warm.remove(); warmBox.remove(); } catch { /* fine */ } });
    map.on("style.load", () => {
      try { map.setProjection({ type: "globe" }); } catch { /* older engine: flat map */ }
      try {
        map.addSource("night", { type: "raster", tiles: [NIGHT], tileSize: 256, maxzoom: 8, attribution: "NASA Black Marble" });
        map.addLayer({ id: "night", type: "raster", source: "night", paint: { "raster-opacity": ["interpolate", ["linear"], ["zoom"], 3.2, 1, 6.5, 0], "raster-fade-duration": 0 } });
      } catch { /* no night layer: daytime globe */ }
      try {
        map.setSky({ "sky-color": "#04070d", "horizon-color": "#1d4fa0", "fog-color": "#0a1530", "atmosphere-blend": ["interpolate", ["linear"], ["zoom"], 0, 1, 6, 0.6, 10, 0] } as never);
      } catch { /* sky not supported */ }
    });
    const pin = document.createElement("div");
    pin.className = "cine2-pin";
    pin.innerHTML = `<i></i><span><b>NEXT RACE</b>${race.name}</span>`;
    const marker = new maplibregl.Marker({ element: pin }).setLngLat([race.lon, race.lat]);

    (async () => {
      await Promise.race([new Promise((r) => map.once("idle", r)), wait(3500)]);
      await untilGo(); // the globe was built behind the red lights
      if (dead) return;
      // spin west to east onto the race
      map.easeTo({ center: [race.lon, Math.max(-30, Math.min(40, race.lat))], zoom: portrait ? 1.3 : 2.1, duration: 2600, easing: (t) => t * t * (3 - 2 * t) });
      await wait(2600);
      if (dead) return;
      marker.addTo(map);
      setStage("pin");
      await wait(1000);
      if (dead) return;
      setStage("dive");
      stopWarm();
      // one continuous camera move from orbit down onto the circuit, tilting as it lands
      map.flyTo({ center: [race.lon, race.lat], zoom: 15.4, pitch: 62, bearing: 32, duration: 4600, curve: 1.55, essential: true });
      await Promise.all([wait(4300), Promise.race([vidsReady.current, wait(1500)])]);
      if (dead) return;
      setStage("film");
    })();
    let warmDone = false, mapDone = false;
    const killWarm = () => { if (warmDone) return; warmDone = true; try { warm.remove(); warmBox.remove(); } catch { /* fine */ } };
    const killMap = () => { if (mapDone) return; mapDone = true; try { marker.remove(); map.remove(); } catch { /* fine */ } };
    // the footage needs the whole graphics card: no map may keep drawing underneath it
    stopMaps.current = () => { killWarm(); setTimeout(killMap, 450); };
    return () => { dead = true; killWarm(); killMap(); };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // ---------------------------------------------------------------- the footage
  useEffect(() => {
    if (stage !== "film" || !go) return;
    stopMaps.current();
    let raf = 0, cur: Clip = "drone", startedNext = false, rolling = false;
    const v0 = vids.current.drone;
    if (v0) { v0.muted = !sound; v0.currentTime = 0; v0.play().catch(() => undefined); }
    const tick = () => {
      const v = vids.current[cur];
      if (v) {
        const d = v.duration || 3;
        // cross-fade into the next shot just before this one ends
        const i = CLIPS.indexOf(cur);
        // roll the next shot a beat early (hidden), so it's already moving when it fades in
        if (!rolling && i < CLIPS.length - 1 && v.currentTime >= d - FADE - 0.15) {
          rolling = true;
          const nv = vids.current[CLIPS[i + 1]];
          if (nv) { nv.muted = !sound; nv.currentTime = 0; nv.play().catch(() => undefined); }
        }
        if (!startedNext && i < CLIPS.length - 1 && v.currentTime >= d - FADE) {
          startedNext = true;
          const next = CLIPS[i + 1];
          setClip(next);
          setTimeout(() => { cur = next; startedNext = false; rolling = false; }, FADE * 1000);
        }
        // the live forecast sits on the wheel's screen, frame by frame
        const el = screen.current, bx = boxes.current?.[`${cur}${sfx}`];
        if (el && bx && (cur === "cockpit" || cur === "screen")) {
          const f = Math.min(bx.length - 1, Math.floor(v.currentTime * 24));
          const [x0, y0, x1, y1] = bx[f];
          const W = window.innerWidth, H = window.innerHeight, vw = v.videoWidth || 1280, vh = v.videoHeight || 720;
          const s = Math.max(W / vw, H / vh), dw = vw * s, dh = vh * s, ox = (W - dw) / 2, oy = (H - dh) / 2;
          el.style.transform = `translate(${ox + x0 * dw}px, ${oy + y0 * dh}px)`;
          el.style.width = `${(x1 - x0) * dw}px`;
          el.style.height = `${(y1 - y0) * dh}px`;
          el.style.opacity = cur === "cockpit" ? String(Math.min(1, Math.max(0, (v.currentTime - 0.5) / 0.5))) : "1";
        } else if (el) el.style.opacity = "0";
        // the screen has filled the frame: hand over to the page
        if (cur === "screen" && v.currentTime >= d - 0.55) { finish(); return; }
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [stage, go]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    for (const c of CLIPS) { const v = vids.current[c]; if (v) v.muted = !sound; }
  }, [sound]);

  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.key !== "Tab") finish(); };
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const toggleSound = () => {
    const on = !sound;
    setSound(on);
    try { localStorage.setItem("pitwall_sound", on ? "1" : "0"); } catch { /* fine */ }
  };

  // drawn at the top level of the page, above the menu and everything else
  return createPortal(
    <div className={`cine2 ${stage}${go ? "" : " waiting"}`} aria-hidden>
      <div ref={mapBox} className="cine2-map" />
      <div className="cine2-film">
        {CLIPS.map((c) => (
          <video key={c} ref={(el) => { vids.current[c] = el; }} className={c === clip ? "on" : ""}
            src={`/video/${c}${sfx}.mp4`} muted={!sound} playsInline preload="auto" />
        ))}
        <div ref={screen} className="cine2-screen">
          <div className="cs-bar" />
          <p className="cs-kick">NEXT RACE · {race.round}</p>
          <p className="cs-name">{race.name}</p>
          <p className="cs-date">{race.date}</p>
          {race.top.slice(0, 3).map((d, i) => (
            <div key={d.name} className="cs-row" style={{ ["--c" as string]: d.color, ["--i" as string]: i }}>
              <span className="cs-pos">P{i + 1}</span>
              <span className="cs-driver"><b>{d.name}</b><small>{d.team}</small></span>
              <span className="cs-pct">{d.pct}</span>
            </div>
          ))}
        </div>
      </div>
      <div className="cine2-flash" />
      <div className="cine2-bars"><i /><i /></div>
      <button type="button" className="cine2-sound" onClick={toggleSound} aria-label={sound ? "Sound off" : "Sound on"}>{sound ? "🔊" : "🔇"}</button>
      <button type="button" className="cine2-skip" onClick={finish}>Skip ›</button>
    </div>,
    document.body,
  );
}
