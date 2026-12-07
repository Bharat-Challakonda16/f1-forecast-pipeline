// Air streaming over the 3D car. Each streak follows a "lane" (a height and a sideways
// position far ahead of the car). Where the car is, lanes below the nose are squeezed into
// the gap under the floor (fast, bright) and the others are lifted over the body. Behind a
// car the lanes wobble: the wake. A car ahead (dirty air) sends its wake onto this car.
import * as THREE from "three";

export interface FlowCar { x0: number } // where the car's nose is (car frame x)
export interface FlowShape { L: number; W: number; H: number; top: Float32Array; bot: Float32Array; nx: number; nz: number; dx: number; dz: number; xMin: number; zMin: number }

const HC = 2.6; // tunnel height
const YS = 0.11; // lanes below this go under the floor

/** Height map of one car (nose at x = L/2): top and bottom of the body per cell. */
export function shapeOf(parts: { pos: Float32Array; skip: boolean }[], L: number, W: number, H: number): FlowShape {
  const dx = 0.05, dz = 0.1;
  const xMin = -L / 2 - 0.2, zMin = -W / 2 - 0.2;
  const nx = Math.ceil((L + 0.4) / dx), nz = Math.ceil((W + 0.4) / dz);
  const top = new Float32Array(nx * nz).fill(-1);
  const bot = new Float32Array(nx * nz).fill(99);
  const mark = (x: number, y: number, z: number) => {
    const i = Math.floor((x - xMin) / dx), j = Math.floor((z - zMin) / dz);
    if (i < 0 || j < 0 || i >= nx || j >= nz) return;
    const k = i * nz + j;
    if (y > top[k]) top[k] = y;
    if (y < bot[k]) bot[k] = y;
  };
  for (const p of parts) {
    if (p.skip) continue;
    const a = p.pos;
    for (let t = 0; t < a.length; t += 9) {
      // corners, edge midpoints and centre of each triangle
      for (const [u, v] of [[0, 0], [1, 0], [0, 1], [0.5, 0], [0, 0.5], [0.5, 0.5], [0.33, 0.33]]) {
        const w = 1 - u - v;
        mark(a[t] * w + a[t + 3] * u + a[t + 6] * v, a[t + 1] * w + a[t + 4] * u + a[t + 7] * v, a[t + 2] * w + a[t + 5] * u + a[t + 8] * v);
      }
    }
  }
  // fill small holes and soften
  const T = new Float32Array(top), B = new Float32Array(bot);
  for (let i = 0; i < nx; i++)
    for (let j = 0; j < nz; j++) {
      let s = 0, n = 0, sb = 0, nb = 0;
      for (let di = -2; di <= 2; di++)
        for (let dj = -1; dj <= 1; dj++) {
          const ii = i + di, jj = j + dj;
          if (ii < 0 || jj < 0 || ii >= nx || jj >= nz) continue;
          const k = ii * nz + jj;
          if (top[k] >= 0) { s += top[k]; n++; }
          if (bot[k] < 99) { sb += bot[k]; nb++; }
        }
      const k = i * nz + j;
      T[k] = n >= 4 ? s / n : -1;
      B[k] = nb >= 4 ? sb / nb : 99;
    }
  return { L, W, H, top: T, bot: B, nx, nz, dx, dz, xMin, zMin };
}

export interface FlowOpts { speed: number; dirty?: "2021" | "2022" | null; drag?: number }

export class Airflow {
  readonly object: THREE.LineSegments;
  private n = 1500;
  private x: Float32Array;
  private lane: Float32Array; // height far ahead
  private zl: Float32Array; // sideways lane
  private pos: Float32Array;
  private col: Float32Array;
  private t = 0;

  constructor(private shape: FlowShape, private cars: FlowCar[], public opts: FlowOpts) {
    this.x = new Float32Array(this.n);
    this.lane = new Float32Array(this.n);
    this.zl = new Float32Array(this.n);
    const span = this.span();
    for (let i = 0; i < this.n; i++) {
      const u = Math.random();
      this.lane[i] = 0.01 + (u < 0.7 ? u * 1.1 : u * 2.2);
      this.zl[i] = (Math.random() * 2 - 1) * (shape.W / 2 + 0.6);
      this.x[i] = span[0] + Math.random() * (span[1] - span[0]);
    }
    this.pos = new Float32Array(this.n * 6);
    this.col = new Float32Array(this.n * 6);
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.BufferAttribute(this.pos, 3));
    g.setAttribute("color", new THREE.BufferAttribute(this.col, 3));
    this.object = new THREE.LineSegments(g, new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.9, blending: THREE.AdditiveBlending, depthWrite: false }));
    this.object.frustumCulled = false;
  }

  setCars(cars: FlowCar[]) { this.cars = cars; }

  /** x range the air covers: from ahead of the front car to well behind the last one. */
  private span(): [number, number] {
    const L = this.shape.L;
    const noses = this.cars.map((c) => c.x0);
    return [Math.min(...noses) - L - 3.2, Math.max(...noses) + 1.6];
  }

  /** Body top/bottom under lane (x, z) from the nearest car; -1 if no car there. */
  private sample(x: number, z: number): [number, number, number] {
    const s = this.shape;
    for (let c = 0; c < this.cars.length; c++) {
      const lx = x - (this.cars[c].x0 - s.L / 2);
      const i = Math.floor((lx - s.xMin) / s.dx), j = Math.floor((z - s.zMin) / s.dz);
      if (i < 0 || j < 0 || i >= s.nx || j >= s.nz) continue;
      const k = i * s.nz + j;
      if (s.top[k] >= 0) return [s.top[k], s.bot[k], c];
    }
    return [-1, 99, -1];
  }

  /** Smoothed: the air starts moving out of the way a little before the car. */
  private body(x: number, z: number): [number, number] {
    let tt = -1, bb = 99;
    for (const off of [0, 0.15, 0.3, 0.5]) {
      const [t, b] = this.sample(x - off, z);
      if (t >= 0) {
        const f = 1 - off * 1.3;
        tt = Math.max(tt, YS + (t - YS) * f);
        bb = Math.min(bb, YS + (b - YS) * f);
      }
    }
    return [tt, bb];
  }

  private wake(x: number, y: number, z: number): number {
    const s = this.shape;
    let w = 0;
    for (const c of this.cars) {
      const tail = c.x0 - s.L;
      const d = tail - x; // metres behind this car
      if (d <= 0 || Math.abs(z) > s.W / 2 + 0.3) continue;
      const era = this.opts.dirty;
      const reach = era === "2021" ? 14 : era === "2022" ? 8 : 4;
      const strength = (era === "2022" ? 0.65 : 1) * Math.min(1.2, (this.opts.drag ?? 1));
      // the 2022 cars throw their wake high, over the car behind
      const lo = era === "2022" ? s.H * 0.55 : 0, hi = era === "2022" ? s.H * 1.7 : s.H * 1.05;
      if (y < lo || y > hi) continue;
      w = Math.max(w, strength * Math.exp(-d / reach));
    }
    return w;
  }

  private yAt(x: number, lane: number, z: number): [number, number] {
    const [T, B] = this.body(x, z);
    if (T < 0) return [lane, 1];
    if (lane < YS) {
      const gap = Math.max(0.012, B);
      return [lane * gap / YS, Math.min(2.4, Math.pow(YS / gap, 0.6))];
    }
    const y = T + (lane - YS) * (HC - T) / (HC - YS);
    return [y, 1 + 0.6 * ((HC - YS) / Math.max(0.3, HC - T) - 1)];
  }

  update(dt: number) {
    this.t += dt;
    const U = 2.2 + this.opts.speed / 60; // m/s in the scene (slowed down to watch)
    const [x0, x1] = this.span();
    const p = this.pos, c = this.col;
    for (let i = 0; i < this.n; i++) {
      let [y, sf] = this.yAt(this.x[i], this.lane[i], this.zl[i]);
      let z = this.zl[i];
      const w = this.wake(this.x[i], y, z);
      if (w > 0.03) {
        y += w * 0.09 * Math.sin(this.t * 9 + i * 1.7 + this.x[i] * 3);
        z += w * 0.07 * Math.sin(this.t * 7 + i);
        sf *= 1 - 0.3 * w;
      }
      this.x[i] -= U * sf * dt;
      if (this.x[i] < x0) { this.x[i] = x1 - Math.random() * 0.4; continue; }
      const len = 0.08 + 0.12 * sf;
      const [yb] = this.yAt(this.x[i] + len, this.lane[i], this.zl[i]);
      const k = i * 6;
      p[k] = this.x[i]; p[k + 1] = y; p[k + 2] = z;
      p[k + 3] = this.x[i] + len; p[k + 4] = yb + (y - this.yAt(this.x[i], this.lane[i], this.zl[i])[0]); p[k + 5] = z;
      // colour: slow deep blue -> fast white; rough air amber
      const sp = Math.max(0, Math.min(1, (sf - 0.7) / 1.3));
      let r = 0.15 + 0.85 * sp * sp, g = 0.45 + 0.55 * sp, b = 0.95;
      if (w > 0.15) { r = 1; g = 0.62 - 0.3 * w; b = 0.2; }
      const fade = 0.55;
      c[k] = r * fade; c[k + 1] = g * fade; c[k + 2] = b * fade;
      c[k + 3] = r * 0.08; c[k + 4] = g * 0.08; c[k + 5] = b * 0.08;
    }
    (this.object.geometry.getAttribute("position") as THREE.BufferAttribute).needsUpdate = true;
    (this.object.geometry.getAttribute("color") as THREE.BufferAttribute).needsUpdate = true;
  }

  dispose() {
    this.object.geometry.dispose();
    (this.object.material as THREE.Material).dispose();
  }
}
