import { type ReactNode, useEffect, useRef, useState } from "react";
import type { Era } from "../learn/car3d/parts";
import type { PodiumCar, PodiumScene, TrackScene } from "./scenes";

const canGl = () => {
  try {
    const c = document.createElement("canvas");
    return !!(c.getContext("webgl2") || c.getContext("webgl"));
  } catch {
    return false;
  }
};

/** The track in 3D with the weekend's weather; the flat outline is the fallback. */
export function Track3D({ outline, wet, hot, night, color, label, fallback }: {
  outline?: { x: number[]; y: number[] }; wet: boolean; hot: boolean; night: boolean; color: string; label: string; fallback: ReactNode;
}) {
  const host = useRef<HTMLDivElement>(null);
  const [ok] = useState(canGl);
  useEffect(() => {
    if (!ok || !outline || !host.current) return;
    let scene: TrackScene | null = null, dead = false;
    import("./scenes").then(({ TrackScene: S }) => {
      if (dead || !host.current) return;
      scene = new S(host.current, outline, { wet, hot, night, color });
    });
    return () => { dead = true; scene?.dispose(); };
  }, [ok, outline, wet, hot, night, color]);
  if (!ok || !outline) return <>{fallback}</>;
  return <div ref={host} className="track3d" role="img" aria-label={`${label} in 3D. Drag to turn it.`} />;
}

/** The predicted (or picked) podium as three cars on plinths. */
export function Podium3D({ cars, era, label }: { cars: (PodiumCar | null)[]; era: Era; label: string }) {
  const host = useRef<HTMLDivElement>(null);
  const scene = useRef<PodiumScene | null>(null);
  const [ok] = useState(canGl);
  const key = JSON.stringify(cars);
  useEffect(() => {
    if (!ok || !host.current) return;
    let dead = false;
    import("./scenes").then(({ PodiumScene: S }) => {
      if (dead || !host.current) return;
      scene.current = new S(host.current, era);
      scene.current.setCars(cars).catch(() => undefined);
    });
    return () => { dead = true; scene.current?.dispose(); scene.current = null; };
  }, [ok, era]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { scene.current?.setCars(cars).catch(() => undefined); }, [key]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!ok) return null;
  return (
    <div className="podium3d">
      <div ref={host} className="podium3d-canvas" role="img" aria-label={label} />
      <div className="podium3d-labels" aria-hidden>
        {[1, 0, 2].map((i) => <span key={i} className={`p${i + 1}`}>{cars[i] ? cars[i]!.label : "?"}</span>)}
      </div>
    </div>
  );
}
