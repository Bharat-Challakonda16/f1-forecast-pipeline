// Beat the model: players, picks, the model's pick and results, in one Durable Object
// (SQLite storage, strongly consistent, free plan). Players are anonymous: a random key
// kept in the visitor's browser identifies them; only its SHA-256 hash is stored.
import { DurableObject } from "cloudflare:workers";
import { cleanName, nameProblem, type Podium, score } from "./game_rules";

const DAILY_ACTIONS = 60; // picks + name changes per player (or IP) per day
const LEADERBOARD = 25;

export interface RaceInfo { key: string; name: string; locksAt: number }

const row3 = (r: Record<string, SqlStorageValue>): Podium => [String(r.p1), String(r.p2), String(r.p3)];

export class Game extends DurableObject<Record<string, unknown>> {
  constructor(ctx: DurableObjectState, env: Record<string, unknown>) {
    super(ctx, env);
    const sql = ctx.storage.sql;
    sql.exec(`CREATE TABLE IF NOT EXISTS players (id TEXT PRIMARY KEY, name TEXT NOT NULL, name_key TEXT NOT NULL UNIQUE, created INTEGER NOT NULL)`);
    sql.exec(`CREATE TABLE IF NOT EXISTS picks (race TEXT, player TEXT, p1 TEXT, p2 TEXT, p3 TEXT, updated INTEGER, PRIMARY KEY (race, player))`);
    sql.exec(`CREATE TABLE IF NOT EXISTS model_picks (race TEXT PRIMARY KEY, name TEXT, p1 TEXT, p2 TEXT, p3 TEXT, updated INTEGER)`);
    sql.exec(`CREATE TABLE IF NOT EXISTS results (race TEXT PRIMARY KEY, name TEXT, p1 TEXT, p2 TEXT, p3 TEXT)`);
    sql.exec(`CREATE TABLE IF NOT EXISTS actions (day TEXT, who TEXT, n INTEGER, PRIMARY KEY (day, who))`);
  }

  private one(q: string, ...b: SqlStorageValue[]) {
    return this.ctx.storage.sql.exec(q, ...b).toArray()[0];
  }

  /** Counts one action for each id; false if any is over today's limit. */
  private allowAction(...who: string[]): boolean {
    const day = new Date().toISOString().slice(0, 10);
    this.ctx.storage.sql.exec("DELETE FROM actions WHERE day < ?", day);
    for (const w of who) {
      const r = this.one("SELECT n FROM actions WHERE day = ? AND who = ?", day, w);
      if (r && Number(r.n) >= DAILY_ACTIONS) return false;
    }
    for (const w of who)
      this.ctx.storage.sql.exec(
        "INSERT INTO actions (day, who, n) VALUES (?, ?, 1) ON CONFLICT (day, who) DO UPDATE SET n = n + 1", day, w);
    return true;
  }

  async join(player: string, rawName: string, ip: string): Promise<{ ok: boolean; error?: string; name?: string }> {
    const problem = nameProblem(rawName);
    if (problem) return { ok: false, error: problem };
    if (!this.allowAction(`p:${player}`, `ip:${ip}`)) return { ok: false, error: "Too many changes today. Try again tomorrow." };
    const name = cleanName(rawName);
    const key = name.toLowerCase();
    const taken = this.one("SELECT id FROM players WHERE name_key = ?", key);
    if (taken && taken.id !== player) return { ok: false, error: "That name is taken." };
    this.ctx.storage.sql.exec(
      `INSERT INTO players (id, name, name_key, created) VALUES (?, ?, ?, ?)
       ON CONFLICT (id) DO UPDATE SET name = excluded.name, name_key = excluded.name_key`,
      player, name, key, Date.now());
    return { ok: true, name };
  }

  async pick(player: string, race: RaceInfo, podium: Podium, ip: string): Promise<{ ok: boolean; error?: string }> {
    if (Date.now() >= race.locksAt) return { ok: false, error: "Picks for this race are locked: it has started." };
    if (!this.one("SELECT id FROM players WHERE id = ?", player)) return { ok: false, error: "Choose a nickname first." };
    if (!this.allowAction(`p:${player}`, `ip:${ip}`)) return { ok: false, error: "Too many changes today. Try again tomorrow." };
    this.ctx.storage.sql.exec(
      `INSERT INTO picks (race, player, p1, p2, p3, updated) VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT (race, player) DO UPDATE SET p1 = excluded.p1, p2 = excluded.p2, p3 = excluded.p3, updated = excluded.updated`,
      race.key, player, ...podium, Date.now());
    return { ok: true };
  }

  /** The model's pick for a race, kept up to date until the race starts, then frozen. */
  async setModelPick(race: RaceInfo, podium: Podium): Promise<void> {
    if (Date.now() >= race.locksAt) return;
    this.ctx.storage.sql.exec(
      `INSERT INTO model_picks (race, name, p1, p2, p3, updated) VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT (race) DO UPDATE SET p1 = excluded.p1, p2 = excluded.p2, p3 = excluded.p3, updated = excluded.updated`,
      race.key, race.name, ...podium, Date.now());
  }

  async addResult(race: string, name: string, podium: Podium): Promise<void> {
    this.ctx.storage.sql.exec(
      "INSERT INTO results (race, name, p1, p2, p3) VALUES (?, ?, ?, ?, ?) ON CONFLICT (race) DO NOTHING",
      race, name, ...podium);
  }

  /** Everything the page shows, for one player (or a visitor without a name yet). */
  async state(player: string, race: RaceInfo, season: string) {
    const sql = this.ctx.storage.sql;
    const me = this.one("SELECT name FROM players WHERE id = ?", player);
    const myPick = this.one("SELECT p1, p2, p3 FROM picks WHERE race = ? AND player = ?", race.key, player);
    const model = this.one("SELECT p1, p2, p3 FROM model_picks WHERE race = ?", race.key);
    const players = Number(this.one("SELECT count(*) AS n FROM players")?.n ?? 0);
    const pickers = Number(this.one("SELECT count(*) AS n FROM picks WHERE race = ?", race.key)?.n ?? 0);

    // scored races of the season
    const results = sql.exec("SELECT race, name, p1, p2, p3 FROM results WHERE race LIKE ? ORDER BY race", `${season}-%`).toArray();
    const resultOf = new Map(results.map((r) => [String(r.race), row3(r)]));
    const modelPicks = new Map(sql.exec("SELECT race, p1, p2, p3 FROM model_picks WHERE race LIKE ?", `${season}-%`).toArray().map((r) => [String(r.race), row3(r)]));
    const modelScores = new Map<string, number>();
    for (const [rk, res] of resultOf) {
      const mp = modelPicks.get(rk);
      if (mp) modelScores.set(rk, score(mp, res));
    }
    const totals = new Map<string, { name: string; points: number; races: number; beat: number; exact: number }>();
    const myRaces: { race: string; name: string; pick: Podium; result: Podium; points: number; model: number | null }[] = [];
    for (const p of sql.exec(
      `SELECT k.race, k.player, k.p1, k.p2, k.p3, pl.name FROM picks k JOIN players pl ON pl.id = k.player WHERE k.race LIKE ?`,
      `${season}-%`).toArray()) {
      const res = resultOf.get(String(p.race));
      if (!res) continue;
      const pick = row3(p);
      const pts = score(pick, res);
      const m = modelScores.get(String(p.race));
      const t = totals.get(String(p.player)) ?? { name: String(p.name), points: 0, races: 0, beat: 0, exact: 0 };
      t.points += pts;
      t.races += 1;
      t.exact += pick.filter((d, i) => d === res[i]).length;
      if (m !== undefined && pts > m) t.beat += 1;
      totals.set(String(p.player), t);
      if (p.player === player)
        myRaces.push({ race: String(p.race), name: String(results.find((r) => r.race === p.race)?.name ?? p.race), pick, result: res, points: pts, model: m ?? null });
    }
    const ranked = [...totals.entries()]
      .map(([id, t]) => ({ id, ...t }))
      .sort((a, b) => b.points - a.points || b.exact - a.exact || a.name.localeCompare(b.name));
    const myRank = ranked.findIndex((r) => r.id === player);
    const modelTotal = [...modelScores.values()].reduce((a, b) => a + b, 0);
    return {
      race: { key: race.key, name: race.name, locks_at: new Date(race.locksAt).toISOString(), locked: Date.now() >= race.locksAt },
      me: me ? { name: String(me.name), pick: myPick ? row3(myPick) : null, rank: myRank >= 0 ? myRank + 1 : null, races: myRaces.reverse() } : null,
      model_pick: model ? row3(model) : null,
      players,
      pickers,
      leaderboard: ranked.slice(0, LEADERBOARD).map((r, i) => ({ rank: i + 1, name: r.name, points: r.points, races: r.races, beat_model: r.beat, you: r.id === player })),
      model: { points: modelTotal, races: modelScores.size },
      last_result: results.length
        ? (() => {
            const r = results[results.length - 1];
            return { race: String(r.race), name: String(r.name), podium: row3(r), model_points: modelScores.get(String(r.race)) ?? null };
          })()
        : null,
    };
  }
}
