// The pages' handle on the in-browser simulator (one shared worker).
import { useEffect, useState } from "react";
import { trackLoad } from "../motion";

export interface SimInfo {
  stage: string;
  drivers: { id: string; name: string; team: string }[];
  teams: { id: string; name: string }[];
  limits: {
    scenario: Record<string, number | [number, number]>;
    rules: Record<string, [number, number]>;
  };
  circuit: { circuit_id?: string; p_wet_race?: number; track_temp_c?: number; laps?: number };
  rules?: { tracks: string[]; next_circuit: string };
}

export interface CompareRow {
  driver_id: string;
  name: string;
  p_win_before: number;
  p_win_after: number;
  p_podium_before: number;
  p_podium_after: number;
}

let worker: Worker | null = null;
let seq = 0;
const pending = new Map<number, { ok: (v: unknown) => void; fail: (e: Error) => void }>();
const listeners = new Set<(s: string) => void>();
let lastStatus = "";

function getWorker(): Worker {
  if (!worker) {
    worker = new Worker(new URL("./worker.ts", import.meta.url), { type: "module" });
    worker.onmessage = (e) => {
      const d = e.data;
      if ("status" in d) {
        lastStatus = d.status;
        listeners.forEach((l) => l(d.status));
        return;
      }
      const p = pending.get(d.id);
      if (!p) return;
      pending.delete(d.id);
      if (d.error) p.fail(new Error(d.error));
      else p.ok(d.result);
    };
  }
  return worker;
}

export function call<T>(fn: string, ...args: unknown[]): Promise<T> {
  const id = ++seq;
  // the shift lights at the top show while the simulator works
  return trackLoad(new Promise<T>((ok, fail) => {
    pending.set(id, { ok: ok as (v: unknown) => void, fail });
    getWorker().postMessage({ id, fn, args });
  }));
}

/** Starts the simulator; info once ready, plus the loading message meanwhile. */
export function useSim() {
  const [info, setInfo] = useState<SimInfo | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState(lastStatus || "Starting the simulator…");
  useEffect(() => {
    listeners.add(setStatus);
    call<SimInfo>("info").then(setInfo, (e: Error) => setError(e.message));
    return () => {
      listeners.delete(setStatus);
    };
  }, []);
  return { info, error, status };
}
