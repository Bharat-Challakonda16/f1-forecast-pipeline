import { useEffect, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import Aero from "../learn/Aero";
import { DepthDial, LevelProvider, TOPICS, readProgress } from "../learn/common";

// where each chapter lives on the blueprint car (top view, nose to the right)
const SPOTS: Record<string, [number, number]> = {
  aero: [806, 96],
  tyres: [690, 66],
  brakes: [690, 294],
  setup: [612, 112],
  cockpit: [548, 180],
  driving: [488, 180],
  power: [330, 180],
  pitstop: [156, 60],
};

function Blueprint({ hot, setHot }: { hot: string | null; setHot: (id: string | null) => void }) {
  const nav = useNavigate();
  const ready = new Set(TOPICS.filter((t) => t.ready).map((t) => t.id));
  return (
    <svg className="blueprint" viewBox="0 0 900 380" role="group" aria-label="A blueprint of an F1 car: tap a part to open its chapter">
      <defs>
        <pattern id="bp-grid" width="20" height="20" patternUnits="userSpaceOnUse">
          <path d="M20 0H0V20" fill="none" stroke="rgba(90,170,255,0.07)" />
        </pattern>
      </defs>
      <rect width="900" height="380" fill="url(#bp-grid)" />
      <g className="bp-draw">
        {/* floor outline */}
        <path pathLength={1} className="bp-faint" d="M150,82 L600,98 L600,262 L150,278 Z" />
        {/* rear wing */}
        <rect pathLength={1} x="40" y="72" width="48" height="216" rx="4" />
        <path pathLength={1} d="M52,72 V288 M76,72 V288" className="bp-faint" />
        {/* rear tyres */}
        <rect pathLength={1} x="112" y="28" width="92" height="64" rx="12" />
        <rect pathLength={1} x="112" y="268" width="92" height="64" rx="12" />
        {/* body: coke-bottle sidepods */}
        <path pathLength={1} d="M600,150 C560,140 520,132 470,128 L430,100 C400,90 330,88 300,95 C240,110 200,140 150,155 L118,160 L118,200 L150,205 C200,220 240,250 300,265 C330,272 400,270 430,260 L470,232 C520,228 560,220 600,210 Z" />
        <path pathLength={1} className="bp-faint" d="M440,180 L130,180" />
        {/* cockpit, halo, driver */}
        <ellipse pathLength={1} cx="505" cy="180" rx="40" ry="21" />
        <path pathLength={1} d="M548,180 C540,160 520,156 500,158 M548,180 C540,200 520,204 500,202" className="bp-halo" />
        <circle pathLength={1} cx="490" cy="180" r="12" className="bp-helmet" />
        {/* nose and front wing */}
        <path pathLength={1} d="M600,150 L790,168 Q806,180 790,192 L600,210 Z" />
        <path pathLength={1} d="M772,40 L812,48 Q824,180 812,312 L772,320 Q790,180 772,40 Z" />
        <path pathLength={1} className="bp-faint" d="M790,46 Q806,180 790,314" />
        {/* front tyres and suspension */}
        <rect pathLength={1} x="650" y="38" width="80" height="56" rx="11" />
        <rect pathLength={1} x="650" y="266" width="80" height="56" rx="11" />
        <path pathLength={1} className="bp-faint" d="M690,94 L600,152 M690,94 L640,160 M690,266 L600,208 M690,266 L640,200 M158,92 L230,138 M158,268 L230,222" />
        {/* mirrors */}
        <path pathLength={1} d="M540,134 L560,118 L572,122 M540,226 L560,242 L572,238" className="bp-faint" />
      </g>
      {/* dimension lines */}
      <g className="bp-dim">
        <path d="M40,354 H820 M40,346 V362 M820,346 V362" />
        <text x="430" y="372" textAnchor="middle">≈ 5.6 m long</text>
        <path d="M858,40 V320 M850,40 H866 M850,320 H866" />
        <text x="872" y="184" transform="rotate(90 872 184)" textAnchor="middle">2.0 m wide (2022–25)</text>
      </g>
      {/* hotspots */}
      {Object.entries(SPOTS).map(([id, [x, y]]) => {
        const t = TOPICS.find((tt) => tt.id === id)!;
        const on = hot === id;
        return (
          <g key={id} className={`bp-spot${ready.has(id) ? " ready" : ""}${on ? " on" : ""}`} transform={`translate(${x} ${y})`}
            tabIndex={0} role="link" aria-label={`${t.n} ${t.title}${ready.has(id) ? "" : " (coming soon)"}`}
            onMouseEnter={() => setHot(id)} onMouseLeave={() => setHot(null)} onFocus={() => setHot(id)} onBlur={() => setHot(null)}
            onClick={() => nav(`/learn/${id}`)} onKeyDown={(e) => e.key === "Enter" && nav(`/learn/${id}`)}>
            <circle r="16" className="bp-spot-ring" />
            <circle r="9" className="bp-spot-dot" />
            <text y="4" textAnchor="middle">{Number(t.n)}</text>
            {on && (
              <g className="bp-tag" transform={`translate(${x > 700 ? -18 : 18} -26)`}>
                <text textAnchor={x > 700 ? "end" : "start"}>{t.title}</text>
              </g>
            )}
          </g>
        );
      })}
    </svg>
  );
}

function Home() {
  const [hot, setHot] = useState<string | null>(null);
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

      <div className="bp-frame">
        <Blueprint hot={hot} setHot={setHot} />
        <p className="bp-hint">Tap a numbered part of the car to open its chapter</p>
      </div>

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
      {!topic ? <Home /> : topic === "aero" ? <Aero /> : <Soon id={topic} />}
    </LevelProvider>
  );
}
