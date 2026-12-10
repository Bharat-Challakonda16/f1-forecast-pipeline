import { type MouseEvent, type ReactNode, useEffect, useState } from "react";
import { Link, Navigate, Route, Routes, useLocation } from "react-router-dom";
import { Footer } from "./components";
import { WheelBar, WheelNav, useCarControls } from "./controls";
import { type Meta, useData } from "./data";
import { LightsOut, ScrollCar, ShiftLights, reduced } from "./motion";
import ChatDock from "./pages/Ask";
import { GlobeIntro } from "./racepick";
import World from "./world/World";
import IntroPreview from "./intro2/IntroPreview";
import { LabTab, RaceTab, SeasonTab, TrustTab } from "./pages/hubs";
import Learn from "./pages/Learn";
import Play from "./pages/Play";

const icon = (d: ReactNode) => (
  <svg viewBox="0 0 24 24" aria-hidden fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round">
    {d}
  </svg>
);

const TABS = [
  { to: "/", label: "Race", color: "#e10600", el: <RaceTab />,
    icon: icon(<><path d="M5 21V4" /><path d="M5 4h13l-2.5 4L18 12H5" /></>) },
  { to: "/season", label: "Season", color: "#ffd25a", el: <SeasonTab />,
    icon: icon(<><path d="M8 4h8v5a4 4 0 0 1-8 0z" /><path d="M8 6H5a3 3 0 0 0 3 3M16 6h3a3 3 0 0 1-3 3" /><path d="M12 13v4M8 20h8" /></>) },
  { to: "/play", label: "Play", color: "#3fe39b", el: <Play />,
    icon: icon(<><circle cx="12" cy="12" r="8" /><circle cx="12" cy="12" r="4" /><circle cx="12" cy="12" r="0.8" fill="currentColor" /></>) },
  { to: "/lab", label: "Lab", color: "#3d9bff", el: <LabTab />,
    icon: icon(<><path d="M9 3h6M10 3v6l-5 9a2 2 0 0 0 1.8 3h10.4a2 2 0 0 0 1.8-3l-5-9V3" /><path d="M7.5 15h9" /></>) },
  { to: "/learn", label: "Learn", color: "#ff8000", el: <Learn />,
    icon: icon(<><path d="M3 9l9-4 9 4-9 4z" /><path d="M7 11v4.5c0 1.4 2.2 2.5 5 2.5s5-1.1 5-2.5V11" /><path d="M21 9v5" /></>) },
  { to: "/trust", label: "Trust", color: "#e8ebf0", el: <TrustTab />,
    icon: icon(<><path d="M12 3l7 3v5c0 4.5-3 8-7 10-4-2-7-5.5-7-10V6z" /><path d="M9 12l2 2 4-4" /></>) },
];

// addresses from before the five tabs keep working
const OLD: Record<string, string> = {
  "/championship": "/season",
  "/drivers": "/season?view=drivers",
  "/watch": "/?view=simulate",
  "/what-if": "/lab",
  "/rules-lab": "/lab?view=rules",
  "/accuracy": "/trust",
  "/about": "/trust?view=how",
  "/ask": "/?ask=1",
};

function ThemeButton() {
  // dark is the default look; light only when the visitor chose it
  const [dark, setDark] = useState(() => document.documentElement.dataset.theme !== "light");
  const flip = (e: MouseEvent<HTMLButtonElement>) => {
    const next = dark ? "light" : "dark";
    const apply = () => { document.documentElement.dataset.theme = next; };
    // the new look sweeps out in a circle from the button (where the browser can)
    const doc = document as Document & { startViewTransition?: (cb: () => void) => unknown };
    if (doc.startViewTransition && !reduced()) {
      const r = e.currentTarget.getBoundingClientRect();
      document.documentElement.style.setProperty("--vt-x", `${r.left + r.width / 2}px`);
      document.documentElement.style.setProperty("--vt-y", `${r.top + r.height / 2}px`);
      doc.startViewTransition(apply);
    } else apply();
    try {
      localStorage.setItem("theme", next);
    } catch {
      /* not saved: fine */
    }
    setDark(!dark);
  };
  return (
    <button className="theme-btn" onClick={flip} aria-label={dark ? "Switch to light mode" : "Switch to dark mode"} title={dark ? "Light mode" : "Dark mode"}>
      {dark
        ? icon(<><circle cx="12" cy="12" r="4" /><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" /></>)
        : icon(<path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5z" />)}
    </button>
  );
}

export default function App() {
  const meta = useData<Meta>("meta");
  useCarControls();
  const loc = useLocation();
  useEffect(() => {
    window.scrollTo(0, 0);
  }, [loc.pathname]);
  const current = TABS.find((t) => t.to === loc.pathname);
  useEffect(() => {
    if (loc.pathname.startsWith("/learn/")) return; // the chapter sets its own title
    document.title = current && current.to !== "/" ? `${current.label} · Pitwall AI` : "Pitwall AI";
  }, [current, loc.pathname]);

  return (
    <div className="shell">
      <World />
      <ShiftLights />
      <header className="topnav">
        <ScrollCar />
        <Link to="/" className="brand">
          <span className="brand-mark" aria-hidden /> Pitwall AI
        </Link>
        <WheelNav tabs={TABS} />
        <ThemeButton />
      </header>
      <main>
        {/* keyed by page: each new page fades and slides in */}
        <div className="page-in" key={loc.pathname}>
          <Routes>
            {TABS.map((t) => (
              <Route key={t.to} path={t.to} element={t.el} />
            ))}
            {Object.entries(OLD).map(([from, to]) => (
              <Route key={from} path={from} element={<Navigate to={to} replace />} />
            ))}
            <Route path="/learn/:topic" element={<Learn />} />
            <Route path="/intro-preview" element={<IntroPreview />} />
            <Route path="*" element={<p>Page not found. <Link to="/">Go to the next race</Link>.</p>} />
          </Routes>
        </div>
        <Footer meta={meta} />
      </main>
      <WheelBar tabs={TABS} />
      <ChatDock />
      <LightsOut />
      {/* after the lights: spin the globe to the next race (reads the class LightsOut sets) */}
      <GlobeIntro />
    </div>
  );
}
