import { useState } from "react";
import { pct } from "./components";

/** Two bars per row: before (muted) and after (accent). */
export function PairedBars({
  rows,
  before,
  after,
}: {
  rows: { key: string; name: string; a: number; b: number }[];
  before: string;
  after: string;
}) {
  const [hover, setHover] = useState<string | null>(null);
  const top = Math.max(...rows.flatMap((r) => [r.a, r.b]), 1e-9);
  return (
    <>
      <div className="legend" style={{ marginTop: 0, marginBottom: 10 }}>
        <span><i style={{ background: "var(--div-mid)" }} />{before}</span>
        <span><i style={{ background: "var(--bar)" }} />{after}</span>
      </div>
      <div className="bars" role="list" aria-label={`${before} and ${after}`}>
        {rows.map((r) => {
          const tip = `${r.name}: ${before.toLowerCase()} ${pct(r.a, 1)}, ${after.toLowerCase()} ${pct(r.b, 1)}`;
          return (
            <div key={r.key} style={{ display: "contents" }} role="listitem">
              <div className="name">{r.name}</div>
              <div
                className="row paired"
                tabIndex={0}
                aria-label={tip}
                onMouseEnter={() => setHover(r.key)}
                onMouseLeave={() => setHover(null)}
                onFocus={() => setHover(r.key)}
                onBlur={() => setHover(null)}
              >
                <div style={{ flex: 1, display: "grid", gap: 2 }}>
                  <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                    <div className="bar thin" style={{ width: `${(80 * r.a) / top}%`, background: "var(--div-mid)" }} />
                    <span className="val">{pct(r.a, 1)}</span>
                  </div>
                  <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                    <div className="bar thin" style={{ width: `${(80 * r.b) / top}%` }} />
                    <span className="val" style={{ color: "var(--ink)", fontWeight: 600 }}>{pct(r.b, 1)}</span>
                  </div>
                </div>
                {hover === r.key && <div className="tip">{tip}</div>}
              </div>
            </div>
          );
        })}
      </div>
    </>
  );
}

/** Signed values around zero: negative (faster) in blue to the left, positive in red. */
export function DivergingBars({
  rows,
  unit,
  negLabel,
  posLabel,
}: {
  rows: { key: string; name: string; v: number; tip: string }[];
  unit: string;
  negLabel: string;
  posLabel: string;
}) {
  const [hover, setHover] = useState<string | null>(null);
  const m = Math.max(...rows.map((r) => Math.abs(r.v)), 1e-9);
  return (
    <>
      <div className="legend" style={{ marginTop: 0, marginBottom: 10 }}>
        <span><i style={{ background: "var(--div-strong-good)" }} />{negLabel}</span>
        <span><i style={{ background: "var(--div-strong-bad)" }} />{posLabel}</span>
      </div>
      <div className="bars" role="list">
        {rows.map((r) => (
          <div key={r.key} style={{ display: "contents" }} role="listitem">
            <div className="name">{r.name}</div>
            <div
              className="row"
              tabIndex={0}
              aria-label={r.tip}
              onMouseEnter={() => setHover(r.key)}
              onMouseLeave={() => setHover(null)}
              onFocus={() => setHover(r.key)}
              onBlur={() => setHover(null)}
              style={{ display: "grid", gridTemplateColumns: "1fr 1px 1fr", gap: 0 }}
            >
              <div style={{ display: "flex", justifyContent: "flex-end", alignItems: "center", gap: 6 }}>
                {r.v < 0 && <span className="val">{r.v.toFixed(2)}{unit}</span>}
                {r.v < 0 && <div className="bar" style={{ width: `${(70 * -r.v) / m}%`, background: "var(--div-strong-good)", borderRadius: "4px 0 0 4px" }} />}
              </div>
              <div style={{ background: "var(--axis)", height: 22 }} />
              <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                {r.v >= 0 && <div className="bar" style={{ width: `${(70 * r.v) / m}%`, background: "var(--div-strong-bad)" }} />}
                {r.v >= 0 && <span className="val">+{r.v.toFixed(2)}{unit}</span>}
              </div>
              {hover === r.key && <div className="tip">{r.tip}</div>}
            </div>
          </div>
        ))}
      </div>
    </>
  );
}

// categorical slots 1-5 (validated reference palette), light / dark via CSS variables
const SLOTS = ["var(--s1)", "var(--s2)", "var(--s3)", "var(--s4)", "var(--s5)"];

/** Race positions lap by lap. The first five finishers are coloured and labelled; the
 *  rest are thin grey lines (22 colours can't be told apart). */
export function PositionsChart({
  pos,
  names,
  final,
  upto,
}: {
  pos: (number | null)[][];
  names: string[];
  final: number[];
  upto: number;
}) {
  const [hover, setHover] = useState<number | null>(null);
  const laps = pos.length - 1;
  const n = names.length;
  // narrow screens draw on a smaller canvas, so labels stay readable when it scales down
  const narrow = typeof window !== "undefined" && window.matchMedia?.("(max-width: 600px)").matches;
  const W = narrow ? 400 : 760, H = narrow ? 380 : 420, L = 30, R = narrow ? 92 : 150, T = 10, B = 28;
  const x = (lap: number) => L + ((W - L - R) * lap) / Math.max(laps, 1);
  const y = (p: number) => T + ((H - T - B) * (p - 1)) / Math.max(n - 1, 1);
  const order = [...names.keys()].sort((a, b) => final[a] - final[b]);
  const top5 = order.slice(0, 5);
  const path = (d: number) => {
    let s = "";
    let pen = false;
    for (let lap = 0; lap <= Math.min(upto, laps); lap++) {
      const p = pos[lap][d];
      if (p == null) { pen = false; continue; }
      s += `${pen ? "L" : "M"}${x(lap).toFixed(1)},${y(p).toFixed(1)}`;
      pen = true;
    }
    return s;
  };
  const last = (d: number) => {
    for (let lap = Math.min(upto, laps); lap >= 0; lap--) if (pos[lap][d] != null) return lap;
    return 0;
  };
  const ticks = [1, 5, 10, 15, 20].filter((t) => t <= n);
  return (
    <div className="chart-box">
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`Positions lap by lap, up to lap ${upto}`} style={{ width: "100%", height: "auto" }}>
        {ticks.map((t) => (
          <g key={t}>
            <line x1={L} x2={W - R} y1={y(t)} y2={y(t)} stroke="var(--grid)" strokeWidth={1} />
            <text x={L - 8} y={y(t) + 4} textAnchor="end" fontSize={11} fill="var(--muted)">P{t}</text>
          </g>
        ))}
        {[0, Math.round(laps / 2), laps].map((t) => (
          <text key={t} x={x(t)} y={H - 8} textAnchor="middle" fontSize={11} fill="var(--muted)">
            {t === 0 ? "Grid" : `Lap ${t}`}
          </text>
        ))}
        {order.slice(5).map((d) => (
          <path key={d} d={path(d)} fill="none" stroke={hover === d ? "var(--ink-2)" : "var(--div-mid)"} strokeWidth={hover === d ? 2 : 1.2}
            onMouseEnter={() => setHover(d)} onMouseLeave={() => setHover(null)} style={{ cursor: "default" }}>
            <title>{names[d]}</title>
          </path>
        ))}
        {top5.map((d, k) => {
          const lp = last(d);
          const p = pos[lp][d];
          return (
            <g key={d}>
              <path d={path(d)} fill="none" stroke={SLOTS[k]} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round">
                <title>{names[d]}</title>
              </path>
              {p != null && (
                <>
                  <circle cx={x(lp)} cy={y(p)} r={4} fill={SLOTS[k]} stroke="var(--surface)" strokeWidth={2} />
                  <text x={x(lp) + 8} y={y(p) + 4} fontSize={12} fill="var(--ink)">
                    P{p} {names[d].split(" ").slice(-1)[0].slice(0, narrow ? 10 : 20)}
                  </text>
                </>
              )}
            </g>
          );
        })}
      </svg>
      <div className="legend">
        {top5.map((d, k) => (
          <span key={d}><i style={{ background: SLOTS[k], height: 3, borderRadius: 2 }} />{names[d]} (finished P{final[d]})</span>
        ))}
        <span><i style={{ background: "var(--div-mid)", height: 3, borderRadius: 2 }} />everyone else (hover a line)</span>
      </div>
      {hover != null && <p className="caption">Highlighted: {names[hover]}</p>}
    </div>
  );
}
