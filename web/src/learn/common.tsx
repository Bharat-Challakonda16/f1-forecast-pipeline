import { type ReactNode, createContext, useContext, useEffect, useRef, useState } from "react";
import { post, useAi } from "../api";
import { RadioWave } from "../motion";

// ------------------------------------------------------------------ the chapters

export interface Topic {
  id: string;
  n: string;
  title: string;
  tag: string;
  ready: boolean;
}

export const TOPICS: Topic[] = [
  { id: "aero", n: "01", title: "Aerodynamics", tag: "Air over the real car: wings, floor, porpoising, drag, dirty air, 2026 moving wings", ready: true },
  { id: "power", n: "02", title: "The power unit", tag: "See-through engine: harvesting, deploying, clipping, the MGU-H and 2026's 50/50 split", ready: true },
  { id: "tyres", n: "03", title: "Tyres", tag: "Temperature windows, soft/medium/hard, graining, 13 vs 18-inch, rain tyres", ready: true },
  { id: "brakes", n: "04", title: "Brakes", tag: "Stopping from 300, 1,000 °C discs, brake bias, braking that makes power", ready: true },
  { id: "driving", n: "05", title: "Driving", tag: "The racing line, trail braking, g-forces, understeer and oversteer", ready: true },
  { id: "cockpit", n: "06", title: "The cockpit", tag: "Survival cell, the halo, a clickable steering wheel, team radio codes", ready: true },
  { id: "setup", n: "07", title: "Car setup", tag: "Wings, ride height, stiffness, camber, gears and parc fermé", ready: true },
  { id: "strategy", n: "08", title: "Strategy", tag: "Pit loss, the undercut, safety cars, one stop or two, track position", ready: true },
  { id: "pitstop", n: "09", title: "The pit stop", tag: "A two-second stop on the car, the crew's jobs, your release reaction", ready: true },
  { id: "rules", n: "10", title: "Rules & money", tag: "Cost cap, wind tunnel handicap, points, engine allowances, 107% rule", ready: true },
  { id: "history", n: "11", title: "The eras", tag: "75 years in ten steps, then the three modern cars side by side", ready: true },
];

// ------------------------------------------------------------------ livery (shared by every 3D car)

let liveryNow = (() => { try { return localStorage.getItem("pitwall_livery") || "pitwall"; } catch { return "pitwall"; } })();
const liveryFans = new Set<(id: string) => void>();
export function setLivery(id: string) {
  liveryNow = id;
  try { localStorage.setItem("pitwall_livery", id); } catch { /* fine */ }
  liveryFans.forEach((f) => f(id));
}
export function useLivery(): string {
  const [id, set] = useState(liveryNow);
  useEffect(() => { liveryFans.add(set); return () => { liveryFans.delete(set); }; }, []);
  return id;
}

// ------------------------------------------------------------------ depth dial

export type Level = "rookie" | "engineer" | "expert";
export const LEVELS: { id: Level; label: string; hint: string }[] = [
  { id: "rookie", label: "Rookie", hint: "No F1 words needed" },
  { id: "engineer", label: "Engineer", hint: "How it really works" },
  { id: "expert", label: "Expert", hint: "Physics and numbers" },
];

const LevelCtx = createContext<{ level: Level; setLevel: (l: Level) => void }>({ level: "rookie", setLevel: () => {} });

function readStore<T>(key: string, fallback: T): T {
  try {
    const v = localStorage.getItem(key);
    return v ? (JSON.parse(v) as T) : fallback;
  } catch {
    return fallback;
  }
}
function writeStore(key: string, v: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(v));
  } catch {
    /* not saved: fine */
  }
}

export function LevelProvider({ children }: { children: ReactNode }) {
  const [level, set] = useState<Level>(() => readStore<Level>("pitwall_level", "rookie"));
  const setLevel = (l: Level) => {
    set(l);
    writeStore("pitwall_level", l);
  };
  return <LevelCtx.Provider value={{ level, setLevel }}>{children}</LevelCtx.Provider>;
}
export const useLevel = () => useContext(LevelCtx);

/** Rookie / Engineer / Expert: a switch with a sliding light behind the chosen level. */
export function DepthDial() {
  const { level, setLevel } = useLevel();
  const i = LEVELS.findIndex((l) => l.id === level);
  return (
    <div className="depth" role="radiogroup" aria-label="How deep to explain" style={{ ["--i" as string]: i }}>
      <span className="depth-glow" aria-hidden />
      {LEVELS.map((l) => (
        <button key={l.id} role="radio" aria-checked={l.id === level} onClick={() => setLevel(l.id)} title={l.hint}>
          <span className="depth-bars" aria-hidden>
            {[0, 1, 2].map((b) => <i key={b} className={b <= LEVELS.indexOf(l) ? "on" : ""} />)}
          </span>
          {l.label}
        </button>
      ))}
    </div>
  );
}

/** The same idea at three depths; switching levels cross-fades the text. */
export function Depth({ rookie, engineer, expert }: Record<Level, ReactNode>) {
  const { level } = useLevel();
  const text = { rookie, engineer, expert }[level];
  return (
    <div className="depth-text" key={level}>
      {text}
    </div>
  );
}

// ------------------------------------------------------------------ progress

export interface Progress { [topic: string]: { done: boolean; score: number; of: number } }
export const readProgress = () => readStore<Progress>("pitwall_learn", {});
export function saveProgress(topic: string, score: number, of: number) {
  const p = readProgress();
  const best = Math.max(score, p[topic]?.score ?? 0);
  p[topic] = { done: true, score: best, of };
  writeStore("pitwall_learn", p);
}

// ------------------------------------------------------------------ scroll steps

/** Which step is in the middle of the screen. */
export function useActiveStep(count: number) {
  const refs = useRef<(HTMLElement | null)[]>([]);
  const [active, setActive] = useState(0);
  useEffect(() => {
    const io = new IntersectionObserver(
      (entries) => {
        for (const e of entries)
          if (e.isIntersecting) setActive(Number((e.target as HTMLElement).dataset.step));
      },
      { rootMargin: "-45% 0px -50% 0px" },
    );
    refs.current.slice(0, count).forEach((el) => el && io.observe(el));
    return () => io.disconnect();
  }, [count]);
  const bind = (i: number) => ({ ref: (el: HTMLElement | null) => { refs.current[i] = el; }, "data-step": i });
  return { active, bind };
}

// ------------------------------------------------------------------ quiz

export interface Question { q: string; options: string[]; answer: number; why: string }

export function Quiz({ topic, questions }: { topic: string; questions: Question[] }) {
  const [picked, setPicked] = useState<(number | null)[]>(() => questions.map(() => null));
  const answered = picked.filter((p) => p !== null).length;
  const score = picked.filter((p, i) => p === questions[i].answer).length;
  const finished = answered === questions.length;
  useEffect(() => {
    if (finished) saveProgress(topic, score, questions.length);
  }, [finished, score, topic, questions.length]);
  return (
    <div className="quiz">
      {questions.map((qu, i) => {
        const p = picked[i];
        return (
          <div key={i} className={`quiz-q${p !== null ? " done" : ""}`}>
            <p className="quiz-text"><span className="quiz-n">Q{i + 1}</span>{qu.q}</p>
            <div className="quiz-opts">
              {qu.options.map((o, j) => {
                const state = p === null ? "" : j === qu.answer ? " right" : j === p ? " wrong" : " dim";
                return (
                  <button key={j} className={`quiz-opt${state}`} disabled={p !== null}
                    onClick={() => setPicked((x) => x.map((v, k) => (k === i ? j : v)))}>
                    {o}
                  </button>
                );
              })}
            </div>
            {p !== null && <p className="quiz-why">{p === qu.answer ? "✓ Right. " : "✗ Not quite. "}{qu.why}</p>}
          </div>
        );
      })}
      {finished && (
        <div className="quiz-result" role="status">
          <strong>{score} / {questions.length}</strong>
          <span>{score === questions.length ? "Full marks: chapter badge earned." : "Chapter done. Scroll up and try the toys again for full marks."}</span>
        </div>
      )}
    </div>
  );
}

// ------------------------------------------------------------------ ask the engineer

interface Turn { q: string; a: string; ok: boolean }

export function Tutor({ topic, suggestions }: { topic: string; suggestions: string[] }) {
  const ai = useAi();
  const { level } = useLevel();
  const [turns, setTurns] = useState<Turn[]>([]);
  const [q, setQ] = useState("");
  const [busy, setBusy] = useState(false);
  if (ai === false) return null;
  const ask = async (text: string) => {
    text = text.trim();
    if (!text || busy) return;
    setQ("");
    setBusy(true);
    setTurns((t) => [...t, { q: text, a: "", ok: true }]);
    const { data, error } = await post<{ text: string; ok: boolean }>("/api/learn", { question: text, topic, level });
    setTurns((t) => [...t.slice(0, -1), { q: text, a: data?.text ?? error ?? "Something went wrong.", ok: !!data?.ok }]);
    setBusy(false);
  };
  return (
    <div className="tutor">
      <div className="tutor-head">
        <span className="tutor-avatar" aria-hidden>
          <svg viewBox="0 0 24 24"><path d="M4 14a8 8 0 0 1 16 0v3H4z" /><path d="M4 14h16M9 17v3M15 17v3" /></svg>
        </span>
        <div>
          <strong>Ask the engineer</strong>
          <p className="caption">Anything about this chapter. Answers at your level: {LEVELS.find((l) => l.id === level)?.label}.</p>
        </div>
      </div>
      {turns.length === 0 && (
        <div className="chips">
          {suggestions.map((s) => <button key={s} className="chip" onClick={() => ask(s)}>{s}</button>)}
        </div>
      )}
      <div className="chat" aria-live="polite">
        {turns.map((t, i) => (
          <div key={i}>
            <div className="bubble me">{t.q}</div>
            <div className={`bubble bot${t.ok ? "" : " muted"}`}>
              {t.a ? t.a.split(/\n\n+/).map((p, j) => <p key={j}>{p}</p>) : <><RadioWave />Thinking…</>}
            </div>
          </div>
        ))}
      </div>
      <form className="chat-form" onSubmit={(e) => { e.preventDefault(); ask(q); }}>
        <input type="text" aria-label="Your question" value={q} maxLength={300} onChange={(e) => setQ(e.target.value)}
          placeholder="e.g. Why don't road cars have big wings?" disabled={busy} />
        <button className="btn primary" disabled={busy || !q.trim()}>Ask</button>
      </form>
    </div>
  );
}
