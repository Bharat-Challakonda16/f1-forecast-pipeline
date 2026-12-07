import { useState } from "react";
import type { Question } from "../common";
import ChapterShell, { type Step } from "../ChapterShell";
import { T } from "./kit";

const TIMELINE: { year: string; title: string; text: string }[] = [
  { year: "1950", title: "The first championship", text: "Front-engined cars with skinny tyres and no wings. Seven races: six in Europe plus the Indianapolis 500." },
  { year: "1958–61", title: "Engines move behind the driver", text: "Small, light rear-engined cars took over. Every F1 car since has its engine behind the driver." },
  { year: "1968", title: "Wings and sponsors", text: "Wings appeared, giving downforce for the first time, and cars swapped national racing colours for sponsor liveries." },
  { year: "1977–82", title: "The first ground effect", text: "Shaped undersides with sliding skirts sucked the cars down. Huge cornering speeds, but dangerous; flat floors were required from 1983." },
  { year: "1977–88", title: "The turbo era", text: "Turbo engines grew to over 1,000 hp in qualifying trim before being banned for 1989." },
  { year: "1989–2013", title: "V10s, V12s, then V8s", text: "Screaming naturally aspirated engines. 1994 brought big safety reforms. 2009 added KERS (an early hybrid) and 2011 DRS and Pirelli tyres." },
  { year: "2014", title: "The hybrid era", text: "1.6-litre V6 turbos with the MGU-K and MGU-H: the most efficient racing engines ever built." },
  { year: "2017", title: "Wider and faster", text: "Wider cars and tyres and more downforce made them the fastest yet, but harder to follow. The halo arrived in 2018." },
  { year: "2022", title: "Ground effect returns", text: "Venturi floors, simpler wings, 18-inch wheels: designed so cars could race closer." },
  { year: "2026", title: "Active aero and 50/50 power", text: "Smaller, lighter cars with moving wings, no MGU-H, a far stronger motor and 100% sustainable fuel." },
];

export default function History() {
  const [i, setI] = useState(7);
  const e = TIMELINE[i];
  const steps: Step[] = [
    {
      id: "timeline", kicker: "Lesson 1", title: "75 years in ten steps",
      text: T(
        ["Tap through the timeline. F1 cars changed from front-engined cigars to today's hybrids, usually because the rules changed."],
        ["Most big shifts came from rule changes for safety, cost or closer racing, and from engineers finding loopholes in them."],
        ["Regulation cycles typically run 4–5 years; each new set resets the order, then teams converge. That convergence is why rule-makers keep changing them."],
      ),
      fx: { view: "iso", spin: true },
      toy: <div className="timeline">
        <div className="tl-dots">
          {TIMELINE.map((t, k) => <button key={t.year} className={k === i ? "on" : ""} onClick={() => setI(k)} aria-label={t.year}><span>{t.year}</span></button>)}
        </div>
        <div className="tl-card" key={i}><b>{e.year} · {e.title}</b><p>{e.text}</p></div>
      </div>,
    },
    {
      id: "2017", kicker: "Lesson 2", title: "2017–2021: wings and bargeboards", era: "2021",
      text: T(
        ["The wide, aggressive cars of 2017–21 got most of their grip from <b>wings and clever vanes</b> (bargeboards). Very fast, but the car behind struggled in the messy air."],
        ["Complex front wings pushed the tyre wake outwards; bargeboards managed airflow along the sides. The 2021 floor was trimmed to cut downforce and protect the tyres."],
        ["High-rake setups (rear much higher than front) turned the whole floor into a big diffuser. Peak downforce of this era was the highest in F1 history."],
      ),
      apart: true, fx: { view: "iso", spin: true },
    },
    {
      id: "2022", kicker: "Lesson 3", title: "2022–2025: ground effect", era: "2022",
      text: T(
        ["In 2022 the cars changed completely. The <b>floor</b> became the main source of grip, with simpler wings and big 18-inch wheels."],
        ["Venturi tunnels under the car, bargeboards banned, wheel covers and simpler front wings. The goal was closer racing, and the early years delivered it, along with porpoising."],
        ["Teams converged quickly; by 2024–25 the field was the closest in decades, with many different winners."],
      ),
      apart: true, fx: { view: "iso", spin: true },
    },
    {
      id: "2026", kicker: "Lesson 4", title: "2026: a new kind of car", era: "2026",
      text: T(
        ["The 2026 cars are <b>smaller and lighter</b>, with wings that open on straights and a power unit that's almost half electric."],
        ["Width 1.9 m, wheelbase 3.4 m, minimum weight about 768 kg. No DRS: instead an overtake boost of extra electric energy. 100% sustainable fuel."],
        ["Downforce drops by around 30% and drag by around 55% (FIA targets). New manufacturers joined because the rules dropped the MGU-H and focused on road-relevant tech."],
      ),
      apart: false, fx: { view: "side", spin: false, wingsOpen: true, airflow: { speed: 280 } },
    },
    {
      id: "compare", kicker: "Lesson 5", title: "Spot the difference",
      text: T(
        ["Use the era buttons on the 3D view to switch between the three cars and spin them around. Look at the front wing, the sidepods, the wheels and the floor."],
        ["The home page's 'Meet the cars' lets you tap any part of each car and compare it across all three eras."],
        ["Notice how the 2022 car's front wing is joined to the nose, its wheels are bigger with covers, and the 2026 car is shorter with a flatter floor."],
      ),
      fx: { view: "iso", spin: true },
    },
  ];
  const quiz: Question[] = [
    { q: "When did ground effect first appear?", options: ["Late 1970s", "2022"], answer: 0, why: "Lotus pioneered it in 1977–78; it returned in 2022." },
    { q: "The hybrid V6 turbo era began in…", options: ["2009", "2014"], answer: 1, why: "2014 brought the 1.6-litre V6 turbo hybrids." },
    { q: "What replaces DRS in 2026?", options: ["Overtake mode (extra electric energy)", "Bigger wings"], answer: 0, why: "Active aero for everyone, plus an electric boost to overtake." },
  ];
  return <ChapterShell id="history" steps={steps} quiz={quiz} defaultEra="2021" tutor={["Why was the first ground effect era banned?", "What was the fastest F1 car ever?", "Why do the rules keep changing?"]} />;
}
