import { useEffect, useRef } from "react";
import { reduced } from "../motion";
import { type Setup, forces, porpoising, wakeLoss } from "./aeroModel";

// A side view of the car in a wind tunnel. Air streams in from the left; each particle
// follows one "lane" that is squeezed under the floor and lifted over the body, so the
// flow speeds up where lanes crowd together (bright) and slows where they spread (dark).
// Behind the car the lanes wobble: that is the wake ("dirty air").

export type Focus = "frontwing" | "rearwing" | "floor" | "wake" | "body" | null;
export interface Follow { metres: number; era: "2021" | "2022" }
interface Props { setup: Setup; focus?: Focus; follow?: Follow | null; arrows?: boolean; label?: string }

const W = 1000;
const H = 440;
const GY = 384; // the rolling road
const HC = GY - 22; // tunnel height above the road
const STEP = 2; // px per sample of the flow arrays
const N = Math.floor(W / STEP) + 1;
const BASE_GAP = 13;
const CAR_LEN = 790;

// ---------------------------------------------------------------- the car (local units, y up = negative)

const P = typeof Path2D !== "undefined"
  ? {
      nose: new Path2D("M50,-40 C52,-46 62,-48 80,-49 L232,-76 L236,-40 L80,-33 C62,-33 52,-35 50,-40 Z"),
      body: new Path2D("M220,-19 L222,-74 C260,-80 290,-84 318,-90 L332,-92 C345,-88 352,-86 360,-86 L392,-88 C405,-110 420,-140 432,-150 L452,-152 C470,-140 500,-126 540,-116 C590,-104 640,-92 700,-74 L706,-19 Z"),
      pod: new Path2D("M318,-19 L322,-56 C326,-62 334,-64 346,-64 C390,-66 430,-66 470,-60 C540,-50 600,-38 660,-19 Z"),
      floor: new Path2D("M205,-13 L600,-13 C660,-14 715,-30 748,-55 L746,-60 C712,-38 690,-24 670,-19 L205,-19 Z"),
      fin: new Path2D("M452,-152 C520,-150 620,-128 700,-110"),
      halo: new Path2D("M330,-92 C338,-104 352,-112 372,-112 C388,-112 398,-106 404,-96 M336,-92 L340,-106"),
      plate: new Path2D("M690,-128 L780,-128 L784,-196 L694,-196 Z"),
      neck: new Path2D("M705,-72 C712,-100 716,-130 722,-146"),
      fplate: new Path2D("M0,-6 L18,-6 L24,-48 L2,-48 Z"),
    }
  : null;

// outline of the car for the flow (local x, height above the road at the base ride height)
const TOP: [number, number][] = [[0, 30], [30, 44], [100, 52], [118, 98], [165, 104], [212, 98], [232, 80], [318, 92], [372, 116], [440, 154], [540, 120], [600, 106], [640, 110], [690, 132], [694, 198], [784, 198], [790, 150]];
const BOT: [number, number][] = [[0, 12], [100, 12], [205, 13], [600, 13], [748, 56], [790, 60]];

function interp(pts: [number, number][], x: number) {
  if (x <= pts[0][0]) return pts[0][1];
  for (let i = 1; i < pts.length; i++)
    if (x <= pts[i][0]) {
      const [x0, y0] = pts[i - 1];
      const [x1, y1] = pts[i];
      return y0 + ((y1 - y0) * (x - x0)) / (x1 - x0);
    }
  return pts[pts.length - 1][1];
}

const gapOf = (mm: number) => 3 + (mm - 10) * 0.4;

function airfoil(ctx: CanvasRenderingContext2D, x: number, y: number, chord: number, thick: number, deg: number) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate((deg * Math.PI) / 180);
  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.quadraticCurveTo(chord * 0.4, -thick * 0.55, chord, -thick * 0.12);
  ctx.lineTo(chord, thick * 0.05);
  ctx.quadraticCurveTo(chord * 0.32, thick * 1.15, 0, 0);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();
  ctx.restore();
}

interface CarPlace { x0: number; s: number; lift: number; setup: Setup; dim: number }

function drawCar(ctx: CanvasRenderingContext2D, c: CarPlace, roll: number, ink: string) {
  if (!P) return;
  const { setup } = c;
  const fa = setup.straight ? setup.front * 0.5 : setup.front;
  const ra = setup.straight ? 0 : setup.rear;
  ctx.save();
  ctx.translate(c.x0, GY);
  ctx.scale(c.s, c.s);
  ctx.lineJoin = "round";
  ctx.lineWidth = 1.6 / c.s;
  const fill = "rgba(9, 27, 50, 0.96)";
  const fill2 = "rgba(16, 44, 78, 0.96)";
  ctx.strokeStyle = ink;

  // wheels stay on the road; everything else rides on the springs
  const wheel = (x: number, r: number) => {
    ctx.save();
    ctx.translate(x, -r);
    ctx.fillStyle = "#060f1c";
    ctx.beginPath(); ctx.arc(0, 0, r, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
    ctx.globalAlpha = 0.7;
    ctx.beginPath(); ctx.arc(0, 0, r * 0.62, 0, Math.PI * 2); ctx.stroke();
    ctx.rotate(-roll / r);
    ctx.beginPath();
    for (let k = 0; k < 5; k++) {
      const a = (k * Math.PI * 2) / 5;
      ctx.moveTo(Math.cos(a) * r * 0.15, Math.sin(a) * r * 0.15);
      ctx.lineTo(Math.cos(a) * r * 0.6, Math.sin(a) * r * 0.6);
    }
    ctx.stroke();
    ctx.globalAlpha = 1;
    ctx.restore();
  };

  ctx.save();
  ctx.translate(0, -c.lift);
  // suspension
  ctx.globalAlpha = 0.6;
  ctx.beginPath();
  ctx.moveTo(165, -50 + c.lift); ctx.lineTo(225, -62); ctx.moveTo(165, -50 + c.lift); ctx.lineTo(225, -40);
  ctx.moveTo(640, -53 + c.lift); ctx.lineTo(590, -70); ctx.moveTo(640, -53 + c.lift); ctx.lineTo(600, -36);
  ctx.stroke();
  ctx.globalAlpha = 1;
  ctx.fillStyle = fill;
  ctx.fill(P.body); ctx.stroke(P.body);
  ctx.fill(P.nose); ctx.stroke(P.nose);
  ctx.fillStyle = fill2;
  ctx.fill(P.pod); ctx.stroke(P.pod);
  ctx.fillStyle = fill;
  ctx.fill(P.floor); ctx.stroke(P.floor);
  ctx.globalAlpha = 0.5; ctx.stroke(P.fin); ctx.globalAlpha = 1;
  // driver
  ctx.fillStyle = "#e10600";
  ctx.beginPath(); ctx.arc(366, -100, 12, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
  ctx.fillStyle = "#081424";
  ctx.beginPath(); ctx.ellipse(360, -102, 7, 3.5, 0, 0, Math.PI * 2); ctx.fill();
  ctx.lineWidth = 3.2 / c.s; ctx.stroke(P.halo); ctx.lineWidth = 1.6 / c.s;
  // front wing
  ctx.fillStyle = "rgba(127, 211, 255, 0.05)";
  ctx.globalAlpha = 0.55; ctx.fill(P.fplate); ctx.stroke(P.fplate); ctx.globalAlpha = 1;
  ctx.fillStyle = fill2;
  airfoil(ctx, 4, -14, 92, 6, -2);
  airfoil(ctx, 46, -23, 52, 5, -(10 + 18 * fa));
  airfoil(ctx, 66, -31, 44, 4, -(18 + 26 * fa));
  // rear wing
  ctx.stroke(P.neck);
  airfoil(ctx, 716, -60, 40, 4, -8);
  airfoil(ctx, 696, -150, 56, 7, -(6 + 6 * ra));
  airfoil(ctx, 744, -158, 40, 5, setup.straight ? -2 : -(14 + 34 * ra));
  ctx.fillStyle = "rgba(127, 211, 255, 0.05)";
  ctx.globalAlpha = 0.55; ctx.fill(P.plate); ctx.stroke(P.plate); ctx.globalAlpha = 1;
  ctx.restore();

  wheel(165, 50);
  wheel(640, 53);
  if (c.dim > 0) {
    ctx.fillStyle = `rgba(4, 12, 24, ${c.dim})`;
    ctx.fillRect(-10, -210, CAR_LEN + 20, 212);
  }
  ctx.restore();
}

// ---------------------------------------------------------------- the flow

interface Flow { T: Float32Array; B: Float32Array; wk: Float32Array; ys: number; wakeTop: Float32Array }

function buildFlow(cars: CarPlace[], era: "2021" | "2022" | null): Flow {
  const ys = 24 * cars[0].s;
  const T = new Float32Array(N).fill(ys);
  const B = new Float32Array(N).fill(ys);
  const wk = new Float32Array(N);
  const wakeTop = new Float32Array(N);
  const body = new Uint8Array(N);
  for (const c of cars) {
    const f = forces(c.setup);
    const lift = c.lift;
    const x1 = c.x0 + CAR_LEN * c.s;
    for (let i = 0; i < N; i++) {
      const x = i * STEP;
      if (x >= c.x0 && x <= x1) {
        const lx = (x - c.x0) / c.s;
        T[i] = (interp(TOP, lx) + lift) * c.s;
        B[i] = Math.max(2, (interp(BOT, lx) + lift) * c.s);
        body[i] = 1;
      }
    }
    // the wake: lanes return slowly to where they were; more drag, longer and rougher wake
    const tEnd = (150 + lift) * c.s;
    const bEnd = (60 + lift) * c.s;
    const drag = f.cda / 1.45;
    const lw = 230 * c.s * drag * (era === "2022" ? 1.25 : 1);
    const lt = (era === "2021" ? 1250 : era === "2022" ? 900 : 700) * c.s * drag;
    const strength = era === "2022" ? 0.6 : 1;
    for (let i = 0; i < N; i++) {
      const x = i * STEP;
      if (x <= x1) continue;
      const d = x - x1;
      const e = Math.exp(-d / lw);
      if (!body[i]) {
        T[i] = Math.max(T[i], ys + (tEnd * (era === "2022" ? 1.15 : 1) - ys) * e);
        B[i] = ys + (bEnd - ys) * Math.exp(-d / (lw * 0.6));
      }
      wk[i] = Math.max(wk[i], strength * Math.exp(-d / lt));
      wakeTop[i] = Math.max(wakeTop[i], tEnd * (era === "2022" ? 1.35 : 1.05));
    }
  }
  // air starts to move out of the way a little before the car
  for (let i = N - 2; i >= 0; i--) {
    if (body[i]) continue;
    const k = Math.exp(-STEP / 26);
    T[i] = Math.max(T[i], ys + (T[i + 1] - ys) * k);
    B[i] = Math.min(B[i], ys + (B[i + 1] - ys) * k);
  }
  // soften the steps (wing endplates and the like)
  const blur = (a: Float32Array) => {
    const out = new Float32Array(N);
    const r = 6;
    for (let i = 0; i < N; i++) {
      let s = 0, n = 0;
      for (let j = Math.max(0, i - r); j <= Math.min(N - 1, i + r); j++) { s += a[j]; n++; }
      out[i] = s / n;
    }
    return out;
  };
  return { T: blur(T), B: blur(B), wk, ys, wakeTop };
}

interface Particle { x: number; lane: number; id: number }

// ---------------------------------------------------------------- the component

export default function WindTunnel({ setup, focus = null, follow = null, arrows = true, label }: Props) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const props = useRef({ setup, focus, follow, arrows });
  props.current = { setup, focus, follow, arrows };

  useEffect(() => {
    const cv = canvas.current;
    if (!cv) return;
    const ctx = cv.getContext("2d");
    if (!ctx) return;
    const still = reduced();
    let raf = 0;
    let visible = true;
    let t = 0;
    let roll = 0;
    let road = 0;
    let last = performance.now();
    const parts: Particle[] = [];
    const COUNT = 620;
    for (let i = 0; i < COUNT; i++) {
      // more lanes low down, where the car is
      const u = Math.random();
      parts.push({ x: Math.random() * W, lane: 1 + (HC - 4) * (u < 0.65 ? u * 0.75 : u), id: i });
    }

    const fit = () => {
      const r = cv.getBoundingClientRect();
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      cv.width = Math.round(r.width * dpr);
      cv.height = Math.round((r.width * H / W) * dpr);
    };
    fit();
    const ro = new ResizeObserver(() => {
      fit();
      if (still) draw(0);
    });
    ro.observe(cv);
    const io = new IntersectionObserver(([e]) => {
      visible = e.isIntersecting;
      if (visible && !still) { last = performance.now(); raf = requestAnimationFrame(frame); }
    });
    io.observe(cv);

    function places(): { cars: CarPlace[]; bounce: number } {
      const { setup: s, follow: fo } = props.current;
      const por = porpoising(s);
      // porpoising: the body bounces a few times a second
      const amp = por ? Math.min(9, 3 + (22 - s.ride) * 1.1) : 0;
      const bounce = amp * Math.abs(Math.sin(t * Math.PI * 2.3));
      const lift = gapOf(s.ride) - BASE_GAP + bounce;
      if (!fo) return { cars: [{ x0: 100, s: 1, lift, setup: s, dim: 0 }], bounce };
      const sc = 0.56;
      const lead = 8;
      const x0b = lead + CAR_LEN * sc + 6 + fo.metres * 2;
      return {
        cars: [
          { x0: lead, s: sc, lift: lift * 0.6, setup: s, dim: 0 },
          { x0: x0b, s: sc, lift: lift * 0.6, setup: s, dim: 0 },
        ],
        bounce,
      };
    }

    function frame(now: number) {
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      t += dt;
      draw(dt);
      if (visible && !still) raf = requestAnimationFrame(frame);
    }

    function draw(dt: number) {
      const { setup: s, focus: fc, follow: fo, arrows: showArrows } = props.current;
      const k = cv!.width / W;
      ctx!.setTransform(k, 0, 0, k, 0, 0);
      const { cars, bounce } = places();
      const flow = buildFlow(cars, fo ? fo.era : null);
      const por = porpoising(s);
      const stalled = por && bounce > 3;
      const U = 140 + s.speed * 1.25;
      roll += U * dt;
      road = (road + U * dt) % 40;

      // blueprint paper
      ctx!.fillStyle = "#06121f";
      ctx!.fillRect(0, 0, W, H);
      ctx!.lineWidth = 1;
      for (let x = 0; x <= W; x += 20) {
        ctx!.strokeStyle = x % 100 === 0 ? "rgba(90,170,255,0.10)" : "rgba(90,170,255,0.045)";
        ctx!.beginPath(); ctx!.moveTo(x + 0.5, 0); ctx!.lineTo(x + 0.5, GY); ctx!.stroke();
      }
      for (let y = GY; y >= 0; y -= 20) {
        ctx!.strokeStyle = (GY - y) % 100 === 0 ? "rgba(90,170,255,0.10)" : "rgba(90,170,255,0.045)";
        ctx!.beginPath(); ctx!.moveTo(0, y + 0.5); ctx!.lineTo(W, y + 0.5); ctx!.stroke();
      }
      // rolling road
      ctx!.fillStyle = "#0a1a2c";
      ctx!.fillRect(0, GY, W, H - GY);
      ctx!.strokeStyle = "rgba(127,211,255,0.55)";
      ctx!.beginPath(); ctx!.moveTo(0, GY + 0.5); ctx!.lineTo(W, GY + 0.5); ctx!.stroke();
      ctx!.strokeStyle = "rgba(127,211,255,0.22)";
      ctx!.setLineDash([18, 22]);
      ctx!.lineDashOffset = -road;
      ctx!.beginPath(); ctx!.moveTo(0, GY + 20.5); ctx!.lineTo(W, GY + 20.5); ctx!.stroke();
      ctx!.setLineDash([]);

      // pressure glows: red = air pushing (high pressure), blue = suction (low pressure)
      const glow = (x: number, y: number, rx: number, ry: number, color: string, a: number) => {
        if (a <= 0.01) return;
        ctx!.save();
        ctx!.translate(x, y);
        ctx!.scale(rx, ry);
        const g = ctx!.createRadialGradient(0, 0, 0, 0, 0, 1);
        g.addColorStop(0, color.replace("A", String(Math.min(0.75, a))));
        g.addColorStop(1, color.replace("A", "0"));
        ctx!.fillStyle = g;
        ctx!.beginPath(); ctx!.arc(0, 0, 1, 0, Math.PI * 2); ctx!.fill();
        ctx!.restore();
      };
      ctx!.globalCompositeOperation = "lighter";
      cars.forEach((c, ci) => {
        const f = forces(c.setup);
        const loss = fo && ci === 1 ? wakeLoss(fo.metres, fo.era) : 0;
        const amt = (kg: number, ref: number) => (kg / ref) * (1 - loss);
        const X = (lx: number) => c.x0 + lx * c.s;
        const Y = (ly: number) => GY + (ly - c.lift) * c.s;
        glow(X(60), Y(-46), 50 * c.s, 22 * c.s, "rgba(255,90,60,A)", amt(f.front, 520));
        glow(X(55), Y(-6), 55 * c.s, 12 * c.s, "rgba(70,150,255,A)", amt(f.front, 450));
        glow(X(735), Y(-178), 48 * c.s, 20 * c.s, "rgba(255,90,60,A)", amt(f.rear, 600));
        glow(X(735), Y(-136), 48 * c.s, 14 * c.s, "rgba(70,150,255,A)", amt(f.rear, 520));
        const fl = stalled ? 0.15 : 1;
        glow(X(450), Y(-4), 270 * c.s, 12 * c.s, "rgba(70,150,255,A)", amt(f.floor, 1100) * fl);
      });
      ctx!.globalCompositeOperation = "source-over";

      // particles
      const yAt = (x: number, lane: number, id: number) => {
        const i = Math.max(0, Math.min(N - 1, Math.round(x / STEP)));
        const T = flow.T[i], B = flow.B[i], ys = flow.ys;
        let y: number, sf: number;
        if (lane < ys) {
          y = (lane * B) / ys;
          sf = Math.max(0.55, Math.min(2.4, Math.pow(ys / Math.max(1, B), 0.6)));
          if (stalled && B < ys) { sf *= 0.6; y += Math.sin(t * 40 + id) * 1.5; }
        } else {
          y = T + ((lane - ys) * (HC - T)) / (HC - ys);
          sf = 1 + 0.6 * ((HC - ys) / (HC - T) - 1);
        }
        const w = flow.wk[i];
        let turb = 0;
        if (w > 0.02) {
          const top = flow.wakeTop[i];
          const lo = fo?.era === "2022" ? top * 0.45 : 0;
          if (y > lo && y < top) {
            const edge = Math.min(1, (top - y) / 20, lo ? (y - lo) / 20 : 1);
            turb = w * edge;
            y += turb * (9 * Math.sin(t * 9 + id * 1.7 + x * 0.05) + 5 * Math.sin(t * 23 + id));
            sf *= 1 - 0.3 * turb;
          }
        }
        return { y: GY - y, sf, turb };
      };

      ctx!.globalCompositeOperation = "lighter";
      ctx!.lineWidth = 1.6;
      for (const p of parts) {
        const a = yAt(p.x, p.lane, p.id);
        if (!still) p.x += U * a.sf * dt;
        if (p.x > W + 10) { p.x = -Math.random() * 60; continue; }
        const len = 6 + 9 * a.sf;
        const b = yAt(p.x - len, p.lane, p.id);
        // colour by speed: slow = deep blue, fast = white; rough air turns amber
        const sp = Math.max(0, Math.min(1, (a.sf - 0.7) / 1.3));
        const light = 42 + sp * 48;
        const hue = 212 - sp * 30;
        const col = a.turb > 0.15
          ? `hsla(${30 + 170 * (1 - a.turb)}, 70%, ${55 + 10 * sp}%, 0.55)`
          : `hsla(${hue}, 90%, ${light}%, ${0.45 + 0.45 * sp})`;
        ctx!.strokeStyle = col;
        ctx!.beginPath();
        ctx!.moveTo(p.x - len, b.y);
        ctx!.lineTo(p.x, a.y);
        ctx!.stroke();
      }
      ctx!.globalCompositeOperation = "source-over";

      // cars
      cars.forEach((c) => drawCar(ctx!, c, roll, "#7fd3ff"));

      // force arrows (one car only)
      if (showArrows && !fo) {
        const c = cars[0];
        const f = forces(c.setup);
        const X = (lx: number) => c.x0 + lx * c.s;
        const arrow = (x: number, yTip: number, kg: number, tag: string) => {
          const len = Math.max(10, Math.min(120, kg * 0.085));
          const y0 = yTip - len;
          ctx!.strokeStyle = "#ffd25a";
          ctx!.fillStyle = "#ffd25a";
          ctx!.lineWidth = 2.5;
          ctx!.beginPath(); ctx!.moveTo(x, y0); ctx!.lineTo(x, yTip - 8); ctx!.stroke();
          ctx!.beginPath(); ctx!.moveTo(x - 6, yTip - 9); ctx!.lineTo(x + 6, yTip - 9); ctx!.lineTo(x, yTip); ctx!.closePath(); ctx!.fill();
          ctx!.font = '700 19px "Titillium Web", system-ui, sans-serif';
          ctx!.textAlign = "center";
          ctx!.fillText(`${Math.round(kg)} kg`, x, y0 - 6);
          ctx!.fillStyle = "rgba(255,210,90,0.7)";
          ctx!.font = '700 14px "Titillium Web", system-ui, sans-serif';
          ctx!.fillText(tag, x, y0 - 26);
        };
        const lift = c.lift;
        arrow(X(60), GY - 58 - lift, f.front, fc === "frontwing" ? "" : "FRONT WING");
        arrow(X(470), GY - 170 - lift, stalled ? f.floor * 0.2 : f.floor, fc === "floor" ? "" : "FLOOR");
        arrow(X(740), GY - 204 - lift, f.rear, fc === "rearwing" ? "" : "REAR WING");
        // drag pulls backwards
        const dl = Math.max(12, Math.min(150, f.drag * 0.16));
        const yd = GY - 92 - lift;
        const xd = X(800);
        ctx!.strokeStyle = "#ff6b74"; ctx!.fillStyle = "#ff6b74"; ctx!.lineWidth = 2.5;
        ctx!.beginPath(); ctx!.moveTo(xd, yd); ctx!.lineTo(xd + dl - 8, yd); ctx!.stroke();
        ctx!.beginPath(); ctx!.moveTo(xd + dl - 9, yd - 6); ctx!.lineTo(xd + dl - 9, yd + 6); ctx!.lineTo(xd + dl, yd); ctx!.closePath(); ctx!.fill();
        ctx!.font = '700 17px "Titillium Web", system-ui, sans-serif';
        ctx!.textAlign = "left";
        ctx!.fillText(`DRAG ${Math.round(f.drag)} kg`, xd - 30, yd - 10);
      }

      // focus: dim the rest and ring the part
      if (fc) {
        const c = cars[0];
        const X = (lx: number) => c.x0 + lx * c.s;
        const Y = (ly: number) => GY + (ly - c.lift) * c.s;
        const r =
          fc === "frontwing" ? { x: X(-6), y: Y(-64), w: 132 * c.s, h: 66 * c.s, t: "FRONT WING" }
          : fc === "rearwing" ? { x: X(682), y: Y(-206), w: 110 * c.s, h: 88 * c.s, t: "REAR WING" }
          : fc === "floor" ? { x: X(198), y: Y(-34) , w: 560 * c.s, h: 30 * c.s + c.lift + 8, t: "THE FLOOR" }
          : fc === "wake" ? { x: X(CAR_LEN), y: GY - 230, w: W - X(CAR_LEN) - 4, h: 228, t: "THE WAKE" }
          : { x: X(-8), y: Y(-210), w: (CAR_LEN + 16) * c.s, h: 212 * c.s, t: "THE CAR" };
        ctx!.fillStyle = "rgba(3, 9, 18, 0.5)";
        ctx!.beginPath();
        ctx!.rect(0, 0, W, H);
        ctx!.roundRect(r.x, r.y, r.w, r.h, 10);
        ctx!.fill("evenodd");
        ctx!.strokeStyle = "#ffd25a";
        ctx!.lineWidth = 1.5;
        ctx!.setLineDash([6, 5]);
        ctx!.lineDashOffset = -t * 20;
        ctx!.beginPath(); ctx!.roundRect(r.x, r.y, r.w, r.h, 10); ctx!.stroke();
        ctx!.setLineDash([]);
        ctx!.fillStyle = "#ffd25a";
        ctx!.font = '800 17px "Titillium Web", system-ui, sans-serif';
        ctx!.textAlign = "left";
        ctx!.fillText(r.t, r.x + 4, r.y - 8);
      }

      if (por) {
        ctx!.fillStyle = stalled ? "#ff6b74" : "rgba(255,107,116,0.7)";
        ctx!.font = '800 20px "Titillium Web", system-ui, sans-serif';
        ctx!.textAlign = "right";
        ctx!.fillText("⚠ PORPOISING", W - 16, 32);
      }
      ctx!.fillStyle = "rgba(127,211,255,0.55)";
      ctx!.font = '700 15px "Titillium Web", system-ui, sans-serif';
      ctx!.textAlign = "left";
      ctx!.fillText(`AIR ${Math.round(s.speed)} km/h →`, 14, 28);
    }

    // no motion: a single frame with the particles spread out, redrawn when inputs change
    const redraw = () => draw(0);
    cv.addEventListener("redraw", redraw);
    if (still) draw(0);
    else raf = requestAnimationFrame(frame);
    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
      io.disconnect();
      cv.removeEventListener("redraw", redraw);
    };
  }, []);

  // with reduced motion, redraw when the inputs change
  useEffect(() => {
    if (!reduced()) return;
    canvas.current?.dispatchEvent(new Event("redraw"));
  }, [setup, focus, follow]);

  return <canvas ref={canvas} className="tunnel" role="img" aria-label={label ?? "Wind tunnel: air flowing over an F1 car"} />;
}
