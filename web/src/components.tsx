import { type CSSProperties, type ReactNode, useEffect, useRef, useState } from "react";
import type { AiText, Meta } from "./data";
import { CountUp, LoadingCar, useFlip } from "./motion";

export const DISCLAIMER =
  "Unofficial fan project, not affiliated with Formula 1, the FIA or any team. " +
  "Probabilities from a statistical model: for fun, not for betting.";

/** The one AI note for the whole site, in the footer of every page. */
export const AI_NOTE =
  "Texts on this site are written by AI from our model's numbers; every number is checked " +
  "against our data before it is shown.";

export const pct = (v: number | null | undefined, digits = 0) =>
  v == null || Number.isNaN(v) ? "–" : `${(100 * v).toFixed(digits)}%`;

/** A probability in a table cell: number plus a thin bar (0-100%). */
export function Pct({ v }: { v: number | null | undefined }) {
  if (v == null) return <span className="pct">–</span>;
  return (
    <span className="pct">
      {pct(v)}
      <span className="track" aria-hidden>
        <span className="fill" style={{ width: `${Math.min(100, 100 * v)}%` }} />
      </span>
    </span>
  );
}

export function Team({ name, color }: { name: string; color?: string }) {
  return (
    <span>
      {color && <span className="swatch" style={{ background: color }} aria-hidden />}
      {name}
    </span>
  );
}

/** Horizontal bars, one series: label, bar, value at the tip, tooltip on hover/focus. */
export function BarChart({
  rows,
  max,
  label,
}: {
  rows: { key: string; name: ReactNode; value: number; text: string; tip: string }[];
  max?: number;
  label: string;
}) {
  const [hover, setHover] = useState<string | null>(null);
  const top = max ?? Math.max(...rows.map((r) => r.value), 1e-9);
  // rows slide to their new places when the order changes (e.g. switching forecast stage)
  const ref = useFlip<HTMLDivElement>(rows.map((r) => r.key).join("|"), 600);
  // a value that went up flashes green, down red (like a betting board)
  const was = useRef<Map<string, number> | null>(null);
  const [flash, setFlash] = useState<Record<string, { up: boolean; n: number }>>({});
  const sig = rows.map((r) => `${r.key}=${r.value}`).join("|");
  useEffect(() => {
    const now = new Map(rows.map((r) => [r.key, r.value]));
    const prev = was.current;
    was.current = now;
    if (!prev) return;
    setFlash((f) => {
      const next = { ...f };
      now.forEach((v, k) => {
        const p = prev.get(k);
        if (p != null && Math.abs(v - p) > 1e-6) next[k] = { up: v > p, n: (f[k]?.n ?? 0) + 1 };
      });
      return next;
    });
  }, [sig]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div className="bars" role="list" aria-label={label} ref={ref}>
      {rows.map((r, i) => (
        <div key={r.key} style={{ display: "contents" }} role="listitem">
          <div className="name" data-flip={`${r.key}:n`}>{r.name}</div>
          <div
            data-flip={`${r.key}:r`}
            style={{ "--i": i } as CSSProperties}
            className="row"
            tabIndex={0}
            aria-label={r.tip}
            onMouseEnter={() => setHover(r.key)}
            onMouseLeave={() => setHover(null)}
            onFocus={() => setHover(r.key)}
            onBlur={() => setHover(null)}
          >
            <div className="bar" style={{ width: `${(85 * r.value) / top}%` }} />
            <span className="val">
              <CountUp text={r.text} />
              {flash[r.key] && <i key={flash[r.key].n} className={`odds-flash ${flash[r.key].up ? "up" : "down"}`} aria-hidden />}
            </span>
            {hover === r.key && <div className="tip">{r.tip}</div>}
          </div>
        </div>
      ))}
    </div>
  );
}

/** AI-written text: the headline and the start of the text, the rest behind "Read more". */
export function AiCard({ t, small }: { t?: AiText | null; small?: boolean }) {
  const [open, setOpen] = useState(false);
  if (!t || !(t.headline || t.body)) return null;
  const paras = (t.body || "").split(/\n\n+/).filter(Boolean);
  const long = paras.length > 1 || (paras[0]?.length ?? 0) > 260 || !!t.key_points?.length;
  return (
    <div className="card ai-card">
      {t.headline && (small ? <p><strong>{t.headline}</strong></p> : <h3>{t.headline}</h3>)}
      {(open ? paras : paras.slice(0, 1)).map((p, i) => (
        <p key={i} className={!open && long ? "clamp" : undefined}>{p}</p>
      ))}
      {open && t.key_points?.length ? (
        <ul>
          {t.key_points.map((k, i) => (
            <li key={i}>{k}</li>
          ))}
        </ul>
      ) : null}
      {long && (
        <button className="link-btn" onClick={() => setOpen(!open)} aria-expanded={open}>
          {open ? "Show less" : "Read more"}
        </button>
      )}
    </div>
  );
}

export function Segmented<T extends string | number>({
  options,
  value,
  onChange,
  label,
}: {
  options: { value: T; label: string }[];
  value: T;
  onChange: (v: T) => void;
  label: string;
}) {
  // a rotary dial: the pointer turns to the chosen position
  const i = Math.max(0, options.findIndex((o) => o.value === value));
  const angle = options.length > 1 ? -70 + (140 * i) / (options.length - 1) : 0;
  return (
    <div className="seg" role="group" aria-label={label}>
      <span className="seg-knob" aria-hidden style={{ ["--a" as string]: `${angle}deg` }}><i /></span>
      {options.map((o) => (
        <button
          key={String(o.value)}
          aria-pressed={o.value === value}
          onClick={() => onChange(o.value)}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

export function Footer({ meta }: { meta?: Meta | null }) {
  return (
    <footer className="foot">
      {meta && (
        <>
          Updated {meta.generated_at.replace("T", " ").replace("Z", "")} UTC · model{" "}
          {meta.model_version} · {meta.sims.toLocaleString()} simulations per stage.{" "}
        </>
      )}
      {DISCLAIMER} {AI_NOTE}{" "}
      <button type="button" className="replay-intro" onClick={() => {
        try { localStorage.removeItem("pitwall_intro_v2_day"); localStorage.removeItem("pitwall_intro_day"); sessionStorage.removeItem("lights-out"); } catch { /* fine */ }
        window.location.assign("/");
      }}>▶ Replay intro</button>
    </footer>
  );
}

export function Loading({ what = "forecast", text }: { what?: string; text?: ReactNode }) {
  return <LoadingCar text={text ?? `Loading the ${what}…`} />;
}

export function Missing({ text }: { text: string }) {
  return <p className="notice">{text}</p>;
}
