import { useMemo, useState } from "react";
import type { Question } from "../common";
import ChapterShell, { Choice, Slider, type Step } from "../ChapterShell";
import { type Setup as Car, TRACKS, type TrackId, bestLap, forces, lapTime, porpoising } from "../aeroModel";
import { Readout, T, clamp } from "./kit";

export default function Setup() {
  const [car, setCar] = useState<Car>({ front: 0.5, rear: 0.5, ride: 35, speed: 250, straight: false });
  const [track, setTrack] = useState<TrackId>("monza");
  const [stiff, setStiff] = useState(0.6);
  const [camber, setCamber] = useState(3);
  const [gear, setGear] = useState(0.5);
  const set = (p: Partial<Car>) => setCar((c) => ({ ...c, ...p }));
  const best = useMemo(() => bestLap(track), [track]);
  const delta = lapTime(car, track) - best.time;
  const f = forces(car);

  const kerb = clamp(1 - stiff, 0, 1), platform = clamp(stiff, 0, 1);
  const camberGrip = 1 - Math.abs(camber - 3.2) * 0.08, camberWear = camber > 3.6 ? "inner edge wears and overheats" : camber < 2.4 ? "less cornering grip" : "good balance of grip and wear";
  const top = Math.round(320 + gear * 30), accel = Math.round(100 - gear * 25);

  const steps: Step[] = [
    {
      id: "what", kicker: "Lesson 1", title: "Every track needs a different car",
      text: T(
        ["<b>Setup</b> is how the team adjusts the car for each track: wing angles, ride height, suspension, gears, brakes. Small changes can be worth tenths of a second."],
        ["Teams start from simulator work, then refine in practice. After qualifying begins, setup is frozen ('parc fermé'), so the car must suit both one fast lap and a long race."],
        ["Setup is a multi-objective optimisation: lap time, tyre life, stability and driver confidence. Engineers use correlation between simulator, wind tunnel and track data to choose the window."],
      ),
      fx: { view: "iso", spin: true, glow: ["frontwing", "rearwing", "suspension"] },
    },
    {
      id: "wings", kicker: "Lesson 2", title: "Wings: grip or speed",
      text: T(
        ["Bigger wings = more grip in corners, less speed on straights. Find the best wings for each track. Monza wants small wings, Monaco big ones."],
        ["The model below adds straight-line time (from top speed) and corner time (from grip). An unbalanced car, too much front or rear wing, loses grip."],
        ["Real teams simulate the whole lap corner by corner. Note how the best setup flips between the two tracks."],
      ),
      fx: { view: "side", spin: false, airflow: { speed: 250, drag: f.cda / 1.45 }, arrows: { front: f.front, floor: f.floor, rear: f.rear, drag: f.drag } },
      toy: <>
        <Choice label="Track" value={track} onChange={setTrack} options={(Object.keys(TRACKS) as TrackId[]).map((t) => ({ id: t, name: TRACKS[t].name, note: TRACKS[t].note }))} />
        <Slider label="Front wing" value={car.front} min={0} max={1} step={0.05} onChange={(v) => set({ front: v })} show={`${Math.round(car.front * 100)}%`} />
        <Slider label="Rear wing" value={car.rear} min={0} max={1} step={0.05} onChange={(v) => set({ rear: v })} show={`${Math.round(car.rear * 100)}%`} />
        <Readout label={`${TRACKS[track].name} lap vs the best setup`} value={delta < 0.05 ? "Perfect! ✓" : `+${delta.toFixed(2)} s`} tone={delta < 0.05 ? "good" : undefined} />
        <button className="chip" onClick={() => set({ front: best.front, rear: best.rear, ride: best.ride })}>Show me the best setup</button>
      </>,
    },
    {
      id: "ride", kicker: "Lesson 3", title: "Ride height and stiffness",
      text: T(
        ["Lower is faster (the floor sucks harder) until the car <b>bounces</b>. Stiffer springs hold the car steady but bounce over kerbs and bumps."],
        ["Soft suspension rides kerbs and bumps well; stiff suspension keeps the floor at a steady height for better aero. Street tracks with bumps need softer cars."],
        ["The 'platform' (stable ride height) matters most for ground-effect cars. Teams trade stiffness against tyre load variation: a stiff car skips over bumps and can overheat its tyres."],
      ),
      fx: { view: "low", spin: false, glow: ["suspension", "floor"], lift: (car.ride - 35) * 0.004, bounce: porpoising(car) ? 0.05 : 0, airflow: { speed: 250 } },
      toy: <>
        <Slider label="Ride height" value={car.ride} min={15} max={60} step={1} onChange={(v) => set({ ride: v })} show={`${car.ride} mm`} danger={22} />
        <Slider label="Suspension stiffness" value={stiff} min={0} max={1} step={0.05} onChange={setStiff} show={stiff > 0.7 ? "stiff" : stiff < 0.35 ? "soft" : "medium"} />
        <div className="split-bars">
          <div><b>Riding kerbs</b><span className="sb"><i className="el" style={{ flex: kerb }} /><i style={{ flex: 1 - kerb }} /></span></div>
          <div><b>Steady floor</b><span className="sb"><i className="ice" style={{ flex: platform }} /><i style={{ flex: 1 - platform }} /></span></div>
        </div>
      </>,
    },
    {
      id: "camber", kicker: "Lesson 4", title: "Camber and toe",
      text: T(
        ["The wheels aren't straight up: they lean in at the top (<b>camber</b>). In a corner the car leans and the tyre ends up flat on the road. Too much lean wears the inside edge."],
        ["Camber and toe (wheels pointing slightly in or out) are set per track. More camber helps cornering grip; too much overheats the inner shoulder on the straights. Pirelli sets limits for safety."],
        ["Front toe-out sharpens turn-in; rear toe-in adds stability. Teams balance grip, tyre temperature spread across the tread, and Pirelli's camber/pressure prescriptions."],
      ),
      fx: { view: "front", spin: false, glow: ["wheels"] },
      toy: <>
        <Slider label="Front camber" value={camber} min={1.5} max={4.5} step={0.1} onChange={setCamber} show={`-${camber.toFixed(1)}°`} />
        <Readout label="Corner grip" value={`${Math.round(camberGrip * 100)}%`} note={camberWear} tone={camber >= 2.4 && camber <= 3.6 ? "good" : "bad"} />
      </>,
    },
    {
      id: "gears", kicker: "Lesson 5", title: "Gear ratios",
      text: T(
        ["Eight gears. Long gears give a higher top speed; short gears give quicker acceleration out of slow corners."],
        ["Teams must nominate their gear ratios for the season, so they choose a set that works at every track, then use the top gear and wing to tune top speed."],
        ["Since 2014 the ratios are nominated per season (with one change allowed); teams pick them from simulations across the calendar. Hitting the rev limiter before the braking point ('bouncing off the limiter') means the gearing or wing is wrong."],
      ),
      fx: { view: "rear", spin: false, showPU: true, wheelSpin: 8 + gear * 6 },
      toy: <>
        <Slider label="Gearing" value={gear} min={0} max={1} step={0.05} onChange={setGear} show={gear > 0.6 ? "long" : gear < 0.4 ? "short" : "medium"} />
        <Readout label="Top speed / acceleration" value={`${top} km/h · ${accel}%`} note="longer gears: faster at the end of the straight, slower out of corners" />
      </>,
    },
    {
      id: "parc", kicker: "Lesson 6", title: "Parc fermé",
      text: T(
        ["Once qualifying starts, the car's setup is <b>locked</b> until the race. Teams can't change wings or springs between Saturday and Sunday (except the front wing flap)."],
        ["So the setup must be a compromise: fast over one lap, but kind to tyres over a race distance, in whatever weather comes."],
        ["Changing a parc fermé item normally means starting from the pit lane. Small adjustments like front wing flap angle, tyre pressures within limits and cooling for weather are allowed."],
      ),
      fx: { view: "iso", spin: true },
    },
  ];
  const quiz: Question[] = [
    { q: "Stiffer suspension is better for…", options: ["A steady floor height", "Riding kerbs"], answer: 0, why: "Stiff springs keep the floor steady but bounce over bumps." },
    { q: "Too much camber…", options: ["Wears the inner edge", "Makes the car lighter"], answer: 0, why: "The inside shoulder overheats and wears on the straights." },
    { q: "After qualifying, setup is…", options: ["Free to change", "Locked (parc fermé)"], answer: 1, why: "Parc fermé rules freeze the setup until the race." },
  ];
  return <ChapterShell id="setup" steps={steps} quiz={quiz} tutor={["What is rake?", "Why do teams use simulators for setup?", "What can be changed under parc fermé?"]} />;
}
