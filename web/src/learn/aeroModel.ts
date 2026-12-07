// A small teaching model of an F1 car's aerodynamics. The shapes of the curves are real
// (forces grow with speed squared, top speed with the cube root of power over drag, floor
// load rises as the car gets lower until it stalls); the constants are tuned so a mid
// setup lands near a 2022-25 car (about 1.4 t of downforce at 250 km/h, ~335 km/h top speed).

export interface Setup {
  front: number; // front wing angle 0..1
  rear: number; // rear wing angle 0..1
  ride: number; // floor ride height in mm (15..60)
  speed: number; // km/h
  straight: boolean; // 2026 straight mode / DRS: flaps open
}

export const MASS = 800; // kg, car + driver (2022-25 minimum ~798 kg)
const RHO = 1.2;
const POWER = 700_000; // W, at the wheels, roughly
const MU = 1.5;
const G = 9.81;
const V250 = 250 / 3.6;
export const STALL_MM = 22;

export const wingEff = (s: Setup) => ({
  front: s.straight ? s.front * 0.5 : s.front,
  rear: s.straight ? s.rear * 0.15 : s.rear,
});

/** How well the floor works at this ride height (1 = best). Below the stall point it
 *  loses suction and starts to bounce. */
export function floorEff(mm: number): number {
  if (mm >= STALL_MM) return 0.55 + 0.45 * Math.min(1, (60 - mm) / (60 - STALL_MM));
  return 1 - (STALL_MM - mm) * 0.035;
}

export const porpoising = (s: Setup) => s.ride < STALL_MM && s.speed > 170;

/** Downforce at 250 km/h by part, in kg. */
export function parts250(s: Setup) {
  const w = wingEff(s);
  return {
    front: 150 + 350 * w.front,
    floor: 900 * floorEff(s.ride),
    rear: 150 + 450 * w.rear,
  };
}

const q = (kmh: number) => (kmh / 250) ** 2;

export function forces(s: Setup) {
  const p = parts250(s);
  const k = q(s.speed);
  const total250 = p.front + p.floor + p.rear;
  const w = wingEff(s);
  const cda = 1.15 + 0.45 * w.rear + 0.15 * w.front + (porpoising(s) ? 0.05 : 0);
  const v = s.speed / 3.6;
  const top = Math.cbrt(POWER / (0.5 * RHO * cda)) * 3.6;
  return {
    front: p.front * k,
    floor: p.floor * k,
    rear: p.rear * k,
    total: total250 * k,
    total250,
    drag: (0.5 * RHO * cda * v * v) / G, // kg-force
    cda,
    top,
    // speed where downforce equals the car's weight: could drive on the ceiling above it
    ceiling: 250 * Math.sqrt(MASS / total250),
    corner: cornerSpeed(total250, 90),
    cornerNoAero: cornerSpeed(0, 90),
    // share of the load on the front axle (the floor pushes roughly 38% at the front)
    balance: ((p.front + 0.38 * p.floor) / total250) * 100,
  };
}

/** Steady speed through a corner of radius r metres: grip = mu * (weight + downforce). */
export function cornerSpeed(total250: number, r: number, mu = MU): number {
  const a = total250 / (V250 * V250); // kg per (m/s)^2
  const denom = MASS / r - mu * G * a;
  const v2 = denom <= 0.4 ? (mu * G * MASS) / 0.4 : (mu * G * MASS) / denom;
  return Math.sqrt(v2) * 3.6;
}

// two tracks to try a setup on: seconds of the lap spent on straights and in corners
// (for a mid setup) and a typical corner radius in metres
export const TRACKS = {
  monza: { name: "Monza", straightS: 58, cornerS: 22, r: 70, note: "long straights" },
  monaco: { name: "Monaco", straightS: 16, cornerS: 56, r: 30, note: "tight and twisty" },
} as const;
export type TrackId = keyof typeof TRACKS;

const MID = forces({ front: 0.5, rear: 0.5, ride: 35, speed: 250, straight: false });

/** A lap time for the toy (only the difference between setups means anything). Straights
 *  scale with top speed, corners with corner speed. An unbalanced car (too much front or
 *  rear) loses grip: understeer or oversteer. Fixed wings, as on a 2022-25 car. */
export function lapTime(s: Setup, t: TrackId): number {
  const tr = TRACKS[t];
  const f = forces({ ...s, straight: false });
  const off = Math.max(0, 39 - f.balance, f.balance - 45);
  const mu = MU * (1 - 0.012 * off * off);
  const load = f.total250 * (porpoising({ ...s, speed: 280 }) ? 0.85 : 1);
  const vc = cornerSpeed(load, tr.r, mu);
  const vcRef = cornerSpeed(MID.total250, tr.r);
  return tr.straightS * (MID.top / f.top) + tr.cornerS * (vcRef / vc);
}

/** The fastest setup: wings searched, ride height just above the bounce. */
export function bestLap(t: TrackId) {
  const ride = STALL_MM;
  let best = { time: Infinity, front: 0.5, rear: 0.5, ride };
  for (let f = 0; f <= 1.0001; f += 0.05)
    for (let r = 0; r <= 1.0001; r += 0.05) {
      const time = lapTime({ front: f, rear: r, ride, speed: 250, straight: false }, t);
      if (time < best.time) best = { time, front: f, rear: r, ride };
    }
  return best;
}

/** Share of downforce the car behind loses in another car's wake (FIA figures for the
 *  2021 and 2022 cars: ~35% / 47% at 20 m / 10 m before, ~4% / 18% after). */
export function wakeLoss(metres: number, era: "2021" | "2022"): number {
  return era === "2021" ? 0.63 * Math.exp(-0.0295 * metres) : 0.81 * Math.exp(-0.15 * metres);
}
