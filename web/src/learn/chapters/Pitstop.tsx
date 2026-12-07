import { useEffect, useRef, useState } from "react";
import type { Question } from "../common";
import ChapterShell, { type Step } from "../ChapterShell";
import type { SceneFx } from "../car3d/stage";
import { Readout, T } from "./kit";

// a stop, phase by phase (seconds)
const PHASES: { id: string; label: string; secs: number }[] = [
  { id: "in", label: "Car stops on its marks", secs: 0.6 },
  { id: "up", label: "Jacks lift the car", secs: 0.35 },
  { id: "off", label: "Wheel guns: nuts off, old wheels off", secs: 0.7 },
  { id: "on", label: "New wheels on, nuts tight", secs: 0.7 },
  { id: "down", label: "Jacks drop", secs: 0.3 },
  { id: "go", label: "Green light: GO!", secs: 1.2 },
];

function ReleaseGame() {
  const [state, setState] = useState<"idle" | "wait" | "go" | "done" | "early">("idle");
  const [ms, setMs] = useState(0);
  const t0 = useRef(0);
  const timer = useRef(0);
  const start = () => {
    setState("wait");
    timer.current = window.setTimeout(() => { t0.current = performance.now(); setState("go"); }, 1200 + Math.random() * 2200);
  };
  const press = () => {
    if (state === "wait") { window.clearTimeout(timer.current); setState("early"); return; }
    if (state === "go") { setMs(Math.round(performance.now() - t0.current)); setState("done"); return; }
    start();
  };
  useEffect(() => () => window.clearTimeout(timer.current), []);
  return (
    <div className="release">
      <button className={`release-btn ${state}`} onClick={press}>
        {state === "idle" && "Start: release the car on green"}
        {state === "wait" && "Wait for the last wheel…"}
        {state === "go" && "GO! Tap now"}
        {state === "done" && `${ms} ms · tap to try again`}
        {state === "early" && "Unsafe release! Tap to retry"}
      </button>
      {state === "done" && <Readout label="Your reaction" value={`${ms} ms`} note={ms < 250 ? "Pit-crew sharp" : ms < 400 ? "Good" : "The car behind would have got you"} tone={ms < 300 ? "good" : undefined} />}
      {state === "early" && <Readout label="Penalty" value="Unsafe release" note="Releasing before the wheel is fixed means a penalty, or a wheel coming off" tone="bad" />}
    </div>
  );
}

export default function Pitstop() {
  const [t, setT] = useState(0);
  useEffect(() => {
    const id = window.setInterval(() => setT((x) => (x + 0.05) % PHASES.reduce((a, p) => a + p.secs, 0)), 50);
    return () => window.clearInterval(id);
  }, []);
  let acc = 0, phase = PHASES[0];
  for (const p of PHASES) { if (t < acc + p.secs) { phase = p; break; } acc += p.secs; }
  const lifted = ["up", "off", "on"].includes(phase.id);
  const wheelsOut = phase.id === "off" ? Math.min(1, (t - acc) / 0.4) : phase.id === "on" ? Math.max(0, 1 - (t - acc) / 0.4) : 0;
  const stopFx: SceneFx = { view: "top", spin: false, lift: lifted ? 0.07 : 0, pull: ["wheels"], pullBy: wheelsOut * 0.9 };

  const steps: Step[] = [
    {
      id: "stop", kicker: "Lesson 1", title: "Two seconds",
      text: T(
        ["The fastest teams change all four tyres in about <b>two seconds</b>. Watch the stop play on the car: jacks up, wheels off, wheels on, jacks down, go."],
        ["The record is under two seconds. Each step is rehearsed hundreds of times a season; a sticky wheel nut can turn a 2-second stop into 10."],
        ["Stops are timed from the car stopping to the release. Teams analyse every stop frame by frame and train the crew like athletes."],
      ),
      fx: stopFx,
      overlay: <div className="pu-hud"><b>{phase.label}</b><span className="pu-bar"><i style={{ width: `${(t / PHASES.reduce((a, p) => a + p.secs, 0)) * 100}%` }} /></span></div>,
    },
    {
      id: "crew", kicker: "Lesson 2", title: "Twenty people, one job each",
      text: T(
        ["About <b>20 people</b> work on the car: three per wheel (gun, wheel off, wheel on), a front and rear jack, people steadying the car, and someone watching it's safe to release."],
        ["Each wheel has a gunner, a 'wheel off' and a 'wheel on' person. The front jack operator stands in front of the car, the rear jack behind. Extra crew can adjust the front wing flap."],
        ["Releases are now automated with lights tied to the wheel guns, with a human override. The crew wear fire-proof suits and helmets; their positions are marked on the floor of the box."],
      ),
      fx: { view: "top", spin: false, lift: 0.07, labels: [
        { part: "wheels", text: "Gun · Off · On (front right)", side: 1 },
        { part: "wheels", text: "Gun · Off · On (front left)", side: -1 },
        { part: "nose", text: "Front jack" },
        { part: "rearwing", text: "Rear jack" },
      ] },
    },
    {
      id: "release", kicker: "Lesson 3", title: "Your turn: the release",
      text: T(
        ["The car is released when the last wheel is tight and the lane is clear. Tap the button the moment it turns green. Too early is an <b>unsafe release</b>."],
        ["Releasing a car into the path of another, or with a loose wheel, brings penalties. Teams use sensors on the guns to confirm each nut is tight."],
        ["Reaction time matters: modern systems cut human delay, but the final check is still a person. Average human reaction to a visual cue is roughly 200–250 ms."],
      ),
      fx: { view: "top", spin: false, lift: 0.07 },
      toy: <ReleaseGame />,
    },
    {
      id: "rules", kicker: "Lesson 4", title: "Pit lane rules",
      text: T(
        ["The pit lane has a <b>speed limit</b> (usually 80 km/h). Drivers press a button that holds the car exactly at the limit."],
        ["Speeding in the pit lane brings a time penalty. In dry races drivers must use two different tyre compounds, so everyone stops at least once."],
        ["Penalties can be served at a pit stop: the crew must wait the penalty time before touching the car, which is why a 5-second penalty costs about 5 seconds plus a little."],
      ),
      fx: { view: "iso", spin: true },
    },
  ];
  const quiz: Question[] = [
    { q: "A top pit stop takes about…", options: ["2 seconds", "10 seconds", "30 seconds"], answer: 0, why: "Around two seconds for four tyres." },
    { q: "How many people work on one wheel?", options: ["1", "3"], answer: 1, why: "A gunner, one takes the old wheel off, one puts the new one on." },
    { q: "Releasing the car before it's safe is…", options: ["An unsafe release", "A drive-through"], answer: 0, why: "It brings a penalty, or worse, a loose wheel." },
  ];
  return <ChapterShell id="pitstop" steps={steps} quiz={quiz} tutor={["How do pit crews train?", "What is the pit stop record?", "Why do some stops go wrong?"]} />;
}
