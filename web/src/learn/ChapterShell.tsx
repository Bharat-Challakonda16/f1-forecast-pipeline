import { type ReactNode, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { Depth, DepthDial, type Level, type Question, Quiz, TOPICS, Tutor, readProgress, useActiveStep } from "./common";
import CarView, { LiveryPicker } from "./CarView";
import { ERAS } from "./car3d/content";
import type { Era, PartId } from "./car3d/parts";
import type { SceneFx } from "./car3d/stage";

export interface Step {
  id: string;
  kicker: string;
  title: string;
  text: Record<Level, ReactNode>;
  era?: Era; // switch the car to this era when the step starts
  part?: PartId | null; // pull this part out and ghost the rest
  apart?: boolean;
  fx?: SceneFx;
  toy?: ReactNode;
  overlay?: ReactNode; // drawn over the 3D view (e.g. a gauge)
}

/** Every chapter, one tap away, from any chapter. */
export function ChapterNav({ current }: { current: string }) {
  const [progress] = useState(readProgress);
  useEffect(() => {
    document.querySelector(".chapter-nav .on")?.scrollIntoView({ inline: "center", block: "nearest" });
  }, [current]);
  return (
    <nav className="chapter-nav" aria-label="Chapters">
      <Link to="/learn" className="cn-home">All</Link>
      {TOPICS.map((t) => (
        <Link key={t.id} to={`/learn/${t.id}`} className={`${t.id === current ? "on" : ""}${progress[t.id]?.done ? " done" : ""}`} aria-current={t.id === current ? "page" : undefined}>
          <span>{t.n}</span>{t.title}
        </Link>
      ))}
    </nav>
  );
}

export default function ChapterShell({ id, steps, quiz, tutor, hud, defaultEra = "2022", onStep }: {
  id: string;
  steps: Step[];
  quiz: Question[];
  tutor: string[];
  hud?: ReactNode;
  defaultEra?: Era;
  onStep?: (i: number) => void;
}) {
  const topic = TOPICS.find((t) => t.id === id)!;
  const idx = TOPICS.findIndex((t) => t.id === id);
  const prev = TOPICS[idx - 1], next = TOPICS[idx + 1];
  const { active, bind } = useActiveStep(steps.length);
  const step = steps[Math.min(active, steps.length - 1)];
  const [era, setEra] = useState<Era>(steps[0]?.era ?? defaultEra);
  const [pick, setPick] = useState<PartId | null>(null);

  useEffect(() => {
    setPick(null);
    onStep?.(active);
  }, [active]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (step.era) setEra(step.era);
  }, [active, step.era]);

  return (
    <div className="lesson">
      <ChapterNav current={id} />
      <div className="lesson-head">
        <div className="lesson-title">
          <span className="lesson-n">{topic.n}</span>
          <div>
            <p className="lesson-kicker">Chapter {Number(topic.n)}</p>
            <h1>{topic.title}</h1>
          </div>
        </div>
        <DepthDial />
      </div>

      <div className="scrolly">
        <div className="stage">
          <div className="stage-inner stage-3d">
            <div className="stage-car">
              <CarView era={era} fx={step.fx} part={pick ?? step.part ?? null} apart={step.apart} onPick={setPick} />
              {step.overlay && <div className="stage-overlay">{step.overlay}</div>}
              <div className="stage-tools">
                <div className="era-mini" role="group" aria-label="Car era">
                  {ERAS.map((e) => (
                    <button key={e.id} aria-pressed={e.id === era} onClick={() => setEra(e.id)}>{e.label}</button>
                  ))}
                </div>
                <LiveryPicker />
              </div>
              <p className="car3d-hint">Drag to spin · scroll to zoom · tap a part</p>
            </div>
            {hud}
            <div className="stage-dots" aria-hidden>
              {steps.map((s, i) => <i key={s.id} className={i === active ? "on" : i < active ? "past" : ""} />)}
            </div>
          </div>
        </div>
        <div className="ls-steps">
          {steps.map((s, i) => (
            <section key={s.id} {...bind(i)} className={`ls-step${i === active ? " active" : ""}`} aria-labelledby={`st-${s.id}`}>
              <p className="step-kicker">{s.kicker}</p>
              <h2 id={`st-${s.id}`}>{s.title}</h2>
              <Depth {...s.text} />
              {s.toy && i === active && <div className="toy">{s.toy}</div>}
            </section>
          ))}
        </div>
      </div>

      <section className="lesson-end">
        <h2>Check yourself</h2>
        <Quiz topic={id} questions={quiz} />
        <Tutor topic={id} suggestions={tutor} />
        <div className="lesson-pager">
          {prev ? <Link to={`/learn/${prev.id}`}>← {prev.n} {prev.title}</Link> : <Link to="/learn">← All chapters</Link>}
          {next ? <Link to={`/learn/${next.id}`}>{next.n} {next.title} →</Link> : <Link to="/learn">All chapters →</Link>}
        </div>
      </section>
    </div>
  );
}

/** Slider used in the chapters' toys. */
export function Slider({ label, value, min, max, step, onChange, show, danger }: {
  label: string; value: number; min: number; max: number; step: number; onChange: (v: number) => void; show: string; danger?: number;
}) {
  const pctDanger = danger != null ? ((danger - min) / (max - min)) * 100 : null;
  return (
    <label className="bp-slider">
      <span className="bp-slider-top"><span>{label}</span><b>{show}</b></span>
      <span className="bp-range" style={pctDanger != null ? { ["--danger" as string]: `${pctDanger}%` } : undefined}>
        <input type="range" min={min} max={max} step={step} value={value} onChange={(e) => onChange(Number(e.target.value))} />
      </span>
    </label>
  );
}

export function Choice<T extends string>({ value, options, onChange, label }: {
  value: T; options: { id: T; name: string; note?: string }[]; onChange: (v: T) => void; label: string;
}) {
  return (
    <div className="seg-bp" role="group" aria-label={label}>
      {options.map((o) => (
        <button key={o.id} aria-pressed={o.id === value} onClick={() => onChange(o.id)}>
          {o.name}{o.note && <small>{o.note}</small>}
        </button>
      ))}
    </div>
  );
}
