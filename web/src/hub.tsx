import { type ReactNode, useState } from "react";
import { useSearchParams } from "react-router-dom";

export interface View { id: string; label: string; el: ReactNode }

/** A top-level tab's inner switch. The chosen view lives in the address (?view=...) so
 *  links and the back button work. A view mounts the first time it is opened and then
 *  stays mounted (hidden), so a simulation result survives switching back and forth. */
export function Hub({ views, label }: { views: View[]; label: string }) {
  const [params, setParams] = useSearchParams();
  const asked = params.get("view");
  const id = views.some((v) => v.id === asked) ? (asked as string) : views[0].id;
  const [seen, setSeen] = useState<Set<string>>(() => new Set([id]));
  if (!seen.has(id)) setSeen(new Set(seen).add(id));

  const go = (v: string) => {
    const next = new URLSearchParams(params);
    if (v === views[0].id) next.delete("view");
    else next.set("view", v);
    setParams(next, { replace: true });
    window.scrollTo({ top: 0 });
  };

  return (
    <>
      <div className="subnav" role="tablist" aria-label={label}>
        {views.map((v) => (
          <button key={v.id} role="tab" aria-selected={v.id === id} onClick={() => go(v.id)}>
            {v.label}
          </button>
        ))}
      </div>
      {views.map((v) =>
        seen.has(v.id) ? (
          <section key={v.id} role="tabpanel" hidden={v.id !== id}>
            {v.el}
          </section>
        ) : null,
      )}
    </>
  );
}

/** The first `n` items, with a button to show the rest. */
export function useShowAll<T>(items: T[], n: number) {
  const [all, setAll] = useState(false);
  const shown = all ? items : items.slice(0, n);
  const button =
    items.length > n ? (
      <button className="more-btn" onClick={() => setAll(!all)} aria-expanded={all}>
        {all ? "Show fewer" : `Show all ${items.length}`}
      </button>
    ) : null;
  return { shown, button };
}
