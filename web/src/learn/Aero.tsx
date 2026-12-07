import { type ReactNode, useEffect, useMemo, useState } from "react";
import { MASS, type Setup, TRACKS, type TrackId, bestLap, forces, lapTime, porpoising, wakeLoss } from "./aeroModel";
import type { Question } from "./common";
import ChapterShell, { Choice, Slider, type Step as ShellStep } from "./ChapterShell";
import type { SceneFx } from "./car3d/stage";

type Focus = "frontwing" | "rearwing" | "floor" | "wake" | "body" | null;
interface Follow { metres: number; era: "2021" | "2022" }

const START: Setup = { front: 0.5, rear: 0.5, ride: 35, speed: 250, straight: false };

interface Step {
  id: string;
  kicker: string;
  title: string;
  focus: Focus;
  preset: Partial<Setup>;
  follow?: boolean;
  text: { rookie: ReactNode; engineer: ReactNode; expert: ReactNode };
  toy?: "speed" | "wings" | "ride" | "drag" | "follow" | "active" | "garage";
}

const STEPS: Step[] = [
  {
    id: "grip", kicker: "Lesson 1", title: "Air is the invisible tyre", focus: null, preset: { ...START }, toy: "speed",
    text: {
      rookie: <><p>An F1 car is <b>pushed into the road by the air</b> rushing over it. That push is called <b>downforce</b>.</p><p>More push means the tyres grip harder, so the car can take corners much faster. Drag the speed slider: the yellow arrows grow fast.</p></>,
      engineer: <><p>Downforce is a vertical aerodynamic load. A tyre's grip grows with the load on it, so downforce lets the car corner far faster than its mechanical grip alone allows.</p><p>It grows with the <b>square of speed</b>: double the speed, four times the downforce. That's why fast corners feel "easier" than slow ones for an F1 car.</p></>,
      expert: <><p><b>F = ½·ρ·v²·C<sub>L</sub>A</b>. With ρ ≈ 1.2 kg/m³ and a C<sub>L</sub>A of roughly 4.5–5 m², a 2022–25 car makes around 1.4 t at 250 km/h, close to twice its own mass.</p><p>Tyres are load-sensitive (the friction coefficient falls as load rises), so grip grows less than proportionally, but cornering speed still climbs steeply with downforce.</p></>,
    },
  },
  {
    id: "wings", kicker: "Lesson 2", title: "Upside-down wings", focus: "frontwing", preset: { speed: 250, ride: 35, straight: false }, toy: "wings",
    text: {
      rookie: <><p>A plane's wing lifts it up. F1 wings are the <b>same idea turned upside down</b>, so they push the car down.</p><p>Push the sliders to tilt the wings more and watch the yellow arrows (downforce) and the red one (drag) grow.</p></>,
      engineer: <><p>The wing turns the airflow upwards; by Newton's third law the air pushes the wing down. Air speeds up under the wing (low pressure) and slows on top (high pressure). That pressure difference over the wing's area is the downforce.</p><p>More angle = more downforce, but also more drag. The front/rear split sets the car's <b>balance</b>: too much front and the rear slides (oversteer); too little and the nose won't turn (understeer).</p></>,
      expert: <><p>Multi-element wings: each slot feeds high-energy air onto the next element's suction side, delaying flow separation, so the stack runs a far higher total angle without stalling.</p><p>The front wing matters as much for what it sends downstream: it shapes the wake around the front tyres and conditions the flow into the floor. A small front-wing change can move the whole car's load.</p></>,
    },
  },
  {
    id: "floor", kicker: "Lesson 3", title: "The floor: a hidden giant wing", focus: "floor", preset: { speed: 250, ride: 35, straight: false }, toy: "ride",
    text: {
      rookie: <><p>Under the car is a shaped floor. Air squeezed between the floor and the road <b>speeds up and sucks the car down</b>, like a vacuum cleaner.</p><p>Since 2022 the floor makes <b>most</b> of the downforce. Lower the car and watch the floor arrow grow.</p></>,
      engineer: <><p>Two <b>Venturi tunnels</b> run under the floor. They narrow towards a "throat", so the air speeds up and its pressure drops (Bernoulli). The <b>diffuser</b> at the back widens gently, slowing the air back down, which keeps the suction strong.</p><p>This is <b>ground effect</b>. The closer to the road, the stronger it gets, up to a point.</p></>,
      expert: <><p>Floor load rises steeply as ride height falls because the throat area shrinks, until the boundary layer can't survive the diffuser's adverse pressure gradient and separates: the load collapses.</p><p>Vortices along the floor edges act as an "air skirt", sealing the tunnels. Teams run the car as low and as stiff as the track (and the plank wear rules) allow.</p></>,
    },
  },
  {
    id: "porpoise", kicker: "Lesson 4", title: "Porpoising: the bouncing car", focus: "floor", preset: { speed: 300, ride: 18, straight: false }, toy: "ride",
    text: {
      rookie: <><p>Go <b>too low</b> and the car starts bouncing on the straights like a dolphin jumping: that's <b>porpoising</b>.</p><p>At 300 km/h it shakes the driver hard. Raise the car above the red zone and the bouncing stops, but you lose some grip.</p></>,
      engineer: <><p>A loop: low floor → more suction → car pulled lower → the air under it chokes and stalls → suction vanishes → springs push the car up → air flows again → suction returns. Several times a second.</p><p>Fixes: raise the car, stiffen the floor and suspension. Each costs lap time, which is why teams live on the edge of it.</p></>,
      expert: <><p>An aero-elastic instability: past the stall point the aerodynamic stiffness dF/dh changes sign, and with little damping the car self-excites near its heave frequency.</p><p>After 2022's bouncing, the FIA introduced a vertical-oscillation limit (the aerodynamic oscillation metric) and, for 2023, raised floor edges and tightened floor-stiffness tests.</p></>,
    },
  },
  {
    id: "drag", kicker: "Lesson 5", title: "Drag: the price of grip", focus: "rearwing", preset: { speed: 300, ride: 35, straight: false }, toy: "drag",
    text: {
      rookie: <><p>The air also <b>pulls the car backwards</b>. That's drag (the red arrow).</p><p>Big wings = fast in corners but slow on straights. Small wings = the opposite. Every setup is a trade-off. Try the rear wing slider and watch the top speed.</p></>,
      engineer: <><p>Drag grows with speed squared, and the power needed to beat it grows with speed <b>cubed</b>. So adding wing costs top speed quickly.</p><p><b>DRS</b> (2011–2025) opened a slot in the rear wing on straights when a car was within one second of the car ahead, cutting drag to help overtaking.</p></>,
      expert: <><p>Top speed is where power equals drag × speed: <b>v<sub>max</sub> = (P / ½ρC<sub>D</sub>A)<sup>⅓</sup></b>. Doubling C<sub>D</sub>A cuts top speed by about 21% (the cube root of 2).</p><p>Much of the drag is the cost of making downforce (induced drag, wing-tip vortices) plus the open wheels' wake. Efficiency, downforce per unit drag, is what aerodynamicists really chase.</p></>,
    },
  },
  {
    id: "dirty", kicker: "Lesson 6", title: "Dirty air", focus: null, preset: { speed: 250, ride: 35, straight: false }, follow: true, toy: "follow",
    text: {
      rookie: <><p>Behind another car the air is <b>messy and slow</b> (the amber swirls). The car behind gets less downforce, slides in corners and wears its tyres.</p><p>That's why following closely through corners, and so overtaking, is hard. Move the gap and switch between the old and new cars.</p></>,
      engineer: <><p>The leading car leaves a turbulent, low-energy wake. The follower's wings and floor see weaker airflow, lose downforce, and its tyres slide and overheat.</p><p>On straights the same wake helps: less air resistance. That's the <b>slipstream</b>, or "tow".</p></>,
      expert: <><p>FIA research for the 2022 rules: the 2021 cars lost about <b>35%</b> of their downforce at 20 m behind and <b>47%</b> at 10 m. The 2022 design cut that to about <b>4%</b> and <b>18%</b>.</p><p>How: a floor-based car is less sensitive to the oncoming flow, and the wings throw the wake up high ("upwash"), over the following car.</p></>,
    },
  },
  {
    id: "active", kicker: "Lesson 7", title: "2026: wings that move", focus: "rearwing", preset: { speed: 300, ride: 35, straight: true }, toy: "active",
    text: {
      rookie: <><p>From 2026 <b>both wings can flatten</b> on straights (<b>Straight mode</b>) and tilt back for corners (<b>Corner mode</b>). Every driver, every lap.</p><p>Watch the flaps open and the drag arrow shrink.</p></>,
      engineer: <><p>Active aero replaces DRS. On straights the front and rear flaps open to cut drag, which the 2026 power units need: they lean much more on electric power, which runs out fast if drag is high.</p><p>Overtaking help now comes from extra electric boost when within a second of the car ahead.</p></>,
      expert: <><p>The 2026 cars are shorter, narrower and lighter, with targets of about <b>30% less downforce</b> and <b>55% less drag</b> than 2025 (FIA figures).</p><p>Moving wings let one car be both: high downforce in corners, low drag on straights, without the compromise a fixed wing forces.</p></>,
    },
  },
  {
    id: "garage", kicker: "Your turn", title: "Set up the car", focus: null, preset: { speed: 250, ride: 35, straight: false }, toy: "garage",
    text: {
      rookie: <><p>Now you're the engineer. Pick a track and set the wings and ride height for the <b>fastest lap</b>.</p><p>Monza is mostly straights. Monaco is all corners. They need opposite cars.</p></>,
      engineer: <><p>Find the best compromise: wing adds corner speed and costs straight-line speed. Ride height adds floor load for free, until porpoising.</p><p>The lap time comes from our small model: straight speed from power and drag, corner speed from grip and downforce.</p></>,
      expert: <><p>Real teams do this with lap simulation over the full track, weighting every corner by its speed. Monaco runs maximum downforce; Monza strips wings to the minimum. Most tracks sit in between.</p><p>Our model uses one typical corner per track, so treat it as the shape of the answer, not the exact one.</p></>,
    },
  },
];

const QUESTIONS: Question[] = [
  { q: "On a 2022–25 car, which part makes the most downforce?", options: ["The floor", "Front wing", "Rear wing"], answer: 0, why: "The Venturi floor (ground effect) makes most of it since 2022." },
  { q: "The car goes twice as fast. The downforce becomes…", options: ["Twice as big", "The same", "Four times as big"], answer: 2, why: "Aero forces grow with speed squared: 2 × 2 = 4." },
  { q: "Which track wants small wings?", options: ["Monaco", "Monza"], answer: 1, why: "Monza's long straights reward low drag; Monaco's corners reward downforce." },
  { q: "Why does a car porpoise?", options: ["The floor stalls and recovers again and again", "The tyres are too hard", "The engine vibrates"], answer: 0, why: "Too low, the flow under the floor stalls, the car rises, the flow returns and pulls it down again." },
  { q: "Following close behind in a corner, the car behind has…", options: ["Less downforce", "More downforce"], answer: 0, why: "The wake of the car ahead is turbulent, so the follower's wings and floor work less well." },
];

const fmt = (n: number) => Math.round(n).toLocaleString("en-GB");

function Hud({ setup, follow }: { setup: Setup; follow: Follow | null }) {
  const f = forces(setup);
  const share = Math.min(1, f.total / 3000);
  const weightAt = MASS / 3000;
  return (
    <div className="hud">
      <div className="hud-df">
        <div className="hud-label">Downforce <span>{fmt(f.total)} kg</span></div>
        <div className="hud-bar">
          <i style={{ width: `${share * 100}%` }} />
          <em style={{ left: `${weightAt * 100}%` }} title="The car's weight" />
        </div>
        <div className="hud-note">
          {f.total >= MASS
            ? <>More than the car's weight ({MASS} kg): in theory it could drive on the ceiling.</>
            : <>Above <b>{fmt(f.ceiling)} km/h</b> it makes more downforce than it weighs.</>}
        </div>
      </div>
      <div className="hud-cell"><span>Drag</span><b>{fmt(f.drag)} kg</b></div>
      <div className="hud-cell"><span>Top speed</span><b>{fmt(f.top)} km/h</b></div>
      <div className="hud-cell"><span>Fast corner</span><b>{fmt(f.corner)} km/h</b><small>{fmt(f.cornerNoAero)} with no aero</small></div>
      {follow
        ? <div className="hud-cell warn"><span>Car behind loses</span><b>{Math.round(wakeLoss(follow.metres, follow.era) * 100)}%</b><small>of its downforce</small></div>
        : <div className="hud-cell"><span>Front share</span><b>{Math.round(f.balance)}%</b><small>{f.balance > 47 ? "nervous rear" : f.balance < 37 ? "lazy nose" : "balanced"}</small></div>}
    </div>
  );
}

function Garage({ setup, set }: { setup: Setup; set: (p: Partial<Setup>) => void }) {
  const [track, setTrack] = useState<TrackId>("monza");
  const best = useMemo(() => bestLap(track), [track]);
  const mine = lapTime(setup, track);
  const delta = mine - best.time;
  const other: TrackId = track === "monza" ? "monaco" : "monza";
  const otherDelta = lapTime(setup, other) - bestLap(other).time;
  return (
    <div className="garage">
      <div className="seg-bp" role="group" aria-label="Track">
        {(Object.keys(TRACKS) as TrackId[]).map((t) => (
          <button key={t} aria-pressed={t === track} onClick={() => setTrack(t)}>
            {TRACKS[t].name}<small>{TRACKS[t].note}</small>
          </button>
        ))}
      </div>
      <Slider label="Front wing" value={setup.front} min={0} max={1} step={0.05} onChange={(v) => set({ front: v })} show={`${Math.round(setup.front * 100)}%`} />
      <Slider label="Rear wing" value={setup.rear} min={0} max={1} step={0.05} onChange={(v) => set({ rear: v })} show={`${Math.round(setup.rear * 100)}%`} />
      <Slider label="Ride height" value={setup.ride} min={15} max={60} step={1} onChange={(v) => set({ ride: v })} show={`${setup.ride} mm`} danger={22} />
      <div className={`lap-delta${delta < 0.05 ? " best" : ""}`}>
        <span>{TRACKS[track].name} lap vs the best setup</span>
        <b>{delta < 0.05 ? "Perfect! ✓" : `+${delta.toFixed(2)} s`}</b>
        <small>Same car at {TRACKS[other].name}: {otherDelta < 0.05 ? "perfect too" : `+${otherDelta.toFixed(2)} s`}</small>
      </div>
      <button className="chip" onClick={() => set({ front: best.front, rear: best.rear, ride: best.ride })}>Show me the best setup</button>
    </div>
  );
}

export default function Aero() {
  const [setup, setSetup] = useState<Setup>(START);
  const [follow, setFollow] = useState<Follow>({ metres: 15, era: "2021" });
  const [autoMode, setAutoMode] = useState(true);
  const [active, setActive] = useState(0);
  const step = STEPS[active];
  const set = (p: Partial<Setup>) => setSetup((s) => ({ ...s, ...p }));

  useEffect(() => {
    set(step.preset);
    setAutoMode(true);
  }, [active]); // eslint-disable-line react-hooks/exhaustive-deps

  // lesson 7: the wings open and close by themselves until the visitor takes over
  useEffect(() => {
    if (step.toy !== "active" || !autoMode) return;
    const id = window.setInterval(() => setSetup((s) => ({ ...s, straight: !s.straight })), 2600);
    return () => window.clearInterval(id);
  }, [step.toy, autoMode]);

  const f = forces(setup);
  const arrows = { front: f.front, floor: f.floor, rear: f.rear, drag: f.drag };
  // ride height drawn 4x bigger than life so the change is visible
  const lift = (setup.ride - 35) * 0.004;
  const bounce = porpoising(setup) ? Math.min(0.09, 0.03 + (22 - setup.ride) * 0.012) : 0;
  const air = { speed: setup.speed, drag: f.cda / 1.45 };

  const fxFor = (s: Step): SceneFx => {
    const base: SceneFx = { airflow: air, arrows, lift, bounce, wingsOpen: setup.straight, spin: false, wheelSpin: setup.speed / 25 };
    switch (s.id) {
      case "grip": return { ...base, view: "iso" };
      case "wings": return { ...base, view: "front", glow: ["frontwing", "rearwing"] };
      case "floor": return { ...base, view: "low", glow: ["floor"] };
      case "porpoise": return { ...base, view: "side", glow: ["floor"] };
      case "drag": return { ...base, view: "side", glow: ["rearwing"] };
      case "dirty": return { airflow: { speed: setup.speed, dirty: follow.era }, follow: 1.2 + follow.metres * 0.12, view: "follow", spin: false, wheelSpin: setup.speed / 25 };
      case "active": return { ...base, view: "side", glow: ["rearwing", "frontwing"] };
      default: return { ...base, view: "iso" };
    }
  };

  const toy = (s: Step) => {
    switch (s.toy) {
      case "speed":
        return <Slider label="Air speed" value={setup.speed} min={80} max={340} step={5} onChange={(v) => set({ speed: v })} show={`${setup.speed} km/h`} />;
      case "wings":
        return <>
          <Slider label="Front wing angle" value={setup.front} min={0} max={1} step={0.05} onChange={(v) => set({ front: v })} show={`${Math.round(setup.front * 100)}%`} />
          <Slider label="Rear wing angle" value={setup.rear} min={0} max={1} step={0.05} onChange={(v) => set({ rear: v })} show={`${Math.round(setup.rear * 100)}%`} />
        </>;
      case "ride":
        return <>
          <Slider label="Ride height" value={setup.ride} min={15} max={60} step={1} onChange={(v) => set({ ride: v })} show={`${setup.ride} mm`} danger={22} />
          <p className={`bp-flag${porpoising(setup) ? " on" : ""}`}>{porpoising(setup) ? "⚠ Too low: the floor stalls and the car bounces" : "Floor working smoothly"}</p>
        </>;
      case "drag":
        return <>
          <Slider label="Rear wing angle" value={setup.rear} min={0} max={1} step={0.05} onChange={(v) => set({ rear: v })} show={`${Math.round(setup.rear * 100)}%`} />
          <button className={`bp-toggle${setup.straight ? " on" : ""}`} aria-pressed={setup.straight} onClick={() => set({ straight: !setup.straight })}>
            DRS {setup.straight ? "OPEN" : "closed"}
          </button>
        </>;
      case "follow":
        return <>
          <Slider label="Gap to the car ahead" value={follow.metres} min={5} max={60} step={1} onChange={(v) => setFollow((x) => ({ ...x, metres: v }))} show={`${follow.metres} m`} />
          <Choice label="Car design" value={follow.era} onChange={(e) => setFollow((x) => ({ ...x, era: e }))}
            options={[{ id: "2021", name: "2021 car", note: "wing-based" }, { id: "2022", name: "2022+ car", note: "ground effect" }]} />
          <p className="bp-flag on">The car behind loses {Math.round(wakeLoss(follow.metres, follow.era) * 100)}% of its downforce</p>
        </>;
      case "active":
        return <Choice label="Wing mode" value={setup.straight ? "s" : "c"} onChange={(v) => { setAutoMode(false); set({ straight: v === "s" }); }}
          options={[{ id: "c", name: "Corner mode", note: "flaps closed, max grip" }, { id: "s", name: "Straight mode", note: "flaps open, low drag" }]} />;
      case "garage":
        return <Garage setup={setup} set={set} />;
      default:
        return null;
    }
  };

  const steps: ShellStep[] = STEPS.map((s) => ({
    id: s.id, kicker: s.kicker, title: s.title, text: s.text,
    era: s.id === "active" ? "2026" : s.id === "dirty" ? (follow.era === "2021" ? "2021" : "2022") : undefined,
    fx: fxFor(s),
    toy: toy(s),
  }));

  return (
    <ChapterShell id="aero" steps={steps} quiz={QUESTIONS} onStep={setActive}
      hud={<Hud setup={setup} follow={step.follow ? follow : null} />}
      tutor={["Why don't road cars have big wings?", "What is a beam wing?", "How do teams test aero without a wind tunnel?"]} />
  );
}
