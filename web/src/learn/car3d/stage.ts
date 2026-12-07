// The 3D car stage: loads a car, cuts it into parts (parts.ts), and animates them coming
// apart, being picked and glowing. Plain three.js; React only drives it (CarExplorer.tsx).
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { MeshoptDecoder } from "three/examples/jsm/libs/meshopt_decoder.module.js";
import { CARS, CORNERED, EXPLODE, type Era, type PartId, SIDED, type Wheel, classify, wholeMesh } from "./parts";

interface Bucket { part: PartId; tone: PartId; side: number; corner: number; pos: Float32Array; nrm: Float32Array }
interface Built { era: Era; buckets: Bucket[]; L: number; H: number; W: number; wheels: Wheel[] }

const cache = new Map<Era, Promise<Built>>();

function loadCar(era: Era): Promise<Built> {
  let p = cache.get(era);
  if (!p) {
    p = build(era);
    cache.set(era, p);
    p.catch(() => cache.delete(era));
  }
  return p;
}

async function build(era: Era): Promise<Built> {
  const cfg = CARS[era];
  const loader = new GLTFLoader();
  loader.setMeshoptDecoder(MeshoptDecoder);
  const gltf = await loader.loadAsync(cfg.file);
  const root = gltf.scene;
  root.updateMatrixWorld(true);

  // model axes -> car frame (x forward, y up, z = x cross y)
  const ex = new THREE.Vector3().setComponent(cfg.forward[0], cfg.forward[1]);
  const ey = new THREE.Vector3().setComponent(cfg.up[0], cfg.up[1]);
  const ez = new THREE.Vector3().crossVectors(ex, ey);
  const axes = new THREE.Matrix4().set(
    ex.x, ex.y, ex.z, 0,
    ey.x, ey.y, ey.z, 0,
    ez.x, ez.y, ez.z, 0,
    0, 0, 0, 1,
  );

  interface Src { name: string; pos: Float32Array; nrm: Float32Array; idx: Uint32Array }
  const srcs: Src[] = [];
  const lo = new THREE.Vector3(Infinity, Infinity, Infinity);
  const hi = new THREE.Vector3(-Infinity, -Infinity, -Infinity);
  const v = new THREE.Vector3();
  const n = new THREE.Vector3();
  root.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh) return;
    const name = mesh.name || mesh.parent?.name || "";
    if (cfg.byName(name) === "drop") return;
    const g = mesh.geometry as THREE.BufferGeometry;
    const P = g.getAttribute("position");
    const N = g.getAttribute("normal");
    const index = g.getIndex();
    const m = new THREE.Matrix4().multiplyMatrices(axes, mesh.matrixWorld);
    const nm = new THREE.Matrix3().getNormalMatrix(m);
    const pos = new Float32Array(P.count * 3);
    const nrm = new Float32Array(P.count * 3);
    for (let k = 0; k < P.count; k++) {
      v.fromBufferAttribute(P, k).applyMatrix4(m);
      pos[k * 3] = v.x; pos[k * 3 + 1] = v.y; pos[k * 3 + 2] = v.z;
      lo.min(v); hi.max(v);
      if (N) n.fromBufferAttribute(N, k).applyMatrix3(nm).normalize();
      else n.set(0, 1, 0);
      nrm[k * 3] = n.x; nrm[k * 3 + 1] = n.y; nrm[k * 3 + 2] = n.z;
    }
    const idx = index ? Uint32Array.from(index.array as ArrayLike<number>) : Uint32Array.from({ length: P.count }, (_, i) => i);
    srcs.push({ name, pos, nrm, idx });
  });

  // scale to real size, road at y = 0, centred
  const s = cfg.length / (hi.x - lo.x);
  const cx = (hi.x + lo.x) / 2, cz = (hi.z + lo.z) / 2;
  for (const src of srcs)
    for (let i = 0; i < src.pos.length; i += 3) {
      src.pos[i] = (src.pos[i] - cx) * s;
      src.pos[i + 1] = (src.pos[i + 1] - lo.y) * s;
      src.pos[i + 2] = (src.pos[i + 2] - cz) * s;
    }
  const L = cfg.length, H = (hi.y - lo.y) * s, W = (hi.z - lo.z) * s;
  const U = (x: number) => (L / 2 - x) / L; // 0 at the nose
  const boxOf = (src: Src, verts: Iterable<number>) => {
    let u0 = 1, u1 = 0, w0 = 1, w1 = -1, h0 = 1, h1 = 0;
    for (const k of verts) {
      const u = U(src.pos[k * 3]), h = src.pos[k * 3 + 1] / H, w = src.pos[k * 3 + 2] / (W / 2);
      u0 = Math.min(u0, u); u1 = Math.max(u1, u); h0 = Math.min(h0, h); h1 = Math.max(h1, h);
      w0 = Math.min(w0, w); w1 = Math.max(w1, w);
    }
    return { u0, u1, w0, w1, h0, h1 };
  };
  const allVerts = (src: Src) => ({ [Symbol.iterator]: function* () { for (let k = 0; k < src.pos.length / 3; k++) yield k; } });

  // decide whole meshes first
  const whole = srcs.map((src) => {
    const byName = cfg.byName(src.name);
    if (byName && byName !== "drop") return byName;
    return wholeMesh(boxOf(src, allVerts(src)));
  });

  // the wheels: front and rear centres and radius, from the wheel meshes
  const wheels: Wheel[] = [];
  for (const front of [true, false]) {
    let hMin = Infinity, hMax = -Infinity, uS = 0, k = 0;
    srcs.forEach((src, i) => {
      if (whole[i] !== "wheels") return;
      for (let j = 0; j < src.pos.length; j += 3) {
        const u = U(src.pos[j]);
        if (u < 0.5 !== front) continue;
        hMin = Math.min(hMin, src.pos[j + 1]); hMax = Math.max(hMax, src.pos[j + 1]);
        uS += u; k++;
      }
    });
    if (k) wheels.push({ u: uS / k, h: (hMin + hMax) / 2 / H, r: (hMax - hMin) / 2 });
  }

  // cut into buckets (part + side + corner + colour). A mesh to split is first broken into
  // its loose pieces (wing elements, halo, arms are usually separate shells); small pieces
  // go whole to the part where they sit, only big shells are cut triangle by triangle and
  // keep one colour so no jagged seams show.
  const acc = new Map<string, { part: PartId; tone: PartId; side: number; corner: number; pos: number[]; nrm: number[] }>();
  const put = (src: Src, t: number, part: PartId, tone: PartId) => {
    const p = src.pos;
    let x = 0, z = 0, uu = 0;
    for (let q = 0; q < 3; q++) { const k = src.idx[t * 3 + q]; x += p[k * 3]; z += p[k * 3 + 2]; }
    x /= 3; z /= 3; uu = U(x);
    const side = SIDED.has(part) ? (z >= 0 ? 1 : -1) : 0;
    const corner = CORNERED.has(part) ? (uu < 0.5 ? 1 : -1) : 0;
    const key = `${part}|${tone}|${side}|${corner}`;
    let b = acc.get(key);
    if (!b) { b = { part, tone, side, corner, pos: [], nrm: [] }; acc.set(key, b); }
    for (let q = 0; q < 3; q++) {
      const k = src.idx[t * 3 + q];
      b.pos.push(p[k * 3], p[k * 3 + 1], p[k * 3 + 2]);
      b.nrm.push(src.nrm[k * 3], src.nrm[k * 3 + 1], src.nrm[k * 3 + 2]);
    }
  };
  const triPart = (src: Src, t: number) => {
    let x = 0, y = 0, z = 0;
    for (let q = 0; q < 3; q++) { const k = src.idx[t * 3 + q]; x += src.pos[k * 3]; y += src.pos[k * 3 + 1]; z += src.pos[k * 3 + 2]; }
    return classify(U(x / 3), y / 3 / H, z / 3 / (W / 2), wheels, H, L);
  };
  srcs.forEach((src, i) => {
    const tris = src.idx.length / 3;
    if (whole[i] !== "split") {
      for (let t = 0; t < tris; t++) put(src, t, whole[i] as PartId, whole[i] as PartId);
      return;
    }
    // loose pieces (union-find over shared vertices)
    const parent = Uint32Array.from({ length: src.pos.length / 3 }, (_, k) => k);
    const find = (a: number): number => { while (parent[a] !== a) { parent[a] = parent[parent[a]]; a = parent[a]; } return a; };
    for (let t = 0; t < tris; t++) {
      const a = find(src.idx[t * 3]), b = find(src.idx[t * 3 + 1]), c = find(src.idx[t * 3 + 2]);
      parent[b] = a; parent[find(c)] = a;
    }
    const groups = new Map<number, number[]>();
    for (let t = 0; t < tris; t++) {
      const r = find(src.idx[t * 3]);
      let g = groups.get(r);
      if (!g) { g = []; groups.set(r, g); }
      g.push(t);
    }
    for (const g of groups.values()) {
      const verts = new Set<number>();
      for (const t of g) for (let q = 0; q < 3; q++) verts.add(src.idx[t * 3 + q]);
      const bx = boxOf(src, verts);
      const big = bx.u1 - bx.u0 > 0.4 || (bx.w1 - bx.w0 > 1.2 && bx.u1 - bx.u0 > 0.25);
      if (!big) {
        const part = classify((bx.u0 + bx.u1) / 2, (bx.h0 + bx.h1) / 2, (bx.w0 + bx.w1) / 2, wheels, H, L);
        // a piece spanning both sides sits in the middle
        for (const t of g) put(src, t, part, part);
        continue;
      }
      const parts = g.map((t) => triPart(src, t));
      const count = new Map<PartId, number>();
      for (const pt of parts) count.set(pt, (count.get(pt) ?? 0) + 1);
      const tone = [...count.entries()].sort((a, b) => b[1] - a[1])[0][0];
      g.forEach((t, j) => put(src, t, parts[j], tone));
    }
  });
  const buckets = [...acc.values()].map((b) => ({ part: b.part, tone: b.tone, side: b.side, corner: b.corner, pos: new Float32Array(b.pos), nrm: new Float32Array(b.nrm) }));
  return { era, buckets, L, H, W, wheels };
}

// ------------------------------------------------------------------ looks

const PALETTE: Record<PartId, { color: number; metal: number; rough: number }> = {
  bodywork: { color: 0xe8ebf0, metal: 0.35, rough: 0.3 },
  nose: { color: 0xe8ebf0, metal: 0.35, rough: 0.3 },
  sidepods: { color: 0xdfe3ea, metal: 0.35, rough: 0.32 },
  cockpit: { color: 0x2a2e36, metal: 0.4, rough: 0.4 },
  floor: { color: 0x1c1f25, metal: 0.25, rough: 0.55 },
  frontwing: { color: 0x22252c, metal: 0.3, rough: 0.45 },
  rearwing: { color: 0x22252c, metal: 0.3, rough: 0.45 },
  wheels: { color: 0x141518, metal: 0.1, rough: 0.85 },
  brakes: { color: 0x9aa0aa, metal: 0.85, rough: 0.3 },
  suspension: { color: 0x2b2f37, metal: 0.4, rough: 0.45 },
  powerunit: { color: 0x7fd3ff, metal: 0, rough: 1 },
};
const GLOW = new THREE.Color(0xe10600);

export interface Label { id: string; text: string; at: THREE.Vector3 }

interface Live { mesh: THREE.Mesh; mat: THREE.MeshStandardMaterial; part: PartId; dir: THREE.Vector3; cur: THREE.Vector3; to: THREE.Vector3; op: number; opTo: number }

export interface StageOptions {
  onPick: (part: PartId | null) => void;
  onLoad?: (era: Era) => void;
  interactive?: boolean;
}

export class CarStage {
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera(32, 1, 0.05, 100);
  private controls: OrbitControls;
  private car = new THREE.Group();
  private pu = new THREE.Group();
  private live: Live[] = [];
  private leaving: Live[] = [];
  private era: Era | null = null;
  private built: Built | null = null;
  private selected: PartId | null = null;
  private hovered: PartId | null = null;
  private exploded = false;
  private raf = 0;
  private visible = true;
  private last = performance.now();
  private idle = 0;
  private t = 0;
  private ro: ResizeObserver;
  private io: IntersectionObserver;
  private ray = new THREE.Raycaster();
  private camTo: { target: THREE.Vector3; pos: THREE.Vector3 } | null = null;
  private labels: HTMLDivElement;
  private labelEls = new Map<string, HTMLDivElement>();
  private puLabels: Label[] = [];
  private still: boolean;
  private down: { x: number; y: number } | null = null;

  constructor(private host: HTMLElement, private opts: StageOptions) {
    this.still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    this.renderer.setPixelRatio(Math.min(1.75, window.devicePixelRatio || 1));
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.05;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    host.appendChild(this.renderer.domElement);
    this.labels = document.createElement("div");
    this.labels.className = "car3d-labels";
    host.appendChild(this.labels);

    const pmrem = new THREE.PMREMGenerator(this.renderer);
    this.scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    const key = new THREE.DirectionalLight(0xffffff, 1.6);
    key.position.set(3, 6, 4);
    this.scene.add(key);
    const rim = new THREE.DirectionalLight(0x7fd3ff, 1.2);
    rim.position.set(-4, 2, -5);
    this.scene.add(rim);
    this.scene.add(this.floor());
    this.scene.add(this.car);
    this.scene.add(this.pu);

    this.camera.position.set(5.8, 2.7, 6.6);
    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.08;
    this.controls.minDistance = 2.2;
    this.controls.maxDistance = 12;
    this.controls.maxPolarAngle = Math.PI * 0.49;
    this.controls.target.set(0, 0.45, 0);
    this.controls.enablePan = false;
    this.controls.enableZoom = opts.interactive !== false;
    this.controls.addEventListener("start", () => { this.idle = 0; this.camTo = null; });

    const el = this.renderer.domElement;
    el.addEventListener("pointerdown", (e) => { this.down = { x: e.clientX, y: e.clientY }; });
    el.addEventListener("pointerup", (e) => {
      if (!this.down) return;
      const moved = Math.hypot(e.clientX - this.down.x, e.clientY - this.down.y);
      this.down = null;
      if (moved < 6) this.opts.onPick(this.pick(e));
    });
    el.addEventListener("pointermove", (e) => {
      if (e.buttons) return;
      const p = this.pick(e);
      if (p !== this.hovered) { this.hovered = p; el.style.cursor = p ? "pointer" : "grab"; }
    });
    el.addEventListener("pointerleave", () => { this.hovered = null; });

    this.ro = new ResizeObserver(() => this.resize());
    this.ro.observe(host);
    this.io = new IntersectionObserver(([e]) => {
      this.visible = e.isIntersecting;
      if (this.visible && !this.raf) { this.last = performance.now(); this.raf = requestAnimationFrame(this.frame); }
    });
    this.io.observe(host);
    this.resize();
    this.raf = requestAnimationFrame(this.frame);
  }

  private floor() {
    const g = new THREE.Group();
    // soft shadow under the car
    const c = document.createElement("canvas");
    c.width = c.height = 256;
    const x = c.getContext("2d")!;
    const grd = x.createRadialGradient(128, 128, 10, 128, 128, 128);
    grd.addColorStop(0, "rgba(0,0,0,0.7)");
    grd.addColorStop(1, "rgba(0,0,0,0)");
    x.fillStyle = grd;
    x.fillRect(0, 0, 256, 256);
    const shadow = new THREE.Mesh(
      new THREE.PlaneGeometry(7, 3.2),
      new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(c), transparent: true, depthWrite: false }),
    );
    shadow.rotation.x = -Math.PI / 2;
    shadow.position.y = 0.002;
    g.add(shadow);
    // blueprint grid fading out
    const grid = new THREE.GridHelper(24, 48, 0x2f6c9a, 0x183650);
    const gm = grid.material as THREE.Material;
    gm.transparent = true;
    gm.opacity = 0.45;
    g.add(grid);
    return g;
  }

  private resize() {
    const r = this.host.getBoundingClientRect();
    if (!r.width || !r.height) return;
    this.renderer.setSize(r.width, r.height, false);
    this.camera.aspect = r.width / r.height;
    // narrow screens: step back so the whole car fits
    this.camera.fov = r.width / r.height < 1 ? 46 : 32;
    this.camera.updateProjectionMatrix();
  }

  async setEra(era: Era) {
    if (era === this.era) return;
    this.era = era;
    const built = await loadCar(era);
    if (this.era !== era) return; // switched again meanwhile
    // the old car flies apart and fades
    for (const l of this.live) {
      l.to.copy(l.dir).multiplyScalar(1.6);
      l.opTo = 0;
      this.leaving.push(l);
    }
    this.live = [];
    this.built = built;
    for (const b of built.buckets) {
      const geo = new THREE.BufferGeometry();
      geo.setAttribute("position", new THREE.BufferAttribute(b.pos, 3));
      geo.setAttribute("normal", new THREE.BufferAttribute(b.nrm, 3));
      geo.computeBoundingSphere();
      const pal = PALETTE[b.tone];
      const mat = new THREE.MeshStandardMaterial({
        color: pal.color, metalness: pal.metal, roughness: pal.rough, side: THREE.DoubleSide,
        transparent: true, opacity: 0, emissive: new THREE.Color(0x000000),
      });
      const mesh = new THREE.Mesh(geo, mat);
      mesh.userData.part = b.part;
      const e = EXPLODE[b.part];
      const dir = new THREE.Vector3(e[0] * (b.corner || 1) * (b.part === "wheels" ? 1 : 1), e[1], e[2] * (b.side || 1));
      if (b.corner && b.part !== "wheels") dir.x += 0.15 * b.corner;
      const l: Live = { mesh, mat, part: b.part, dir, cur: dir.clone().multiplyScalar(1.4), to: new THREE.Vector3(), op: 0, opTo: 1 };
      mesh.position.copy(l.cur);
      this.car.add(mesh);
      this.live.push(l);
    }
    this.buildPowerUnit(built);
    this.applyTargets();
    this.opts.onLoad?.(era);
  }

  /** The engine parts are not in the models: a glowing see-through layout inside the car. */
  private buildPowerUnit(b: Built) {
    this.pu.clear();
    this.puLabels = [];
    const rear = b.wheels.find((w) => w.u > 0.5)?.u ?? 0.8;
    const X = (u: number) => b.L / 2 - u * b.L;
    const mk = (id: string, text: string, geo: THREE.BufferGeometry, u: number, y: number, color: number) => {
      const mat = new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.55, depthWrite: false, blending: THREE.AdditiveBlending });
      const m = new THREE.Mesh(geo, mat);
      m.position.set(X(u), y, 0);
      const edges = new THREE.LineSegments(new THREE.EdgesGeometry(geo), new THREE.LineBasicMaterial({ color, transparent: true, opacity: 0.9 }));
      m.add(edges);
      this.pu.add(m);
      this.puLabels.push({ id, text, at: m.position.clone().add(new THREE.Vector3(0, 0.22, 0)) });
      return m;
    };
    const span = rear - 0.42;
    mk("tank", "Fuel tank", new THREE.BoxGeometry(0.42, 0.42, 0.62), 0.45, 0.38, 0xffd25a);
    mk("battery", "Battery (energy store)", new THREE.BoxGeometry(0.4, 0.09, 0.5), 0.45, 0.1, 0x3fe39b);
    mk("ice", "V6 turbo engine", new THREE.BoxGeometry(span * b.L * 0.42, 0.4, 0.5), 0.42 + span * 0.36, 0.36, 0xff6b4a);
    mk("mguk", b.era === "2026" ? "MGU-K (350 kW)" : "MGU-K (120 kW)", new THREE.CylinderGeometry(0.08, 0.08, 0.22, 18).rotateX(Math.PI / 2), 0.42 + span * 0.26, 0.18, 0x7fd3ff);
    const turbo = mk("turbo", "Turbocharger", new THREE.CylinderGeometry(0.09, 0.09, 0.18, 18).rotateZ(Math.PI / 2), 0.42 + span * 0.62, 0.48, 0xff9d4a);
    if (b.era !== "2026") {
      const h = mk("mguh", "MGU-H (on the turbo)", new THREE.CylinderGeometry(0.065, 0.065, 0.14, 18).rotateZ(Math.PI / 2), 0.42 + span * 0.7, 0.48, 0xc58bff);
      h.position.x = turbo.position.x - 0.16;
    }
    mk("gearbox", "8-speed gearbox", new THREE.BoxGeometry(span * b.L * 0.34, 0.24, 0.3), 0.42 + span * 0.82, 0.26, 0x9aa0aa);
    this.pu.visible = false;
  }

  select(part: PartId | null) {
    this.selected = part;
    this.applyTargets();
    this.frameCamera();
  }

  setExploded(on: boolean) {
    this.exploded = on;
    this.applyTargets();
    this.frameCamera();
  }

  private applyTargets() {
    const sel = this.selected;
    for (const l of this.live) {
      let k = this.exploded ? 1 : 0;
      if (sel === "powerunit") k = l.part === "bodywork" || l.part === "sidepods" || l.part === "cockpit" ? 0.9 : 0;
      else if (sel) k = l.part === sel ? 1.25 : this.exploded ? 0.6 : 0.25;
      l.to.copy(l.dir).multiplyScalar(k);
      const ghost = sel && sel !== "powerunit" && l.part !== sel;
      const puGhost = sel === "powerunit";
      l.opTo = ghost ? 0.13 : puGhost ? 0.22 : 1;
      l.mat.depthWrite = !(ghost || puGhost);
    }
    this.pu.visible = sel === "powerunit";
    this.labelEls.forEach((el) => el.remove());
    this.labelEls.clear();
    if (sel === "powerunit")
      for (const lb of this.puLabels) {
        const el = document.createElement("div");
        el.className = "car3d-label";
        el.textContent = lb.text;
        this.labels.appendChild(el);
        this.labelEls.set(lb.id, el);
      }
  }

  private frameCamera() {
    const sel = this.selected;
    if (!this.built) return;
    if (!sel) {
      this.camTo = { target: new THREE.Vector3(0, this.exploded ? 0.6 : 0.45, 0), pos: new THREE.Vector3(5.8, 2.7, 6.6).multiplyScalar(this.exploded ? 1.3 : 1) };
      return;
    }
    // centre on where the part will be once it has moved out
    const box = new THREE.Box3();
    for (const l of this.live)
      if (l.part === sel) {
        l.mesh.geometry.computeBoundingBox();
        const b = l.mesh.geometry.boundingBox!.clone().translate(l.to);
        box.union(b);
      }
    if (sel === "powerunit") box.setFromObject(this.pu.children.length ? (this.pu.visible = true, this.pu) : this.car);
    const c = box.getCenter(new THREE.Vector3());
    const size = box.getSize(new THREE.Vector3()).length();
    const dir = this.camera.position.clone().sub(this.controls.target).normalize();
    if (dir.y < 0.25) dir.y = 0.35;
    dir.normalize();
    const dist = Math.max(2.4, Math.min(8, size * 1.35 + 1.2));
    this.camTo = { target: c, pos: c.clone().add(dir.multiplyScalar(dist)) };
  }

  private pick(e: PointerEvent): PartId | null {
    const r = this.renderer.domElement.getBoundingClientRect();
    const p = new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
    this.ray.setFromCamera(p, this.camera);
    const hit = this.ray.intersectObjects(this.live.map((l) => l.mesh), false)[0];
    return (hit?.object.userData.part as PartId) ?? null;
  }

  private frame = (now: number) => {
    this.raf = 0;
    if (!this.visible) return;
    const dt = Math.min(0.05, (now - this.last) / 1000);
    this.last = now;
    this.t += dt;
    this.idle += dt;
    const k = this.still ? 1 : 1 - Math.exp(-dt * 5.5);
    const step = (l: Live) => {
      l.cur.lerp(l.to, k);
      l.mesh.position.copy(l.cur);
      l.op += (l.opTo - l.op) * k;
      l.mat.opacity = l.op;
      l.mesh.visible = l.op > 0.01;
    };
    for (const l of this.live) {
      step(l);
      const glow = l.part === this.selected && this.selected !== "powerunit";
      const hover = l.part === this.hovered && !glow;
      l.mat.emissive.copy(GLOW).multiplyScalar(glow ? 0.35 + 0.25 * Math.sin(this.t * 3) : hover ? 0.18 : 0);
    }
    this.leaving = this.leaving.filter((l) => {
      step(l);
      if (l.op < 0.02) { this.car.remove(l.mesh); l.mesh.geometry.dispose(); l.mat.dispose(); return false; }
      return true;
    });
    if (this.camTo) {
      this.controls.target.lerp(this.camTo.target, k * 0.8);
      this.camera.position.lerp(this.camTo.pos, k * 0.8);
      if (this.camera.position.distanceTo(this.camTo.pos) < 0.01) this.camTo = null;
    }
    // slow turn when nobody is touching it
    this.controls.autoRotate = !this.still && this.idle > 4 && !this.camTo;
    this.controls.autoRotateSpeed = 0.6;
    this.controls.update();
    this.renderer.render(this.scene, this.camera);

    if (this.labelEls.size) {
      const r = this.renderer.domElement.getBoundingClientRect();
      for (const lb of this.puLabels) {
        const el = this.labelEls.get(lb.id);
        if (!el) continue;
        const p = lb.at.clone().project(this.camera);
        el.style.transform = `translate(${((p.x + 1) / 2) * r.width}px, ${((1 - p.y) / 2) * r.height}px) translate(-50%, -100%)`;
        el.style.opacity = p.z < 1 ? "1" : "0";
      }
    }
    this.raf = requestAnimationFrame(this.frame);
  };

  dispose() {
    cancelAnimationFrame(this.raf);
    this.ro.disconnect();
    this.io.disconnect();
    this.controls.dispose();
    for (const l of [...this.live, ...this.leaving]) { l.mesh.geometry.dispose(); l.mat.dispose(); }
    this.renderer.dispose();
    this.renderer.domElement.remove();
    this.labels.remove();
  }
}
