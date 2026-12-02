// Commentary for one simulated race (port of src/f1_forecast/ai/commentary.py). The
// browser sends the race's key moments (sim/replay.key_events); they are re-checked here.
import type Anthropic from "@anthropic-ai/sdk";
import { z } from "zod";
import { type Spend, write } from "./llm";

const Commentary = z.object({
  headline: z.string().describe("Race headline, at most 10 words"),
  lines: z.array(z.object({ lap: z.number().int(), text: z.string().describe("One lively sentence, at most 25 words") }))
    .describe("One line per moment, same order and laps"),
});

const INSTRUCTIONS = `You are a race commentator for ONE SIMULATED race (not a real one). Write one \
short, lively line per moment, in the same order and with the same lap numbers. \
Use only the facts of each moment. "neutralised" means a safety car or virtual \
safety car; a lead change where the previous leader pitted is a pit-stop swap, \
not an overtake. Vary the wording; don't repeat "simulated" in the lines (the \
headline may say it once). Energy comes from the wording, never from added details: no \
tyre condition, track surface, weather, gaps, overtakes or reactions that the moment \
doesn't state (a pit stop is just a pit stop; a safety car period is just that).`;

const TYPES = new Set(["start", "weather", "neutralised", "lead_change", "retirement", "pit_stop", "finish"]);
const MAX_EVENTS = 14;

/* eslint-disable @typescript-eslint/no-explicit-any */
/** The moments as the AI sees them; null if the input isn't a plausible replay. */
export function commentaryFacts(raceName: string, laps: number, events: any[]) {
  if (!Array.isArray(events) || !events.length || events.length > MAX_EVENTS) return null;
  if (!Number.isInteger(laps) || laps < 1 || laps > 90) return null;
  const moments = [];
  for (const e of events) {
    if (!TYPES.has(e?.type) || !Number.isInteger(e?.lap) || e.lap < 1 || e.lap > laps) return null;
    const f = e.text_facts;
    if (typeof f !== "object" || f === null || JSON.stringify(f).length > 600) return null;
    moments.push({ lap: e.lap, what: e.type, ...f });
  }
  return { race: `${String(raceName).slice(0, 60)} (simulated)`, laps, moments };
}

export async function commentate(client: Anthropic, spend: Spend, facts: NonNullable<ReturnType<typeof commentaryFacts>>) {
  const out = await write(client, spend, { instructions: INSTRUCTIONS, facts, schema: Commentary, maxTokens: 8000 });
  if (!out) return null;
  const laps = new Set(facts.moments.map((m) => m.lap));
  if (out.lines.some((l) => !laps.has(l.lap))) return null; // a line about a lap with no moment
  return out;
}
