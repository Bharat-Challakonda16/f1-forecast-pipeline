import { useEffect, useState } from "react";
import type { Question } from "../common";
import ChapterShell, { Slider, type Step } from "../ChapterShell";
import { Readout, T, clamp } from "./kit";

// one lap, in phases: braking zones charge the battery, straights spend it
const LAP: { phase: "brake" | "straight" | "corner"; secs: number }[] = [
  { phase: "straight", secs: 3 }, { phase: "brake", secs: 1.2 }, { phase: "corner", secs: 1.5 },
  { phase: "straight", secs: 2.2 }, { phase: "brake", secs: 1 }, { phase: "corner", secs: 1.2 },
];

export default function Power() {
  const [deploy, setDeploy] = useState(0.5);
  const [fuel, setFuel] = useState(100);
  const [lap, setLap] = useState({ i: 0, t: 0, charge: 0.6, clip: false });

  // run the lap: a tick every 100 ms
  useEffect(() => {
    const id = window.setInterval(() => setLap((s) => {
      const seg = LAP[s.i];
      let charge = s.charge, clip = s.clip;
      if (seg.phase === "brake") { charge = clamp(charge + 0.05, 0, 1); clip = false; }
      if (seg.phase === "straight") { charge = charge - 0.012 - 0.03 * deploy; clip = charge <= 0; charge = clamp(charge, 0, 1); }
      const t = s.t + 0.1;
      return t >= seg.secs ? { i: (s.i + 1) % LAP.length, t: 0, charge, clip } : { ...s, t, charge, clip };
    }), 100);
    return () => window.clearInterval(id);
  }, [deploy]);
  const phase = LAP[lap.i].phase;
  const energy = { charge: lap.charge, mode: phase === "brake" ? "harvest" as const : phase === "straight" && !lap.clip ? "deploy" as const : "idle" as const };

  const steps: Step[] = [
    {
      id: "pu", kicker: "Lesson 1", title: "Not just an engine",
      text: T(
        ["Under the bodywork sits a <b>power unit</b>: a small 1.6-litre V6 engine with a turbo, an electric motor and a battery.", "The see-through car shows where each piece sits. Drag to spin it."],
        ["Six elements: the V6 (ICE), turbocharger, MGU-K (motor-generator on the crankshaft), MGU-H (on the turbo shaft, until 2025), energy store (battery) and control electronics.", "They are packaged behind the driver, with the fuel tank between the driver and the engine."],
        ["The ICE is a stressed member: the gearbox and rear suspension bolt to it. Peak thermal efficiency is above 50%, far beyond road cars. Teams get a small number of each element per season; using more means grid penalties."],
      ),
      fx: { showPU: true, view: "iso", spin: true },
    },
    {
      id: "harvest", kicker: "Lesson 2", title: "Braking makes electricity",
      text: T(
        ["When the driver brakes, the motor works backwards as a generator and <b>charges the battery</b> (green dots). On the straights it gives the energy back as a boost (blue dots).", "Watch the lap run and the battery bar fill and empty."],
        ["The MGU-K harvests at the rear axle under braking ('regen') and deploys on acceleration. Energy is limited per lap, so teams decide where to spend it: usually the straights where it gains most time."],
        ["Harvest and deploy limits per lap are set by the rules (2 MJ harvest from the MGU-K, 4 MJ deploy, 2014–2025). The deployment map is optimised lap by lap with simulations, and drivers can switch modes for attack or defence."],
      ),
      fx: { showPU: true, view: "iso", spin: false, energy, wheelSpin: 6, labels: [] },
      overlay: <div className="pu-hud"><b>{phase === "brake" ? "BRAKING · charging" : phase === "straight" ? (lap.clip ? "STRAIGHT · battery empty!" : "STRAIGHT · boosting") : "CORNER"}</b><span className="pu-bar"><i style={{ width: `${lap.charge * 100}%` }} /></span></div>,
      toy: <>
        <Slider label="How hard to deploy on straights" value={deploy} min={0} max={1} step={0.05} onChange={setDeploy} show={`${Math.round(deploy * 100)}%`} />
        <Readout label="Battery" value={`${Math.round(lap.charge * 100)}%`} note={lap.clip ? "Clipping: no boost left before the end of the straight" : "Push deploy up and watch for clipping"} tone={lap.clip ? "bad" : "good"} />
      </>,
    },
    {
      id: "mguh", kicker: "Lesson 3", title: "The MGU-H (2014–2025)", era: "2022",
      text: T(
        ["A second motor sat on the <b>turbocharger</b>. It turned hot exhaust gas into electricity, and it could spin the turbo up so there was no delay when the driver hit the throttle."],
        ["The MGU-H recovered energy from the exhaust with no per-lap limit and killed turbo lag. It was brilliant engineering, but very expensive and with little use for road cars, so it was dropped for 2026."],
        ["Because the MGU-H could feed the MGU-K directly, 2014–2025 cars could deploy more than the battery limit. Its complexity was one reason new manufacturers stayed away; removing it helped attract new entrants for 2026."],
      ),
      fx: { showPU: true, view: "rear", spin: false },
    },
    {
      id: "2026", kicker: "Lesson 4", title: "2026: half electric", era: "2026",
      text: T(
        ["From 2026 the electric motor is <b>almost three times stronger</b>: 350 kW instead of 120 kW. Engine and battery give close to half the power each."],
        ["With the MGU-H gone, all electricity comes from braking, so energy management decides races. That's why the cars got moving wings: low drag on straights stops the battery draining too fast."],
        ["The fuel-flow limit drops, so the V6 makes roughly 400 kW, plus 350 kW electric. Harvesting per lap roughly doubles. Fuel is 100% sustainable. Drivers get an extra-energy 'overtake mode' when within a second of the car ahead."],
      ),
      fx: { showPU: true, view: "iso", spin: true, energy: { charge: 0.8, mode: "deploy" } },
      toy: <div className="split-bars">
        {[["2014–25", 560, 120], ["2026", 400, 350]].map(([y, ice, el]) => (
          <div key={y as string}><b>{y}</b><span className="sb"><i className="ice" style={{ flex: ice as number }}>V6 ~{ice} kW</i><i className="el" style={{ flex: el as number }}>{el} kW</i></span></div>
        ))}
      </div>,
    },
    {
      id: "fuel", kicker: "Lesson 5", title: "Fuel and weight",
      text: T(
        ["A car may start with at most <b>110 kg of fuel</b>. Heavier is slower: every extra 10 kg costs about three tenths of a second per lap.", "Slide the fuel load and see the lap time change."],
        ["Fuel flow is capped (100 kg/hour above 10,500 rpm until 2025), so power can't be bought with more fuel. Teams start with the minimum they need and may ask drivers to 'lift and coast' to save fuel."],
        ["The fuel effect is about 0.03 s per kg per lap on a typical track. The car gets lighter as the race goes on, which is why lap times fall even as tyres wear. From 2026 the limit is on energy flow rather than fuel mass flow."],
      ),
      fx: { showPU: true, view: "cockpit", spin: false, labels: [{ part: "pu", text: `Fuel: ${fuel} kg` }] },
      toy: <>
        <Slider label="Fuel on board" value={fuel} min={0} max={110} step={5} onChange={setFuel} show={`${fuel} kg`} />
        <Readout label="Lap time cost vs empty tank" value={`+${(fuel * 0.03).toFixed(2)} s`} note="about 0.03 s per kg per lap" />
      </>,
    },
  ];

  const quiz: Question[] = [
    { q: "What does the MGU-K do under braking?", options: ["Charges the battery", "Cools the brakes", "Changes gear"], answer: 0, why: "It works as a generator, turning braking energy into electricity." },
    { q: "Which part was removed for 2026?", options: ["The turbo", "The MGU-H", "The battery"], answer: 1, why: "The MGU-H, the motor-generator on the turbo, is gone from 2026." },
    { q: "'Clipping' means…", options: ["The battery runs out before the end of a straight", "Touching a kerb", "A gear change"], answer: 0, why: "With no electric boost left, the car slows down at the end of the straight." },
    { q: "More fuel on board makes the car…", options: ["Faster", "Slower"], answer: 1, why: "About 0.03 s per kg per lap: extra weight costs time." },
  ];

  return <ChapterShell id="power" steps={steps} quiz={quiz} tutor={["What is turbo lag?", "Why is the 2026 power unit 50/50?", "How many engines can a driver use?"]} />;
}
