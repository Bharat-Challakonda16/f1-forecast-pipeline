// Shared pieces for the redesigned pages: image slots, ⓘ popups, flags, the podium and
// track outlines.
import { type CSSProperties, type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import { pct } from "./components";
import type { AiText, PitLane, Tracks } from "./data";
import { CountUp, reduced } from "./motion";

// ------------------------------------------------------------------ image slots
// Images are optional files the site owner places in web/public/img (see docs/site.md):
//   img/drivers/<driver_id>-head.<ext>   chest-up portrait
//   img/drivers/<driver_id>-full.<ext>   standing pose
//   img/drivers/<driver_id>-card.<ext>   driver card (Driver profiles grid)
//   img/teams/<constructor_id>-logo.<ext>, img/teams/<constructor_id>-car.<ext>
// Each slot tries png, webp, jpg in turn. A missing file comes back as the site's HTML page,
// which the browser can't decode, so onError fires either way and the next one is tried;
// when none works the slot shows its fallback.
const EXTS = ["png", "webp", "jpg"];

export function Slot({ paths, alt, className, fallback }: { paths: string[]; alt: string; className: string; fallback: ReactNode }) {
  const srcs = useMemo(() => paths.flatMap((p) => EXTS.map((e) => `/img/${p}.${e}`)), [paths.join("|")]); // eslint-disable-line react-hooks/exhaustive-deps
  const [i, setI] = useState(0);
  useEffect(() => setI(0), [srcs]);
  if (i >= srcs.length) return <>{fallback}</>;
  return <img className={className} src={srcs[i]} alt={alt} loading="lazy" onError={() => setI((n) => n + 1)} />;
}

export const initials = (name: string) => {
  const w = name.split(" ").filter(Boolean);
  return ((w[0]?.[0] ?? "") + (w.length > 1 ? w[w.length - 1][0] : "")).toUpperCase();
};
export const lastName = (name: string) => name.split(" ").slice(-1)[0];

type PicKind = "head" | "full" | "card";

/** A driver picture slot. "full" falls back to the chest-up image before the placeholder. */
export function DriverPic({ id, name, color, kind = "head", className = "", number }: {
  id: string; name: string; color?: string; kind?: PicKind; className?: string; number?: number | null;
}) {
  const paths = kind === "full" ? [`drivers/${id}-full`, `drivers/${id}-head`] : [`drivers/${id}-${kind}`];
  return (
    <Slot
      paths={paths}
      alt={name}
      className={`pic pic-${kind} ${className}`}
      fallback={
        <span className={`pic pic-${kind} placeholder ${className}`} style={{ "--team": color ?? "var(--brand)" } as CSSProperties} role="img" aria-label={name}>
          {kind === "full" ? <Silhouette /> : null}
          <span className="ph-text">{number != null && kind === "full" ? <small>#{number}</small> : null}{initials(name)}</span>
        </span>
      }
    />
  );
}

/** A team logo or car slot; shows ``fallback`` (default: nothing) when the file isn't there. */
export function TeamPic({ id, name, kind, className = "", fallback = null }: { id: string; name: string; kind: "logo" | "car"; className?: string; fallback?: ReactNode }) {
  return <Slot paths={[`teams/${id}-${kind}`]} alt={`${name} ${kind}`} className={`pic pic-${kind} ${className}`} fallback={fallback} />;
}

function Silhouette() {
  return (
    <svg className="silhouette" viewBox="0 0 60 140" aria-hidden>
      <circle cx="30" cy="16" r="12" />
      <path d="M12 34 Q30 28 48 34 L52 80 L44 80 L42 138 L33 138 L30 92 L27 138 L18 138 L16 80 L8 80 Z" />
    </svg>
  );
}

// ------------------------------------------------------------------ ⓘ popups

/** An ⓘ that shows its content on hover (mouse) or tap (touch); Escape or a tap outside closes it. */
export function InfoTip({ label, children, align = "center" }: { label: string; children: ReactNode; align?: "center" | "left" | "right" }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: Event) => {
      if (e instanceof KeyboardEvent ? e.key === "Escape" : !ref.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", close);
    document.addEventListener("keydown", close);
    return () => {
      document.removeEventListener("pointerdown", close);
      document.removeEventListener("keydown", close);
    };
  }, [open]);
  return (
    <span className="infotip" ref={ref} onMouseEnter={() => setOpen(true)} onMouseLeave={() => setOpen(false)}>
      <button type="button" className="info-btn" aria-label={label} aria-expanded={open} onClick={(e) => { e.stopPropagation(); setOpen(!open); }}>
        i
      </button>
      {open && <span className={`info-pop ${align}`} role="tooltip">{children}</span>}
    </span>
  );
}

export function AiPop({ t }: { t?: AiText | null }) {
  if (!t || !(t.headline || t.body)) return null;
  return (
    <>
      {t.headline && <strong className="pop-head">{t.headline}</strong>}
      {(t.body ?? "").split(/\n\n+/).map((p, i) => <span className="pop-p" key={i}>{p}</span>)}
    </>
  );
}

// ------------------------------------------------------------------ flags, positions

// ISO 3166 alpha-3 (Jolpica) -> alpha-2 (flag images), for the countries F1 drivers come from
const ISO2: Record<string, string> = {
  GBR: "gb", NLD: "nl", MCO: "mc", ESP: "es", MEX: "mx", AUS: "au", FRA: "fr", DEU: "de", FIN: "fi",
  CAN: "ca", JPN: "jp", CHN: "cn", THA: "th", DNK: "dk", ITA: "it", USA: "us", NZL: "nz", ARG: "ar",
  BRA: "br", SWE: "se", CHE: "ch", AUT: "at", BEL: "be", POL: "pl", RUS: "ru", IND: "in", VEN: "ve",
  COL: "co", PRT: "pt", IRL: "ie", ZAF: "za", HUN: "hu", CZE: "cz", MYS: "my", IDN: "id", EST: "ee",
};

export function Flag({ code, title }: { code?: string | null; title?: string | null }) {
  const c = code ? ISO2[code] : undefined;
  if (!c) return null;
  return <img className="flag" src={`https://flagcdn.com/w40/${c}.png`} alt={title ?? code ?? ""} title={title ?? undefined} loading="lazy" width={20} height={14} />;
}

export function Pos({ n, lead }: { n: number | string; lead?: boolean }) {
  return <span className={`pos${lead ? " lead" : ""}`}>{typeof n === "number" ? `P${n}` : n}</span>;
}

// ------------------------------------------------------------------ podium

export interface PodiumEntry {
  id: string;
  name: string;
  team: string;
  color?: string;
  number?: number | null;
  big: string;        // the main number on the step, e.g. "29%"
  bigLabel: string;   // e.g. "to win"
  small?: string;     // e.g. "podium 59%"
  why?: AiText | null;
}

/** Three steps (P2 | P1 | P3) on one floor, each with the driver's standing picture on top. */
export function Podium({ entries, onPick, label = "Podium" }: { entries: (PodiumEntry | null)[]; onPick?: (id: string) => void; label?: string }) {
  const order = [1, 0, 2];
  return (
    <div className="podium" role="list" aria-label={label}>
      {order.map((i) => {
        const e = entries[i];
        return (
          <div key={i} className={`podium-col p${i + 1}`} role="listitem">
            {e ? (
              <>
                {/* keyed by driver: a new driver on this step drops in again */}
                <button type="button" key={e.id} data-driver={e.id} className="podium-figure" onClick={() => onPick?.(e.id)} disabled={!onPick} aria-label={`${e.name}: open profile`}>
                  <DriverPic id={e.id} name={e.name} color={e.color} kind="full" number={e.number} />
                </button>
                <div className="podium-step" style={{ "--team": e.color ?? "var(--brand)" } as CSSProperties}>
                  <div className="step-top">
                    <span className="step-pos">{i + 1}</span>
                    {e.why?.headline || e.why?.body ? (
                      <InfoTip label={`Why ${e.name}?`} align={i === 2 ? "right" : i === 1 ? "left" : "center"}>
                        <AiPop t={e.why} />
                      </InfoTip>
                    ) : null}
                  </div>
                  <button type="button" className="step-name" onClick={() => onPick?.(e.id)} disabled={!onPick}>
                    {e.number != null && <span className="step-num">#{e.number}</span>} {lastName(e.name)}
                  </button>
                  <div className="step-team">{e.team}</div>
                  <div className="step-big"><CountUp text={e.big} /></div>
                  <div className="step-label">{e.bigLabel}</div>
                  {e.small && <div className="step-small">{e.small}</div>}
                </div>
              </>
            ) : (
              <div className="podium-step empty"><span className="step-pos">{i + 1}</span></div>
            )}
          </div>
        );
      })}
    </div>
  );
}

// ------------------------------------------------------------------ track outlines

/** The circuit as SVG path data in a 0..1000 box (y flipped to screen), plus the S/F point. */
export function outlinePath(o: Tracks["outlines"][string], size = 1000, pad = 30, landscape = false) {
  // landscape: turn a tall circuit sideways so it fills a wide box
  const tall = Math.max(...o.y) - Math.min(...o.y) > 1.15 * (Math.max(...o.x) - Math.min(...o.x));
  const X = landscape && tall ? o.y : o.x;
  const Y = landscape && tall ? o.x.map((v) => -v) : o.y;
  const minX = Math.min(...X), maxX = Math.max(...X), minY = Math.min(...Y), maxY = Math.max(...Y);
  const w = maxX - minX, h = maxY - minY, s = (size - 2 * pad) / Math.max(w, h);
  const ox = pad + (size - 2 * pad - w * s) / 2, oy = pad + (size - 2 * pad - h * s) / 2;
  const pts = X.map((x, i) => [ox + (x - minX) * s, oy + (maxY - Y[i]) * s] as [number, number]);
  const d = pts.map(([x, y], i) => `${i ? "L" : "M"}${x.toFixed(1)},${y.toFixed(1)}`).join("") + "Z";
  // the same transform for other points in the outline's coordinates (the pit lane)
  const tf = (x: number, y: number): [number, number] => {
    const [xx, yy] = landscape && tall ? [y, -x] : [x, y];
    return [ox + (xx - minX) * s, oy + (maxY - yy) * s];
  };
  // cumulative distance along the outline, for placing cars by lap fraction
  const cum = [0];
  for (let i = 1; i <= pts.length; i++) {
    const [ax, ay] = pts[i - 1], [bx, by] = pts[i % pts.length];
    cum.push(cum[i - 1] + Math.hypot(bx - ax, by - ay));
  }
  // the box the track actually uses (for a tight viewBox)
  const box = { x: ox - pad, y: oy - pad, w: w * s + 2 * pad, h: h * s + 2 * pad };
  return { d, pts, cum, box, tf };
}

/** The pit lane on a map from ``outlinePath``: drawn at least ``gap`` map units off the
 *  track (the real lane is only ~13 m away, thinner than the drawn track), joined to the
 *  track at both ends. Returns the path and a point-at(u) for u in 0..1 along it. */
export function pitPath(g: ReturnType<typeof outlinePath>, pit: PitLane, gap = 30) {
  const raw = pit.x.map((x, i) => g.tf(x, pit.y[i]));
  const n = raw.length;
  const pts = raw.map(([x, y], i) => {
    if (i === 0 || i === n - 1) return [x, y] as [number, number];
    let best = 0, bd = Infinity;
    for (let k = 0; k < g.pts.length; k++) {
      const dd = (g.pts[k][0] - x) ** 2 + (g.pts[k][1] - y) ** 2;
      if (dd < bd) { bd = dd; best = k; }
    }
    const [qx, qy] = g.pts[best];
    const len = Math.sqrt(bd);
    if (len < 1) return [x, y] as [number, number];
    const want = Math.max(len, gap * Math.min(1, i / 4, (n - 1 - i) / 4)); // ease in and out
    return [qx + ((x - qx) * want) / len, qy + ((y - qy) * want) / len] as [number, number];
  });
  const d = pts.map(([x, y], i) => `${i ? "L" : "M"}${x.toFixed(1)},${y.toFixed(1)}`).join("");
  const cum = [0];
  for (let i = 1; i < n; i++) cum.push(cum[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
  const at = (u: number): [number, number] => {
    const t = Math.min(1, Math.max(0, u)) * cum[n - 1];
    let k = 1;
    while (k < n - 1 && cum[k] < t) k++;
    const v = (t - cum[k - 1]) / Math.max(1e-9, cum[k] - cum[k - 1]);
    return [pts[k - 1][0] + (pts[k][0] - pts[k - 1][0]) * v, pts[k - 1][1] + (pts[k][1] - pts[k - 1][1]) * v];
  };
  return { d, at, entry: pit.entry_f, exit: pit.exit_f };
}

/** A point on the outline at lap fraction f (0 = start/finish). */
export function pointAt(g: ReturnType<typeof outlinePath>, f: number): [number, number] {
  const total = g.cum[g.cum.length - 1];
  const t = (((f % 1) + 1) % 1) * total;
  let lo = 0, hi = g.cum.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (g.cum[mid] <= t) lo = mid; else hi = mid;
  }
  const a = g.pts[lo % g.pts.length], b = g.pts[(lo + 1) % g.pts.length];
  const u = (t - g.cum[lo]) / Math.max(1e-9, g.cum[lo + 1] - g.cum[lo]);
  return [a[0] + (b[0] - a[0]) * u, a[1] + (b[1] - a[1]) * u];
}

export function TrackOutline({ outline, className = "", label, weather }: { outline?: Tracks["outlines"][string]; className?: string; label: string; weather?: "wet" | "hot" }) {
  const g = useMemo(() => (outline ? outlinePath(outline) : null), [outline]);
  const pit = useMemo(() => (g && outline?.pit ? pitPath(g, outline.pit, 36) : null), [g, outline]);
  if (!g) return null;
  const [sx, sy] = g.pts[0];
  const haze = weather === "hot" && !reduced();
  return (
    <svg className={`track-outline ${weather ? `wx-${weather}` : ""} ${className}`} viewBox={`0 0 1000 1000`} role="img" aria-label={label}>
      {haze && (
        // heat haze: the air above a hot track wobbles
        <filter id="heat-haze" x="-5%" y="-5%" width="110%" height="110%">
          <feTurbulence type="fractalNoise" baseFrequency="0.012 0.03" numOctaves={2} seed={3}>
            <animate attributeName="baseFrequency" dur="6s" values="0.012 0.03;0.014 0.04;0.012 0.03" repeatCount="indefinite" />
          </feTurbulence>
          <feDisplacementMap in="SourceGraphic" scale={9} />
        </filter>
      )}
      <g filter={haze ? "url(#heat-haze)" : undefined}>
        {/* the circuit draws itself from the start line round, then the pit lane fades in */}
        <path d={g.d} className="track-line-under draw" pathLength={1} />
        {pit && <path d={pit.d} className="pit-line pit-in"><title>Pit lane</title></path>}
        <path d={g.d} className="track-line draw" pathLength={1} />
        {/* on a wet weekend, light glints run round the shiny track */}
        {weather === "wet" && <path d={g.d} className="track-glint" pathLength={1} />}
        <circle cx={sx} cy={sy} r={16} className="track-sf pop" />
      </g>
    </svg>
  );
}

export const fmtPct = (v?: number | null) => pct(v);
