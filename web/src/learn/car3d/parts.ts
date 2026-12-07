// The three cars and how each one is cut into the same set of parts.
// Every car is moved into one frame: +x = forward (nose), +y = up, z = sideways,
// road at y = 0. Parts are found by name where the model has names, otherwise by where
// each triangle sits on the car (u = 0 at the nose tip .. 1 at the tail, h = 0 road ..
// 1 top, w = -1 .. 1 across).

export type Era = "2021" | "2022" | "2026";
export type PartId =
  | "frontwing" | "nose" | "cockpit" | "bodywork" | "sidepods" | "floor"
  | "rearwing" | "wheels" | "brakes" | "suspension" | "powerunit";

export interface CarConfig {
  era: Era;
  file: string;
  length: number; // metres, nose to tail (real scale)
  // which model axis is the car's length / up / side, and which way is the nose
  forward: [axis: 0 | 1 | 2, sign: 1 | -1];
  up: [axis: 0 | 1 | 2, sign: 1 | -1];
  // a whole mesh by its name: a part, "split" to cut it by position, or "drop"
  byName: (name: string) => PartId | "split" | "drop" | null;
}

export const CARS: Record<Era, CarConfig> = {
  "2021": {
    era: "2021",
    file: "/models/car-2021.glb",
    length: 5.6,
    forward: [0, -1],
    up: [1, 1],
    byName: (n) => {
      if (/^body/i.test(n)) return "split";
      if (/front_wing/i.test(n)) return "frontwing";
      if (/nose/i.test(n)) return "nose";
      if (/halo|windscreen|instrument|mirror/i.test(n)) return "cockpit";
      if (/rear_wing|rear_impact/i.test(n)) return "rearwing";
      if (/tyre|rim/i.test(n)) return "wheels";
      if (/brake|caliper|housing/i.test(n)) return "brakes";
      if (/suspension|structure/i.test(n)) return "suspension";
      if (/barge|sis_vane/i.test(n)) return "sidepods";
      if (/exhaust/i.test(n)) return "bodywork";
      return "split";
    },
  },
  "2022": {
    era: "2022",
    file: "/models/car-2022.glb",
    length: 5.6,
    forward: [2, 1],
    up: [1, 1],
    byName: () => null, // unnamed parts: found by size and position
  },
  "2026": {
    era: "2026",
    file: "/models/car-2026.glb",
    length: 5.2,
    forward: [0, -1],
    up: [1, 1],
    byName: (n) => {
      if (/wheel/i.test(n)) return "wheels";
      if (/rearlight/i.test(n)) return "rearwing";
      return "split";
    },
  },
};

export interface Wheel { u: number; h: number; r: number }

/** Where a triangle belongs, from where it sits on the car. */
export function classify(u: number, h: number, w: number, wheels: Wheel[], H: number, L: number): PartId {
  const aw = Math.abs(w);
  // inside a wheel, behind the tyre: brakes and hub
  for (const wh of wheels) {
    const du = (u - wh.u) * L, dh = (h - wh.h) * H;
    if (aw > 0.55 && du * du + dh * dh < (wh.r * 0.72) ** 2) return "brakes";
  }
  if (u < 0.13 && h < 0.34) return "frontwing";
  if (u > 0.86 && h > 0.3) return "rearwing";
  if (u > 0.8 && h <= 0.3 && aw < 0.6) return "floor"; // diffuser
  if (h < 0.1 && u > 0.2) return "floor";
  if (aw > 0.42 && (u < 0.36 || u > 0.72) && h < 0.62) return "suspension";
  if (u < 0.33) return "nose";
  if (h > 0.58 && u < 0.52 && aw < 0.5) return "cockpit";
  if (aw > 0.22 && u <= 0.8 && h < 0.56) return "sidepods";
  return "bodywork";
}

/** A whole unnamed mesh (2022 car): the wheels are big rings across the full width;
 *  everything else is cut triangle by triangle. */
export function wholeMesh(nb: { u0: number; u1: number; w0: number; w1: number; h1: number }): PartId | "split" {
  if (nb.u1 - nb.u0 > 0.55 && nb.w1 - nb.w0 > 1.85 && nb.h1 < 0.75) return "wheels";
  return "split";
}

// how far each part flies out when the car comes apart (metres, car frame)
export const EXPLODE: Record<PartId, [number, number, number]> = {
  frontwing: [1.25, -0.05, 0],
  nose: [0.75, 0.35, 0],
  cockpit: [0.15, 1.35, 0],
  bodywork: [-0.25, 0.8, 0],
  sidepods: [0, 0.25, 0.95],
  floor: [0, -0.7, 0],
  rearwing: [-1.15, 0.5, 0],
  wheels: [0.2, 0, 1.45],
  brakes: [0, 0, 0.95],
  suspension: [0, 0.05, 0.6],
  powerunit: [0, 0, 0],
};
// parts that split left/right (and front/back for corners) so each side moves outwards
export const SIDED = new Set<PartId>(["sidepods", "wheels", "brakes", "suspension"]);
export const CORNERED = new Set<PartId>(["wheels", "brakes", "suspension"]);
