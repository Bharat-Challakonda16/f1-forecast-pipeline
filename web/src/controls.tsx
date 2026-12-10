// Car-style controls for the whole site: the steering-wheel menu, shift lights that sweep on
// every page change, sliders that fill like a throttle trace, buttons that lean towards the
// pointer and press in with a glow, and a tiny vibration on phones.
import { type ReactNode, useEffect } from "react";
import { NavLink, useLocation } from "react-router-dom";
import { reduced } from "./motion";

export interface WheelTab { to: string; label: string; icon: ReactNode; color: string }

const buzz = () => {
  try {
    if (window.matchMedia("(pointer: coarse)").matches) navigator.vibrate?.(8);
  } catch { /* fine */ }
};

/** 15 shift lights (green, red, blue) that sweep when the page changes. */
function ShiftLeds({ k }: { k: string }) {
  return (
    <span className="wn-leds" key={k} aria-hidden>
      {Array.from({ length: 15 }, (_, i) => <i key={i} style={{ ["--i" as string]: i }} className={i < 5 ? "g" : i < 10 ? "r" : "b"} />)}
    </span>
  );
}

/** Desktop: the top menu shaped like an F1 steering wheel; each tab is a lit button. */
export function WheelNav({ tabs }: { tabs: WheelTab[] }) {
  const loc = useLocation();
  const section = tabs.find((t) => (t.to === "/" ? loc.pathname === "/" : loc.pathname.startsWith(t.to)))?.label ?? "";
  return (
    <nav className="wheel-nav" aria-label="Main">
      <span className="wn-grip" aria-hidden />
      <span className="wn-face">
        <ShiftLeds k={loc.pathname} />
        <span className="wn-buttons">
          {tabs.map((t) => (
            <NavLink key={t.to} to={t.to} end={t.to === "/"} className="wn-btn" style={{ ["--c" as string]: t.color }} onClick={buzz}>
              <span className="wn-cap">{t.icon}</span>
              <span className="wn-label">{t.label}</span>
            </NavLink>
          ))}
        </span>
        <span className="wn-screen" aria-hidden key={section}>{section}</span>
      </span>
      <span className="wn-grip" aria-hidden />
    </nav>
  );
}

/** Phones: the bottom bar as a row of wheel buttons with shift lights on top. */
export function WheelBar({ tabs }: { tabs: WheelTab[] }) {
  const loc = useLocation();
  return (
    <nav className="bottombar wheel-bar" aria-label="Main">
      <ShiftLeds k={loc.pathname} />
      {tabs.map((t) => (
        <NavLink key={t.to} to={t.to} end={t.to === "/"} className="btab" style={{ ["--c" as string]: t.color }} onClick={buzz}>
          <span className="wn-cap">{t.icon}</span>
          <span>{t.label}</span>
        </NavLink>
      ))}
    </nav>
  );
}

/** Site-wide behaviour for sliders and buttons (one set of listeners for every page). */
export function useCarControls() {
  useEffect(() => {
    // sliders: fill up to the value, like a throttle trace
    const fill = (el: HTMLInputElement) => {
      const lo = Number(el.min || 0), hi = Number(el.max || 100), v = Number(el.value);
      el.style.setProperty("--v", `${hi > lo ? ((v - lo) / (hi - lo)) * 100 : 0}%`);
    };
    const all = () => document.querySelectorAll<HTMLInputElement>('input[type="range"]').forEach(fill);
    const onInput = (e: Event) => { const t = e.target as HTMLInputElement; if (t?.type === "range") fill(t); };
    document.addEventListener("input", onInput);
    let queued = false;
    const mo = new MutationObserver(() => {
      if (queued) return;
      queued = true;
      requestAnimationFrame(() => { queued = false; all(); });
    });
    mo.observe(document.body, { childList: true, subtree: true });
    all();

    // buttons lean towards the pointer
    const still = reduced();
    const onMove = (e: PointerEvent) => {
      if (still || e.pointerType !== "mouse") return;
      const b = (e.target as Element | null)?.closest?.(".btn, .cta, .race-switch") as HTMLElement | null;
      if (!b) return;
      const r = b.getBoundingClientRect();
      b.style.setProperty("--mx", `${((e.clientX - r.left) / r.width - 0.5) * 6}px`);
      b.style.setProperty("--my", `${((e.clientY - r.top) / r.height - 0.5) * 4}px`);
    };
    const onOut = (e: PointerEvent) => {
      const b = (e.target as Element | null)?.closest?.(".btn, .cta, .race-switch") as HTMLElement | null;
      if (b && !b.contains(e.relatedTarget as Node)) { b.style.removeProperty("--mx"); b.style.removeProperty("--my"); }
    };
    const onClick = (e: MouseEvent) => { if ((e.target as Element | null)?.closest?.(".btn, .seg button, .chip")) buzz(); };
    document.addEventListener("pointermove", onMove);
    document.addEventListener("pointerout", onOut);
    document.addEventListener("click", onClick);
    return () => {
      document.removeEventListener("input", onInput);
      document.removeEventListener("pointermove", onMove);
      document.removeEventListener("pointerout", onOut);
      document.removeEventListener("click", onClick);
      mo.disconnect();
    };
  }, []);
}
