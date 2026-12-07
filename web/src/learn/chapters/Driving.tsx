import { useEffect, useState } from "react";
import type { Question } from "../common";
import ChapterShell, { Choice, Slider, type Step } from "../ChapterShell";
import { Readout, T } from "./kit";

type Line = "early" | "geo" | "late";
const LINES: Record<Line, { name: string; d: string; exit: number; note: string }> = {
  early: { name: "Early apex", d: "M40,40 C150,40 175,95 175,150 C175,215 205,250 280,262", exit: 0.92, note: "Turns in early, runs wide on exit and has to lift" },
  geo: { name: "Middle apex", d: "M40,40 C135,40 190,80 195,150 C200,215 225,250 280,258", exit: 1, note: "The widest arc: fastest through the corner itself" },
  late: { name: "Late apex", d: "M40,40 C120,40 205,70 210,150 C214,205 235,245 280,252", exit: 1.05, note: "Slower in, but straight and early on the throttle: fastest down the next straight" },
};

/** A corner drawn from above with the three classic lines. */
function Corner({ line }: { line: Line }) {
  return (
    <svg viewBox="0 0 300 300" className="corner-svg" role="img" aria-label="A corner seen from above with racing lines">
      <path d="M20,20 H170 Q240,20 240,90 V280" fill="none" stroke="rgba(127,211,255,0.25)" strokeWidth="2" />
      <path d="M20,70 H150 Q180,70 180,100 V280" fill="none" stroke="rgba(127,211,255,0.25)" strokeWidth="2" />
      {(Object.keys(LINES) as Line[]).map((k) => (
        <path key={k} d={LINES[k].d} fill="none" stroke={k === line ? "#ffd25a" : "rgba(207,234,255,0.25)"} strokeWidth={k === line ? 4 : 2} strokeDasharray={k === line ? "none" : "6 5"} className={k === line ? "line-on" : ""} />
      ))}
      <circle r="7" fill="#e10600" stroke="#fff" strokeWidth="2">
        <animateMotion dur="2.6s" repeatCount="indefinite" path={LINES[line].d} />
      </circle>
      <text x="22" y="15" fill="#8fb3cf" fontSize="11">Seen from above</text>
    </svg>
  );
}

/** A g-meter: the dot moves as the car brakes, turns and accelerates. */
function GMeter({ g }: { g: [number, number] }) {
  return (
    <svg viewBox="-60 -60 120 120" className="g-meter" role="img" aria-label={`G-force ${Math.hypot(g[0], g[1]).toFixed(1)} g`}>
      {[1, 2, 3, 4, 5, 6].map((r) => <circle key={r} r={r * 8.5} fill="none" stroke="rgba(127,211,255,0.18)" />)}
      <line x1="-55" y1="0" x2="55" y2="0" stroke="rgba(127,211,255,0.2)" />
      <line x1="0" y1="-55" x2="0" y2="55" stroke="rgba(127,211,255,0.2)" />
      <circle cx={g[0] * 8.5} cy={-g[1] * 8.5} r="5" fill="#ffd25a" />
      <text x="0" y="-48" textAnchor="middle" fill="#8fb3cf" fontSize="7">BRAKING</text>
      <text x="0" y="54" textAnchor="middle" fill="#8fb3cf" fontSize="7">ACCELERATING</text>
      <text x="0" y="4" textAnchor="middle" fill="#fff" fontSize="9" fontWeight="700" dy="16">{Math.hypot(g[0], g[1]).toFixed(1)} g</text>
    </svg>
  );
}

// a lap as g-force over time: braking (+y), corner (x), acceleration (-y)
const GLAP: [number, number][] = [[0, -1.2], [0, 5.2], [1.5, 3.5], [4.5, 0.5], [4, -0.5], [2, -1], [0, -1.3], [0, 4.5], [-2, 3], [-5.2, 0.3], [-3, -0.8], [0, -1.2]];

export default function Driving() {
  const [line, setLine] = useState<Line>("late");
  const [brake, setBrake] = useState(100);
  const [balance, setBalance] = useState<"under" | "neutral" | "over">("neutral");
  const [gi, setGi] = useState(0);
  useEffect(() => {
    const id = window.setInterval(() => setGi((i) => (i + 1) % (GLAP.length * 10)), 80);
    return () => window.clearInterval(id);
  }, []);
  const a = GLAP[Math.floor(gi / 10)], b = GLAP[(Math.floor(gi / 10) + 1) % GLAP.length], f = (gi % 10) / 10;
  const g: [number, number] = [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f];
  const brakeNote = brake < 85 ? "Too late: you miss the apex and run wide" : brake > 115 ? "Too early: you coast and lose time" : "Right on the limit";

  const steps: Step[] = [
    {
      id: "line", kicker: "Lesson 1", title: "The racing line",
      text: T(
        ["The fastest way round a corner isn't the shortest. Drivers go <b>wide, cut to the inside (the apex), then out wide again</b> to keep the turn as gentle as possible."],
        ["A late apex sacrifices a little speed into the corner to get on the throttle earlier and straighter, which pays off down the following straight. Before a long straight, exit speed is king."],
        ["The ideal line maximises time-averaged speed over the corner and the straight after. In a series of corners, drivers compromise one to set up the next. Track evolution (rubber laid down) moves the grippiest line during a weekend."],
      ),
      fx: { view: "top", spin: false, wheelSpin: 6 },
      overlay: <Corner line={line} />,
      toy: <>
        <Choice label="Line" value={line} onChange={setLine} options={(Object.keys(LINES) as Line[]).map((k) => ({ id: k, name: LINES[k].name }))} />
        <Readout label="Exit speed" value={`${Math.round(LINES[line].exit * 100)}%`} note={LINES[line].note} tone={line === "late" ? "good" : undefined} />
      </>,
    },
    {
      id: "brake", kicker: "Lesson 2", title: "Brake late, release smoothly",
      text: T(
        ["Drivers brake <b>as late as they dare</b>, very hard at first, then ease off while turning in. Braking too late sends them wide; too early wastes time."],
        ["'Trail braking' means easing off the brake as the steering goes in. It keeps weight on the front tyres so the car turns, and lets the driver carry speed to the apex."],
        ["Because downforce falls with speed, the available braking force falls through the stop. The perfect pressure trace is a fast spike then a smooth decay that tracks grip, all within about two seconds."],
      ),
      fx: { view: "side", spin: false, glow: ["brakes"], heat: { brakes: 0.7 }, lift: -0.02 },
      toy: <>
        <Slider label="Braking point (metres before the corner)" value={brake} min={60} max={140} step={5} onChange={setBrake} show={`${brake} m`} />
        <Readout label="Result" value={brake < 85 ? "Run wide" : brake > 115 ? "Lost time" : "Perfect"} note={brakeNote} tone={brake >= 85 && brake <= 115 ? "good" : "bad"} />
      </>,
    },
    {
      id: "g", kicker: "Lesson 3", title: "Five times your weight",
      text: T(
        ["In fast corners and heavy braking, the driver feels <b>five to six times</b> their own weight. Their head and helmet weigh over 30 kg sideways. Watch the g-meter as a lap plays."],
        ["Drivers train their necks specially. Peak loads come in high-speed corners, where downforce lets the tyres take enormous sideways force."],
        ["The g-meter traces the 'friction circle': combined braking and cornering can't exceed the tyres' grip. Great drivers ride the edge of the circle, blending braking into turning without wasting grip."],
      ),
      fx: { view: "iso", spin: true, wheelSpin: 8 },
      overlay: <GMeter g={g} />,
    },
    {
      id: "balance", kicker: "Lesson 4", title: "Understeer and oversteer",
      text: T(
        ["<b>Understeer</b>: the front slides and the car goes straight on. <b>Oversteer</b>: the rear slides and the car tries to spin. Pick one to see which end is struggling."],
        ["Drivers tune the balance with front wing angle, brake bias and differential settings. Most like a car that turns sharply but is still stable at the rear."],
        ["Balance changes through a corner: entry, mid and exit can each understeer or oversteer. Teams target different phases with different tools: brake bias and engine braking on entry, diff on exit."],
      ),
      fx: { view: "top", spin: false, glow: balance === "under" ? ["frontwing", "wheels"] : balance === "over" ? ["rearwing"] : [] },
      toy: <Choice label="Balance" value={balance} onChange={setBalance} options={[{ id: "under", name: "Understeer", note: "front slides" }, { id: "neutral", name: "Neutral" }, { id: "over", name: "Oversteer", note: "rear slides" }]} />,
    },
    {
      id: "save", kicker: "Lesson 5", title: "Lift and coast",
      text: T(
        ["Sometimes the team asks the driver to <b>lift off the throttle early</b> before braking. It saves fuel, cools brakes and tyres and keeps the battery topped up, for a small loss of time."],
        ["Tyre and fuel saving decide many races. Drivers manage pace to a 'target lap time', pushing only when needed."],
        ["Lift-and-coast lengths are given in metres per corner. With 2026 energy rules, managing harvest and deploy through the lap becomes an even bigger part of driving."],
      ),
      fx: { view: "side", spin: false, showPU: true, energy: { charge: 0.7, mode: "harvest" } },
    },
  ];
  const quiz: Question[] = [
    { q: "Why use a late apex before a long straight?", options: ["Earlier on the throttle", "Shorter distance"], answer: 0, why: "A straighter exit lets you accelerate sooner." },
    { q: "Understeer means…", options: ["The front slides", "The rear slides"], answer: 0, why: "The car won't turn and pushes straight on." },
    { q: "Peak g-force for an F1 driver is about…", options: ["1–2 g", "5–6 g"], answer: 1, why: "Five to six times body weight in braking and fast corners." },
  ];
  return <ChapterShell id="driving" steps={steps} quiz={quiz} tutor={["What is trail braking?", "How do drivers train their necks?", "What is a target lap time?"]} />;
}
