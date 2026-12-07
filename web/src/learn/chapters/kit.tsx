import type { ReactNode } from "react";
import type { Level } from "../common";

/** The same lesson at three depths; each string becomes a paragraph. */
export function T(rookie: string | string[], engineer: string | string[], expert: string | string[]): Record<Level, ReactNode> {
  const ps = (x: string | string[]) => (Array.isArray(x) ? x : [x]).map((p, i) => <p key={i} dangerouslySetInnerHTML={{ __html: p }} />);
  return { rookie: ps(rookie), engineer: ps(engineer), expert: ps(expert) };
}

/** A small readout box used in the toys. */
export function Readout({ label, value, note, tone }: { label: string; value: string; note?: string; tone?: "good" | "bad" | "warn" }) {
  return (
    <div className={`lap-delta${tone === "good" ? " best" : ""}${tone === "bad" ? " bad" : ""}`}>
      <span>{label}</span>
      <b>{value}</b>
      {note && <small>{note}</small>}
    </div>
  );
}

/** A tiny line chart for the toys (x 0..1, y 0..1). */
export function MiniChart({ lines, marker, xLabel, yLabel, band }: {
  lines: { pts: [number, number][]; color: string; label?: string }[];
  marker?: [number, number];
  xLabel: string;
  yLabel: string;
  band?: [number, number];
}) {
  const W = 300, H = 140, P = 22;
  const X = (x: number) => P + x * (W - P - 6), Y = (y: number) => H - P - y * (H - P - 8);
  return (
    <svg className="mini-chart" viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`${yLabel} against ${xLabel}`}>
      {band && <rect x={X(band[0])} y={8} width={X(band[1]) - X(band[0])} height={H - P - 8} fill="rgba(25,195,125,0.14)" />}
      <line x1={P} y1={H - P} x2={W - 4} y2={H - P} stroke="rgba(127,211,255,0.35)" />
      <line x1={P} y1={8} x2={P} y2={H - P} stroke="rgba(127,211,255,0.35)" />
      {lines.map((l, i) => (
        <g key={i}>
          <polyline fill="none" stroke={l.color} strokeWidth={2} points={l.pts.map(([x, y]) => `${X(x)},${Y(y)}`).join(" ")} />
          {l.label && <text x={X(l.pts[l.pts.length - 1][0]) - 2} y={Y(l.pts[l.pts.length - 1][1]) - 5} textAnchor="end" fill={l.color} fontSize="10" fontWeight="700">{l.label}</text>}
        </g>
      ))}
      {marker && <circle cx={X(marker[0])} cy={Y(marker[1])} r={5} fill="#ffd25a" stroke="#06121f" strokeWidth={2} />}
      <text x={W - 4} y={H - 6} textAnchor="end" fill="#8fb3cf" fontSize="10">{xLabel}</text>
      <text x={4} y={12} fill="#8fb3cf" fontSize="10">{yLabel}</text>
    </svg>
  );
}

export const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));
