// Small animation helpers. Every one of them does nothing for visitors who ask their device
// for reduced motion (CSS animations are switched off for them in styles.css).
import { type CSSProperties, type PointerEvent, type ReactNode, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";

export const reduced = () =>
  typeof window === "undefined" || !window.matchMedia || window.matchMedia("(prefers-reduced-motion: reduce)").matches;

const ease = (t: number) => 1 - (1 - t) ** 3;

// While the lights-out intro shows, the page's animations wait (CSS pauses them via the
// "lights-on" class on <html>; JS ones wait for the "lights-out" event).
export const lightsOn = () => typeof document !== "undefined" && document.documentElement.classList.contains("lights-on");
function afterLights(fn: () => void): () => void {
  if (!lightsOn()) { fn(); return () => {}; }
  window.addEventListener("lights-out", fn, { once: true });
  return () => window.removeEventListener("lights-out", fn);
}
// The globe intro can hold the page after the lights go out ("lights-gone") until it has
// flown to the next race; it then lets the page animate in with releaseIntro().
let held = false;
export function holdForIntro() { held = true; }
export function releaseIntro() {
  held = false;
  if (!lightsOn()) return;
  document.documentElement.classList.remove("lights-on");
  window.dispatchEvent(new Event("lights-out"));
}
function endLights() {
  window.dispatchEvent(new Event("lights-gone"));
  if (!held) releaseIntro();
}

/** A number in a text ("29%", "12.5%", "87") that counts up from 0 on first show and
 *  glides from the old value to the new one when it changes. Other text is shown as is. */
export function CountUp({ text, ms = 800 }: { text: string; ms?: number }) {
  const m = /^(-?\d+(?:\.\d+)?)(.*)$/.exec(text);
  const target = m ? parseFloat(m[1]) : NaN;
  const digits = m?.[1].split(".")[1]?.length ?? 0;
  const [shown, setShown] = useState(() => (reduced() ? target : 0));
  const from = useRef(reduced() ? target : 0);
  useEffect(() => {
    if (Number.isNaN(target)) return;
    if (reduced()) { setShown(target); from.current = target; return; }
    let raf = 0;
    const stop = afterLights(() => {
      const start = performance.now(), a = from.current;
      const tick = (now: number) => {
        const t = Math.min(1, (now - start) / ms);
        const v = a + (target - a) * ease(t);
        from.current = v;
        setShown(v);
        if (t < 1) raf = requestAnimationFrame(tick);
      };
      raf = requestAnimationFrame(tick);
    });
    return () => { stop(); cancelAnimationFrame(raf); };
  }, [target, ms]);
  if (!m) return <>{text}</>;
  return <>{shown.toFixed(digits)}{m[2]}</>;
}

const translateOf = (el: HTMLElement): [number, number] => {
  const t = getComputedStyle(el).transform;
  if (!t || t === "none") return [0, 0];
  const v = t.match(/-?[\d.e]+/g)?.map(Number) ?? [];
  return t.startsWith("matrix3d") ? [v[12] ?? 0, v[13] ?? 0] : [v[4] ?? 0, v[5] ?? 0];
};

/** Slide the children marked ``data-flip="<key>"`` from where they were to where they are
 *  now whenever ``dep`` changes (rows changing places, a list re-sorting). */
export function useFlip<T extends HTMLElement>(dep: unknown, ms = 450) {
  const ref = useRef<T>(null);
  const last = useRef(new Map<string, [number, number]>());
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const now = new Map<string, [number, number]>();
    const kids = el.querySelectorAll<HTMLElement>("[data-flip]");
    kids.forEach((k) => {
      const key = k.dataset.flip!;
      const pos: [number, number] = [k.offsetLeft, k.offsetTop];
      now.set(key, pos);
      const was = last.current.get(key);
      if (!was || reduced() || !k.animate) return;
      const [cx, cy] = translateOf(k); // still sliding from a previous change
      const dx = was[0] + cx - pos[0], dy = was[1] + cy - pos[1];
      if (Math.abs(dx) < 1 && Math.abs(dy) < 1) return;
      k.getAnimations?.().forEach((a) => a.cancel());
      k.animate([{ transform: `translate(${dx}px, ${dy}px)` }, { transform: "none" }], { duration: ms, easing: "cubic-bezier(.2,.8,.2,1)" });
    });
    last.current = now;
  }, [dep, ms]);
  return ref;
}

/** Before → after podiums: each driver's figure on the "after" podium slides over from
 *  where it stood on the "before" podium; drivers new to the podium drop in. */
export function useCrossFlip<T extends HTMLElement>(dep: unknown) {
  const ref = useRef<T>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || reduced()) return;
    const sides = el.querySelectorAll(".podium");
    if (sides.length < 2) return;
    const [before, after] = [sides[0], sides[sides.length - 1]];
    after.querySelectorAll<HTMLElement>("[data-driver]").forEach((fig, i) => {
      const to = fig.getBoundingClientRect();
      if (!to.width || !fig.animate) return;
      const src = before.querySelector<HTMLElement>(`[data-driver="${fig.dataset.driver}"]`)?.getBoundingClientRect();
      const opts: KeyframeAnimationOptions = { duration: 900, delay: 500 + 120 * i, easing: "cubic-bezier(.2,.8,.2,1)", fill: "backwards" };
      if (src?.width) {
        const dx = src.left + src.width / 2 - (to.left + to.width / 2), dy = src.bottom - to.bottom;
        fig.animate([{ transform: `translate(${dx}px, ${dy}px)` }, { transform: "none" }], opts);
      } else {
        fig.animate([{ transform: "translateY(-50px)", opacity: 0 }, { transform: "none", opacity: 1 }], opts);
      }
    });
  }, [dep]);
  return ref;
}

/** A block that gets the class ``in`` once it scrolls into view (CSS then animates it). */
export function Reveal({ className = "", children, style }: { className?: string; children: ReactNode; style?: CSSProperties }) {
  const ref = useRef<HTMLDivElement>(null);
  const [seen, setSeen] = useState(() => reduced() || typeof IntersectionObserver === "undefined");
  useEffect(() => {
    if (seen || !ref.current) return;
    const io = new IntersectionObserver((es) => {
      if (es.some((e) => e.isIntersecting)) { setSeen(true); io.disconnect(); }
    }, { threshold: 0.2 });
    io.observe(ref.current);
    return () => io.disconnect();
  }, [seen]);
  return <div ref={ref} className={`reveal ${seen ? "in" : ""} ${className}`} style={style}>{children}</div>;
}

/** Mouse-follow tilt for cards: spread the result on the element. Touch is left to CSS. */
export function tilt() {
  return {
    onPointerMove: (e: PointerEvent<HTMLElement>) => {
      if (e.pointerType !== "mouse" || reduced()) return;
      const r = e.currentTarget.getBoundingClientRect();
      const x = (e.clientX - r.left) / r.width - 0.5, y = (e.clientY - r.top) / r.height - 0.5;
      e.currentTarget.style.setProperty("--ry", `${(x * 12).toFixed(2)}deg`);
      e.currentTarget.style.setProperty("--rx", `${(-y * 10).toFixed(2)}deg`);
    },
    onPointerLeave: (e: PointerEvent<HTMLElement>) => {
      e.currentTarget.style.removeProperty("--ry");
      e.currentTarget.style.removeProperty("--rx");
    },
  };
}

/** Five red lights come on one by one, then go out and the site appears. Once per visit
 *  (browser session); a click or key skips it. */
export function LightsOut() {
  // every time the site is opened (each full page load), the lights and the opening play
  const [step, setStep] = useState(() => {
    if (reduced() || window.location.pathname.startsWith("/intro-preview")) return -1;
    document.documentElement.classList.add("lights-on");
    return 0;
  });
  useEffect(() => {
    if (step < 0) return;
    if (step >= 6 && lightsOn()) endLights(); // the page animates in as the lights go out
    // 1-5: lights on; 6: out (after a short random hold, as at a real start); 7: gone
    const wait = step < 5 ? (step === 0 ? 250 : 380) : step === 5 ? 500 + Math.random() * 500 : step === 6 ? 450 : 0;
    if (step >= 7) return;
    const t = setTimeout(() => setStep(step + 1), wait);
    return () => clearTimeout(t);
  }, [step]);
  useEffect(() => {
    if (step < 0 || step >= 7) return;
    const skip = () => setStep(7);
    window.addEventListener("keydown", skip);
    return () => window.removeEventListener("keydown", skip);
  }, [step]);
  if (step < 0 || step >= 7) return null;
  return (
    <div className={`lights ${step >= 6 ? "out" : ""}`} onClick={() => setStep(7)} aria-hidden>
      <div className="lights-row">
        {[1, 2, 3, 4, 5].map((n) => (
          <span key={n} className="light-unit">
            <i className={step >= n && step < 6 ? "on" : ""} />
            <i className={step >= n && step < 6 ? "on" : ""} />
          </span>
        ))}
      </div>
      <p className="lights-text">{step >= 6 ? "Lights out!" : " "}</p>
    </div>
  );
}

/** A little car lapping a mini track: the loading sign. */
export function LoadingCar({ text }: { text: ReactNode }) {
  const track = "M30,10 H90 A20,20 0 0 1 90,50 H30 A20,20 0 0 1 30,10 Z";
  return (
    <p className="loading loading-car" aria-live="polite">
      <svg viewBox="0 0 120 60" aria-hidden>
        <path id="mini-track" d={track} className="mini-track" />
        <path d="M60,4 V16" className="mini-sf" />
        <circle r={5} className="mini-car">
          {!reduced() && (
            <animateMotion dur="1.4s" repeatCount="indefinite" rotate="auto">
              <mpath href="#mini-track" />
            </animateMotion>
          )}
        </circle>
      </svg>
      <span>{text}</span>
    </p>
  );
}

/** A waving chequered flag. */
export function ChequeredFlag() {
  return (
    <span className="cheq" aria-hidden>
      {Array.from({ length: 8 }, (_, i) => <i key={i} style={{ "--i": i } as CSSProperties} />)}
    </span>
  );
}

/** Text whose digits roll like an odometer when they change ("+3.4s", "+1 lap"). */
export function Odo({ text }: { text: string }) {
  // keyed from the right, so the last digit stays the same roller as the number grows
  const chars = [...text];
  return (
    <span className="odo" aria-label={text}>
      {chars.map((c, k) => {
        const key = chars.length - k;
        return /\d/.test(c) ? (
          <span key={key} className="odo-d" aria-hidden>
            <span style={{ transform: `translateY(${-10 * +c}%)` }}>0123456789</span>
          </span>
        ) : (
          <span key={`${key}${c}`} aria-hidden>{c}</span>
        );
      })}
    </span>
  );
}

/** Gold spray bursting from a point in an SVG (the race winner at the flag). */
export function Champagne({ x, y }: { x: number; y: number }) {
  const drops = useMemo(
    () =>
      Array.from({ length: 34 }, (_, i) => {
        const a = -Math.PI / 2 + (Math.random() - 0.5) * 2.2; // mostly upwards
        const d = 60 + Math.random() * 120;
        return { i, dx: Math.cos(a) * d, dy: Math.sin(a) * d, r: 3 + Math.random() * 4, t: Math.random() * 0.5 };
      }),
    [],
  );
  if (reduced()) return null;
  return (
    <g className="spray" transform={`translate(${x.toFixed(1)},${y.toFixed(1)})`} aria-hidden>
      {drops.map((p) => (
        <circle key={p.i} r={p.r} style={{ "--dx": `${p.dx.toFixed(0)}px`, "--dy": `${p.dy.toFixed(0)}px`, animationDelay: `${p.t.toFixed(2)}s` } as CSSProperties} />
      ))}
    </g>
  );
}

// how many data loads / AI calls are on the way (the shift-light bar shows while any are)
let pending = 0;
const listeners = new Set<(n: number) => void>();
const emit = () => listeners.forEach((f) => f(pending));
export function trackLoad<T>(p: Promise<T>): Promise<T> {
  pending++;
  emit();
  p.finally(() => { pending--; emit(); }).catch(() => {});
  return p;
}

/** A row of rev lights across the top while data loads: green, red, then blue. */
export function ShiftLights() {
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let hide: number | undefined;
    const on = (n: number) => {
      window.clearTimeout(hide);
      if (n > 0) setBusy(true);
      else hide = window.setTimeout(() => setBusy(false), 450); // let the last sweep finish
    };
    listeners.add(on);
    on(pending);
    return () => { listeners.delete(on); window.clearTimeout(hide); };
  }, []);
  if (reduced()) return null;
  return (
    <div className={`shift-lights${busy ? " on" : ""}`} aria-hidden>
      {Array.from({ length: 15 }, (_, i) => <i key={i} style={{ "--i": i } as CSSProperties} />)}
    </div>
  );
}

/** A tiny car driving along the red stripe at the top as the page scrolls. */
export function ScrollCar() {
  const [p, setP] = useState<number | null>(null);
  useEffect(() => {
    let raf = 0;
    const update = () => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => {
        const room = document.documentElement.scrollHeight - window.innerHeight;
        setP(room > 240 ? Math.min(1, Math.max(0, window.scrollY / room)) : null);
      });
    };
    update();
    window.addEventListener("scroll", update, { passive: true });
    window.addEventListener("resize", update);
    const ro = new ResizeObserver(update);
    ro.observe(document.body);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener("scroll", update);
      window.removeEventListener("resize", update);
      ro.disconnect();
    };
  }, []);
  if (p == null) return null;
  return (
    <div className="scroll-car" style={{ "--p": p } as CSSProperties} aria-hidden>
      <span className="scroll-trail" />
      <svg viewBox="0 0 30 12">
        <path d="M2 4h4l2-2h9l3 2h6l2 2-2 2h-6l-3 2H8L6 8H2z" />
        <rect x="7" y="0" width="5" height="3" rx="1" /><rect x="7" y="9" width="5" height="3" rx="1" />
        <rect x="19" y="0" width="5" height="3" rx="1" /><rect x="19" y="9" width="5" height="3" rx="1" />
      </svg>
    </div>
  );
}

/** One flip-clock digit pair: the card flips down when the value changes. */
function FlipUnit({ v, label }: { v: string; label: string }) {
  const [shown, setShown] = useState(v);
  const [prev, setPrev] = useState(v);
  const [n, setN] = useState(0);
  useEffect(() => {
    if (v === shown) return;
    setPrev(shown);
    setShown(v);
    setN((k) => k + 1);
  }, [v]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <span className="flip-unit">
      <span className="flip-card">
        <span className="flip-top">{shown}</span>
        <span className="flip-bottom">{prev}</span>
        {n > 0 && (
          <span key={n} className="flip-leaf" aria-hidden>
            <span className="flip-top">{prev}</span>
            <span className="flip-bottom">{shown}</span>
          </span>
        )}
      </span>
      <small>{label}</small>
    </span>
  );
}

/** Time left until ``iso`` as flip-clock cards (days, hours, minutes, seconds). */
export function FlipClock({ iso }: { iso: string }) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const t = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(t);
  }, []);
  const ms = Math.max(0, new Date(iso).getTime() - now);
  const d = Math.floor(ms / 86_400_000), h = Math.floor((ms % 86_400_000) / 3_600_000);
  const m = Math.floor((ms % 3_600_000) / 60_000), s = Math.floor((ms % 60_000) / 1000);
  const two = (x: number) => String(x).padStart(2, "0");
  return (
    <span className="flip-clock" role="timer" aria-label={`${d} days ${h} hours ${m} minutes`}>
      {d > 0 && <FlipUnit v={String(d)} label="days" />}
      <FlipUnit v={two(h)} label="hrs" />
      <FlipUnit v={two(m)} label="min" />
      <FlipUnit v={two(s)} label="sec" />
    </span>
  );
}

/** A race-control style message that slides down, stays a few seconds and slides away.
 *  Shows again whenever ``id`` changes. */
export function RaceControl({ id, children }: { id: string; children: ReactNode }) {
  const [show, setShow] = useState<string | null>(null);
  useEffect(() => {
    return afterLights(() => setShow(id));
  }, [id]);
  useEffect(() => {
    if (!show) return;
    const t = window.setTimeout(() => setShow(null), 5200);
    return () => window.clearTimeout(t);
  }, [show]);
  if (!show) return null;
  return (
    <div className="race-control" role="status" key={show}>
      <span className="rc-flag" aria-hidden />
      <span className="rc-label">RACE CONTROL</span>
      <span className="rc-text">{children}</span>
    </div>
  );
}

/** Team-radio style sound bars: the AI is "on the radio" while it thinks. */
export function RadioWave() {
  return (
    <span className="radio-wave" aria-hidden>
      {Array.from({ length: 5 }, (_, i) => <i key={i} style={{ "--i": i } as CSSProperties} />)}
    </span>
  );
}

/** A round gauge filling to ``value`` out of a 40-99 scale, with the number counting up. */
export function Gauge({ value, label }: { value: number; label: string }) {
  const f = Math.max(0, Math.min(1, (value - 40) / 59));
  return (
    <span className="gauge" role="img" aria-label={`${label} ${value}`}>
      <svg viewBox="0 0 44 44" aria-hidden>
        <circle cx="22" cy="22" r="18" className="gauge-track" />
        <circle cx="22" cy="22" r="18" className="gauge-fill" pathLength={100} style={{ "--f": (100 * f).toFixed(1) } as CSSProperties} />
      </svg>
      <b><CountUp text={String(value)} /></b>
    </span>
  );
}
