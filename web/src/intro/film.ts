// The opening film, after the globe: the next race's track draws itself, the car (in the
// predicted winner's colours) laps it, the camera drops from overhead to a chase view and
// into the cockpit, the steering wheel screen boots and shows the forecast, and the camera
// pushes into that screen, which becomes the Race page.
import * as THREE from "three";
import { EffectComposer } from "three/examples/jsm/postprocessing/EffectComposer.js";
import { OutputPass } from "three/examples/jsm/postprocessing/OutputPass.js";
import { RenderPass } from "three/examples/jsm/postprocessing/RenderPass.js";
import { UnrealBloomPass } from "three/examples/jsm/postprocessing/UnrealBloomPass.js";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";
import type { Era } from "../learn/car3d/parts";
import { carGroup, loadCar, newPaint } from "../learn/car3d/stage";

export interface ScreenInfo {
  race: string;
  round: string;
  date: string;
  top: { code: string; name: string; team: string; color: string; pct: string }[];
}
export interface CineInput {
  outline: { x: number[]; y: number[] };
  era: Era;
  colors: { primary: string; secondary: string; accent: string };
  night: boolean;
  rain: boolean;
  screen: ScreenInfo;
  short: boolean;
  sound: boolean;
}
export interface CineHooks { onRelease: () => void; onDone: () => void }

const W_TRACK = 14; // metres
const smooth = (a: number, b: number, t: number) => { const x = Math.min(1, Math.max(0, (t - a) / (b - a))); return x * x * (3 - 2 * x); };

interface Pose { p: THREE.Vector3; f: THREE.Vector3 }

/** The circuit as an even line of points, with a realistic speed for every point. */
export function buildPath(outline: { x: number[]; y: number[] }) {
  const pts = outline.x.map((x, i) => new THREE.Vector3(x, 0, -outline.y[i]));
  const c = new THREE.Box3().setFromPoints(pts).getCenter(new THREE.Vector3());
  pts.forEach((p) => p.sub(c).setY(0));
  const curve = new THREE.CatmullRomCurve3(pts, true, "centripetal");
  const len = curve.getLength();
  const n = Math.max(200, Math.round(len / 3));
  const P = curve.getSpacedPoints(n).slice(0, n);
  const T = P.map((_, i) => P[(i + 1) % n].clone().sub(P[(i - 1 + n) % n]).normalize());
  // corner radius from the turn between neighbours -> grip-limited speed (4 g)
  const R = P.map((_, i) => {
    const a = T[(i - 3 + n) % n], b = T[(i + 3) % n];
    const ang = Math.acos(Math.min(1, Math.max(-1, a.dot(b))));
    return ang < 1e-4 ? 1e5 : (6 * (len / n)) / ang;
  });
  const vmax = 92, alat = 39, acc = 11, brake = 42, ds = len / n;
  const v = R.map((r) => Math.min(vmax, Math.sqrt(alat * r)));
  for (let pass = 0; pass < 2; pass++) {
    for (let i = 0; i < n * 2; i++) { const a = i % n, b = (i + 1) % n; v[b] = Math.min(v[b], Math.sqrt(v[a] * v[a] + 2 * acc * ds)); }
    for (let i = n * 2; i > 0; i--) { const a = i % n, b = (i - 1 + n) % n; v[b] = Math.min(v[b], Math.sqrt(v[a] * v[a] + 2 * brake * ds)); }
  }
  const box = new THREE.Box3().setFromPoints(P);
  return { P, T, R, v, n, len, ds, size: box.getSize(new THREE.Vector3()) };
}
export type Path = ReturnType<typeof buildPath>;

export function poseAt(path: Path, s: number): Pose & { v: number; r: number } {
  const x = ((s % path.len) + path.len) % path.len / path.ds;
  const i = Math.floor(x), j = (i + 1) % path.n, f = x - i;
  return {
    p: path.P[i].clone().lerp(path.P[j], f),
    f: path.T[i].clone().lerp(path.T[j], f).normalize(),
    v: path.v[i] + (path.v[j] - path.v[i]) * f,
    r: path.R[i],
  };
}

/** Asphalt, glowing edges with red-white kerbs in the corners, tyre marks, start line. */
export function buildTrack(path: Path, night: boolean, rain: boolean) {
  const { P, T, R, n } = path;
  const ribbon = (offA: number, offB: number, y: number, color: (i: number) => THREE.Color | null) => {
    const pos: number[] = [], col: number[] = [], idx: number[] = [];
    for (let i = 0; i <= n; i++) {
      const k = i % n;
      const side = new THREE.Vector3(-T[k].z, 0, T[k].x);
      const a = P[k].clone().addScaledVector(side, offA), b = P[k].clone().addScaledVector(side, offB);
      pos.push(a.x, y, a.z, b.x, y, b.z);
      const c = color(k) ?? new THREE.Color(0, 0, 0);
      col.push(c.r, c.g, c.b, c.r, c.g, c.b);
      if (i < n) idx.push(i * 2, i * 2 + 1, i * 2 + 2, i * 2 + 1, i * 2 + 3, i * 2 + 2);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute("color", new THREE.Float32BufferAttribute(col, 3));
    g.setIndex(idx);
    g.computeVertexNormals();
    return g;
  };
  const group = new THREE.Group();
  const asphalt = new THREE.Mesh(
    ribbon(W_TRACK / 2, -W_TRACK / 2, 0.02, () => new THREE.Color(1, 1, 1)),
    new THREE.MeshStandardMaterial({ color: rain ? 0x1a1d22 : 0x23262d, roughness: rain ? 0.25 : 0.85, metalness: rain ? 0.4 : 0.05, side: THREE.DoubleSide }),
  );
  group.add(asphalt);
  const white = new THREE.Color(night ? 0.85 : 0.7, night ? 0.85 : 0.7, night ? 0.85 : 0.7);
  const red = new THREE.Color(1.0, 0.06, 0.04);
  const kerb = (i: number) => (R[i] < 140 ? (Math.floor(i / 2) % 2 ? red : white) : white.clone().multiplyScalar(0.55));
  const edgeMat = new THREE.MeshBasicMaterial({ vertexColors: true, toneMapped: false, side: THREE.DoubleSide });
  const edgeL = new THREE.Mesh(ribbon(W_TRACK / 2 + 0.9, W_TRACK / 2 - 0.1, 0.04, kerb), edgeMat);
  const edgeR = new THREE.Mesh(ribbon(-W_TRACK / 2 + 0.1, -W_TRACK / 2 - 0.9, 0.04, kerb), edgeMat);
  group.add(edgeL, edgeR);
  // rubber laid down in the corners
  const marks = new THREE.Mesh(
    ribbon(1.6, -1.6, 0.03, (i) => (R[i] < 220 ? new THREE.Color(0.02, 0.02, 0.025) : null)),
    new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.55, depthWrite: false, side: THREE.DoubleSide }),
  );
  group.add(marks);
  // chequered start line
  const cv = document.createElement("canvas");
  cv.width = 64; cv.height = 8;
  const x = cv.getContext("2d")!;
  for (let i = 0; i < 16; i++) for (let j = 0; j < 2; j++) { x.fillStyle = (i + j) % 2 ? "#111" : "#fff"; x.fillRect(i * 4, j * 4, 4, 4); }
  const start = new THREE.Mesh(new THREE.PlaneGeometry(W_TRACK, 1.8), new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(cv), toneMapped: false, side: THREE.DoubleSide }));
  start.rotation.x = -Math.PI / 2;
  start.rotation.z = Math.atan2(T[0].x, T[0].z);
  start.position.copy(P[0]).setY(0.05);
  group.add(start);
  return { group, drawn: [asphalt, edgeL, edgeR, marks], count: n * 6 };
}

/** Dark ground with a faint grid; scattered lights at night. */
function buildGround(size: number, night: boolean) {
  const g = new THREE.Group();
  const mat = new THREE.ShaderMaterial({
    uniforms: { uNight: { value: night ? 1 : 0 }, uR: { value: size } },
    vertexShader: "varying vec2 vP; void main(){ vP = position.xy; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }",
    fragmentShader: `varying vec2 vP; uniform float uNight; uniform float uR;
      float h(vec2 p){ return fract(sin(dot(p, vec2(12.9898,78.233))) * 43758.5453); }
      void main(){
        vec2 g = abs(fract(vP / 50.0) - 0.5);
        float line = (1.0 - smoothstep(0.0, 0.006, min(g.x, g.y))) * 0.6;
        float d = length(vP) / uR;
        vec3 base = mix(vec3(0.035,0.06,0.10), vec3(0.012,0.018,0.03), uNight);
        float n = h(floor(vP / 40.0)) * 0.003;
        vec3 c = base + n + line * mix(vec3(0.06,0.14,0.22), vec3(0.04,0.09,0.15), uNight);
        c *= 1.0 - smoothstep(0.55, 1.0, d);
        gl_FragColor = vec4(c, 1.0);
      }`,
  });
  const plane = new THREE.Mesh(new THREE.PlaneGeometry(size * 2.4, size * 2.4), mat);
  plane.rotation.x = -Math.PI / 2;
  g.add(plane);
  if (night) {
    const n = 1400, pos = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2, r = size * (0.45 + Math.random() * 0.7);
      pos[i * 3] = Math.cos(a) * r; pos[i * 3 + 1] = 1; pos[i * 3 + 2] = Math.sin(a) * r;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.BufferAttribute(pos, 3));
    g.add(new THREE.Points(geo, new THREE.PointsMaterial({ color: 0xffc46b, size: 2.2, sizeAttenuation: false, transparent: true, opacity: 0.7 })));
  }
  return g;
}

/** Floodlights along the outside of the track (night races). */
export function buildFloodlights(path: Path) {
  const n = Math.floor(path.n / 14), pos = new Float32Array(n * 3);
  for (let k = 0; k < n; k++) {
    const i = k * 14, t = path.T[i];
    const side = new THREE.Vector3(-t.z, 0, t.x).multiplyScalar(k % 2 ? 16 : -16);
    const p = path.P[i].clone().add(side);
    pos[k * 3] = p.x; pos[k * 3 + 1] = 14; pos[k * 3 + 2] = p.z;
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.BufferAttribute(pos, 3));
  return new THREE.Points(geo, new THREE.PointsMaterial({ color: new THREE.Color(2.2, 2.0, 1.6), size: 3, sizeAttenuation: false, toneMapped: false }));
}

// ------------------------------------------------------------------ the steering wheel

function roundRect(x: CanvasRenderingContext2D, a: number, b: number, w: number, h: number, r: number) {
  x.beginPath();
  x.roundRect(a, b, w, h, r);
}

/** The wheel's screen, drawn on a canvas: boot sequence, then the forecast. */
class Screen {
  canvas = document.createElement("canvas");
  ctx: CanvasRenderingContext2D;
  tex: THREE.CanvasTexture;
  constructor(private info: ScreenInfo) {
    this.canvas.width = 1024;
    this.canvas.height = 576;
    this.ctx = this.canvas.getContext("2d")!;
    this.tex = new THREE.CanvasTexture(this.canvas);
    this.tex.colorSpace = THREE.SRGBColorSpace;
    this.draw(0, 0, 0);
  }
  /** boot 0..1, show 0..1 (forecast fade-in), gear text */
  draw(boot: number, show: number, gear: number) {
    const x = this.ctx, W = 1024, H = 576;
    x.fillStyle = "#05080d";
    x.fillRect(0, 0, W, H);
    if (show < 1) {
      x.globalAlpha = 1 - show;
      // shift-light sweep and big gear, like a real wheel waking up
      const leds = 15;
      for (let i = 0; i < leds; i++) {
        const on = boot * leds * 1.3 > i;
        x.fillStyle = on ? (i < 5 ? "#3fe39b" : i < 10 ? "#e10600" : "#3d7bff") : "#141a22";
        x.beginPath(); x.arc(112 + i * 57, 70, 18, 0, Math.PI * 2); x.fill();
      }
      x.fillStyle = "#fff";
      x.font = "900 230px 'Titillium Web', system-ui, sans-serif";
      x.textAlign = "center";
      x.fillText(gear === 0 ? "N" : String(gear), W / 2, 360);
      x.font = "700 40px 'Titillium Web', system-ui, sans-serif";
      x.fillStyle = "#7fd3ff";
      x.fillText(boot < 0.6 ? "PITWALL AI  ·  SYSTEMS CHECK" : "FORECAST LOADED", W / 2, 470);
      x.globalAlpha = 1;
    }
    if (show > 0) {
      x.globalAlpha = show;
      x.fillStyle = "#0e0e12";
      x.fillRect(0, 0, W, H);
      x.fillStyle = "#d81a28";
      x.fillRect(0, 0, W, 8);
      x.textAlign = "left";
      x.fillStyle = "#ff6b74";
      x.font = "800 30px 'Titillium Web', system-ui, sans-serif";
      x.fillText(`NEXT RACE · ${this.info.round}`, 48, 70);
      x.fillStyle = "#fff";
      x.font = "900 66px 'Titillium Web', system-ui, sans-serif";
      x.fillText(this.info.race, 48, 140, W - 96);
      x.fillStyle = "#bdbdc7";
      x.font = "600 30px 'Titillium Web', system-ui, sans-serif";
      x.fillText(this.info.date, 48, 186);
      this.info.top.slice(0, 3).forEach((d, i) => {
        const y = 240 + i * 104;
        roundRect(x, 48, y, W - 96, 88, 10);
        x.fillStyle = "#17171c"; x.fill();
        x.fillStyle = d.color; x.fillRect(48, y, 10, 88);
        x.fillStyle = "#8b8b97"; x.font = "800 34px 'Titillium Web', system-ui, sans-serif";
        x.fillText(`P${i + 1}`, 78, y + 56);
        x.fillStyle = "#fff"; x.font = "800 40px 'Titillium Web', system-ui, sans-serif";
        x.fillText(d.name, 160, y + 46, 560);
        x.fillStyle = "#8b8b97"; x.font = "600 26px 'Titillium Web', system-ui, sans-serif";
        x.fillText(d.team, 160, y + 76);
        x.textAlign = "right"; x.fillStyle = "#fff"; x.font = "900 46px 'Titillium Web', system-ui, sans-serif";
        x.fillText(d.pct, W - 72, y + 58);
        x.textAlign = "left";
      });
      x.globalAlpha = 1;
    }
    this.tex.needsUpdate = true;
  }
}

function buildWheel(screen: Screen) {
  const g = new THREE.Group();
  const carbon = new THREE.MeshStandardMaterial({ color: 0x15181d, roughness: 0.45, metalness: 0.35 });
  const rubber = new THREE.MeshStandardMaterial({ color: 0x0b0c0e, roughness: 0.95 });
  // body: a wide, flat-bottomed shape with handles
  const s = new THREE.Shape();
  s.moveTo(-0.13, -0.06);
  s.lineTo(0.13, -0.06);
  s.quadraticCurveTo(0.15, 0.0, 0.135, 0.06);
  s.quadraticCurveTo(0.07, 0.085, 0, 0.085);
  s.quadraticCurveTo(-0.07, 0.085, -0.135, 0.06);
  s.quadraticCurveTo(-0.15, 0.0, -0.13, -0.06);
  const body = new THREE.Mesh(new THREE.ExtrudeGeometry(s, { depth: 0.022, bevelEnabled: true, bevelSize: 0.006, bevelThickness: 0.006, bevelSegments: 3 }), carbon);
  body.position.z = -0.022;
  g.add(body);
  for (const side of [-1, 1]) {
    const grip = new THREE.Mesh(new THREE.CapsuleGeometry(0.022, 0.09, 6, 12), rubber);
    grip.position.set(side * 0.145, 0.0, -0.005);
    grip.rotation.z = side * 0.12;
    g.add(grip);
    const paddle = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.07, 0.004), carbon);
    paddle.position.set(side * 0.1, 0.01, -0.045);
    g.add(paddle);
  }
  // screen
  const scr = new THREE.Mesh(new THREE.PlaneGeometry(0.112, 0.063), new THREE.MeshBasicMaterial({ map: screen.tex, toneMapped: false, color: new THREE.Color(0.82, 0.82, 0.82) }));
  scr.position.set(0, 0.012, 0.0075);
  g.add(scr);
  // shift lights across the top
  const leds: THREE.Mesh[] = [];
  for (let i = 0; i < 15; i++) {
    const col = i < 5 ? 0x3fe39b : i < 10 ? 0xe10600 : 0x3d7bff;
    const m = new THREE.Mesh(new THREE.BoxGeometry(0.0085, 0.006, 0.004), new THREE.MeshBasicMaterial({ color: col, toneMapped: false }));
    m.position.set(-0.075 + i * 0.0107, 0.068, 0.006);
    m.userData.col = new THREE.Color(col);
    leds.push(m);
    g.add(m);
  }
  // buttons and rotary dials
  const btn = [[-0.085, 0.03, 0xe10600], [0.085, 0.03, 0xffd25a], [-0.085, -0.005, 0x3d7bff], [0.085, -0.005, 0xffffff], [-0.06, -0.04, 0x3fe39b], [0.06, -0.04, 0xff8000]] as const;
  for (const [bx, by, c] of btn) {
    const b = new THREE.Mesh(new THREE.CylinderGeometry(0.008, 0.008, 0.006, 16), new THREE.MeshStandardMaterial({ color: c, emissive: c, emissiveIntensity: 0.35, roughness: 0.4 }));
    b.rotation.x = Math.PI / 2;
    b.position.set(bx, by, 0.006);
    g.add(b);
  }
  for (const side of [-1, 1]) {
    const dial = new THREE.Mesh(new THREE.CylinderGeometry(0.013, 0.013, 0.01, 20), new THREE.MeshStandardMaterial({ color: 0x8a919c, metalness: 0.8, roughness: 0.3 }));
    dial.rotation.x = Math.PI / 2;
    dial.position.set(side * 0.03, -0.045, 0.008);
    g.add(dial);
  }
  return { group: g, screenMesh: scr, leds };
}

// ------------------------------------------------------------------ sound (off unless asked)

class Engine {
  ctx: AudioContext | null = null;
  osc: OscillatorNode[] = [];
  gain: GainNode | null = null;
  filter: BiquadFilterNode | null = null;
  start() {
    if (this.ctx) return;
    try {
      const AC = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      this.ctx = new AC();
      this.gain = this.ctx.createGain();
      this.gain.gain.value = 0.0;
      this.filter = this.ctx.createBiquadFilter();
      this.filter.type = "lowpass";
      this.filter.frequency.value = 1400;
      this.filter.connect(this.gain).connect(this.ctx.destination);
      for (const [type, mul] of [["sawtooth", 1], ["square", 0.5]] as const) {
        const o = this.ctx.createOscillator();
        o.type = type;
        o.frequency.value = 120 * mul;
        o.connect(this.filter);
        o.start();
        this.osc.push(o);
      }
    } catch {
      this.ctx = null;
    }
  }
  set(rpm01: number, on: boolean) {
    if (!this.ctx || !this.gain) return;
    const t = this.ctx.currentTime;
    this.osc[0].frequency.setTargetAtTime(90 + rpm01 * 420, t, 0.04);
    this.osc[1].frequency.setTargetAtTime(45 + rpm01 * 210, t, 0.04);
    this.gain.gain.setTargetAtTime(on ? 0.05 : 0, t, 0.08);
  }
  stop() {
    try { this.ctx?.close(); } catch { /* fine */ }
    this.ctx = null;
  }
}

// ------------------------------------------------------------------ the film

export class Cinematic {
  private renderer: THREE.WebGLRenderer;
  private composer: EffectComposer | null = null;
  private scene = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera(50, 1, 0.03, 20000);
  private raf = 0;
  private t = 0;
  private last = 0;
  private t0 = 0;
  private s = 0; // distance along the track
  private path!: Path;
  private track!: ReturnType<typeof buildTrack>;
  private car = new THREE.Group();
  private wheels: { mesh: THREE.Mesh; centre: THREE.Vector3 }[] = [];
  private wheelAngle = 0;
  private sw!: ReturnType<typeof buildWheel>;
  private screen!: Screen;
  private head = new THREE.Vector3(0.4, 0.86, 0);
  private trail!: THREE.Line;
  private marker!: THREE.Points;
  private trailPts: THREE.Vector3[] = [];
  private rain: THREE.LineSegments | null = null;
  private hud: HTMLDivElement;
  private released = false;
  private finished = false;
  private engine = new Engine();
  private soundOn: boolean;
  private T: Record<string, number>;
  private cutUniform = { value: 0 };

  constructor(private host: HTMLElement, private input: CineInput, private hooks: CineHooks) {
    this.soundOn = input.sound;
    this.renderer = new THREE.WebGLRenderer({ antialias: !input.short, powerPreference: "high-performance" });
    this.renderer.setPixelRatio(Math.min(input.short ? 1 : 1.5, window.devicePixelRatio || 1));
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    host.appendChild(this.renderer.domElement);
    this.hud = document.createElement("div");
    this.hud.className = "cine-hud";
    host.appendChild(this.hud);
    // timeline (seconds)
    this.T = input.short
      ? { draw: 0.9, follow: 0.9, followEnd: 0.9, chase: 1.6, onboard: 2.2, boot: 2.2, show: 2.9, push: 3.6, release: 4.0, end: 4.4 }
      : { draw: 1.3, follow: 1.4, followEnd: 3.0, chase: 3.7, onboard: 4.3, boot: 4.3, show: 5.2, push: 6.1, release: 6.7, end: 7.3 };
  }

  async init() {
    const inp = this.input;
    this.path = buildPath(inp.outline);
    const span = Math.max(this.path.size.x, this.path.size.z);
    this.scene.background = new THREE.Color(inp.night ? 0x020409 : 0x050b14);
    this.scene.fog = new THREE.Fog(this.scene.background as THREE.Color, span * 1.6, span * 4.5);
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    this.scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    this.scene.environmentIntensity = inp.night ? 0.5 : 0.9;
    const sun = new THREE.DirectionalLight(inp.night ? 0xbfd4ff : 0xffe2b8, inp.night ? 1.0 : 2.0);
    sun.position.set(300, 600, 200);
    this.scene.add(sun, new THREE.HemisphereLight(0x8fb3ff, 0x101820, inp.night ? 0.4 : 0.8));
    this.scene.add(buildGround(span, inp.night));
    this.track = buildTrack(this.path, inp.night, inp.rain);
    this.scene.add(this.track.group);
    if (inp.night) this.scene.add(buildFloodlights(this.path));

    // the car, in the favourite's colours
    const built = await loadCar(inp.era);
    const paint = newPaint(inp.colors.primary, inp.colors.secondary, inp.colors.accent, built.L);
    const cg = carGroup(built, paint, "#15151e");
    this.wheels = cg.wheels;
    this.car.add(cg.group);
    // driver's eye: just behind the cockpit opening, under the halo
    const cockpit = new THREE.Box3();
    for (const b of built.buckets) if (b.part === "cockpit") {
      for (let i = 0; i < b.pos.length; i += 3) cockpit.expandByPoint(new THREE.Vector3(b.pos[i], b.pos[i + 1], b.pos[i + 2]));
    }
    if (!cockpit.isEmpty()) {
      const c = cockpit.getCenter(new THREE.Vector3());
      this.head.set(c.x - 0.1, Math.min(cockpit.max.y - 0.06, 0.95), 0);
    }
    // hide whatever sits in the driver's head (helmet, the model's own wheel) when onboard
    const cut = this.cutUniform, head = this.head;
    cg.group.traverse((o) => {
      const m = (o as THREE.Mesh).material as THREE.MeshStandardMaterial | undefined;
      if (!m) return;
      const prev = m.onBeforeCompile;
      m.onBeforeCompile = (sh, r) => {
        prev?.call(m, sh, r);
        sh.uniforms.uCut = cut;
        sh.uniforms.uHead = { value: head };
        if (!sh.vertexShader.includes("varying vec3 vCut;")) {
          sh.vertexShader = sh.vertexShader.replace("#include <common>", "#include <common>\nvarying vec3 vCut;").replace("#include <begin_vertex>", "#include <begin_vertex>\nvCut = position;");
          sh.fragmentShader = sh.fragmentShader.replace("#include <common>", "#include <common>\nvarying vec3 vCut;\nuniform float uCut;\nuniform vec3 uHead;").replace("#include <clipping_planes_fragment>", "#include <clipping_planes_fragment>\nif (uCut > 0.0 && distance(vCut, uHead) < uCut) discard;");
        }
      };
      const key = m.customProgramCacheKey?.() ?? "";
      m.customProgramCacheKey = () => key + "|cut";
    });
    // a brake light on the back
    const tail = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.06, 0.16), new THREE.MeshBasicMaterial({ color: new THREE.Color(3, 0.1, 0.05), toneMapped: false }));
    tail.position.set(-built.L / 2 + 0.05, 0.62, 0);
    tail.userData.blink = inp.rain;
    this.car.add(tail);
    this.scene.add(this.car);

    // the wheel sits in front of the driver and moves with the car
    this.screen = new Screen(inp.screen);
    this.sw = buildWheel(this.screen);
    this.sw.group.position.set(this.head.x + 0.42, this.head.y - 0.15, 0);
    this.sw.group.rotation.y = -Math.PI / 2; // face the driver (who looks along +x)
    this.sw.group.rotateX(-0.32);
    this.car.add(this.sw.group);

    // a glowing trail so the car is visible from high above
    const tg = new THREE.BufferGeometry().setFromPoints(Array.from({ length: 90 }, () => new THREE.Vector3()));
    this.trail = new THREE.Line(tg, new THREE.LineBasicMaterial({ color: new THREE.Color(inp.colors.primary).multiplyScalar(2.2), toneMapped: false, transparent: true, opacity: 0.9 }));
    this.trail.frustumCulled = false;
    this.scene.add(this.trail);
    const mg = new THREE.BufferGeometry();
    mg.setAttribute("position", new THREE.BufferAttribute(new Float32Array(3), 3));
    this.marker = new THREE.Points(mg, new THREE.PointsMaterial({ color: new THREE.Color(inp.colors.primary).multiplyScalar(2.5), size: 14, sizeAttenuation: false, toneMapped: false, transparent: true }));
    this.marker.frustumCulled = false;
    this.scene.add(this.marker);

    if (inp.rain) {
      const n = 2200, pos = new Float32Array(n * 6);
      const g = new THREE.BufferGeometry();
      g.setAttribute("position", new THREE.BufferAttribute(pos, 3));
      this.rain = new THREE.LineSegments(g, new THREE.LineBasicMaterial({ color: 0x9fc4ff, transparent: true, opacity: 0.45 }));
      this.rain.frustumCulled = false;
      this.rain.userData.seed = Array.from({ length: n }, () => [Math.random(), Math.random(), Math.random()]);
      this.scene.add(this.rain);
    }

    if (!inp.short) {
      this.composer = new EffectComposer(this.renderer);
      this.composer.addPass(new RenderPass(this.scene, this.camera));
      this.composer.addPass(new UnrealBloomPass(new THREE.Vector2(512, 512), 0.5, 0.45, 0.9));
      this.composer.addPass(new OutputPass());
    }
    this.s = this.path.len * 0.92; // start just before the line
    for (const m of this.track.drawn) m.geometry.setDrawRange(0, 0);
    window.addEventListener("resize", this.resize);
    this.resize();
  }

  private resize = () => {
    const w = this.host.clientWidth, h = this.host.clientHeight;
    this.renderer.setSize(w, h);
    this.composer?.setSize(w, h);
    this.camera.aspect = w / h;
    this.camera.fov = w / h < 1 ? 62 : 50;
    this.camera.updateProjectionMatrix();
  };

  start() {
    if (this.soundOn) this.engine.start();
    this.last = this.t0 = performance.now();
    this.raf = requestAnimationFrame(this.frame);
  }

  setSound(on: boolean) {
    this.soundOn = on;
    if (on) this.engine.start();
    else this.engine.set(0, false);
  }

  /** Camera for a rig, as position + look-at + up. */
  private rig(name: string, pose: Pose): { pos: THREE.Vector3; look: THREE.Vector3; up: THREE.Vector3 } {
    const { p, f } = pose;
    const up = new THREE.Vector3(0, 1, 0);
    const right = new THREE.Vector3().crossVectors(f, up).normalize();
    const span = Math.max(this.path.size.x, this.path.size.z / Math.max(0.6, this.camera.aspect));
    switch (name) {
      case "over": {
        const H = (span / 2) / Math.tan(THREE.MathUtils.degToRad(this.camera.fov / 2)) * 1.25;
        return { pos: new THREE.Vector3(0, H, 0.01), look: new THREE.Vector3(0, 0, 0), up: new THREE.Vector3(0, 0, -1) };
      }
      case "follow":
        return { pos: p.clone().add(new THREE.Vector3(0, 70, 0)), look: p.clone(), up: f.clone() };
      case "chase":
        return { pos: p.clone().addScaledVector(f, -8.5).add(new THREE.Vector3(0, 2.7, 0)), look: p.clone().addScaledVector(f, 14).add(new THREE.Vector3(0, 0.6, 0)), up };
      case "onboard": {
        const eye = this.car.localToWorld(this.head.clone().add(new THREE.Vector3(-0.12, 0.05, 0)));
        return { pos: eye, look: eye.clone().addScaledVector(f, 10).add(new THREE.Vector3(0, -1.5, 0)).addScaledVector(right, 0), up };
      }
      default: { // the wheel's screen, filling the view
        const scr = this.sw.screenMesh;
        const c = scr.getWorldPosition(new THREE.Vector3());
        const nrm = new THREE.Vector3(0, 0, 1).applyQuaternion(scr.getWorldQuaternion(new THREE.Quaternion()));
        const h = 0.063 / 2 / Math.tan(THREE.MathUtils.degToRad(this.camera.fov / 2));
        const w = 0.112 / 2 / Math.tan(THREE.MathUtils.degToRad(this.camera.fov / 2)) / this.camera.aspect;
        const d = Math.max(h, w) * 0.98;
        const scrUp = new THREE.Vector3(0, 1, 0).applyQuaternion(scr.getWorldQuaternion(new THREE.Quaternion()));
        return { pos: c.clone().addScaledVector(nrm, d), look: c, up: scrUp };
      }
    }
  }

  private place(a: ReturnType<Cinematic["rig"]>, b: ReturnType<Cinematic["rig"]>, k: number) {
    const pos = a.pos.clone().lerp(b.pos, k);
    const look = a.look.clone().lerp(b.look, k);
    const up = a.up.clone().lerp(b.up, k).normalize();
    this.camera.position.copy(pos);
    this.camera.up.copy(up);
    this.camera.lookAt(look);
  }

  private frame = (now: number) => {
    const dt = Math.min(0.05, (now - this.last) / 1000);
    this.last = now;
    // the film keeps its length even if frames are slow
    this.t = (now - this.t0) / 1000;
    const t = this.t, T = this.T;

    // car speed: fast-forward while we watch from above, real speed close up
    const scale = 1 + 4 * (1 - smooth(T.follow, T.chase, t));
    const pose0 = poseAt(this.path, this.s);
    this.s += pose0.v * dt * scale;
    const pose = poseAt(this.path, this.s);
    this.car.position.copy(pose.p);
    this.car.rotation.y = Math.atan2(-pose.f.z, pose.f.x);
    this.wheelAngle += (pose.v / 0.36) * dt * scale;
    for (const w of this.wheels) {
      w.mesh.rotation.z = -this.wheelAngle;
      const rc = w.centre.clone().applyAxisAngle(new THREE.Vector3(0, 0, 1), -this.wheelAngle);
      w.mesh.position.copy(w.centre.clone().sub(rc));
    }
    this.car.updateMatrixWorld(true);

    // the track draws itself
    const drawn = Math.floor(this.track.count * smooth(0, T.draw, t) / 6) * 6;
    for (const m of this.track.drawn) m.geometry.setDrawRange(0, drawn);

    // trail behind the car (only from above)
    this.trailPts.unshift(pose.p.clone().setY(0.4));
    if (this.trailPts.length > 90) this.trailPts.pop();
    const tp = this.trail.geometry.getAttribute("position") as THREE.BufferAttribute;
    for (let i = 0; i < 90; i++) { const q = this.trailPts[Math.min(i, this.trailPts.length - 1)]; tp.setXYZ(i, q.x, q.y, q.z); }
    tp.needsUpdate = true;
    (this.trail.material as THREE.LineBasicMaterial).opacity = 0.9 * (1 - smooth(T.followEnd, T.chase, t));
    const mk = this.marker.geometry.getAttribute("position") as THREE.BufferAttribute;
    mk.setXYZ(0, pose.p.x, 3, pose.p.z);
    mk.needsUpdate = true;
    (this.marker.material as THREE.PointsMaterial).opacity = 1 - smooth(T.follow, T.follow + 0.8, t);

    // camera: overhead -> follow -> chase -> onboard -> into the screen
    const R = (n: string) => this.rig(n, pose);
    if (t < T.follow) this.place(R("over"), R("over"), 0);
    else if (t < T.followEnd + 0.01 && T.followEnd > T.follow) this.place(R("over"), R("follow"), smooth(T.follow, T.follow + 1.0, t));
    else if (t < T.chase) this.place(T.followEnd > T.follow ? R("follow") : R("over"), R("chase"), smooth(T.followEnd, T.chase, t));
    else if (t < T.onboard) this.place(R("chase"), R("onboard"), smooth(T.chase, T.onboard, t));
    else if (t < T.push) this.place(R("onboard"), R("onboard"), 0);
    else this.place(R("onboard"), R("screen"), smooth(T.push, T.release, t));
    this.cutUniform.value = t > T.chase + 0.3 ? 0.32 : 0;

    // wheel screen: boot, then the forecast
    const boot = smooth(T.boot, T.show, t);
    const show = smooth(T.show - 0.15, T.show + 0.35, t);
    const gear = boot < 0.35 ? 0 : Math.min(8, 1 + Math.floor(pose.v / 12));
    if (t > T.boot - 0.1) this.screen.draw(boot, show, gear);
    const rpm = (pose.v % 12) / 12;
    this.sw.leds.forEach((m, i) => {
      const on = t < T.show ? boot * 15 * 1.3 > i : rpm * 15 > i;
      (m.material as THREE.MeshBasicMaterial).color.copy(m.userData.col).multiplyScalar(on ? 2.2 : 0.08);
    });

    // rain streaks around the camera
    if (this.rain) {
      const pa = this.rain.geometry.getAttribute("position") as THREE.BufferAttribute;
      const seeds = this.rain.userData.seed as number[][];
      const c = this.camera.position;
      const box = Math.max(6, Math.min(400, c.y * 0.8));
      for (let i = 0; i < seeds.length; i++) {
        const sd = seeds[i];
        const y = ((sd[1] * box * 2 - t * 40 * (0.8 + sd[2])) % (box * 2) + box * 2) % (box * 2) - box;
        const x = c.x + (sd[0] - 0.5) * box * 2, z = c.z + (sd[2] - 0.5) * box * 2;
        pa.setXYZ(i * 2, x, c.y + y, z);
        pa.setXYZ(i * 2 + 1, x, c.y + y - box * 0.03, z);
      }
      pa.needsUpdate = true;
    }

    // HUD (from the chase view on)
    const hudOn = t > T.chase - 0.4 && t < T.push;
    this.hud.style.opacity = hudOn ? "1" : "0";
    if (hudOn) {
      const kmh = Math.round(pose.v * 3.6);
      const lapT = (this.s % this.path.len) / this.path.len;
      const sector = lapT < 1 / 3 ? 1 : lapT < 2 / 3 ? 2 : 3;
      this.hud.innerHTML = `<div class="cine-speed"><b>${kmh}</b><span>km/h</span></div><div class="cine-gear">${gear || "N"}</div><div class="cine-sectors">${[1, 2, 3].map((k) => `<i class="${k < sector ? "done" : k === sector ? "now" : ""}"></i>`).join("")}</div>`;
    }

    this.engine.set(Math.min(1, pose.v / 92), this.soundOn && t > T.chase - 0.5 && t < T.release);

    if (!this.released && t >= T.release) { this.released = true; this.hooks.onRelease(); }
    if (!this.finished && t >= T.end) { this.finished = true; this.hooks.onDone(); return; }

    if (this.composer) this.composer.render();
    else this.renderer.render(this.scene, this.camera);
    this.raf = requestAnimationFrame(this.frame);
  };

  dispose() {
    cancelAnimationFrame(this.raf);
    window.removeEventListener("resize", this.resize);
    this.engine.stop();
    this.scene.traverse((o) => {
      const m = o as THREE.Mesh;
      m.geometry?.dispose?.();
      const mat = m.material as THREE.Material | THREE.Material[] | undefined;
      if (Array.isArray(mat)) mat.forEach((x) => x.dispose()); else mat?.dispose?.();
    });
    this.composer?.dispose();
    this.renderer.dispose();
    this.renderer.domElement.remove();
    this.hud.remove();
  }
}
