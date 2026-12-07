import { useState } from "react";
import type { Question } from "../common";
import ChapterShell, { type Step } from "../ChapterShell";
import { T } from "./kit";

const BUTTONS: { id: string; label: string; x: number; y: number; what: string }[] = [
  { id: "drs", label: "DRS", x: -62, y: -18, what: "Opens the rear wing flap on a straight (2011–2025). In 2026 the wings move automatically and this becomes the overtake boost." },
  { id: "radio", label: "RADIO", x: 62, y: -18, what: "Push to talk to the race engineer." },
  { id: "pit", label: "PIT", x: -62, y: 12, what: "Pit-lane speed limiter: holds the car exactly at the pit speed limit." },
  { id: "bias", label: "BBAL", x: 62, y: 12, what: "Brake balance: moves braking between front and rear, often changed every lap." },
  { id: "diff", label: "DIFF", x: -36, y: 40, what: "Differential: how much the rear wheels are locked together. Affects turning in and traction out of corners." },
  { id: "strat", label: "STRAT", x: 36, y: 40, what: "Engine and energy mode: how much power and battery to use (attack, defend, save)." },
  { id: "ok", label: "OK", x: 0, y: 52, what: "Confirms a setting or a message from the team." },
  { id: "paddle", label: "◀ ▶", x: 0, y: -52, what: "Behind the wheel: paddles to shift up and down (8 gears) and a clutch for the start." },
];

function Wheel({ on, setOn }: { on: string; setOn: (id: string) => void }) {
  return (
    <svg viewBox="-100 -80 200 160" className="wheel-svg" role="group" aria-label="An F1 steering wheel: tap a button">
      <path d="M-95,-40 Q-100,40 -60,60 L60,60 Q100,40 95,-40 Q70,-62 0,-62 Q-70,-62 -95,-40 Z" fill="#11161d" stroke="#7fd3ff" strokeWidth="1.5" />
      <rect x="-30" y="-40" width="60" height="30" rx="4" fill="#06121f" stroke="#3a6a8a" />
      <text x="0" y="-21" textAnchor="middle" fill="#3fe39b" fontSize="11" fontWeight="700">P1 · 7</text>
      {BUTTONS.map((b) => (
        <g key={b.id} transform={`translate(${b.x} ${b.y})`} onClick={() => setOn(b.id)} className="wheel-btn" role="button" tabIndex={0}
          onKeyDown={(e) => e.key === "Enter" && setOn(b.id)} aria-label={b.label} aria-pressed={on === b.id}>
          <circle r="11" fill={on === b.id ? "#e10600" : "#1d2733"} stroke={on === b.id ? "#fff" : "#4a6a85"} />
          <text y="3" textAnchor="middle" fill="#fff" fontSize={b.label.length > 4 ? 5.5 : 6.5} fontWeight="700">{b.label}</text>
        </g>
      ))}
    </svg>
  );
}

const RADIO: [string, string][] = [
  ["Box, box", "Come into the pits this lap."],
  ["Stay out", "Don't pit: we're changing plan."],
  ["Plan B", "Switch to the backup strategy agreed before the race."],
  ["Lift and coast", "Lift off early before braking to save fuel and cool things."],
  ["Push now", "Maximum attack: use the tyres and battery."],
  ["Target plus three", "Drive three tenths slower than the target lap time to save tyres."],
];

export default function Cockpit() {
  const [btn, setBtn] = useState("drs");
  const [radio, setRadio] = useState(0);
  const b = BUTTONS.find((x) => x.id === btn)!;
  const steps: Step[] = [
    {
      id: "cell", kicker: "Lesson 1", title: "The survival cell",
      text: T(
        ["The driver sits in a carbon-fibre tub called the <b>monocoque</b>, almost lying down with their feet higher than their hips. It's the strongest part of the car."],
        ["The monocoque must pass brutal FIA crash and squeeze tests. Everything else (engine, suspension, nose) bolts to it, and the fuel tank sits right behind the driver, inside a puncture-proof bladder."],
        ["Side-impact structures, anti-intrusion panels made of Zylon and the high cockpit sides all protect the driver. The seat is moulded to their body and can be lifted out with them in it after a crash."],
      ),
      part: "cockpit", fx: { view: "cockpit", spin: false },
    },
    {
      id: "halo", kicker: "Lesson 2", title: "The halo",
      text: T(
        ["The curved titanium bar over the driver's head is the <b>halo</b>. It stops wheels and debris hitting the driver and has already saved lives."],
        ["Compulsory since 2018. It can hold loads similar to the weight of a London bus. Grosjean's fiery crash in Bahrain 2020 and Zhou's upside-down slide at Silverstone 2022 are famous examples."],
        ["Tested to around 125 kN from above and the side. It weighs only a few kilograms and is faired with small aero shapes. Drivers first disliked how it looked; now nobody would race without it."],
      ),
      part: "cockpit", fx: { view: "front", spin: false, glow: ["cockpit"] },
    },
    {
      id: "wheel", kicker: "Lesson 3", title: "The steering wheel",
      text: T(
        ["It's a computer you steer with: <b>buttons, dials and a screen</b>. Tap the buttons on the wheel to see what they do."],
        [`<b>${b.label}</b>: ${b.what}`],
        [`<b>${b.label}</b>: ${b.what} A modern wheel has 20+ controls and costs tens of thousands; drivers rehearse every setting in the simulator.`],
      ),
      fx: { view: "cockpit", spin: false, glow: ["cockpit"] },
      overlay: <Wheel on={btn} setOn={setBtn} />,
    },
    {
      id: "radio", kicker: "Lesson 4", title: "Team radio",
      text: T(
        ["Drivers talk to their <b>race engineer</b> by radio. Short codes are used so rivals listening in don't learn the plan. Tap a message."],
        ["The race engineer is the driver's single voice from the pit wall, passing on strategy, gaps, tyre info and setting changes."],
        ["All radio is monitored by the FIA and may be broadcast. Teams use coded messages ('Plan B', 'mode push') and change their meanings between races."],
      ),
      fx: { view: "iso", spin: true },
      toy: <div className="radio-list">
        {RADIO.map(([k, v], i) => (
          <button key={k} className={`radio-msg${i === radio ? " on" : ""}`} onClick={() => setRadio(i)}>
            <b>“{k}”</b>{i === radio && <span>{v}</span>}
          </button>
        ))}
      </div>,
    },
  ];
  const quiz: Question[] = [
    { q: "What is the halo made of?", options: ["Titanium", "Plastic", "Wood"], answer: 0, why: "A titanium structure, compulsory since 2018." },
    { q: "'Box, box' means…", options: ["Pit this lap", "Push harder"], answer: 0, why: "It's the call to come into the pits." },
    { q: "BBAL on the wheel controls…", options: ["Brake balance", "Ball bearings"], answer: 0, why: "It moves braking between front and rear." },
  ];
  return <ChapterShell id="cockpit" steps={steps} quiz={quiz} tutor={["How many buttons are on an F1 steering wheel?", "How does a driver get out after a crash?", "Why do drivers lie almost flat?"]} />;
}
