// Small animation helpers. Every one of them does nothing for visitors who ask their device
// for reduced motion (CSS animations are switched off for them in styles.css).
import { type CSSProperties, type PointerEvent, type ReactNode, useEffect, useLayoutEffect, useRef, useState } from "react";

export const reduced = () =>
  typeof window === "undefined" || !window.matchMedia || window.matchMedia("(prefers-reduced-motion: reduce)").matches;

const ease = (t: number) => 1 - (1 - t) ** 3;

// While the lights-out intro shows, the page's animations wait (CSS pauses them via the
// "lights-on" class on <html>; JS ones wait for the "lights-out" event).
const lightsOn = () => typeof document !== "undefined" && document.documentElement.classList.contains("lights-on");
function afterLights(fn: () => void): () => void {
  if (!lightsOn()) { fn(); return () => {}; }
  window.addEventListener("lights-out", fn, { once: true });
  return () => window.removeEventListener("lights-out", fn);
}
function endLights() {
  document.documentElement.classList.remove("lights-on");
  window.dispatchEvent(new Event("lights-out"));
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
  const [step, setStep] = useState(() => {
    try {
      if (reduced() || sessionStorage.getItem("lights-out")) return -1;
      sessionStorage.setItem("lights-out", "1");
    } catch {
      return -1;
    }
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
