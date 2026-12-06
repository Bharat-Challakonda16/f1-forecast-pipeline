// A 3D Earth (no library): the planet is painted by the graphics chip (WebGL) from NASA's
// "Blue Marble" photo, with sunlight and a blue atmosphere; stars, race pins and name tags
// are drawn on a canvas on top. Without WebGL it falls back to land drawn as dots.
// Used by the opening (fly to the next race) and the race picker (spin it, pick a pin).
import { type PointerEvent, type WheelEvent, forwardRef, useEffect, useImperativeHandle, useRef } from "react";
import { loadLand } from "./charts";
import { reduced } from "./motion";

export type GlobePin = { id: string; lat: number; lon: number; label: string; kind: "next" | "future" };
export type View = { lon: number; lat: number; zoom: number };
export type GlobeHandle = {
  /** Glide to a view; resolves when there (at once for reduced motion). */
  fly: (to: View, ms: number, ease?: (t: number) => number) => Promise<void>;
  set: (v: View) => void;
  view: () => View;
};

const RAD = Math.PI / 180;
export const easeInOut = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2);
export const easeIn = (t: number) => t * t * t;
const clampLat = (v: number) => Math.max(-65, Math.min(80, v));

// NASA Blue Marble (public domain), as shipped with the three-globe examples
const EARTH = "https://cdn.jsdelivr.net/npm/three-globe@2.45.7/example/img/earth-blue-marble.jpg";
let earthP: Promise<HTMLImageElement | null> | null = null;
/** Start loading the Earth photo (the opening calls this early). */
export function loadEarth(): Promise<HTMLImageElement | null> {
  earthP ??= new Promise((done) => {
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.decoding = "async";
    img.onload = () => done(img);
    img.onerror = () => done(null);
    img.src = EARTH;
  });
  return earthP;
}

// ------------------------------------------------------------------ the planet (WebGL)

const VS = "attribute vec2 p; void main() { gl_Position = vec4(p, 0.0, 1.0); }";
const FS = `
#ifdef GL_FRAGMENT_PRECISION_HIGH
precision highp float;
#else
precision mediump float;
#endif
uniform vec2 uRes;
uniform float uR, uLon, uLat, uHas;
uniform sampler2D uTex;
const float PI = 3.141592653589793;
void main() {
  vec2 d = (gl_FragCoord.xy - 0.5 * uRes) / uR;
  float r = length(d);
  // the atmosphere: a blue glow fading out from the edge
  float g = exp(-(r - 1.0) * 14.0) * 0.6;
  vec4 glow = vec4(vec3(0.22, 0.5, 1.0) * g, g);
  if (r > 1.0) { gl_FragColor = glow; return; }
  float z = sqrt(1.0 - r * r);
  float sp = sin(uLat), cp = cos(uLat);
  float phi = asin(clamp(d.y * cp + z * sp, -1.0, 1.0));
  float lon = uLon + atan(d.x, z * cp - d.y * sp);
  vec2 uv = vec2(fract((lon + PI) / (2.0 * PI)), (0.5 * PI - phi) / PI);
  vec3 col = uHas > 0.5 ? texture2D(uTex, uv).rgb : vec3(0.04, 0.1, 0.22);
  // sunlight from the upper left, a little light on the night side
  vec3 L = normalize(vec3(-0.45, 0.4, 0.8));
  float sun = max(dot(vec3(d, z), L), 0.0);
  col *= 0.22 + 1.05 * sun;
  col += vec3(0.9, 0.95, 1.0) * pow(sun, 24.0) * 0.12;
  // haze towards the edge
  col = mix(col, vec3(0.3, 0.58, 1.0), pow(1.0 - z, 2.2) * 0.6);
  float edge = clamp((1.0 - r) * uR, 0.0, 1.0);
  gl_FragColor = mix(glow, vec4(col, 1.0), edge);
}`;

type Planet = { draw: (w: number, h: number, R: number, lon: number, lat: number) => void; texture: (img: HTMLImageElement) => void };

function planet(c: HTMLCanvasElement): Planet | null {
  const gl = c.getContext("webgl", { premultipliedAlpha: true, antialias: false, alpha: true });
  if (!gl) return null;
  const sh = (type: number, src: string) => {
    const s = gl.createShader(type)!;
    gl.shaderSource(s, src);
    gl.compileShader(s);
    return gl.getShaderParameter(s, gl.COMPILE_STATUS) ? s : null;
  };
  const vs = sh(gl.VERTEX_SHADER, VS), fs = sh(gl.FRAGMENT_SHADER, FS);
  if (!vs || !fs) return null;
  const prog = gl.createProgram()!;
  gl.attachShader(prog, vs);
  gl.attachShader(prog, fs);
  gl.linkProgram(prog);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) return null;
  gl.useProgram(prog);
  const buf = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, buf);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
  const loc = gl.getAttribLocation(prog, "p");
  gl.enableVertexAttribArray(loc);
  gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
  const u = (n: string) => gl.getUniformLocation(prog, n);
  const uRes = u("uRes"), uR = u("uR"), uLon = u("uLon"), uLat = u("uLat"), uHas = u("uHas");
  let has = 0;
  return {
    texture(img) {
      // phones may not take a 4096-wide picture: shrink it first if needed
      let src: TexImageSource = img;
      const max = gl.getParameter(gl.MAX_TEXTURE_SIZE) as number;
      if (img.width > max) {
        const s = document.createElement("canvas");
        s.width = max; s.height = max / 2;
        s.getContext("2d")!.drawImage(img, 0, 0, s.width, s.height);
        src = s;
      }
      const t = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, t);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      try {
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, gl.RGB, gl.UNSIGNED_BYTE, src);
        has = 1;
      } catch {
        has = 0;
      }
    },
    draw(w, h, R, lon, lat) {
      gl.viewport(0, 0, w, h);
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.uniform2f(uRes, w, h);
      gl.uniform1f(uR, R);
      gl.uniform1f(uLon, lon * RAD);
      gl.uniform1f(uLat, lat * RAD);
      gl.uniform1f(uHas, has);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    },
  };
}

// ------------------------------------------------------------------ fallback: land as dots

const STEP = 1.25;
type Dots = { sin: Float32Array; cos: Float32Array; lon: Float32Array };
let dotsP: Promise<Dots> | null = null;
function landDots(): Promise<Dots> {
  dotsP ??= loadLand().then((rings) => {
    const W = 1440, H = 720;
    const c = document.createElement("canvas");
    c.width = W; c.height = H;
    const g = c.getContext("2d", { willReadFrequently: true });
    if (!g || !rings.length) return { sin: new Float32Array(), cos: new Float32Array(), lon: new Float32Array() };
    g.beginPath();
    for (const r of rings) {
      if (r.every(([, la]) => la < -58)) continue;
      const u: [number, number][] = [];
      for (const [lo, la] of r) u.push([u.length ? lo + 360 * Math.round((u[u.length - 1][0] - lo) / 360) : lo, la]);
      for (const off of [-360, 0, 360]) {
        u.forEach(([lo, la], k) => {
          const x = ((lo + off + 180) / 360) * W, y = ((90 - la) / 180) * H;
          if (k) g.lineTo(x, y); else g.moveTo(x, y);
        });
        g.closePath();
      }
    }
    g.fillStyle = "#000";
    g.fill("evenodd");
    const img = g.getImageData(0, 0, W, H).data;
    const sin: number[] = [], cos: number[] = [], lon: number[] = [];
    for (let la = -56; la <= 80; la += STEP) {
      const n = Math.max(1, Math.round((360 * Math.cos(la * RAD)) / STEP));
      for (let i = 0; i < n; i++) {
        const lo = -180 + ((i + 0.5) * 360) / n;
        const x = Math.min(W - 1, Math.floor(((lo + 180) / 360) * W)), y = Math.floor(((90 - la) / 180) * H);
        if (img[(y * W + x) * 4 + 3] > 0) { sin.push(Math.sin(la * RAD)); cos.push(Math.cos(la * RAD)); lon.push(lo * RAD); }
      }
    }
    return { sin: Float32Array.from(sin), cos: Float32Array.from(cos), lon: Float32Array.from(lon) };
  });
  return dotsP;
}

// ------------------------------------------------------------------ stars

const STARS = Array.from({ length: 260 }, (_, i) => {
  const r = (k: number) => { const x = Math.sin(i * 12.9898 + k * 78.233) * 43758.5453; return x - Math.floor(x); };
  return { x: r(1), y: r(2), s: 0.4 + r(3) * 1.3, a: 0.25 + r(4) * 0.6, p: r(5) * 6.28, f: 0.6 + r(6) * 1.8 };
});

// ------------------------------------------------------------------ the component

type Props = {
  pins: GlobePin[];
  initial: View;
  /** drag to spin, wheel to zoom, click a pin */
  interactive?: boolean;
  /** turn slowly while nobody touches it */
  spin?: boolean;
  selected?: string | null;
  /** name tags: none, only the next race's, or every race facing us (where they fit) */
  labels?: "none" | "next" | "all";
  onPick?: (id: string) => void;
  className?: string;
  label: string;
};

const FONT = '600 13px "Titillium Web", system-ui, sans-serif';

export const Globe = forwardRef<GlobeHandle, Props>(function Globe(props, ref) {
  const glc = useRef<HTMLCanvasElement>(null);
  const cv = useRef<HTMLCanvasElement>(null);
  const view = useRef<View>({ ...props.initial });
  const P = useRef(props);
  P.current = props;
  const anim = useRef<{ from: View; to: View; t0: number; ms: number; ease: (t: number) => number; done: () => void } | null>(null);
  const drag = useRef<{ x: number; y: number; t: number; moved: number } | null>(null);
  const vel = useRef({ lon: 0, lat: 0 });
  const hover = useRef<string | null>(null);
  const lastTouch = useRef(0);
  const onScreen = useRef<{ id: string; x: number; y: number; z: number }[]>([]);
  const radius = useRef(100);

  useImperativeHandle(ref, () => ({
    fly: (to, ms, ease = easeInOut) =>
      new Promise<void>((done) => {
        anim.current?.done();
        if (reduced() || ms <= 0) { anim.current = null; view.current = { ...to }; done(); return; }
        anim.current = { from: { ...view.current }, to: { ...to }, t0: performance.now(), ms, ease, done };
      }),
    set: (v) => { anim.current?.done(); anim.current = null; view.current = { ...v }; },
    view: () => ({ ...view.current }),
  }), []);

  useEffect(() => {
    const c = cv.current, gc = glc.current;
    const g = c?.getContext("2d");
    if (!c || !g || !gc) return;
    let live = true;
    const earth = planet(gc);
    let dots: Dots | null = null;
    if (earth) {
      loadEarth().then((img) => {
        if (!live) return;
        if (img) earth.texture(img);
        else landDots().then((d) => { if (live) dots = d; }).catch(() => {});
      });
    } else landDots().then((d) => { if (live) dots = d; }).catch(() => {});
    let raf = 0, last = performance.now();

    const tick = (now: number) => {
      raf = requestAnimationFrame(tick);
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      const w = c.clientWidth, h = c.clientHeight;
      if (!w || !h) return;
      const W = Math.round(w * dpr), H = Math.round(h * dpr);
      for (const k of [c, gc]) if (k.width !== W || k.height !== H) { k.width = W; k.height = H; }
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
      g.clearRect(0, 0, w, h);

      // ---- motion: a flight, a flick's glide, or the slow idle turn
      const v = view.current, a = anim.current;
      if (a) {
        const t = Math.min(1, (now - a.t0) / a.ms), e = a.ease(t);
        v.lon = a.from.lon + (a.to.lon - a.from.lon) * e;
        v.lat = a.from.lat + (a.to.lat - a.from.lat) * e;
        v.zoom = a.from.zoom + (a.to.zoom - a.from.zoom) * e;
        if (t >= 1) { anim.current = null; a.done(); }
      } else if (!drag.current) {
        const k = vel.current;
        if (Math.abs(k.lon) + Math.abs(k.lat) > 0.5) {
          v.lon += k.lon * dt; v.lat = clampLat(v.lat + k.lat * dt);
          const f = Math.pow(0.04, dt);
          k.lon *= f; k.lat *= f;
        } else if (P.current.spin && !reduced() && now - lastTouch.current > 3000) {
          v.lon -= 7 * dt; // west to east, like the Earth
        }
      }
      const R = Math.min(w, h) * 0.42 * v.zoom, cx = w / 2, cy = h / 2;
      radius.current = R;

      // ---- stars (behind the planet), twinkling
      for (const s of STARS) {
        const x = s.x * w, y = s.y * h;
        if ((x - cx) ** 2 + (y - cy) ** 2 < (R + 6) ** 2) continue;
        g.globalAlpha = reduced() ? s.a : s.a * (0.6 + 0.4 * Math.sin(now / 1000 * s.f + s.p));
        g.fillStyle = "#fff";
        g.fillRect(x, y, s.s, s.s);
      }
      g.globalAlpha = 1;

      // ---- the planet
      if (earth) earth.draw(W, H, R * dpr, v.lon, v.lat);
      const l0 = v.lon * RAD, sp0 = Math.sin(v.lat * RAD), cp0 = Math.cos(v.lat * RAD);
      if (dots) {
        const s = Math.max(1.1, R * STEP * RAD * 0.42);
        const paths = [new Path2D(), new Path2D(), new Path2D(), new Path2D()];
        for (let i = 0; i < dots.lon.length; i++) {
          const dl = dots.lon[i] - l0, cd = Math.cos(dl);
          const z = sp0 * dots.sin[i] + cp0 * dots.cos[i] * cd;
          if (z <= 0) continue;
          const x = cx + R * dots.cos[i] * Math.sin(dl), y = cy - R * (cp0 * dots.sin[i] - sp0 * dots.cos[i] * cd);
          if (x < -s || x > w + s || y < -s || y > h + s) continue;
          paths[Math.min(3, Math.floor(z * 4))].rect(x - s / 2, y - s / 2, s, s);
        }
        g.fillStyle = "#cfd8e6";
        paths.forEach((p, b) => { g.globalAlpha = 0.15 + 0.17 * b; g.fill(p); });
        g.globalAlpha = 1;
      }

      // ---- pins
      const seen: { id: string; x: number; y: number; z: number; pin: GlobePin }[] = [];
      const pulse = reduced() ? 0.4 : (now / 1500) % 1;
      for (const p of P.current.pins) {
        const dl = p.lon * RAD - l0, cd = Math.cos(dl), sl = Math.sin(p.lat * RAD), cl = Math.cos(p.lat * RAD);
        const z = sp0 * sl + cp0 * cl * cd;
        if (z < 0.06) continue;
        const x = cx + R * cl * Math.sin(dl), y = cy - R * (cp0 * sl - sp0 * cl * cd);
        seen.push({ id: p.id, x, y, z, pin: p });
        const sel = P.current.selected === p.id, hov = hover.current === p.id, hot = p.kind === "next" || sel;
        const r = sel ? 6.5 : hot ? 5.5 : hov ? 5.5 : 4.2;
        const fade = Math.min(1, 0.3 + z * 1.2);
        if (hot) {
          g.beginPath();
          g.arc(x, y, r + 18 * pulse, 0, Math.PI * 2);
          g.strokeStyle = "#ff3b47";
          g.lineWidth = 2;
          g.globalAlpha = (1 - pulse) * fade;
          g.stroke();
        }
        g.globalAlpha = fade;
        g.beginPath();
        g.arc(x, y, r, 0, Math.PI * 2);
        g.fillStyle = hot ? "#e10600" : "#ffffff";
        g.fill();
        g.lineWidth = 2;
        g.strokeStyle = hot ? "#ffffff" : "#e10600";
        g.stroke();
      }
      g.globalAlpha = 1;

      // ---- name tags: the chosen / next / hovered race first, then the rest where they fit
      const mode = P.current.labels ?? "none";
      if (mode !== "none") {
        const rank = (s: (typeof seen)[number]) =>
          P.current.selected === s.id ? 0 : s.pin.kind === "next" ? 1 : hover.current === s.id ? 2 : 3;
        const order = [...seen].filter((s) => mode === "all" || rank(s) < 3).filter((s) => rank(s) < 3 || s.z > 0.35)
          .sort((p, q) => rank(p) - rank(q) || q.z - p.z);
        const boxes: [number, number, number, number][] = [];
        g.font = FONT;
        g.textBaseline = "middle";
        for (const s of order) {
          const strong = rank(s) < 2;
          const tw = g.measureText(s.pin.label).width;
          const bw = tw + 34, bh = 26, bx = s.x - bw / 2, by = s.y - 14 - bh;
          if (rank(s) === 3 && boxes.some(([x, y, ww, hh]) => bx < x + ww + 4 && bx + bw + 4 > x && by < y + hh + 3 && by + bh + 3 > y)) continue;
          boxes.push([bx, by, bw, bh]);
          g.globalAlpha = Math.min(1, 0.45 + s.z);
          g.beginPath();
          if (g.roundRect) g.roundRect(bx, by, bw, bh, bh / 2); else g.rect(bx, by, bw, bh);
          g.fillStyle = strong ? "rgba(225,6,0,0.92)" : "rgba(8,12,24,0.82)";
          g.fill();
          g.lineWidth = 1;
          g.strokeStyle = strong ? "rgba(255,255,255,0.55)" : "rgba(255,255,255,0.18)";
          g.stroke();
          // a little chequered flag
          const fx = bx + 10, fy = by + 8;
          for (let i = 0; i < 4; i++) for (let j = 0; j < 3; j++) {
            g.fillStyle = (i + j) % 2 ? (strong ? "rgba(0,0,0,0.55)" : "#e10600") : "#fff";
            g.fillRect(fx + i * 3, fy + j * 3, 3, 3);
          }
          g.fillStyle = "#fff";
          g.textAlign = "left";
          g.fillText(s.pin.label, bx + 26, by + bh / 2 + 1);
        }
        g.globalAlpha = 1;
      }
      onScreen.current = seen;
    };
    raf = requestAnimationFrame(tick);
    return () => { live = false; cancelAnimationFrame(raf); };
  }, []);

  const hit = (x: number, y: number) => {
    let best: string | null = null, bd = 22 * 22;
    for (const p of onScreen.current) {
      const d = (p.x - x) ** 2 + (p.y - y) ** 2;
      if (d < bd) { bd = d; best = p.id; }
    }
    return best;
  };
  const local = (e: { clientX: number; clientY: number }) => {
    const r = cv.current!.getBoundingClientRect();
    return [e.clientX - r.left, e.clientY - r.top] as const;
  };

  const handlers = props.interactive
    ? {
        onPointerDown: (e: PointerEvent<HTMLCanvasElement>) => {
          e.currentTarget.setPointerCapture(e.pointerId);
          anim.current?.done();
          anim.current = null;
          drag.current = { x: e.clientX, y: e.clientY, t: performance.now(), moved: 0 };
          vel.current = { lon: 0, lat: 0 };
          lastTouch.current = performance.now();
        },
        onPointerMove: (e: PointerEvent<HTMLCanvasElement>) => {
          const d = drag.current;
          if (!d) {
            if (e.pointerType !== "mouse") return;
            const [x, y] = local(e);
            hover.current = hit(x, y);
            e.currentTarget.style.cursor = hover.current ? "pointer" : "grab";
            return;
          }
          const now = performance.now(), dx = e.clientX - d.x, dy = e.clientY - d.y, R = radius.current;
          const v = view.current;
          const dLon = -dx / R / RAD, dLat = dy / R / RAD;
          v.lon += dLon;
          v.lat = clampLat(v.lat + dLat);
          const dt = Math.max(0.008, (now - d.t) / 1000);
          vel.current = { lon: 0.6 * vel.current.lon + 0.4 * (dLon / dt), lat: 0.6 * vel.current.lat + 0.4 * (dLat / dt) };
          d.moved += Math.abs(dx) + Math.abs(dy);
          d.x = e.clientX; d.y = e.clientY; d.t = now;
          lastTouch.current = now;
          e.currentTarget.style.cursor = "grabbing";
        },
        onPointerUp: (e: PointerEvent<HTMLCanvasElement>) => {
          const d = drag.current;
          drag.current = null;
          e.currentTarget.style.cursor = "grab";
          if (d && d.moved < 8) {
            vel.current = { lon: 0, lat: 0 };
            const [x, y] = local(e);
            const id = hit(x, y);
            if (id) P.current.onPick?.(id);
          } else if (d && performance.now() - d.t > 80) vel.current = { lon: 0, lat: 0 }; // held still, then let go
        },
        onPointerCancel: () => { drag.current = null; },
        onPointerLeave: () => { hover.current = null; },
        onWheel: (e: WheelEvent<HTMLCanvasElement>) => {
          const v = view.current;
          v.zoom = Math.max(0.8, Math.min(3.2, v.zoom * Math.exp(-e.deltaY * 0.0012)));
          lastTouch.current = performance.now();
        },
      }
    : {};

  return (
    <div className={`globe ${props.className ?? ""}`}>
      <canvas ref={glc} aria-hidden />
      <canvas ref={cv} role="img" aria-label={props.label} {...handlers} />
    </div>
  );
});
