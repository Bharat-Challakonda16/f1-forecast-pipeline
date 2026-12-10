import { type CSSProperties, type PointerEvent, useRef } from "react";
import { useNavigate } from "react-router-dom";
import { Globe } from "../globe";
import { pinsOf, useCalendar } from "../racepick";

export interface TowerRow { id: string; name: string; color?: string; chance: number; points: number }

/** The title fight as a 3D timing tower: slabs in team colours, tilting with the pointer. */
export function TimingTower3D({ rows, onOpen }: { rows: TowerRow[]; onOpen?: (id: string) => void }) {
  const box = useRef<HTMLDivElement>(null);
  const tilt = (e: PointerEvent<HTMLDivElement>) => {
    if (e.pointerType !== "mouse" || !box.current) return;
    const r = box.current.getBoundingClientRect();
    box.current.style.setProperty("--ry", `${((e.clientX - r.left) / r.width - 0.5) * 16}deg`);
    box.current.style.setProperty("--rx", `${(0.5 - (e.clientY - r.top) / r.height) * 8}deg`);
  };
  const top = Math.max(0.01, ...rows.map((r) => r.chance));
  return (
    <div className="tower3d-wrap" onPointerMove={tilt} onPointerLeave={() => { box.current?.style.removeProperty("--ry"); box.current?.style.removeProperty("--rx"); }}>
      <div className="tower3d" ref={box} role="list" aria-label="Title chances, as a timing tower">
        <div className="tower3d-head" aria-hidden><span>POS</span><span>DRIVER</span><span>TITLE</span></div>
        {rows.map((r, i) => (
          <button key={r.id} role="listitem" className="tower3d-row" onClick={() => onOpen?.(r.id)}
            style={{ "--c": r.color ?? "#888", "--i": i, "--w": `${(r.chance / top) * 100}%` } as CSSProperties}>
            <b>{i + 1}</b>
            <span className="t3-name">{r.name}</span>
            <span className="t3-bar"><i /></span>
            <span className="t3-pct">{r.chance >= 0.995 ? ">99" : r.chance > 0 && r.chance < 0.005 ? "<1" : Math.round(r.chance * 100)}%</span>
          </button>
        ))}
      </div>
    </div>
  );
}

/** The season's coming races on the globe: spin it, tap a race for its forecast. */
export function CalendarGlobe() {
  const cal = useCalendar();
  const navigate = useNavigate();
  if (!cal || cal.length < 2) return null;
  const first = cal[0];
  return (
    <div className="calendar-globe">
      <Globe pins={pinsOf(cal)} initial={{ lon: first.lon - 30, lat: 20, zoom: 0.95 }} spin labels="all" interactive
        onPick={(id) => navigate(cal.find((r) => r.key === id)?.next ? "/" : `/?race=${id}`)}
        label="The coming races on a globe: drag to spin, tap a race to open its forecast" />
      <p className="caption">Drag to spin · tap a race to open its early forecast</p>
    </div>
  );
}

export function SeasonCalendar() {
  const cal = useCalendar();
  return (
    <>
      <h1>The calendar</h1>
      <p className="sub">{cal ? `${cal.length} coming race${cal.length === 1 ? "" : "s"}` : "Loading the races…"} · the next one glows red.</p>
      <CalendarGlobe />
    </>
  );
}
