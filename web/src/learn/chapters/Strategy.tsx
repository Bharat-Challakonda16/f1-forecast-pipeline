import { useState } from "react";
import type { Question } from "../common";
import ChapterShell, { Choice, Slider, type Step } from "../ChapterShell";
import { MiniChart, Readout, T } from "./kit";

const LAPS = 57;
const PIT = 22; // seconds lost driving through the pit lane and stopping

/** Race time for a plan: each stint adds pace offset + wear that grows lap by lap. */
function raceTime(stints: { c: "S" | "M" | "H"; laps: number }[], wear: number) {
  const P = { S: { pace: 0, w: 1.6 }, M: { pace: 0.6, w: 1 }, H: { pace: 1.1, w: 0.6 } };
  let t = 0;
  for (const s of stints) for (let i = 0; i < s.laps; i++) t += P[s.c].pace + i * wear * P[s.c].w;
  return t + (stints.length - 1) * PIT;
}

export default function Strategy() {
  const [gap, setGap] = useState(1.8);
  const [fresh, setFresh] = useState(1.5);
  const [early, setEarly] = useState(1);
  const [sc, setSc] = useState<"green" | "sc" | "vsc">("green");
  const [wear, setWear] = useState(0.06);

  const gain = fresh * early;
  const undercut = gain > gap;
  const loss = sc === "sc" ? Math.round(PIT * 0.5) : sc === "vsc" ? Math.round(PIT * 0.65) : PIT;
  const one = raceTime([{ c: "M", laps: 28 }, { c: "H", laps: 29 }], wear);
  const two = raceTime([{ c: "S", laps: 18 }, { c: "M", laps: 21 }, { c: "S", laps: 18 }], wear);
  const better = one <= two ? "One stop" : "Two stops";
  const curve = (stints: { c: "S" | "M" | "H"; laps: number }[]) => {
    const P = { S: { pace: 0, w: 1.6 }, M: { pace: 0.6, w: 1 }, H: { pace: 1.1, w: 0.6 } };
    const pts: [number, number][] = [];
    let n = 0;
    for (const s of stints) for (let i = 0; i < s.laps; i++, n++) pts.push([n / LAPS, Math.max(0, 1 - (P[s.c].pace + i * wear * P[s.c].w) / 4)]);
    return pts;
  };

  const steps: Step[] = [
    {
      id: "cost", kicker: "Lesson 1", title: "What a pit stop costs",
      text: T(
        ["Changing tyres takes about <b>2 seconds</b>, but driving slowly down the pit lane costs much more: about <b>20–25 seconds</b> in total compared with staying out."],
        ["Pit loss depends on the length of the pit lane and its speed limit (usually 80 km/h). Strategists compare that loss with how much faster fresh tyres will be."],
        ["The trade-off: total race time = laps × pace + degradation + stops × pit loss. A stop is worth it when the tyre gain over the remaining laps beats the pit loss, plus the cost of losing track position."],
      ),
      fx: { view: "iso", spin: true, glow: ["wheels"] },
    },
    {
      id: "undercut", kicker: "Lesson 2", title: "The undercut",
      text: T(
        ["Stuck behind someone? <b>Pit first.</b> On fresh tyres you lap faster while they're still on worn ones. When they pit a lap later, you may come out ahead. That's the undercut."],
        ["It works when the fresh-tyre advantage over the laps before your rival stops is bigger than the gap. The opposite, the overcut, works when new tyres are slow to warm up or the leader has clear air."],
        ["Undercut power depends on the out-lap (tyre warm-up), traffic on exit and how much the old tyres have degraded. Teams watch rivals' pit crews for signs they're about to stop, and react within a lap."],
      ),
      fx: { view: "side", spin: false, follow: 2.5, wheelSpin: 6 },
      toy: <>
        <Slider label="Gap to the car ahead" value={gap} min={0.2} max={5} step={0.1} onChange={setGap} show={`${gap.toFixed(1)} s`} />
        <Slider label="Fresh tyre advantage" value={fresh} min={0.3} max={3} step={0.1} onChange={setFresh} show={`${fresh.toFixed(1)} s/lap`} />
        <Slider label="Laps before your rival pits" value={early} min={1} max={4} step={1} onChange={setEarly} show={`${early}`} />
        <Readout label="Undercut" value={undercut ? "Works ✓" : "Fails"} note={`You gain ${gain.toFixed(1)} s against a ${gap.toFixed(1)} s gap`} tone={undercut ? "good" : "bad"} />
      </>,
    },
    {
      id: "sc", kicker: "Lesson 3", title: "Safety cars: the cheap stop",
      text: T(
        ["When there's a crash, a <b>safety car</b> slows everyone down. Pitting then costs far less because the others are going slowly too: a 'cheap' or 'free' stop."],
        ["Under a full safety car the pit loss roughly halves; under a Virtual Safety Car (everyone holds a slower delta time) it drops by about a third. Teams who were planning to stop soon dive in."],
        ["Strategists keep 'safety car windows': lap ranges where a neutralisation would trigger a stop. Probability of a safety car at each track feeds into the plan before the race."],
      ),
      fx: { view: "iso", spin: true, glow: sc !== "green" ? ["wheels"] : [] },
      toy: <>
        <Choice label="Race status" value={sc} onChange={setSc} options={[{ id: "green", name: "Green flag" }, { id: "vsc", name: "Virtual SC" }, { id: "sc", name: "Safety car" }]} />
        <Readout label="Pit stop costs" value={`~${loss} s`} note={sc === "green" ? "normal racing" : "rivals are slowed too: box now!"} tone={sc === "green" ? undefined : "good"} />
      </>,
    },
    {
      id: "stops", kicker: "Lesson 4", title: "One stop or two?",
      text: T(
        ["More stops = more time in the pits, but faster tyres. If tyres wear quickly, two stops win; if they last, one stop wins. Slide the tyre wear."],
        ["Here: one stop (medium then hard) against two stops (soft, medium, soft) over 57 laps, each stop costing 22 seconds."],
        ["Real models add fuel burn, traffic, the tyre cliff and the chance of a safety car, then run thousands of races (like our forecast) to choose the plan with the best spread of outcomes, not just the best average."],
      ),
      fx: { view: "iso", spin: true },
      toy: <>
        <Slider label="Tyre wear at this track" value={wear} min={0.02} max={0.12} step={0.005} onChange={setWear} show={wear > 0.08 ? "high" : wear < 0.04 ? "low" : "medium"} />
        <MiniChart xLabel="race laps" yLabel="pace" lines={[{ pts: curve([{ c: "M", laps: 28 }, { c: "H", laps: 29 }]), color: "#ffd25a", label: "1 stop" }, { pts: curve([{ c: "S", laps: 18 }, { c: "M", laps: 21 }, { c: "S", laps: 18 }]), color: "#e10600", label: "2 stops" }]} />
        <Readout label="Faster plan" value={better} note={`by ${Math.abs(one - two).toFixed(1)} s`} tone="good" />
      </>,
    },
    {
      id: "position", kicker: "Lesson 5", title: "Track position",
      text: T(
        ["Being <b>ahead</b> is worth a lot, because overtaking is hard. Sometimes a slower plan that keeps you in front beats a faster plan that drops you into traffic."],
        ["At Monaco, track position is almost everything; at tracks with long straights and DRS (or 2026's overtake mode), a faster plan can pay off."],
        ["Strategy models include an 'overtaking cost': how much faster you need to be to pass. Dirty air (see the Aerodynamics chapter) is what makes that cost high."],
      ),
      fx: { view: "follow", follow: 2, airflow: { speed: 240, dirty: "2022" }, spin: false, wheelSpin: 6 },
    },
  ];
  const quiz: Question[] = [
    { q: "The undercut means…", options: ["Pitting before your rival", "Pitting after your rival"], answer: 0, why: "Fresh tyres first, then gain time while they're on old ones." },
    { q: "A safety car makes a pit stop…", options: ["Cheaper", "More expensive"], answer: 0, why: "Everyone is slowed, so you lose less time." },
    { q: "High tyre wear usually favours…", options: ["One stop", "More stops"], answer: 1, why: "Worn tyres cost more time than an extra stop." },
  ];
  return <ChapterShell id="strategy" steps={steps} quiz={quiz} tutor={["What is the overcut?", "How do teams decide when to pit?", "Why is Monaco a one-stop race?"]} />;
}
