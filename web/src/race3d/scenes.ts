// Small 3D scenes for the pages: the race's track with its weather, and a podium of cars.
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";
import { buildPath, buildTrack, poseAt } from "../intro/film";
import type { Era } from "../learn/car3d/parts";
import { carGroup, loadCar, newPaint } from "../learn/car3d/stage";

abstract class Mini {
  protected renderer: THREE.WebGLRenderer;
  protected scene = new THREE.Scene();
  protected camera = new THREE.PerspectiveCamera(35, 1, 0.1, 20000);
  protected controls: OrbitControls;
  private raf = 0;
  private visible = true;
  private ro: ResizeObserver;
  private io: IntersectionObserver;
  protected t = 0;
  private last = performance.now();
  protected still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  constructor(protected host: HTMLElement) {
    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    this.renderer.setPixelRatio(Math.min(1.5, window.devicePixelRatio || 1));
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    host.appendChild(this.renderer.domElement);
    const pm = new THREE.PMREMGenerator(this.renderer);
    this.scene.environment = pm.fromScene(new RoomEnvironment(), 0.04).texture;
    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.enablePan = false;
    this.controls.autoRotate = !this.still;
    this.controls.autoRotateSpeed = 0.5;
    this.ro = new ResizeObserver(() => this.resize());
    this.ro.observe(host);
    this.io = new IntersectionObserver(([e]) => { this.visible = e.isIntersecting; if (this.visible && !this.raf) { this.last = performance.now(); this.raf = requestAnimationFrame(this.frame); } });
    this.io.observe(host);
    this.resize();
  }

  protected resize() {
    const r = this.host.getBoundingClientRect();
    if (!r.width || !r.height) return;
    this.renderer.setSize(r.width, r.height, false);
    this.camera.aspect = r.width / r.height;
    this.camera.updateProjectionMatrix();
  }

  protected abstract tick(dt: number): void;

  start() { this.raf = requestAnimationFrame(this.frame); }

  private frame = (now: number) => {
    this.raf = 0;
    if (!this.visible) return;
    // the opening is playing on top: don't compete with it for the graphics card
    if (document.documentElement.classList.contains("lights-on")) {
      setTimeout(() => { if (!this.raf) { this.last = performance.now(); this.raf = requestAnimationFrame(this.frame); } }, 300);
      return;
    }
    const dt = Math.min(0.05, (now - this.last) / 1000);
    this.last = now;
    this.t += dt;
    this.tick(this.still ? 0 : dt);
    this.controls.update();
    this.renderer.render(this.scene, this.camera);
    this.raf = requestAnimationFrame(this.frame);
  };

  dispose() {
    cancelAnimationFrame(this.raf);
    this.ro.disconnect();
    this.io.disconnect();
    this.controls.dispose();
    this.renderer.dispose();
    this.renderer.domElement.remove();
  }
}

/** The circuit in 3D, tilted, with a car (a glowing dot) lapping it, and the weekend's
 *  weather: rain falling, heat shimmer, or floodlights at night. */
export class TrackScene extends Mini {
  private path: ReturnType<typeof buildPath>;
  private s = 0;
  private dot: THREE.Mesh;
  private rain: THREE.LineSegments | null = null;
  private haze: THREE.Mesh | null = null;
  private span: number;

  constructor(host: HTMLElement, outline: { x: number[]; y: number[] }, opts: { wet: boolean; hot: boolean; night: boolean; color: string }) {
    super(host);
    this.path = buildPath(outline);
    this.span = Math.max(this.path.size.x, this.path.size.z);
    this.scene.add(new THREE.HemisphereLight(0xbfd4ff, 0x101820, 1.2));
    const tr = buildTrack(this.path, opts.night, opts.wet);
    this.scene.add(tr.group);
    if (opts.night) this.scene.background = null; // night: the edge lights carry it
    const base = new THREE.Mesh(new THREE.CircleGeometry(this.span * 0.75, 64), new THREE.MeshStandardMaterial({ color: 0x0b1220, roughness: 0.9, transparent: true, opacity: 0.7 }));
    base.rotation.x = -Math.PI / 2;
    base.position.y = -0.5;
    this.scene.add(base);
    this.dot = new THREE.Mesh(new THREE.SphereGeometry(this.span * 0.012, 16, 12), new THREE.MeshBasicMaterial({ color: new THREE.Color(opts.color).multiplyScalar(1.6), toneMapped: false }));
    this.scene.add(this.dot);
    const glow = new THREE.PointLight(new THREE.Color(opts.color), 3, this.span * 0.15, 1);
    this.dot.add(glow);
    if (opts.wet) {
      const n = 1200, pos = new Float32Array(n * 6);
      const g = new THREE.BufferGeometry();
      g.setAttribute("position", new THREE.BufferAttribute(pos, 3));
      this.rain = new THREE.LineSegments(g, new THREE.LineBasicMaterial({ color: 0x9fc4ff, transparent: true, opacity: 0.55 }));
      this.rain.userData.seed = Array.from({ length: n }, () => [Math.random() - 0.5, Math.random(), Math.random() - 0.5]);
      this.scene.add(this.rain);
    }
    if (opts.hot) {
      this.haze = new THREE.Mesh(new THREE.CircleGeometry(this.span * 0.7, 48), new THREE.MeshBasicMaterial({ color: 0xff8a3c, transparent: true, opacity: 0.12, depthWrite: false }));
      this.haze.rotation.x = -Math.PI / 2;
      this.haze.position.y = 2;
      this.scene.add(this.haze);
    }
    this.camera.far = this.span * 10;
    this.camera.position.set(0, this.span * 0.95, this.span * 0.95);
    this.controls.target.set(0, 0, 0);
    this.controls.minDistance = this.span * 0.6;
    this.controls.maxDistance = this.span * 2.2;
    this.controls.maxPolarAngle = Math.PI * 0.45;
    this.camera.updateProjectionMatrix();
    for (const m of tr.drawn) m.geometry.setDrawRange(0, tr.count);
    this.start();
  }

  protected tick(dt: number) {
    const p0 = poseAt(this.path, this.s);
    this.s += p0.v * dt * 6;
    const p = poseAt(this.path, this.s);
    this.dot.position.set(p.p.x, this.span * 0.012, p.p.z);
    if (this.rain) {
      const pa = this.rain.geometry.getAttribute("position") as THREE.BufferAttribute;
      const seeds = this.rain.userData.seed as number[][];
      const H = this.span * 0.6;
      for (let i = 0; i < seeds.length; i++) {
        const [x, y0, z] = seeds[i];
        const y = ((y0 * H - this.t * H * 0.8) % H + H) % H;
        pa.setXYZ(i * 2, x * this.span * 1.3, y, z * this.span * 1.3);
        pa.setXYZ(i * 2 + 1, x * this.span * 1.3, y - H * 0.04, z * this.span * 1.3);
      }
      pa.needsUpdate = true;
    }
    if (this.haze) (this.haze.material as THREE.MeshBasicMaterial).opacity = 0.09 + 0.05 * Math.sin(this.t * 2.2);
  }
}

export interface PodiumCar { color: string; label: string }

/** Three plinths (2-1-3) with cars in their team colours, turning slowly; cars drop in
 *  when the order changes. */
export class PodiumScene extends Mini {
  private slots: (THREE.Group | null)[] = [null, null, null];
  private era: Era;
  private drop = [0, 0, 0];

  constructor(host: HTMLElement, era: Era) {
    super(host);
    this.era = era;
    this.scene.add(new THREE.HemisphereLight(0xdfe8ff, 0x101820, 1.0));
    const key = new THREE.DirectionalLight(0xffffff, 2.2);
    key.position.set(4, 8, 6);
    this.scene.add(key);
    const mat = new THREE.MeshStandardMaterial({ color: 0x1b1f27, roughness: 0.35, metalness: 0.4 });
    const edge = new THREE.MeshBasicMaterial({ color: new THREE.Color(1.4, 0.06, 0.05), toneMapped: false });
    for (const [x, h] of [[-6.4, 0.9], [0, 1.4], [6.4, 0.6]] as const) {
      const b = new THREE.Mesh(new THREE.BoxGeometry(6, h, 3.6), mat);
      b.position.set(x, h / 2, 0);
      this.scene.add(b);
      const e = new THREE.Mesh(new THREE.BoxGeometry(6.02, 0.07, 0.07), edge);
      e.position.set(x, h, 1.8);
      this.scene.add(e);
    }
    // narrow screens: step back so all three cars fit
    const r = host.getBoundingClientRect();
    const k = Math.max(1, 2.3 / Math.max(0.5, r.width / Math.max(1, r.height)));
    this.camera.position.set(0, 6.5 * k, 15 * k);
    this.controls.target.set(0, 1.4, 0);
    this.controls.minDistance = 9;
    this.controls.maxDistance = 24 * k;
    this.controls.maxPolarAngle = Math.PI * 0.48;
    this.controls.autoRotate = false;
    this.start();
  }

  async setCars(cars: (PodiumCar | null)[]) {
    const built = await loadCar(this.era);
    // podium order: P2 left, P1 centre, P3 right
    const X = [0, -6.4, 6.4], H = [1.4, 0.9, 0.6];
    cars.forEach((c, i) => {
      const prev = this.slots[i];
      if (prev && prev.userData.key === (c ? c.color + c.label : "")) return;
      if (prev) this.scene.remove(prev);
      this.slots[i] = null;
      if (!c) return;
      const g = carGroup(built, newPaint(c.color, "#15151e", "#ffffff", built.L), "#15151e").group;
      g.userData.key = c.color + c.label;
      g.position.set(X[i], H[i] + 3, 0);
      this.scene.add(g);
      this.slots[i] = g;
      this.drop[i] = 0;
    });
  }

  protected tick(dt: number) {
    const H = [1.4, 0.9, 0.6];
    this.slots.forEach((g, i) => {
      if (!g) return;
      this.drop[i] = Math.min(1, this.drop[i] + dt * 1.6);
      const k = this.still ? 1 : this.drop[i];
      const bounce = 1 - Math.pow(1 - k, 3);
      g.position.y = H[i] + 3 * (1 - bounce);
      g.rotation.y += dt * (0.35 + i * 0.05);
    });
  }
}
