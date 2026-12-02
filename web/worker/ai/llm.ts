// Structured output, cost tracking and the two checks every AI text passes (port of
// src/f1_forecast/ai/llm.py): every number must be in the facts, then a second model
// checks every claim. One retry with the problems named; still wrong -> null, so the site
// shows no text rather than a wrong one.
import type Anthropic from "@anthropic-ai/sdk";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import { z } from "zod";
import { unsupportedNumbers } from "./grounding";

export const FAST_MODEL = "claude-haiku-5-5";
// USD per million tokens (input, output), as in llm.py (checked 2026-11-29)
const PRICES: Record<string, [number, number]> = { [FAST_MODEL]: [0.1, 0.5] };

export class BudgetExceededError extends Error {}

export class Spend {
  usd = 0;
  constructor(public limitUsd: number) {}
  add(model: string, usage: Anthropic.Usage): void {
    const [pin, pout] = PRICES[model] ?? [2, 10];
    const cacheWrite = usage.cache_creation_input_tokens ?? 0;
    const cacheRead = usage.cache_read_input_tokens ?? 0;
    this.usd +=
      ((usage.input_tokens + cacheWrite * 1.25 + cacheRead) * pin + usage.output_tokens * pout) / 1e6;
  }
  check(): void {
    if (this.usd >= this.limitUsd) throw new BudgetExceededError("request budget reached");
  }
}

export const SYSTEM = `You write short texts for Grid Oracle, an unofficial fan site that forecasts \
Formula 1 races with a statistical model (10,000 simulations per race).

Rules:
- Use ONLY the facts given between <facts> tags. Never add results, history, news, quotes \
or numbers that are not in the facts. If the facts don't support a point, leave it out.
- Every number you write must appear in the facts exactly as given (percentages are \
already in %). Do not calculate new numbers (no differences, sums or averages).
- Plain, lively English for F1 fans; short sentences; no hype, no betting talk.
- Probabilities are chances, not certainties: say "wins in 27% of our simulations" or \
"a 27% chance", never "will win".
- Use the names exactly as given.`;

const CHECK_SYSTEM = `You are a strict fact-checker. You get FACTS (JSON) and a TEXT written from \
them. List the TEXT's checkable claims (numbers, who/what they belong to, \
comparisons such as "ahead of", "best", "up from", results, history, news) and \
mark each one supported or not by the FACTS. Unsupported: a number attached to \
the wrong driver, team or stage; a comparison the facts contradict; anything not \
in the facts. Opinions, generic phrases and statements that the facts don't \
contain something are fine and need not be listed.`;

const FactCheck = z.object({
  claims: z.array(z.object({ claim: z.string(), supported: z.boolean(), why: z.string() })),
});

export function allStrings(x: unknown): string[] {
  if (x === null || x === undefined) return [];
  if (Array.isArray(x)) return x.flatMap(allStrings);
  if (typeof x === "object") return Object.values(x as object).flatMap(allStrings);
  return [String(x)];
}

/** messages.parse, but an answer that can't be read (cut off, bad JSON) is null, not an error. */
export async function parseOrNull(client: Anthropic, params: Parameters<Anthropic["messages"]["parse"]>[0]) {
  try {
    return await client.messages.parse(params);
  } catch (e) {
    if (e instanceof Error && /parse structured output/i.test(e.message)) return null;
    throw e;
  }
}

export async function factCheck(
  client: Anthropic,
  spend: Spend,
  text: string,
  factsJson: string,
): Promise<string[]> {
  spend.check();
  const resp = await parseOrNull(client, {
    model: FAST_MODEL,
    max_tokens: 4000,
    system: CHECK_SYSTEM,
    messages: [{ role: "user", content: `<facts>\n${factsJson}\n</facts>\n\n<text>\n${text}\n</text>` }],
    output_config: { format: zodOutputFormat(FactCheck), effort: "medium" },
  });
  if (!resp) return ["fact check did not complete"];
  spend.add(FAST_MODEL, resp.usage);
  const out = resp.parsed_output as z.infer<typeof FactCheck> | null;
  if (!out) return ["fact check did not complete"];
  return out.claims.filter((c) => !c.supported).map((c) => (c.why ? `${c.claim} (${c.why})` : c.claim));
}

export async function write<S extends z.ZodType>(
  client: Anthropic,
  spend: Spend,
  opts: { instructions: string; facts: unknown; schema: S; maxTokens?: number },
): Promise<z.infer<S> | null> {
  const factsJson = JSON.stringify(opts.facts, null, 1);
  const messages: Anthropic.MessageParam[] = [
    { role: "user", content: `${opts.instructions}\n\n<facts>\n${factsJson}\n</facts>` },
  ];
  for (let attempt = 0; attempt < 2; attempt++) {
    spend.check();
    const resp = await parseOrNull(client, {
      model: FAST_MODEL,
      max_tokens: opts.maxTokens ?? 4000,
      system: SYSTEM,
      messages,
      output_config: { format: zodOutputFormat(opts.schema), effort: "low" },
    });
    if (!resp) {
      console.log("write: unreadable answer");
      return null;
    }
    spend.add(FAST_MODEL, resp.usage);
    const out = resp.parsed_output as z.infer<S> | null;
    if (resp.stop_reason !== "end_turn" || out == null) {
      console.log("write: stopped with", resp.stop_reason, "output tokens", resp.usage.output_tokens);
      return null;
    }
    const text = allStrings(out).join("\n");
    const bad = unsupportedNumbers(text, opts.facts);
    let feedback: string;
    if (bad.length) {
      feedback = `These numbers are not in the facts: ${bad.join(", ")}. Rewrite the text without them (use only numbers that appear in the facts).`;
    } else {
      const problems = await factCheck(client, spend, text, factsJson);
      if (!problems.length) return out;
      feedback = `A fact-check found claims the facts don't support:\n- ${problems.join("\n- ")}\nRewrite the text so every claim is supported by the facts.`;
    }
    console.log("write: attempt", attempt + 1, "rejected:", feedback.slice(0, 300));
    messages.push({ role: "assistant", content: JSON.stringify(out) }, { role: "user", content: feedback });
  }
  return null;
}
