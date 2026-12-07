import { useState } from "react";
import type { Question } from "../common";
import ChapterShell, { Slider, type Step } from "../ChapterShell";
import { Readout, T } from "./kit";

const POINTS = [25, 18, 15, 12, 10, 8, 6, 4, 2, 1];
const SPRINT = [8, 7, 6, 5, 4, 3, 2, 1];

export default function Rules() {
  const [spend, setSpend] = useState(140);
  const [pos, setPos] = useState(5);
  const [finish, setFinish] = useState(1);
  const [quali, setQuali] = useState(104);
  const cap = 135;
  const atr = 70 + (pos - 1) * 5;

  const steps: Step[] = [
    {
      id: "cap", kicker: "Lesson 1", title: "The cost cap",
      text: T(
        ["Since 2021 teams can only spend a <b>fixed amount</b> per year on the car. It stops the richest teams simply buying success. Slide the spending."],
        ["The cap started at $145m in 2021, dropped to $135m by 2023 (adjusted for inflation and extra races), and for 2026 rises to $215m because more costs now count inside it. Driver salaries and top staff pay are outside."],
        ["Overspends are punished: a 'minor' breach (under 5%) can mean fines and sporting penalties such as less wind tunnel time. Teams spread development carefully across the year as a result."],
      ),
      fx: { view: "iso", spin: true },
      toy: <>
        <Slider label="A team's spending (2023–25 rules)" value={spend} min={100} max={160} step={1} onChange={setSpend} show={`$${spend}m`} />
        <div className="cap-bar"><i style={{ width: `${Math.min(100, (spend / 160) * 100)}%` }} className={spend > cap ? "over" : ""} /><em style={{ left: `${(cap / 160) * 100}%` }}>cap ${cap}m</em></div>
        <Readout label="Status" value={spend > cap * 1.05 ? "Major breach" : spend > cap ? "Minor breach" : "Within the cap"} note={spend > cap ? "fines and sporting penalties" : "all good"} tone={spend > cap ? "bad" : "good"} />
      </>,
    },
    {
      id: "atr", kicker: "Lesson 2", title: "Wind tunnel handicap",
      text: T(
        ["The better a team did last year, the <b>less wind tunnel and computer simulation time</b> it gets. The champions get the least, the last-placed team the most."],
        ["The Aerodynamic Testing Restriction gives the champion 70% of a baseline allowance, rising 5% per place down to 115% for tenth. It resets mid-season based on the current standings."],
        ["The allowance counts wind tunnel runs, 'wind-on' hours and CFD compute. It's a big reason the field closes up over a set of rules: front-runners have fewer tools to keep their advantage."],
      ),
      fx: { view: "side", spin: false, airflow: { speed: 250 } },
      toy: <>
        <Slider label="Championship position" value={pos} min={1} max={10} step={1} onChange={setPos} show={`P${pos}`} />
        <Readout label="Wind tunnel time" value={`${atr}%`} note="of the baseline allowance" tone={atr > 90 ? "good" : undefined} />
      </>,
    },
    {
      id: "points", kicker: "Lesson 3", title: "Points",
      text: T(
        ["The top ten score: <b>25, 18, 15, 12, 10, 8, 6, 4, 2, 1</b>. On sprint weekends the top eight also score in a short Saturday race (8 down to 1)."],
        ["Drivers' and constructors' titles both use these points; a team adds up both its drivers. A bonus point for fastest lap existed from 2019 to 2024."],
        ["Ties are broken by the most wins, then most second places and so on. Half points are given if a race is stopped early, on a sliding scale."],
      ),
      fx: { view: "iso", spin: true },
      toy: <>
        <Slider label="Finishing position" value={finish} min={1} max={20} step={1} onChange={setFinish} show={`P${finish}`} />
        <Readout label="Points" value={`${POINTS[finish - 1] ?? 0} (race) · ${SPRINT[finish - 1] ?? 0} (sprint)`} note={finish > 10 ? "no points outside the top ten" : "nice!"} tone={finish <= 10 ? "good" : undefined} />
      </>,
    },
    {
      id: "engines", kicker: "Lesson 4", title: "Engine allowances",
      text: T(
        ["Each driver can only use a few of each power unit part per season. Take one more and you start further down the grid."],
        ["The allowance is a handful of each element (engine, turbo, motor-generators, battery, electronics) per season. A first extra element costs 10 grid places, smaller ones 5; several new parts at once means starting from the back."],
        ["Teams sometimes take a deliberate 'strategic' penalty at a track where overtaking is easy, fitting fresh parts to bank mileage for later races."],
      ),
      fx: { view: "rear", spin: false, showPU: true },
    },
    {
      id: "quali", kicker: "Lesson 5", title: "The 107% rule",
      text: T(
        ["In qualifying, a driver must be within <b>107%</b> of the fastest time in the first session (Q1) to be allowed to race. It keeps very slow cars off the grid."],
        ["Qualifying has three parts: Q1 drops the slowest five, Q2 the next five, Q3 decides pole among the top ten. The stewards can still let a driver race if they set good times in practice."],
        ["The 107% rule mostly matters in wet sessions or after crashes; it was brought back in 2011."],
      ),
      fx: { view: "iso", spin: true },
      toy: <>
        <Slider label="Your Q1 time vs the fastest" value={quali} min={100} max={112} step={0.5} onChange={setQuali} show={`${quali}%`} />
        <Readout label="Allowed to race?" value={quali <= 107 ? "Yes" : "Only with stewards' permission"} tone={quali <= 107 ? "good" : "bad"} />
      </>,
    },
  ];
  const quiz: Question[] = [
    { q: "Who gets the most wind tunnel time?", options: ["The champions", "The last-placed team"], answer: 1, why: "The allowance rises as you go down the order." },
    { q: "A win scores…", options: ["10 points", "25 points"], answer: 1, why: "25 for a win, 18 for second, 15 for third." },
    { q: "What does the cost cap limit?", options: ["How much teams spend on the car", "Ticket prices"], answer: 0, why: "Spending on the car and team, with driver pay outside it." },
  ];
  return <ChapterShell id="rules" steps={steps} quiz={quiz} tutor={["What happens if a team breaks the cost cap?", "How does qualifying work?", "Why do grid penalties exist?"]} />;
}
