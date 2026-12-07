import { Suspense, lazy, useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import CarExplorer from "../learn/CarExplorer";

// each chapter loads when opened
const CHAPTERS: Record<string, React.LazyExoticComponent<() => JSX.Element>> = {
  aero: lazy(() => import("../learn/Aero")),
  power: lazy(() => import("../learn/chapters/Power")),
  tyres: lazy(() => import("../learn/chapters/Tyres")),
  brakes: lazy(() => import("../learn/chapters/Brakes")),
  driving: lazy(() => import("../learn/chapters/Driving")),
  cockpit: lazy(() => import("../learn/chapters/Cockpit")),
  setup: lazy(() => import("../learn/chapters/Setup")),
  strategy: lazy(() => import("../learn/chapters/Strategy")),
  pitstop: lazy(() => import("../learn/chapters/Pitstop")),
  rules: lazy(() => import("../learn/chapters/Rules")),
  history: lazy(() => import("../learn/chapters/History")),
};
import { DepthDial, LevelProvider, TOPICS, readProgress } from "../learn/common";

function Home() {
  const [hot, setHot] = useState<string | null>(null); // highlighted chapter card
  const [progress] = useState(readProgress);
  const done = TOPICS.filter((t) => progress[t.id]?.done).length;
  useEffect(() => { document.title = "Learn · Pitwall AI"; }, []);
  return (
    <div className="learn">
      <div className="learn-hero">
        <div>
          <p className="learn-kicker">The Pitwall Academy</p>
          <h1>Learn F1 like a race engineer</h1>
          <p className="learn-sub">
            Eleven chapters, from "what is downforce?" to the physics behind it. Play with real-looking
            tools, not just text. Pick how deep you want to go:
          </p>
          <DepthDial />
        </div>
        <div className="learn-progress" aria-label={`${done} of ${TOPICS.length} chapters done`}>
          <svg viewBox="0 0 120 120" aria-hidden>
            <circle cx="60" cy="60" r="50" className="lp-track" />
            <circle cx="60" cy="60" r="50" className="lp-fill" pathLength={1} style={{ strokeDashoffset: 1 - done / TOPICS.length }} />
          </svg>
          <b>{done}<small>/{TOPICS.length}</small></b>
          <span>chapters done</span>
        </div>
      </div>

      <section className="learn-cars" aria-labelledby="meet-cars">
        <h2 id="meet-cars">Meet the cars</h2>
        <p className="learn-sub">
          Three generations of F1 car in 3D. Switch era, take the car apart, and tap any part to see what it does
          and how it changed.
        </p>
        <CarExplorer />
        <p className="caption car3d-credits">
          3D models: 2017–21 car based on the Williams FW43B shared by Astorphobis; 2022–25 car by Blender458 (CC BY 4.0);
          2026 car by Nimaxo (CC BY 4.0). All via FetchCFD, repainted and simplified for this page.
        </p>
      </section>

      <h2>Chapters</h2>
      <div className="chapters">
        {TOPICS.map((t, i) => {
          const p = progress[t.id];
          const inner = (
            <>
              <span className="ch-n">{t.n}</span>
              <span className="ch-body">
                <b>{t.title}</b>
                <span>{t.tag}</span>
              </span>
              <span className={`ch-state${t.ready ? " ready" : ""}${p?.done ? " done" : ""}`}>
                {p?.done ? `✓ ${p.score}/${p.of}` : t.ready ? "Start →" : "In the garage"}
              </span>
            </>
          );
          const cls = `chapter${t.ready ? " ready" : ""}${hot === t.id ? " hot" : ""}`;
          const style = { ["--i" as string]: i };
          return t.ready ? (
            <Link key={t.id} to={`/learn/${t.id}`} className={cls} style={style} onMouseEnter={() => setHot(t.id)} onMouseLeave={() => setHot(null)}>{inner}</Link>
          ) : (
            <div key={t.id} className={cls} style={style} onMouseEnter={() => setHot(t.id)} onMouseLeave={() => setHot(null)}>{inner}</div>
          );
        })}
      </div>
    </div>
  );
}

function Soon({ id }: { id: string }) {
  const t = TOPICS.find((tt) => tt.id === id);
  return (
    <div className="learn">
      <Link to="/learn" className="lesson-back">← All chapters</Link>
      <div className="soon">
        <span className="ch-n">{t?.n ?? "?"}</span>
        <h1>{t?.title ?? "Chapter not found"}</h1>
        {t && <p>{t.tag}</p>}
        <p className="caption">This chapter is still being built in the garage. Start with <Link to="/learn/aero">Aerodynamics</Link>.</p>
      </div>
    </div>
  );
}

export default function Learn() {
  const { topic } = useParams();
  useEffect(() => {
    if (topic) {
      const t = TOPICS.find((tt) => tt.id === topic);
      document.title = `${t?.title ?? "Learn"} · Learn · Pitwall AI`;
    }
  }, [topic]);
  return (
    <LevelProvider>
      {!topic ? <Home /> : CHAPTERS[topic] ? (
        <Suspense fallback={<p className="loading">Opening the chapter…</p>}>
          {(() => { const C = CHAPTERS[topic]; return <C />; })()}
        </Suspense>
      ) : <Soon id={topic} />}
    </LevelProvider>
  );
}
