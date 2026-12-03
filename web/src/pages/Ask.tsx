import { useEffect, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { post, useAi } from "../api";

const SUGGESTIONS = [
  "Who is the favourite and why?",
  "How good is Hamilton in the rain?",
  "Who can still win the title?",
  "How accurate were you this season?",
];

interface Turn { q: string; a: string; ok: boolean }

/** "Ask the model": a chat button in the corner of every page that opens a panel.
 *  The conversation is kept while the visitor moves between pages. ?ask=1 opens it. */
export default function ChatDock() {
  const ai = useAi();
  const [params, setParams] = useSearchParams();
  const [open, setOpen] = useState(params.get("ask") === "1");
  const [turns, setTurns] = useState<Turn[]>([]);
  const [question, setQuestion] = useState("");
  const [busy, setBusy] = useState(false);
  const end = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => {
    end.current?.scrollIntoView({ block: "nearest" });
  }, [turns, busy, open]);

  useEffect(() => {
    if (params.get("ask") === "1") {
      setOpen(true);
      const next = new URLSearchParams(params);
      next.delete("ask");
      setParams(next, { replace: true });
    }
  }, [params, setParams]);

  useEffect(() => {
    if (!open) return;
    input.current?.focus();
    const esc = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
  }, [open]);

  if (ai === false) return null;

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
      {!open && (
        <button className="chat-fab" onClick={() => setOpen(true)} aria-label="Ask the model">
          <svg viewBox="0 0 24 24" aria-hidden><path d="M4 5h16v11H9l-5 4z" /></svg>
          <span>Ask the model</span>
        </button>
      )}
      {open && (
        <div className="chat-panel" role="dialog" aria-label="Ask the model">
          <div className="chat-head">
            <strong>Ask the model</strong>
            <span>
              {turns.length > 0 && (
                <button className="chip" onClick={() => setTurns([])} disabled={busy}>Start over</button>
              )}
              <button className="chat-close" onClick={() => setOpen(false)} aria-label="Close the chat">×</button>
            </span>
          </div>
          <div className="chat-body" aria-live="polite">
            {turns.length === 0 && (
              <>
                <p className="caption">
                  Ask about the next race, the championship, a driver, the weather or how accurate we are.
                  The AI looks the answer up in our forecasts, and every number it gives is checked first.
                </p>
                <div className="chips">
                  {SUGGESTIONS.map((s) => (
                    <button key={s} className="chip" onClick={() => ask(s)}>{s}</button>
                  ))}
                </div>
              </>
            )}
            <div className="chat">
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
          </div>
          <form className="chat-form" onSubmit={(e) => { e.preventDefault(); ask(question); }}>
            <input ref={input} type="text" aria-label="Your question" value={question} maxLength={400}
              onChange={(e) => setQuestion(e.target.value)} placeholder="Ask a question" disabled={busy} />
            <button className="btn primary" disabled={busy || !question.trim()}>Ask</button>
          </form>
          <p className="caption chat-foot">Written by AI from our data and checked against it. Chances, not certainties.</p>
        </div>
      )}
    </>
  );
}
