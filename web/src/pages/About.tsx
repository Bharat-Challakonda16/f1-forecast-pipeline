import { DISCLAIMER } from "../components";
import { InfoTip } from "../ui";

const STEPS = [
  {
    icon: "🗄",
    title: "Data",
    line: "Every race since 1950, every lap since 2001, timing and tyres since 2018, and hourly weather.",
    more: "Stored in a Databricks lakehouse: results and qualifying (Jolpica-F1), detailed timing (FastF1 2018–2022, OpenF1 2023+) and 25 years of hourly weather at every circuit (Open-Meteo).",
  },
  {
    icon: "🏎",
    title: "Cars & drivers model",
    line: "A Bayesian model splits pace into the car, the driver, and the driver at each kind of track.",
    more: "Car pace is tracked through the season, so upgrades show up. Young drivers are allowed to improve faster than veterans. Before a season each car starts from last year with the gaps partly closed; after big rule changes, pre-season testing is added too.",
  },
  {
    icon: "🎲",
    title: "10,000 race simulations",
    line: "Each race is simulated lap by lap 10,000 times.",
    more: "Tyre wear and strategies, pit stops, starts, overtaking calibrated for each circuit, safety cars, crashes and failures. The chances you see are how often each thing happened in those simulated races.",
  },
  {
    icon: "🌦",
    title: "Weather & weekend updates",
    line: "Rain chances from history and the forecast; practice and qualifying update the picture.",
    more: "Each session's chance of rain starts from how often it has rained there at that time of year and moves with the weather forecast in the last week. After practice the forecast moves with each car's and driver's pace; after qualifying the real grid is used, plus any grid penalties.",
  },
  {
    icon: "✅",
    title: "Checked against results",
    line: "Every past race predicted again with only what was known before it, plus a live record.",
    more: "The backtest compares the model with simple rules anyone could use, and the live record scores every forecast this site published. See the other two parts of this tab.",
  },
];

export default function About() {
  return (
    <>
      <h1>How Pitwall AI works</h1>
      <p className="sub"><strong>{DISCLAIMER}</strong></p>

      <div className="steps">
        {STEPS.map((s, i) => (
          <div key={s.title} className="step">
            <div className="step-icon" aria-hidden>{s.icon}</div>
            <div className="step-n">{i + 1}</div>
            <strong>{s.title}</strong>
            <p>{s.line}</p>
            <InfoTip label={`More about: ${s.title}`} align={i > 2 ? "right" : "left"}>{s.more}</InfoTip>
          </div>
        ))}
      </div>

      <h2>The AI parts</h2>
      <p>
        The race explanations, reviews, title summaries, scouting reports, commentary, what-if
        explanations and chat answers are written by AI. The AI never produces the forecasts: it
        only puts our model's numbers into words. Every number it writes is checked against our
        data, and a second AI checks every claim before anything is shown. In the labs the AI only
        translates your idea into simulator settings; the simulator does the rest.
      </p>

      <h2>Data sources</h2>
      <ul>
        <li><a href="https://github.com/jolpica/jolpica-f1">Jolpica-F1</a>: results since 1950</li>
        <li><a href="https://openf1.org/">OpenF1</a>: timing data 2023+ (CC BY-NC-SA 4.0)</li>
        <li><a href="https://docs.fastf1.dev/">FastF1</a>: timing data 2018–2022</li>
        <li><a href="https://open-meteo.com/">Open-Meteo</a>: weather (CC BY 4.0)</li>
        <li>FIA documents and F1 news sites: headlines and links only</li>
      </ul>
      <p>Raw timing data is never republished; this site shows only model results.</p>
    </>
  );
}
