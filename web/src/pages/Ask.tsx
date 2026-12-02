import { useEffect, useRef, useState } from "react";
import { post, useAi } from "../api";

const SUGGESTIONS = [
  "Who is the favourite and why?",
  "How good is Hamilton in the rain?",
  "Who can still win the title?",
  "How accurate were you this season?",
];

interface Turn { q: string; a: string; ok: boolean }

export default function Ask() {
  const ai = useAi();
  const [turns, setTurns] = useState<Turn[]>([]);
  const [question, setQuestion] = useState("");
  const [busy, setBusy] = useState(false);
  const end = useRef<HTMLDivElement>(null);
  useEffect(() => {
    end.current?.scrollIntoView({ block: "nearest" });
  }, [turns, busy]);

  const ask = async (q: string) => {
    q = q.trim();
    if (!q || busy) return;
    setQuestion("");
    setBusy(true);
    setTurns((t) => [...t, { q, a: "", ok: true }]);
    const history = turns.filter((t) => t.ok).map(({ q, a }) => ({ q, a }));
    const { data, error } = await post<{ text: string; ok: boolean }>("/api/chat", { question: q, history });
    setTurns((t) => [...t.slice(0, -1), { q, a: data?.text ?? error ?? "Something went wrong.", ok: !!data?.ok }]);
    setBusy(false);
  };

  return (
    <>
      <h1>Ask the model</h1>
      <p className="sub">
        Ask about the next race, the championship, a driver, the weather or how accurate we are.
        The AI looks the answer up in our forecasts; every number it gives is checked against our
        data first.
      </p>
      {ai === false ? (
        <p className="notice">The chat isn't set up on this copy of the site.</p>
      ) : (
        <>
          {turns.length === 0 && (
            <div className="chips">
              {SUGGESTIONS.map((s) => (
                <button key={s} className="chip" onClick={() => ask(s)}>{s}</button>
              ))}
            </div>
          )}
          <div className="chat" aria-live="polite">
            {turns.map((t, i) => (
              <div key={i}>
                <div className="bubble me">{t.q}</div>
                <div className={`bubble bot${t.ok ? "" : " muted"}`}>
                  {t.a ? t.a.split(/\n\n+/).map((p, j) => <p key={j}>{p}</p>) : <><span className="spinner" aria-hidden />Looking it up…</>}
                </div>
              </div>
            ))}
            <div ref={end} />
          </div>
          <form className="row-actions" onSubmit={(e) => { e.preventDefault(); ask(question); }}>
            <input type="text" aria-label="Your question" value={question} maxLength={400} onChange={(e) => setQuestion(e.target.value)}
              placeholder="Ask a question about the forecasts" style={{ flex: 1, minWidth: 220 }} disabled={busy} />
            <button className="btn primary" disabled={busy || !question.trim()}>Ask</button>
            {turns.length > 0 && <button type="button" className="btn" onClick={() => setTurns([])} disabled={busy}>Start over</button>}
          </form>
          <p className="caption">
            Answers are written by AI (Claude) from our forecast data and checked against it. It's a
            statistical model: chances, not certainties.
          </p>
        </>
      )}
    </>
  );
}
