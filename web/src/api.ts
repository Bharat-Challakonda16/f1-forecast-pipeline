// Calls to the site's AI endpoints (the Cloudflare Worker, /api/*).
import { useEffect, useState } from "react";

export interface ApiResult<T> {
  data: T | null;
  error: string | null;
}

export async function post<T>(path: string, body: unknown): Promise<ApiResult<T>> {
  try {
    const r = await fetch(path, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    const d = await r.json().catch(() => null);
    if (!r.ok || !d || d.error) return { data: null, error: d?.error ?? "The AI service didn't answer. Please try again in a minute." };
    return { data: d as T, error: null };
  } catch {
    return { data: null, error: "Couldn't reach the AI service. Check your connection and try again." };
  }
}

let aiStatus: Promise<boolean> | null = null;

/** Whether this copy of the site has the AI features (the Worker has a key). */
export function useAi(): boolean | undefined {
  const [on, setOn] = useState<boolean | undefined>(undefined);
  useEffect(() => {
    aiStatus ??= fetch("/api/status")
      .then((r) => (r.ok ? r.json() : { ai: false }))
      .then((d) => !!d.ai)
      .catch(() => false);
    aiStatus.then(setOn);
  }, []);
  return on;
}

export const AI_NOTE =
  "Written by AI (Claude) from our simulator's numbers. Every number is checked against them before it is shown.";
