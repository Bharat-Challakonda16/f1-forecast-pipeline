// The garage world behind every page: one night-time team garage, and the camera flies to
// a different corner of it for each tab. It's scenery: the page content sits on top.
import * as THREE from "three";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";
import { LIVERIES } from "../learn/car3d/content";
import { carGroup, loadCar, newPaint } from "../learn/car3d/stage";

export type Station = "race" | "season" | "play" | "lab" | "learn" | "trust";
export interface Monitor { lines: { name: string; color: string; value: string }[]; title: string }

const SPOT: Record<Station, { x: number; cam: [number, number, number]; look: [number, number, number] }> = {
  race: { x: 0, cam: [6.5, 2.8, 9.5], look: [0, 0.8, 0] },
  season: { x: 16, cam: [17, 3.2, 10.5], look: [16, 2.0, -2] },
  play: { x: 32, cam: [32.5, 3.8, 11.5], look: [32, 1.2, -1] },
  lab: { x: 48, cam: [55, 3.2, 10.5], look: [48, 1.0, 0] },
  learn: { x: 64, cam: [59.5, 3.2, 9.5], look: [64, 1.3, 0] },
  trust: { x: 80, cam: [80.5, 3.2, 10.5], look: [80, 2.2, -3] },
};

function screenTexture(draw: (x: CanvasRenderingContext2D, w: number, h: number) => void, w = 512, h = 288) {
  const c = document.createElement("canvas");
  c.width = w; c.height = h;
  const x = c.getContext("2d")!;
  draw(x, w, h);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

function screen(w: number, h: number, tex: THREE.Texture) {
  const g = new THREE.Group();
  const frame = new THREE.Mesh(new THREE.BoxGeometry(w + 0.08, h + 0.08, 0.06), new THREE.MeshStandardMaterial({ color: 0x0c0e12, roughness: 0.5 }));
  const face = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ map: tex, toneMapped: false }));
  face.position.z = 0.031;
  g.add(frame, face);
  return g;
}

export class World {
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera(42, 1, 0.1, 400);
  private raf = 0;
  private last = performance.now();
  private t = 0;
  private from = { pos: new THREE.Vector3(...SPOT.race.cam), look: new THREE.Vector3(...SPOT.race.look) };
  private to = { pos: new THREE.Vector3(...SPOT.race.cam), look: new THREE.Vector3(...SPOT.race.look) };
  private flyT = 1;
  private paused = false;
  private cars: THREE.Group[] = [];
  private tunnel: THREE.LineSegments | null = null;
  private monitors: { tex: THREE.CanvasTexture; draw: (m: Monitor | null, t: number) => void }[] = [];
  private data: Monitor | null = null;
  private lab = { wet: 0, temp: 30 };

  constructor(private host: HTMLElement, private still: boolean) {
    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false, powerPreference: "low-power" });
    this.renderer.setPixelRatio(Math.min(1.25, window.devicePixelRatio || 1));
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    host.appendChild(this.renderer.domElement);
    const pm = new THREE.PMREMGenerator(this.renderer);
    this.scene.environment = pm.fromScene(new RoomEnvironment(), 0.04).texture;
    this.scene.environmentIntensity = 0.6;
    this.scene.background = new THREE.Color(0x07090d);
    this.scene.fog = new THREE.Fog(0x07090d, 18, 50);
    this.build();
    window.addEventListener("resize", this.resize);
    this.resize();
  }

  private build() {
    const s = this.scene;
    s.add(new THREE.HemisphereLight(0x9fb8ff, 0x0b0d12, 0.7));
    // floor: dark epoxy with pit-lane lines
    const floor = new THREE.Mesh(new THREE.PlaneGeometry(140, 40), new THREE.MeshStandardMaterial({ color: 0x15181e, roughness: 0.32, metalness: 0.25 }));
    floor.rotation.x = -Math.PI / 2;
    floor.position.x = 40;
    s.add(floor);
    const lineMat = new THREE.MeshBasicMaterial({ color: 0xffd25a, toneMapped: false });
    for (const z of [3.2, 3.4]) {
      const l = new THREE.Mesh(new THREE.PlaneGeometry(140, 0.08), lineMat);
      l.rotation.x = -Math.PI / 2; l.position.set(40, 0.005, z);
      s.add(l);
    }
    // back wall with light strips and bay numbers
    const wall = new THREE.Mesh(new THREE.PlaneGeometry(140, 9), new THREE.MeshStandardMaterial({ color: 0x1a1f27, roughness: 0.85 }));
    wall.position.set(40, 4.5, -5);
    s.add(wall);
    const strip = new THREE.MeshBasicMaterial({ color: new THREE.Color(1.6, 1.7, 1.9), toneMapped: false });
    for (let x = -8; x <= 88; x += 8) {
      const st = new THREE.Mesh(new THREE.BoxGeometry(5.5, 0.06, 0.25), strip);
      st.position.set(x, 6.2, -1.5);
      s.add(st);
      const pl = new THREE.PointLight(0xdfe8ff, 16, 18, 1.4);
      pl.position.set(x, 5.6, -0.5);
      s.add(pl);
    }
    const redStrip = new THREE.Mesh(new THREE.BoxGeometry(140, 0.12, 0.05), new THREE.MeshBasicMaterial({ color: new THREE.Color(1.4, 0.05, 0.04), toneMapped: false }));
    redStrip.position.set(40, 1.1, -4.95);
    s.add(redStrip);

    // season: the pit wall gantry with monitors (live forecast)
    for (let i = 0; i < 3; i++) {
      const tex = screenTexture(() => {});
      const m = screen(2.2, 1.24, tex);
      m.position.set(SPOT.season.x - 2.4 + i * 2.4, 2.2, -2.2);
      m.rotation.y = (1 - i) * 0.12;
      s.add(m);
      const idx = i;
      this.monitors.push({
        tex,
        draw: (data, t) => {
          const c = tex.image as HTMLCanvasElement, x = c.getContext("2d")!, w = c.width, h = c.height;
          x.fillStyle = "#05080d"; x.fillRect(0, 0, w, h);
          x.fillStyle = "#d81a28"; x.fillRect(0, 0, w, 6);
          x.font = "700 22px 'Titillium Web', system-ui"; x.fillStyle = "#7fd3ff";
          x.fillText(idx === 0 ? (data?.title ?? "PITWALL AI") : idx === 1 ? "WIN CHANCE" : "TIMING", 16, 34);
          const rows = data?.lines ?? [];
          if (idx < 2) rows.slice(0, 5).forEach((r, k) => {
            const y = 70 + k * 42;
            x.fillStyle = r.color; x.fillRect(16, y - 22, 6, 30);
            x.fillStyle = "#fff"; x.font = "700 22px 'Titillium Web', system-ui"; x.fillText(r.name, 32, y);
            if (idx === 1) { const pct = parseFloat(r.value) || 0; x.fillStyle = r.color; x.fillRect(220, y - 16, (pct / 100) * 260, 18); }
            x.fillStyle = "#bdbdc7"; x.textAlign = "right"; x.fillText(r.value, w - 16, y); x.textAlign = "left";
          });
          else for (let k = 0; k < 6; k++) {
            const y = 70 + k * 36, ph = (t * 0.6 + k * 0.37) % 1;
            x.fillStyle = "#3a4452"; x.fillRect(16, y - 10, w - 32, 10);
            x.fillStyle = ph < 0.33 ? "#b14cff" : ph < 0.66 ? "#3fe39b" : "#ffd25a"; x.fillRect(16, y - 10, (w - 32) * ph, 10);
          }
          tex.needsUpdate = true;
        },
      });
    }
    // play: the podium
    const pod = new THREE.MeshStandardMaterial({ color: 0x1c2027, roughness: 0.4, metalness: 0.3 });
    for (const [dx, h, n] of [[-2.2, 0.8, 2], [0, 1.2, 1], [2.2, 0.55, 3]] as const) {
      const b = new THREE.Mesh(new THREE.BoxGeometry(2, h, 1.6), pod);
      b.position.set(SPOT.play.x + dx, h / 2, -1);
      s.add(b);
      const num = screenTexture((x, w, hh) => { x.fillStyle = "#0000"; x.clearRect(0, 0, w, hh); x.fillStyle = n === 1 ? "#ffd25a" : "#e8ebf0"; x.font = "900 200px 'Titillium Web', system-ui"; x.textAlign = "center"; x.fillText(String(n), w / 2, 220); }, 256, 256);
      const face = new THREE.Mesh(new THREE.PlaneGeometry(0.8, 0.8), new THREE.MeshBasicMaterial({ map: num, transparent: true, toneMapped: false }));
      face.position.set(SPOT.play.x + dx, h / 2, -0.19);
      s.add(face);
      const spot = new THREE.SpotLight(0xffffff, 40, 12, 0.35, 0.6, 1.5);
      spot.position.set(SPOT.play.x + dx, 7, 1);
      spot.target.position.set(SPOT.play.x + dx, 0, -1);
      s.add(spot, spot.target);
    }
    // lab: the wind tunnel (rings and streaming air)
    for (let i = 0; i < 9; i++) {
      const ring = new THREE.Mesh(new THREE.TorusGeometry(2.4, 0.04, 8, 48), new THREE.MeshBasicMaterial({ color: new THREE.Color(0.3, 0.75, 1.3), toneMapped: false }));
      ring.rotation.y = Math.PI / 2;
      ring.position.set(SPOT.lab.x - 4 + i, 1.4, 0);
      s.add(ring);
    }
    const n = 500, pos = new Float32Array(n * 6);
    const tg = new THREE.BufferGeometry();
    tg.setAttribute("position", new THREE.BufferAttribute(pos, 3));
    this.tunnel = new THREE.LineSegments(tg, new THREE.LineBasicMaterial({ color: 0x7fd3ff, transparent: true, opacity: 0.6 }));
    this.tunnel.userData.seed = Array.from({ length: n }, () => [Math.random(), Math.random() * 2 - 1, Math.random() * 2.2 + 0.1]);
    this.tunnel.frustumCulled = false;
    s.add(this.tunnel);
    // trust: the data room (a wall of screens)
    for (let r = 0; r < 2; r++) for (let c = 0; c < 4; c++) {
      const k = r * 4 + c;
      const tex = screenTexture((x, w, h) => {
        x.fillStyle = "#04070b"; x.fillRect(0, 0, w, h);
        x.strokeStyle = ["#3fe39b", "#7fd3ff", "#ffd25a", "#e10600"][k % 4]; x.lineWidth = 3; x.beginPath();
        for (let i = 0; i <= 40; i++) { const y = h * (0.75 - 0.5 * (0.5 + 0.5 * Math.sin(i * 0.4 + k))); i ? x.lineTo((i / 40) * w, y) : x.moveTo(0, y); }
        x.stroke();
      });
      const m = screen(1.7, 0.96, tex);
      m.position.set(SPOT.trust.x - 2.7 + c * 1.8, 1.6 + r * 1.06, -3);
      s.add(m);
    }
  }

  /** Cars: race bay (parked), lab (in the tunnel), learn (on a stand). */
  async addCars(liveryId: string) {
    const built = await loadCar("2026");
    const lv = LIVERIES.find((l) => l.id === liveryId) ?? LIVERIES[0];
    const paint = newPaint(lv.primary, lv.secondary, lv.accent, built.L);
    const base = carGroup(built, paint, lv.wing).group;
    const place = (x: number, y: number, rotY: number) => {
      const g = base.clone();
      g.position.set(x, y, 0);
      g.rotation.y = rotY;
      this.scene.add(g);
      this.cars.push(g);
    };
    place(SPOT.race.x, 0, -0.5);
    place(SPOT.lab.x, 0.05, 0);
    place(SPOT.learn.x, 0.55, 0.6);
    const stand = new THREE.Mesh(new THREE.CylinderGeometry(1.4, 1.6, 0.5, 40), new THREE.MeshStandardMaterial({ color: 0x1a1d23, roughness: 0.4, metalness: 0.5 }));
    stand.position.set(SPOT.learn.x, 0.25, 0);
    this.scene.add(stand);
  }

  /** What-if weather from the Lab: rain falls through the tunnel, heat turns the air orange. */
  setLab(wet: number, temp: number) {
    this.lab = { wet, temp };
    if (this.tunnel) {
      const heat = Math.max(0, Math.min(1, (temp - 30) / 30));
      (this.tunnel.material as THREE.LineBasicMaterial).color.set(0x7fd3ff).lerp(new THREE.Color(0xff8a3c), heat);
    }
    this.kick();
  }

  setMonitor(m: Monitor | null) { this.data = m; this.monitors.forEach((mo) => mo.draw(m, this.t)); }

  go(st: Station, instant = false) {
    const target = SPOT[st];
    this.from = { pos: this.camera.position.clone(), look: this.currentLook() };
    this.to = { pos: new THREE.Vector3(...target.cam), look: new THREE.Vector3(...target.look) };
    this.flyT = instant || this.still ? 1 : 0;
    if (instant || this.still) this.place(1);
    this.kick();
  }

  private look = new THREE.Vector3(...SPOT.race.look);
  private currentLook() { return this.look.clone(); }

  private place(k: number) {
    const e = k < 0.5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2;
    // fly in an arc: rise a little mid-way
    const pos = this.from.pos.clone().lerp(this.to.pos, e);
    pos.y += Math.sin(e * Math.PI) * 1.2;
    this.look.copy(this.from.look).lerp(this.to.look, e);
    this.camera.position.copy(pos);
    this.camera.lookAt(this.look);
  }

  setPaused(p: boolean) { this.paused = p; this.kick(); }

  private kick() { if (!this.raf) { this.last = performance.now(); this.raf = requestAnimationFrame(this.frame); } }

  private resize = () => {
    const w = this.host.clientWidth, h = this.host.clientHeight;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.kick();
  };

  private frame = (now: number) => {
    this.raf = 0;
    const dt = Math.min(0.05, (now - this.last) / 1000);
    this.last = now;
    this.t += dt;
    if (this.flyT < 1) { this.flyT = Math.min(1, this.flyT + dt / 1.5); this.place(this.flyT); }
    else if (!this.still) {
      // a slow breathing drift
      const b = this.to.pos.clone().add(new THREE.Vector3(Math.sin(this.t * 0.15) * 0.4, Math.sin(this.t * 0.2) * 0.12, 0));
      this.camera.position.lerp(b, 0.02);
      this.camera.lookAt(this.look);
    }
    if (this.tunnel && !this.still) {
      const pa = this.tunnel.geometry.getAttribute("position") as THREE.BufferAttribute;
      const seeds = this.tunnel.userData.seed as number[][];
      for (let i = 0; i < seeds.length; i++) {
        const [u, z, y] = seeds[i];
        const x = SPOT.lab.x + 4 - (((u + this.t * 0.35) % 1) * 9);
        // lift over the car
        const over = Math.abs(x - SPOT.lab.x) < 2.8 && Math.abs(z) < 1 ? Math.max(0, 1.05 - y) * Math.cos(((x - SPOT.lab.x) / 2.8) * Math.PI / 2) : 0;
        // rain: streaks also fall
        const fall = this.lab.wet * (((u * 7 + this.t * 0.9) % 1) * 1.2);
        pa.setXYZ(i * 2, x, y + over - fall, z * 1.6);
        pa.setXYZ(i * 2 + 1, x + 0.25 - this.lab.wet * 0.15, y + over - fall + this.lab.wet * 0.2, z * 1.6);
      }
      pa.needsUpdate = true;
    }
    if (Math.floor(this.t * 4) !== Math.floor((this.t - dt) * 4)) this.monitors[2]?.draw(this.data, this.t);
    this.renderer.render(this.scene, this.camera);
    // keep moving while flying; otherwise a gentle 30 fps, and nothing when paused
    if (this.paused || this.still) return;
    if (this.flyT < 1) this.raf = requestAnimationFrame(this.frame);
    else window.setTimeout(() => { if (!this.raf) this.raf = requestAnimationFrame(this.frame); }, 33);
  };

  dispose() {
    cancelAnimationFrame(this.raf);
    window.removeEventListener("resize", this.resize);
    this.renderer.dispose();
    this.renderer.domElement.remove();
  }
}
