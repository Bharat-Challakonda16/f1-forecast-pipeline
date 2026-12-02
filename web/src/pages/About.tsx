import { DISCLAIMER } from "../components";

export default function About() {
  return (
    <>
      <h1>About Grid Oracle</h1>
      <p className="sub">
        <strong>{DISCLAIMER}</strong> No team logos or driver photos are used.
      </p>

      <h2>How it works</h2>
      <ol>
        <li><strong>Data.</strong> Results, qualifying and every lap since 2001, detailed timing and tyres since 2018, and hourly weather at every circuit, stored in a Databricks lakehouse.</li>
        <li><strong>Cars and drivers.</strong> A Bayesian model splits each driver's pace in every session into how fast the car was <em>at that point of the season</em> (so upgrades show up), how good the driver is, and what that driver does at particular kinds of track and at each circuit. Young drivers are allowed to improve faster than veterans.</li>
        <li><strong>Simulation.</strong> Each race is simulated lap by lap 10,000 times: tyre wear and strategies, pit stops, starts, overtaking calibrated for each circuit, safety cars, crashes and failures.</li>
        <li><strong>Weather.</strong> Each session's chance of rain starts from how often it has rained at that circuit at that time of year (25 years of hourly weather) and moves with the weather forecast in the last week. Wet sessions are simulated with each driver's wet-weather skill.</li>
        <li><strong>Before a season.</strong> Each car starts from last season, with the gaps partly closed up. After a big rule change (2022, 2026) pre-season testing is added too: in both cases it roughly halved the error on the first race.</li>
        <li><strong>During the weekend.</strong> After practice the forecast moves with how much faster or slower each car and driver was than expected; after qualifying the real grid is used. Grid penalties from the stewards' decisions are applied.</li>
        <li><strong>Checked honestly.</strong> Every past race is predicted again using only what was known before it, and compared with simple rules (see <em>How accurate</em>).</li>
      </ol>

      <h2>The AI parts</h2>
      <p>
        The race briefs, reviews, title explanations, driver cards, commentary, what-if
        explanations and chat answers are written by AI (Claude, by Anthropic). The AI never
        produces the forecasts: it only puts our model's numbers into words. Every number it
        writes is checked against our data, and a second AI checks every claim before anything
        is shown. In the labs the AI only translates your idea into simulator settings; the
        simulator does the rest.
      </p>

      <h2>Data sources</h2>
      <ul>
        <li><a href="https://github.com/jolpica/jolpica-f1">Jolpica-F1</a>: results since 2001</li>
        <li><a href="https://openf1.org/">OpenF1</a>: timing data 2023+ (CC BY-NC-SA 4.0)</li>
        <li><a href="https://docs.fastf1.dev/">FastF1</a>: timing data 2018–2022</li>
        <li><a href="https://open-meteo.com/">Open-Meteo</a>: weather (CC BY 4.0)</li>
        <li>FIA documents and F1 news sites: headlines and links only</li>
      </ul>
      <p>Raw timing data is never republished; this site shows only model results.</p>
    </>
  );
}
