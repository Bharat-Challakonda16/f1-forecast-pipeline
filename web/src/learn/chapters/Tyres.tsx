import { useState } from "react";
import type { Question } from "../common";
import ChapterShell, { Choice, Slider, type Step } from "../ChapterShell";
import { MiniChart, Readout, T, clamp } from "./kit";

type Compound = "soft" | "medium" | "hard";
const COMP: Record<Compound, { name: string; color: string; window: [number, number]; pace: number; wear: number }> = {
  soft: { name: "Soft", color: "#e10600", window: [85, 110], pace: 0, wear: 0.085 },
  medium: { name: "Medium", color: "#ffd25a", window: [95, 120], pace: 0.6, wear: 0.05 },
  hard: { name: "Hard", color: "#f2f2f2", window: [105, 130], pace: 1.2, wear: 0.03 },
};
// grip (0..1) at a temperature for a compound: a plateau inside the window, falling outside
function grip(c: Compound, temp: number) {
  const [lo, hi] = COMP[c].window;
  if (temp < lo) return clamp(1 - ((lo - temp) / 60) ** 1.4, 0.25, 1);
  if (temp > hi) return clamp(1 - ((temp - hi) / 35) ** 1.3, 0.3, 1);
  return 1;
}

export default function Tyres() {
  const [temp, setTemp] = useState(95);
  const [comp, setComp] = useState<Compound>("medium");
  const [laps, setLaps] = useState(15);
  const [wet, setWet] = useState<"inter" | "wet">("inter");

  const g = grip(comp, temp);
  const state = temp < COMP[comp].window[0] ? "Too cold: the tyre slides" : temp > COMP[comp].window[1] ? "Overheating: grip fades and wear rises" : "In the window: full grip";
  // lap time vs laps: pace offset + wear, with a 'cliff' near the end of the tyre's life
  const lapTime = (c: Compound, n: number) => {
    const life = 1 / COMP[c].wear;
    const cliff = n > life ? (n - life) * 0.35 : 0;
    return COMP[c].pace + n * COMP[c].wear * 1.0 + cliff;
  };
  const chartLines = (Object.keys(COMP) as Compound[]).map((c) => ({
    color: COMP[c].color, label: COMP[c].name,
    pts: Array.from({ length: 41 }, (_, n) => [n / 40, clamp(1 - lapTime(c, n) / 6, 0, 1)] as [number, number]),
  }));

  const steps: Step[] = [
    {
      id: "patch", kicker: "Lesson 1", title: "Four hand-sized patches",
      text: T(
        ["Everything the car does, accelerating, braking, turning, goes through <b>four patches of rubber</b>, each about the size of your hand.", "The glowing wheels are where all the grip lives."],
        ["Grip comes from the rubber gripping the tiny bumps of the track (hysteresis) and sticking to it (adhesion). Downforce presses the patches harder into the road, which is why aero matters so much."],
        ["Tyre grip is load-sensitive: doubling the load gives less than double the grip. That's why weight transfer and balance matter: overloading one tyre loses more than the other gains."],
      ),
      part: "wheels", fx: { view: "wheel", spin: false, wheelSpin: 4 },
    },
    {
      id: "window", kicker: "Lesson 2", title: "The temperature window",
      text: T(
        ["A tyre only grips well when it's at the <b>right temperature</b>, roughly as hot as an oven on low. Too cold it slides like plastic; too hot it gets greasy and wears fast.", "Slide the temperature and watch the wheels heat up."],
        ["Each compound has its own window. That's why drivers weave behind the safety car, and why teams use tyre blankets in the garage. Out-laps after a pit stop are slow until the new tyres warm up."],
        ["Surface temperature reacts in a corner; the core (carcass) temperature changes over laps. Teams manage both through brake ducts, rim heat and driving style. Pressure changes with temperature, which also changes the contact patch."],
      ),
      fx: { view: "wheel", spin: false, heat: { wheels: clamp((temp - 40) / 100, 0, 1) }, wheelSpin: 4 },
      toy: <>
        <Slider label="Tyre temperature" value={temp} min={40} max={150} step={1} onChange={setTemp} show={`${temp} °C`} />
        <Choice label="Compound" value={comp} onChange={setComp} options={(Object.keys(COMP) as Compound[]).map((c) => ({ id: c, name: COMP[c].name }))} />
        <MiniChart xLabel="temperature" yLabel="grip" band={[(COMP[comp].window[0] - 40) / 110, (COMP[comp].window[1] - 40) / 110]}
          lines={[{ color: COMP[comp].color, pts: Array.from({ length: 56 }, (_, i) => [i / 55, grip(comp, 40 + i * 2)] as [number, number]) }]}
          marker={[(temp - 40) / 110, g]} />
        <Readout label="Grip" value={`${Math.round(g * 100)}%`} note={state} tone={g > 0.97 ? "good" : g < 0.75 ? "bad" : undefined} />
      </>,
    },
    {
      id: "compounds", kicker: "Lesson 3", title: "Soft, medium, hard",
      text: T(
        ["Each weekend there are three dry tyres: <b>soft (red)</b> is fastest but wears quickly, <b>hard (white)</b> is slowest but lasts, <b>medium (yellow)</b> is in between.", "Move the laps slider: the soft starts quickest, then falls off."],
        ["Pirelli picks three compounds per race from a range (C1 hardest to C6 softest). In a dry race every driver must use at least two different compounds, which forces at least one pit stop."],
        ["Degradation is a mix of wear (rubber lost) and thermal degradation (overheating). Near the end of its life a tyre can fall off a 'cliff' and lose seconds per lap. Strategists read this from long runs in practice."],
      ),
      fx: { view: "wheel", spin: false, wheelSpin: 4, labels: [{ part: "wheels", text: `${COMP[comp].name} tyres`, side: 1 }] },
      toy: <>
        <Choice label="Compound" value={comp} onChange={setComp} options={(Object.keys(COMP) as Compound[]).map((c) => ({ id: c, name: COMP[c].name }))} />
        <Slider label="Laps on this set" value={laps} min={0} max={40} step={1} onChange={setLaps} show={`${laps} laps`} />
        <MiniChart xLabel="laps" yLabel="speed" lines={chartLines} marker={[laps / 40, clamp(1 - lapTime(comp, laps) / 6, 0, 1)]} />
        <Readout label={`${COMP[comp].name} after ${laps} laps`} value={`+${lapTime(comp, laps).toFixed(2)} s`} note="slower than a brand-new soft" tone={laps > 1 / COMP[comp].wear ? "bad" : undefined} />
      </>,
    },
    {
      id: "damage", kicker: "Lesson 4", title: "Graining and blistering",
      text: T(
        ["Push a cold tyre too hard and the surface tears into little rubber rolls: <b>graining</b>. Overheat it and bubbles form inside and burst: <b>blistering</b>. Both cost grip."],
        ["Graining usually clears after a few laps if the driver backs off. Blistering is worse: the rubber is damaged from inside. Hot tracks and heavy cars blister; cold tracks and sliding cause graining."],
        ["Graining is a surface shear failure when the rubber is below its working temperature; blistering is the carcass overheating so volatile compounds turn to gas. Teams adjust pressures, camber and driving to avoid both."],
      ),
      fx: { view: "wheel", spin: false, heat: { wheels: 0.9 }, wheelSpin: 3 },
    },
    {
      id: "size", kicker: "Lesson 5", title: "13 inches to 18 inches",
      text: T(
        ["Before 2022 the wheels were small (13-inch) with tall, bouncy tyre sides. Since 2022 they're <b>18-inch</b> with thin sides, like a sports car. Switch the car era at the top of the 3D view to compare."],
        ["Tall sidewalls flexed a lot, acting as part of the suspension. Low-profile tyres flex less, so the suspension does more work and the tyres overheat less when sliding, which helps close racing."],
        ["The bigger rims also allowed bigger brake discs and changed the tyre's thermal behaviour. For 2026 the tyres stay 18-inch but get narrower (about 25 mm front, 30 mm rear) to save weight and drag."],
      ),
      era: "2021", fx: { view: "wheel", spin: false, wheelSpin: 2 },
    },
    {
      id: "rain", kicker: "Lesson 6", title: "Rain tyres",
      text: T(
        ["In the wet, grooved tyres pump the water away: <b>intermediates (green)</b> for a damp track, <b>full wets (blue)</b> for heavy rain."],
        ["A full wet tyre can move around 85 litres of water per second at 300 km/h; an intermediate about 30. Choosing when to switch between slicks, inters and wets is one of the biggest calls in a race."],
        ["The 'crossover' lap time decides the switch: when the slick lap time drops below the inter's, go slicks. Inters overheat on a drying track, which is why you see drivers hunting for puddles to cool them."],
      ),
      fx: { view: "wheel", spin: false, wheelSpin: 4, labels: [{ part: "wheels", text: wet === "inter" ? "Intermediates" : "Full wets", side: 1 }] },
      toy: <Choice label="Wet tyre" value={wet} onChange={setWet} options={[{ id: "inter", name: "Intermediate", note: "damp, ~30 L/s" }, { id: "wet", name: "Full wet", note: "heavy rain, ~85 L/s" }]} />,
    },
  ];

  const quiz: Question[] = [
    { q: "Which dry tyre is fastest over one lap?", options: ["Hard", "Soft", "Medium"], answer: 1, why: "Softs grip most but wear fastest." },
    { q: "A tyre below its temperature window…", options: ["Grips more", "Slides"], answer: 1, why: "Cold rubber doesn't grip: that's why drivers weave to warm them." },
    { q: "In a dry race, drivers must use…", options: ["One compound", "At least two different compounds"], answer: 1, why: "The rule forces at least one stop." },
    { q: "Since 2022 the wheels are…", options: ["13-inch", "18-inch"], answer: 1, why: "18-inch rims with low-profile tyres." },
  ];
  return <ChapterShell id="tyres" steps={steps} quiz={quiz} tutor={["Why do softs wear faster?", "What is the tyre cliff?", "Why do drivers weave behind the safety car?"]} />;
}
