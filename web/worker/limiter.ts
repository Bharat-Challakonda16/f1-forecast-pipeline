// Daily limits for the AI features, kept in one Durable Object (strongly consistent
// SQLite storage, free plan). Three gates, all per UTC day:
//   - the site's total AI spend (DAILY_USD_CAP; above it every AI feature pauses),
//   - uses per feature for the whole site,
//   - uses per feature per visitor (visitor = salted hash of the IP, never stored raw).
import { DurableObject } from "cloudflare:workers";
import { decide, type Feature, type Gate, today } from "./limits";

export { FEATURES, type Feature, type Gate } from "./limits";


export class Limiter extends DurableObject<Record<string, unknown>> {
  constructor(ctx: DurableObjectState, env: Record<string, unknown>) {
    super(ctx, env);
    ctx.storage.sql.exec(
      "CREATE TABLE IF NOT EXISTS uses (day TEXT, key TEXT, n INTEGER, PRIMARY KEY (day, key))",
    );
    ctx.storage.sql.exec("CREATE TABLE IF NOT EXISTS spend (day TEXT PRIMARY KEY, usd REAL)");
  }

  private n(day: string, key: string): number {
    const r = this.ctx.storage.sql.exec("SELECT n FROM uses WHERE day = ? AND key = ?", day, key).toArray();
    return r.length ? Number(r[0].n) : 0;
  }

  private usd(day: string): number {
    const r = this.ctx.storage.sql.exec("SELECT usd FROM spend WHERE day = ?", day).toArray();
    return r.length ? Number(r[0].usd) : 0;
  }

  /** Check every gate and, if all pass, count the use. */
  async allow(feature: Feature, visitor: string, capUsd: number): Promise<Gate> {
    const day = today();
    this.ctx.storage.sql.exec("DELETE FROM uses WHERE day < ?", day);
    const used = { visitor: this.n(day, `${feature}:${visitor}`), site: this.n(day, feature), usd: this.usd(day) };
    const gate = decide(feature, used, capUsd);
    if (gate.ok)
      for (const key of [feature, `${feature}:${visitor}`])
        this.ctx.storage.sql.exec(
          "INSERT INTO uses (day, key, n) VALUES (?, ?, 1) ON CONFLICT (day, key) DO UPDATE SET n = n + 1",
          day, key,
        );
    return gate;
  }

  async addSpend(usd: number): Promise<number> {
    const day = today();
    this.ctx.storage.sql.exec(
      "INSERT INTO spend (day, usd) VALUES (?, ?) ON CONFLICT (day) DO UPDATE SET usd = usd + excluded.usd",
      day, usd,
    );
    return this.usd(day);
  }

  async spentToday(): Promise<number> {
    return this.usd(today());
  }
}
