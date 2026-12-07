import { useEffect, useRef, useState } from "react";
import { setLivery, useLivery } from "./common";
import { ERAS, LIVERIES } from "./car3d/content";
import type { Era, PartId } from "./car3d/parts";
import type { CarStage, SceneFx } from "./car3d/stage";

export const webgl = () => {
  try {
    const c = document.createElement("canvas");
    return !!(c.getContext("webgl2") || c.getContext("webgl"));
  } catch {
    return false;
  }
};

/** A live 3D car you can drag to turn. Everything it shows comes from props. */
export default function CarView({ era, fx = {}, part = null, apart = false, onPick, label, className = "" }: {
  era: Era;
  fx?: SceneFx;
  part?: PartId | null;
  apart?: boolean;
  onPick?: (p: PartId | null) => void;
  label?: string;
  className?: string;
}) {
  const host = useRef<HTMLDivElement>(null);
  const stage = useRef<CarStage | null>(null);
  const pick = useRef(onPick);
  pick.current = onPick;
  const livery = useLivery();
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState<string | null>(null);
  const want = useRef({ era, fx, part, apart, livery });
  want.current = { era, fx, part, apart, livery };

  useEffect(() => {
    if (!webgl()) { setFailed("Your browser can't show 3D here."); setLoading(false); return; }
    let alive = true;
    import("./car3d/stage").then(({ CarStage }) => {
      if (!alive || !host.current) return;
      const st = new CarStage(host.current, { onPick: (p) => pick.current?.(p), onLoad: () => setLoading(false) });
      stage.current = st;
      const w = want.current;
      st.setLivery(w.livery);
      st.setFx(w.fx);
      st.select(w.part);
      st.setExploded(w.apart);
      st.setEra(w.era).catch(() => { setFailed("The 3D car didn't load. Try again later."); setLoading(false); });
    }).catch(() => { setFailed("The 3D car didn't load. Try again later."); setLoading(false); });
    return () => { alive = false; stage.current?.dispose(); stage.current = null; };
  }, []);

  useEffect(() => {
    const st = stage.current;
    if (!st) return;
    setLoading(true);
    st.setEra(era).then(() => setLoading(false)).catch(() => setLoading(false));
  }, [era]);
  useEffect(() => { stage.current?.setLivery(livery); }, [livery]);
  const fxKey = JSON.stringify(fx);
  useEffect(() => { stage.current?.setFx(fx); }, [fxKey]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { stage.current?.select(part); }, [part]);
  useEffect(() => { stage.current?.setExploded(apart); }, [apart]);

  const eraLabel = ERAS.find((e) => e.id === era)?.label ?? era;
  return (
    <div className={`carview ${className}`}>
      <div ref={host} className="car3d-canvas" role="img" aria-label={label ?? `3D model of a ${eraLabel} F1 car. Drag to turn it.`} />
      {loading && !failed && <div className="car3d-loading"><span className="car3d-spinner" aria-hidden />Building the {eraLabel} car…</div>}
      {failed && <div className="car3d-loading">{failed}</div>}
    </div>
  );
}

/** Colour swatches: every 3D car on the site takes the chosen livery. */
export function LiveryPicker() {
  const livery = useLivery();
  return (
    <div className="livery-picker" role="radiogroup" aria-label="Car colours">
      {LIVERIES.map((l) => (
        <button key={l.id} role="radio" aria-checked={l.id === livery} title={l.name} aria-label={l.name} onClick={() => setLivery(l.id)}
          style={{ ["--a" as string]: l.primary, ["--b" as string]: l.secondary, ["--c" as string]: l.accent }}>
          <i />
        </button>
      ))}
    </div>
  );
}
