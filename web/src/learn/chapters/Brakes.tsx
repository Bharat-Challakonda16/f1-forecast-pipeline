import { useState } from "react";
import type { Question } from "../common";
import ChapterShell, { Slider, type Step } from "../ChapterShell";
import { Readout, T, clamp } from "./kit";

export default function Brakes() {
  const [speed, setSpeed] = useState(300);
  const [temp, setTemp] = useState(650);
  const [bias, setBias] = useState(57);

  // average deceleration falls as speed (and downforce) falls: ~5 g at the start, ~3 g at the end
  const decel = 4 * 9.81;
  const v = speed / 3.6;
  const dist = (v * v) / (2 * decel);
  const secs = v / decel;
  const hot = clamp((temp - 300) / 800, 0, 1);
  const tempState = temp < 350 ? "Too cold: carbon brakes barely bite" : temp > 1050 ? "Too hot: wear rockets, risk of failure" : "Working range";
  const biasState = bias > 60 ? "Front locks first: flat-spotted front tyres, the car won't turn" : bias < 54 ? "Rear locks first: the car can spin" : "Balanced: both axles near the limit";

  const steps: Step[] = [
    {
      id: "stop", kicker: "Lesson 1", title: "From 300 to 0",
      text: T(
        ["An F1 car can stop from 300 km/h in about <b>four seconds</b>. The driver is thrown forward with about five times their body weight.", "Slide the speed and see the stopping distance."],
        ["Braking is so strong because of downforce: at high speed the wings press the tyres down harder, so they can take more braking force. As the car slows, downforce fades, so the driver eases off the pedal ('trail off')."],
        ["Peak deceleration is above 5 g at high speed. Drivers press the pedal with well over 100 kg of force. Brake-by-wire blends the rear friction brakes with the MGU-K's regen so the balance stays steady."],
      ),
      part: "brakes", fx: { view: "wheel", spin: false, heat: { brakes: 0.5 } },
      toy: <>
        <Slider label="Starting speed" value={speed} min={100} max={340} step={10} onChange={setSpeed} show={`${speed} km/h`} />
        <Readout label="To a stop" value={`${Math.round(dist)} m`} note={`about ${secs.toFixed(1)} s at ~4 g average`} />
      </>,
    },
    {
      id: "heat", kicker: "Lesson 2", title: "Glowing carbon",
      text: T(
        ["The brake discs are made of carbon and glow orange above <b>1,000 °C</b>. Strangely, they only work well when very hot. Slide the temperature and watch them glow."],
        ["Carbon-carbon discs and pads are light and handle huge heat, but they need temperature to bite. Too hot and they wear quickly. Teams change brake-duct sizes for every track to keep them in range."],
        ["Each disc has over a thousand tiny drilled cooling holes. Wear is oxidation, so it rises sharply above the working range. Teams watch disc temperatures live and tell drivers to adjust brake bias or lift and coast."],
      ),
      part: "brakes", fx: { view: "wheel", spin: false, heat: { brakes: hot } },
      toy: <>
        <Slider label="Disc temperature" value={temp} min={200} max={1200} step={10} onChange={setTemp} show={`${temp} °C`} />
        <Readout label="Brakes" value={tempState.split(":")[0]} note={tempState} tone={temp >= 350 && temp <= 1050 ? "good" : "bad"} />
      </>,
    },
    {
      id: "bias", kicker: "Lesson 3", title: "Brake bias",
      text: T(
        ["The driver can choose how much braking goes to the <b>front</b> versus the <b>rear</b> wheels with a dial on the steering wheel. Too much front and the front wheels lock; too much rear and the car spins."],
        ["The front takes most of the braking because weight shifts forward. Drivers move the bias corner by corner, and as fuel burns off and tyres wear."],
        ["Optimal bias tracks the dynamic load split, which changes with speed (aero), fuel load and grip. Brake-by-wire lets engineers shape how the rear braking blends with energy harvesting through the stop."],
      ),
      fx: { view: "iso", spin: false, glow: bias > 60 ? ["wheels"] : [], heat: { brakes: 0.6 } },
      toy: <>
        <Slider label="Brake bias (front share)" value={bias} min={48} max={66} step={0.5} onChange={setBias} show={`${bias}% front`} />
        <Readout label="What happens" value={bias > 60 ? "Front lock-up" : bias < 54 ? "Rear lock-up" : "Just right"} note={biasState} tone={bias >= 54 && bias <= 60 ? "good" : "bad"} />
      </>,
    },
    {
      id: "regen", kicker: "Lesson 4", title: "Braking that makes power",
      text: T(
        ["At the rear, part of the braking is done by the electric motor, which turns the car's speed into <b>electricity</b> for the battery."],
        ["That's why the rear brakes are 'by wire': a computer splits the driver's pedal request between the motor and the discs so the car feels the same either way."],
        ["From 2026 the motor harvests far more energy, so it does a bigger share of rear braking. Engineers must keep the brake balance stable while the regen level changes through the lap."],
      ),
      fx: { showPU: true, view: "side", spin: false, energy: { charge: 0.6, mode: "harvest" } },
    },
    {
      id: "ducts", kicker: "Lesson 5", title: "Brake ducts",
      text: T(
        ["Scoops inside the wheels feed cool air to the brakes. Bigger scoops cool more but add drag."],
        ["Ducts also heat or cool the wheel rim, which changes tyre temperature. Teams use them to manage tyres as much as brakes."],
        ["Brake ducts carry aero devices too, shaping the wake of the tyres. Their design was restricted in 2022 to cut their aero effect."],
      ),
      part: "brakes", fx: { view: "front", spin: false, heat: { brakes: 0.4 } },
    },
  ];
  const quiz: Question[] = [
    { q: "F1 carbon brakes work best when…", options: ["Cold", "Very hot"], answer: 1, why: "They need several hundred degrees to bite." },
    { q: "Too much front brake bias makes the…", options: ["Front wheels lock", "Rear wheels lock"], answer: 0, why: "The front gets more than it can take and locks." },
    { q: "Why can F1 cars brake so hard at high speed?", options: ["Downforce presses the tyres down", "Heavier cars"], answer: 0, why: "More downforce means more grip to brake with." },
  ];
  return <ChapterShell id="brakes" steps={steps} quiz={quiz} tutor={["What is trail braking?", "Why do brakes glow?", "What is brake-by-wire?"]} />;
}
