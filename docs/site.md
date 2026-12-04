# The site: Pitwall AI (Phase 8)

<https://pitwall-ai.bharatchallakonda.workers.dev>

One Cloudflare Worker (free plan) serves everything: the React site, the published forecast
files and the AI endpoints. The race simulator runs in the visitor's browser, so the site
has no server to keep running and costs nothing to host.

```
 Forecast workflow (Databricks, daily) ──► site_data/*.json on the `data` branch
                                                   │  Deploy site workflow
                                                   ▼
                   Cloudflare Worker  `pitwall-ai`  (web/wrangler.jsonc)
          ┌───────────────────────────┬──────────────────────────────────────┐
          │ static: web/dist + /data  │ /api/*: worker/index.ts              │
          │ (React pages, JSON)       │ AI calls, limits (Durable Object)    │
          └───────────────────────────┴──────────────────────────────────────┘
                      │                                │
                      ▼                                ▼
   browser: pages read /data/*.json      browser asks; the Worker answers from
   labs run the Python simulator         the published data + the visitor's input
   (Pyodide, web worker)
```

## Pages (web/src)

React 18 + Vite, no UI or chart library: charts are plain HTML/SVG following one colour
system (light and dark), with hover tooltips and text labels so nothing depends on colour
alone. Pages read the same JSON files the forecast publishes (`src/data.ts`).

Five tabs (`App.tsx`): a top bar on wide screens, a bottom bar with icons on phones. Each tab
is a switch over the pages it holds (`hub.tsx`, `pages/hubs.tsx`); the chosen view is in the
address (`?view=`), and a view mounts when first opened and then stays mounted so a
simulation survives switching back.

| Tab | Address | Views |
|---|---|---|
| Race | `/` | Forecast · Simulate the race (`?view=simulate`) |
| Season | `/season` | Drivers' title · Constructors · Driver profiles |
| Play | `/play` | Beat the model |
| Lab | `/lab` | Change this race (what-if) · Change the rules (`?view=rules`) |
| Trust | `/trust` | Live record · Backtest · How it works |

### Image slots (`src/ui.tsx`)

Driver and team pictures are optional files placed in `web/public/img/` (committed with the
site). Each slot tries `.png`, then `.webp`, then `.jpg`; a missing image shows a designed
placeholder in the team colour (or nothing, for logos and cars), so the site never looks
broken. PNG with a transparent background suits the dark theme best.

| Slot | File | Used on | Suggested size |
|---|---|---|---|
| Chest-up portrait | `img/drivers/<driver_id>-head.png` | standings avatars, status board, Play, labs | ~500×700 |
| Standing pose | `img/drivers/<driver_id>-full.png` (falls back to `-head`) | podiums, driver profile | ~400×950 |
| Driver card | `img/drivers/<driver_id>-card.png` | Driver profiles grid | 3:4 |
| Team logo | `img/teams/<constructor_id>-logo.png` | constructors, Who gains, upgrade picker | square |
| Team car | `img/teams/<constructor_id>-car.png` | bottom of a driver profile | ~1300 wide |

Driver ids: albon, antonelli, arvid_lindblad, sainz, leclerc, alonso, colapinto, bortoleto,
russell, hadjar, stroll, norris, hamilton, lawson, max_verstappen, hulkenberg, bearman,
piastri, gasly, rafael_camara, perez, bottas. Team ids: mercedes, ferrari, red_bull, mclaren,
rb, alpine, haas, audi, williams, aston_martin, cadillac. Only publish images you have the
right to use.

### Data the redesigned pages read

- `tracks.json`: circuit outlines (x/y from `gold.track_models`, the lap simulator's tracks)
  for the Forecast header and the Simulate track map, and circuit locations (for the rules
  lab's world map).
- `season.json`: `rank_distribution` per driver/team (chance of each final position) for
  the championship status board (decided / still open).
- `drivers.json`: trait ratings out of 100 (grid average 75, `predict/drivers.py`), overall
  rating, strengths/weaknesses, and careers (`predict/careers.py` from
  `gold.driver_career_seasons`, every season since 1950): honours, totals, rates, record and
  best-on-the-grid badges, the rising-star note, the season-by-season table.
- `insights.json`: `podium_why`, a short AI text per podium driver per stage.
- The in-browser replay adds every car's race time per lap, so the track map places cars by
  their real gaps.

"Ask the model" is a chat button on every page (`pages/Ask.tsx`; `?ask=1` opens it). The
old addresses (`/what-if`, `/accuracy`, `/ask`, ...) redirect to their new place. Design
rule: no view is taller than 3 screens (the first plus two scrolls) on a laptop or a phone,
even after running a simulation; long tables show the top 10 first and details fold away.

## The simulator in the browser (web/src/sim, src/f1_forecast/sim/web.py)

The labs use the forecast's own Python simulator, not a rewrite, so the site and the
forecast always agree.

- At build time `scripts/py-bundle.mjs` packs `src/f1_forecast/sim` (and the two feature
  helpers it imports) into `public/py/f1_forecast.json` (about 170 KB).
- A web worker (`src/sim/worker.ts`) loads Pyodide 0.27 with NumPy and pandas from the
  jsDelivr CDN, writes the Python files into its file system, and loads the published
  `sim_inputs.json` and `rules_lab.json`. The page never freezes while it runs.
- `sim/web.py` is the only interface: JSON in, JSON out (`load`, `whatif`, `replay`,
  `rules_effects`, `rules_teams`, `rules_race`). It checks every setting
  (`scenario.validate`, the rules lab's limits) before running.

Measured in a real browser: ready in about 7 s on a first visit (about 15 MB, cached
afterwards); 2,000 races with and without a change in 3.4 s; a replayed race in 0.9 s; the
lap simulator at 26 tracks in 2.4 s.

## The AI endpoints (web/worker)

The AI API key exists only as a Worker secret. The browser sends a question or the
simulator's result; the Worker builds the facts itself from the published files wherever
it can (rosters, forecast, championship), so a visitor can't feed it made-up data for most
features.

| Endpoint | What it does | Checks |
|---|---|---|
| `POST /api/whatif/interpret` | question → simulator settings (only this race's drivers and teams, only supported kinds) | unknown names and missing values reported, pace capped |
| `POST /api/whatif/explain` | short explanation of the result, with how the simulator models each change | numbers + claims |
| `POST /api/rules/interpret` | rule idea → the lab's 8 knobs, with the assumption behind each, small / medium / large | clipped to the lab's limits |
| `POST /api/commentary` | one line per key moment of a simulated race | input re-validated; numbers + claims; no line about a lap without a moment |
| `POST /api/chat` | answers by looking things up in the published data (6 tools) | numbers + claims; honest fallback |
| `GET /api/status` | whether AI is set up | – |

"Numbers + claims" is the same two-step check as the published texts (`ai/llm.ts`, a port
of `src/f1_forecast/ai/llm.py`): every number in a text must appear in its facts (rounding
allowed), then a second model lists the text's claims and flags any the facts don't
support. One retry with the problems named; a text that still fails is dropped. A text the
model can't finish (cut off, unreadable) counts as a failure, not an error.

**Limits** (`worker/limits.ts`, stored in a SQLite-backed Durable Object, so counts are
exact): per visitor (a salted hash of the IP and the day; the IP is never stored) and per
site, every UTC day.

| Feature | Per visitor | Whole site |
|---|---|---|
| Chat | 20 | 300 |
| What-if (question / explanation) | 10 / 10 | 150 / 150 |
| Rules idea | 15 | 200 |
| Commentary | 15 | 300 |

On top of those, the site's AI spending stops at `DAILY_USD_CAP` ($0.30 a day, at most
about $9 a month); each request also has its own small budget. Every call uses a small,
fast model.

## Beat the model (web/worker/game.ts, game_rules.ts)

A podium game. Players are anonymous: the browser makes a random key (kept in local
storage) and the Worker stores only its SHA-256 hash, with the public nickname (3-20
characters, reserved and rude names refused, unique ignoring case). Picks and results live
in a second SQLite Durable Object.

- A pick is three different drivers of the next race, in order; it can change until the
  race start (`race_start_utc`), then it is locked.
- Scoring: right driver in the right place 3, a podium finisher in the wrong place 1 (9 at
  most). The model plays by the same rules with its three highest win chances; an hourly
  cron (`17 * * * *`) keeps its pick current until the race starts and then it is frozen.
- Results come from `track_record.json` (the daily forecast run, `podium_ids`), added by
  the same cron or on the next page visit. Season totals, "beat the model" counts and the
  leaderboard are computed from picks and results.
- Limits: 60 picks or name changes per player and per IP a day.

## Deploy and run locally

See the README (`Run the site locally`, `Deploy`). Tests: `npx vitest run` in `web/`
(Worker logic, with a fake API client) and `tests/test_web_sim.py` (the browser simulator
API, on published fixtures).
