// Pitwall AI on Cloudflare: serves the React site (static assets) and the AI endpoints
// under /api. The Anthropic key lives only here (a Worker secret). Every AI call passes
// the daily limits (limiter.ts) and the same checks as the Python pipeline (ai/*.ts).
import Anthropic from "@anthropic-ai/sdk";
import { ask, type ChatData, FALLBACK, MAX_QUESTION_CHARS } from "./ai/chat";
import { commentaryFacts, commentate } from "./ai/commentary";
import { BudgetExceededError, Spend } from "./ai/llm";
import * as learn from "./ai/learn";
import * as rules from "./ai/rules";
import * as whatif from "./ai/whatif";
import { Game, type RaceInfo } from "./game";
import { locksAt, modelPick, type Podium, raceKey, validPick } from "./game_rules";
import { Limiter } from "./limiter";
import type { Feature, Gate } from "./limits";

export { Game, Limiter };

export interface Env {
  ASSETS: Fetcher;
  LIMITER: DurableObjectNamespace<Limiter>;
  GAME: DurableObjectNamespace<Game>;
  ANTHROPIC_API_KEY?: string;
  VISITOR_SALT?: string;
  DAILY_USD_CAP?: string;
}

const MAX_BODY = 16_000;
// per request: how much one use may cost at most (USD)
const REQUEST_BUDGET: Record<Feature, number> = {
  chat: 0.03, whatif: 0.01, whatif_explain: 0.04, rules: 0.02, commentary: 0.02, learn: 0.01,
};

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
  });

async function visitorId(req: Request, env: Env): Promise<string> {
  const ip = req.headers.get("cf-connecting-ip") ?? "local";
  const day = new Date().toISOString().slice(0, 10);
  const bytes = new TextEncoder().encode(`${env.VISITOR_SALT ?? "pitwall-ai"}|${day}|${ip}`);
  const hash = await crypto.subtle.digest("SHA-256", bytes);
  return [...new Uint8Array(hash).slice(0, 12)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** A published data file, or null if it isn't published. A missing file comes back as the
 *  site's HTML page (single-page-app routing), so only JSON counts. */
async function siteData<T>(env: Env, url: URL, name: string): Promise<T | null> {
  const r = await env.ASSETS.fetch(new Request(new URL(`/data/${name}.json`, url)));
  if (!r.ok || !(r.headers.get("content-type") ?? "").includes("json")) return null;
  try {
    return (await r.json()) as T;
  } catch {
    return null;
  }
}

/* eslint-disable @typescript-eslint/no-explicit-any */
type Handler = (a: { body: any; client: Anthropic; spend: Spend; env: Env; url: URL }) => Promise<unknown>;

const ROUTES: Record<string, { feature: Feature; run: Handler }> = {
  "/api/whatif/interpret": {
    feature: "whatif",
    run: async ({ body, client, spend, env, url }) => {
      const q = String(body.question ?? "").trim();
      if (!q) return { error: "empty question" };
      const sim = await siteData<any>(env, url, "sim_inputs");
      if (!sim) return { error: "the simulator inputs aren't published" };
      const it = await whatif.interpret(client, spend, sim, q);
      if (!it || !it.understood)
        return { understood: false, not_possible: it?.not_possible ?? "That can't be simulated." };
      const { settings, skipped } = whatif.toSettings(it, sim);
      return { understood: true, summary: it.summary, settings, skipped, not_possible: it.not_possible };
    },
  },
  "/api/whatif/explain": {
    feature: "whatif_explain",
    run: async ({ body, client, spend, env, url }) => {
      const rows = Array.isArray(body.rows) ? body.rows.slice(0, 30) : [];
      const valid = rows.every(
        (r: any) => typeof r.name === "string" && ["p_win_before", "p_win_after", "p_podium_before", "p_podium_after"].every((k) => typeof r[k] === "number" && r[k] >= 0 && r[k] <= 1),
      );
      if (!rows.length || !valid) return { error: "bad simulation result" };
      const sim = await siteData<any>(env, url, "sim_inputs");
      const facts = whatif.explanationFacts(String(body.question ?? ""), String(body.summary ?? "").slice(0, 300), rows, sim ?? {}, !!body.wet, Array.isArray(body.kinds) ? body.kinds.map(String) : []);
      return { text: await whatif.explain(client, spend, facts) };
    },
  },
  "/api/rules/interpret": {
    feature: "rules",
    run: async ({ body, client, spend }) => {
      const idea = String(body.idea ?? "").trim();
      if (!idea) return { error: "empty idea" };
      const it = await rules.interpret(client, spend, idea);
      if (!it || !it.understood)
        return { understood: false, not_possible: it?.not_possible ?? "That idea can't be expressed with the lab's settings." };
      const sizes = Object.fromEntries(Object.keys(rules.STRENGTH).map((s) => [s, rules.toKnobs(it, s)]));
      return { understood: true, summary: it.summary, assumptions: it.assumptions, needs_amount: it.needs_amount, not_possible: it.not_possible, sizes };
    },
  },
  "/api/commentary": {
    feature: "commentary",
    run: async ({ body, client, spend, env, url }) => {
      const race = await siteData<any>(env, url, "next_race");
      const facts = commentaryFacts(race?.event?.event_name ?? "The race", Number(body.laps), body.events);
      if (!facts) return { error: "bad replay" };
      return { commentary: await commentate(client, spend, facts) };
    },
  },
  "/api/learn": {
    feature: "learn",
    run: async ({ body, client, spend }) => {
      const q = String(body.question ?? "").trim();
      if (!q) return { error: "empty question" };
      return learn.explain(client, spend, q, String(body.topic ?? "general"), String(body.level ?? "rookie"));
    },
  },
  "/api/chat": {
    feature: "chat",
    run: async ({ body, client, spend, env, url }) => {
      const q = String(body.question ?? "").trim().slice(0, MAX_QUESTION_CHARS);
      if (!q) return { error: "empty question" };
      const [race, season, drivers, accuracy, reviews, meta] = await Promise.all(
        ["next_race", "season", "drivers", "accuracy", "reviews", "meta"].map((n) => siteData<any>(env, url, n)),
      );
      const data: ChatData = { race, season, drivers: drivers ?? [], accuracy: accuracy ?? [], reviews: reviews ?? [], sims: meta?.sims ?? 10000 };
      const history = Array.isArray(body.history) ? body.history.slice(-3) : [];
      return ask(client, spend, data, q, history);
    },
  },
};

// --------------------------------------------------------------------- beat the model

/** The race open for picks (from the published forecast) and the model's pick for it. */
async function currentRace(env: Env, url: URL) {
  const race = await siteData<any>(env, url, "next_race");
  if (!race?.event) return null;
  const ev = race.event;
  const info: RaceInfo = {
    key: raceKey(ev.season, ev.round),
    name: `${ev.season} ${ev.event_name}`,
    locksAt: locksAt(ev).getTime(),
  };
  const rows: any[] = race.forecasts?.[race.latest_stage] ?? [];
  const drivers = rows.map((r) => ({ id: String(r.driver_id), name: String(r.full_name), team: String(r.team_name ?? "") }));
  const chance = Object.fromEntries(rows.map((r) => [String(r.driver_id), Number(r.p_win)]));
  return { info, drivers, chance, model: modelPick(rows), season: String(ev.season) };
}

/** Freeze the model's pick before each race and record new results (hourly, and on use). */
async function syncGame(env: Env, url: URL) {
  const game = env.GAME.get(env.GAME.idFromName("global"));
  const cur = await currentRace(env, url);
  if (cur?.model) await game.setModelPick(cur.info, cur.model);
  const record = await siteData<any>(env, url, "track_record");
  for (const r of record?.races ?? [])
    if (Array.isArray(r.podium_ids) && r.podium_ids.length === 3)
      await game.addResult(raceKey(r.season, r.round), String(r.race), r.podium_ids as Podium);
  return { game, cur };
}

async function playerId(token: unknown): Promise<string | null> {
  if (typeof token !== "string" || token.length < 20 || token.length > 100) return null;
  const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`player|${token}`));
  return [...new Uint8Array(hash).slice(0, 16)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

async function gameApi(req: Request, env: Env, url: URL): Promise<Response> {
  if (req.method !== "POST") return json({ error: "use POST" }, 405);
  const raw = await req.text();
  if (raw.length > 2000) return json({ error: "request too large" }, 413);
  let body: any;
  try {
    body = JSON.parse(raw);
  } catch {
    return json({ error: "bad JSON" }, 400);
  }
  const player = await playerId(body.token);
  if (!player) return json({ error: "missing player key" }, 400);
  const { game, cur } = await syncGame(env, url);
  if (!cur) return json({ error: "No race is open for picks yet." }, 503);
  const ip = await visitorId(req, env);
  if (url.pathname === "/api/game/join") {
    const r = await game.join(player, String(body.name ?? ""), ip);
    if (!r.ok) return json({ error: r.error }, 400);
  } else if (url.pathname === "/api/game/pick") {
    if (!validPick(body.pick, new Set(cur.drivers.map((d) => d.id)))) return json({ error: "Pick three different drivers from this race." }, 400);
    const r = await game.pick(player, cur.info, body.pick, ip);
    if (!r.ok) return json({ error: r.error }, 400);
  } else if (url.pathname !== "/api/game/state") return json({ error: "not found" }, 404);
  const state = await game.state(player, cur.info, cur.season);
  return json({ ...state, drivers: cur.drivers, chances: cur.chance });
}

async function api(req: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
  const url = new URL(req.url);
  if (url.pathname === "/api/status") return json({ ai: !!env.ANTHROPIC_API_KEY });
  if (url.pathname.startsWith("/api/game/")) return gameApi(req, env, url);
  const route = ROUTES[url.pathname];
  if (!route) return json({ error: "not found" }, 404);
  if (req.method !== "POST") return json({ error: "use POST" }, 405);
  if (!env.ANTHROPIC_API_KEY) return json({ error: "The AI part isn't set up on this copy of the site." }, 503);
  const raw = await req.text();
  if (raw.length > MAX_BODY) return json({ error: "request too large" }, 413);
  let body: unknown;
  try {
    body = JSON.parse(raw);
  } catch {
    return json({ error: "bad JSON" }, 400);
  }

  const limiter = env.LIMITER.get(env.LIMITER.idFromName("global"));
  const cap = Number(env.DAILY_USD_CAP ?? "0.30");
  const gate: Gate = await limiter.allow(route.feature, await visitorId(req, env), cap);
  if (!gate.ok) return json({ limited: true, error: gate.reason }, 429);

  const client = new Anthropic({ apiKey: env.ANTHROPIC_API_KEY, maxRetries: 1, timeout: 45_000 });
  const spend = new Spend(REQUEST_BUDGET[route.feature]);
  try {
    return json(await route.run({ body, client, spend, env, url }));
  } catch (e) {
    if (e instanceof BudgetExceededError) return json({ error: "That took too much work; please try a simpler question.", text: FALLBACK });
    console.error(route.feature, e instanceof Error ? e.message : e);
    return json({ error: "The AI service didn't answer. Please try again in a minute." }, 502);
  } finally {
    if (spend.usd > 0) ctx.waitUntil(limiter.addSpend(spend.usd));
  }
}

export default {
  async fetch(req: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(req.url);
    if (url.pathname.startsWith("/api/")) return api(req, env, ctx);
    return env.ASSETS.fetch(req);
  },
  // hourly: keep the model's pick current until the race starts, record new results
  async scheduled(_event: ScheduledController, env: Env, ctx: ExecutionContext): Promise<void> {
    ctx.waitUntil(syncGame(env, new URL("https://assets.local/")).then(() => undefined));
  },
} satisfies ExportedHandler<Env>;
