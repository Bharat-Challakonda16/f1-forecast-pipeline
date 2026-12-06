import { type CSSProperties, type ReactNode, useEffect, useState } from "react";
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
  rows: { key: string; name: ReactNode; v: number; tip: string }[];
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
                {r.v < 0 && <div className="bar" style={{ transformOrigin: "right", width: `${(70 * -r.v) / m}%`, background: "var(--div-strong-good)", borderRadius: "4px 0 0 4px" }} />}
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

/** Race positions lap by lap, for all drivers: team colours (teammates solid and dashed),
 *  every driver named at the right ("P7 #10 Gasly") at their final position, so labels never
 *  overlap; hover or tap a line or name to pick a driver out. */
export function PositionsChart({
  pos,
  names,
  final,
  upto,
  colors,
  numbers,
  dashed,
  out,
}: {
  pos: (number | null)[][];
  names: string[];
  final: number[];
  upto: number;
  colors: string[];
  numbers: (number | null)[];
  dashed: boolean[];
  out: boolean[];
}) {
  const [hover, setHover] = useState<number | null>(null);
  const laps = pos.length - 1;
  const n = names.length;
  const narrow = typeof window !== "undefined" && window.matchMedia?.("(max-width: 600px)").matches;
  const W = narrow ? 420 : 800, H = Math.max(360, 22 + n * 19), L = 30, R = narrow ? 130 : 170, T = 12, B = 28;
  const x = (lap: number) => L + ((W - L - R) * lap) / Math.max(laps, 1);
  const y = (p: number) => T + ((H - T - B) * (p - 1)) / Math.max(n - 1, 1);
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
  const order = [...names.keys()].sort((a, b) => final[a] - final[b]);
  const dim = (d: number) => hover != null && hover !== d;
  return (
    <div className="chart-box">
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`Positions lap by lap, up to lap ${upto}`} style={{ width: "100%", height: "auto" }}
        onMouseLeave={() => setHover(null)}>
        {[1, 5, 10, 15, 20].filter((t) => t <= n).map((t) => (
          <g key={t}>
            <line x1={L} x2={W - R} y1={y(t)} y2={y(t)} stroke="var(--grid)" strokeWidth={1} />
            <text x={L - 8} y={y(t) + 4} textAnchor="end" fontSize={11} fill="var(--muted)">P{t}</text>
          </g>
        ))}
        {[0, Math.round(laps / 2), laps].map((t) => (
          <text key={t} x={x(t)} y={H - 8} textAnchor="middle" fontSize={11} fill="var(--muted)">{t === 0 ? "Grid" : `Lap ${t}`}</text>
        ))}
        {order.map((d) => (
          <path key={d} d={path(d)} fill="none" stroke={colors[d]} strokeWidth={hover === d ? 3.2 : 1.8}
            strokeDasharray={dashed[d] ? "6 4" : undefined} strokeLinejoin="round" strokeLinecap="round"
            opacity={dim(d) ? 0.15 : 1} onMouseEnter={() => setHover(d)} onClick={() => setHover(hover === d ? null : d)} style={{ cursor: "pointer" }}>
            <title>{names[d]}</title>
          </path>
        ))}
        {order.map((d) => {
          const lp = last(d);
          const p = pos[lp][d];
          const ly = y(final[d]);
          const label = `${out[d] ? "DNF" : `P${final[d]}`} ${numbers[d] != null ? `#${numbers[d]} ` : ""}${names[d].split(" ").slice(-1)[0]}`;
          return (
            <g key={`l${d}`} opacity={dim(d) ? 0.25 : 1} onMouseEnter={() => setHover(d)} onClick={() => setHover(hover === d ? null : d)} style={{ cursor: "pointer" }}>
              {p != null && (
                <>
                  <path d={`M${x(lp)},${y(p)} L${W - R + 6},${ly}`} stroke={colors[d]} strokeWidth={1} opacity={0.5} fill="none" strokeDasharray="2 3" />
                  <circle cx={x(lp)} cy={y(p)} r={out[d] ? 3.5 : 3} fill={out[d] ? "var(--surface)" : colors[d]} stroke={colors[d]} strokeWidth={1.5} />
                </>
              )}
              <rect x={W - R + 8} y={ly - 5} width={10} height={10} rx={2} fill={colors[d]} />
              <text x={W - R + 22} y={ly + 4} fontSize={narrow ? 10.5 : 11.5} fill={out[d] ? "var(--muted)" : "var(--ink)"} fontWeight={hover === d ? 700 : 400}>
                {label}
              </text>
            </g>
          );
        })}
      </svg>
      <p className="caption">Team colours; teammates solid and dashed. Hover or tap a driver to pick them out.</p>
    </div>
  );
}

// ------------------------------------------------------------------ world map

export type Ring = [number, number][];
let land: Promise<Ring[]> | null = null;

/** World land outline (Natural Earth 110m via world-atlas), decoded from TopoJSON. */
export function loadLand(): Promise<Ring[]> {
  land ??= fetch("https://cdn.jsdelivr.net/npm/world-atlas@2.0.2/land-110m.json")
    .then((r) => r.json())
    .then((topo) => {
      const [sx, sy] = topo.transform.scale, [tx, ty] = topo.transform.translate;
      const arcs: Ring[] = topo.arcs.map((arc: [number, number][]) => {
        let x = 0, y = 0;
        return arc.map(([dx, dy]) => { x += dx; y += dy; return [x * sx + tx, y * sy + ty] as [number, number]; });
      });
      const ring = (ids: number[]): Ring => ids.flatMap((i) => (i >= 0 ? arcs[i] : [...arcs[~i]].reverse()));
      const rings: Ring[] = [];
      for (const g of topo.objects.land.geometries) {
        const polys = g.type === "Polygon" ? [g.arcs] : g.arcs;
        for (const poly of polys) for (const r of poly) rings.push(ring(r));
      }
      return rings;
    })
    .catch(() => []);
  return land;
}

/** Dots on a world map, coloured by a signed value (blue = negative/faster, red = positive). */
export function WorldMap({ points, unit, label }: { points: { key: string; name: string; lat: number; lon: number; v: number; tip: string }[]; unit: string; label: string }) {
  const [rings, setRings] = useState<Ring[]>([]);
  const [hover, setHover] = useState<string | null>(null);
  useEffect(() => { loadLand().then(setRings); }, []);
  const W = 1000, H = 470, LAT_TOP = 75, LAT_BOT = -58;
  const px = (lon: number) => ((lon + 180) / 360) * W;
  const py = (lat: number) => ((LAT_TOP - lat) / (LAT_TOP - LAT_BOT)) * H;
  const m = Math.max(...points.map((p) => Math.abs(p.v)), 1e-9);
  const colour = (v: number) => (v < 0 ? "var(--div-strong-good)" : "var(--div-strong-bad)");
  const hp = points.find((p) => p.key === hover);
  return (
    <div className="chart-box world">
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={label}>
        {rings.filter((r) => r.some(([, la]) => la > LAT_BOT)).map((r, i) => (
          // a new sub-path where a coastline wraps around the map edge (no lines across)
          <path key={i} className="land" d={r.map(([lo, la], k) => `${k && Math.abs(lo - r[k - 1][0]) < 180 ? "L" : "M"}${px(lo).toFixed(1)},${py(Math.max(la, LAT_BOT - 5)).toFixed(1)}`).join("")} />
        ))}
        {/* dots ripple in one by one, fastest change first; again for each new rule set */}
        <g key={points.map((p) => p.v.toFixed(3)).join()}>
          {[...points].sort((a, b) => a.v - b.v).map((p, i) => (
            <g key={p.key} style={{ "--i": i } as CSSProperties}>
              <circle className="dot-ripple" cx={px(p.lon)} cy={py(p.lat)} r={6 + 8 * Math.abs(p.v) / m} fill="none" stroke={colour(p.v)} />
              <circle className="dot" cx={px(p.lon)} cy={py(p.lat)} r={6 + 8 * Math.abs(p.v) / m} fill={colour(p.v)} stroke="var(--surface)" strokeWidth={2}
                opacity={hover && hover !== p.key ? 0.4 : 0.95} tabIndex={0} aria-label={p.tip}
                onMouseEnter={() => setHover(p.key)} onMouseLeave={() => setHover(null)} onFocus={() => setHover(p.key)} onBlur={() => setHover(null)}
                onClick={() => setHover(hover === p.key ? null : p.key)}>
                <title>{p.tip}</title>
              </circle>
            </g>
          ))}
        </g>
      </svg>
      <p className="caption world-tip">{hp ? hp.tip : `Hover or tap a track. Bigger dot = bigger change (${unit} per lap).`}</p>
      <div className="legend">
        <span><i style={{ background: "var(--div-strong-good)" }} />Faster</span>
        <span><i style={{ background: "var(--div-strong-bad)" }} />Slower</span>
      </div>
    </div>
  );
}
