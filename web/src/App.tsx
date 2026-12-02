import { useEffect, useState } from "react";
import { Link, NavLink, Route, Routes, useLocation } from "react-router-dom";
import { Footer } from "./components";
import { type Meta, useData } from "./data";
import About from "./pages/About";
import Ask from "./pages/Ask";
import Accuracy from "./pages/Accuracy";
import Championship from "./pages/Championship";
import Drivers from "./pages/Drivers";
import NextRace from "./pages/NextRace";
import Play from "./pages/Play";
import RulesLab from "./pages/RulesLab";
import Watch from "./pages/Watch";
import WhatIf from "./pages/WhatIf";

const PAGES = [
  { group: "Forecast", items: [
    { to: "/", label: "Next race", el: <NextRace /> },
    { to: "/championship", label: "Championship", el: <Championship /> },
    { to: "/drivers", label: "Drivers", el: <Drivers /> },
  ] },
  { group: "Play", items: [
    { to: "/play", label: "Beat the model", el: <Play /> },
    { to: "/watch", label: "Watch a race", el: <Watch /> },
    { to: "/what-if", label: "What-if lab", el: <WhatIf /> },
    { to: "/rules-lab", label: "Rules lab", el: <RulesLab /> },
    { to: "/ask", label: "Ask the model", el: <Ask /> },
  ] },
  { group: "Trust", items: [
    { to: "/accuracy", label: "How accurate", el: <Accuracy /> },
    { to: "/about", label: "About", el: <About /> },
  ] },
];

function ThemeButton() {
  const [dark, setDark] = useState(
    () =>
      document.documentElement.dataset.theme === "dark" ||
      (!document.documentElement.dataset.theme &&
        window.matchMedia?.("(prefers-color-scheme: dark)").matches),
  );
  const flip = () => {
    const next = dark ? "light" : "dark";
    document.documentElement.dataset.theme = next;
    try {
      localStorage.setItem("theme", next);
    } catch {
      /* not saved: fine */
    }
    setDark(!dark);
  };
  return (
    <button className="theme-btn" onClick={flip}>
      {dark ? "Light mode" : "Dark mode"}
    </button>
  );
}

export default function App() {
  const meta = useData<Meta>("meta");
  const [open, setOpen] = useState(false);
  const loc = useLocation();
  useEffect(() => {
    setOpen(false);
    window.scrollTo(0, 0);
  }, [loc.pathname]);
  const all = PAGES.flatMap((g) => g.items);
  const current = all.find((p) => p.to === loc.pathname);
  useEffect(() => {
    document.title = current && current.to !== "/" ? `${current.label} · Pitwall AI` : "Pitwall AI";
  }, [current]);

  return (
    <div className="shell">
      <div className="topbar">
        <Link to="/" className="brand" style={{ margin: 0 }}>
          <span className="brand-mark" aria-hidden /> Pitwall AI
        </Link>
        <button onClick={() => setOpen(!open)} aria-expanded={open}>
          {open ? "Close" : "Menu"}
        </button>
      </div>
      <nav className={`nav${open ? " open" : ""}`} aria-label="Pages">
        <Link to="/" className="brand">
          <span className="brand-mark" aria-hidden /> Pitwall AI
        </Link>
        {PAGES.map((g) => (
          <div key={g.group}>
            <div className="group">{g.group}</div>
            {g.items.map((p) => (
              <NavLink key={p.to} to={p.to} end className="link">
                {p.label}
              </NavLink>
            ))}
          </div>
        ))}
        <ThemeButton />
      </nav>
      <main>
        <Routes>
          {all.map((p) => (
            <Route key={p.to} path={p.to} element={p.el} />
          ))}
          <Route path="*" element={<p>Page not found. <Link to="/">Go to the next race</Link>.</p>} />
        </Routes>
        <Footer meta={meta} />
      </main>
    </div>
  );
}
