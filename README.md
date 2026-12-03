# Pitwall AI (repo: f1-forecast-pipeline)

> Data-driven predictions for the **upcoming** Formula 1 races (whatever is next on the calendar, today), updated after every session, built on a Databricks lakehouse with Monte Carlo race simulation. Public launch target: before the 2027 season opener.

**Unofficial fan project. Not affiliated with Formula 1.** Non-commercial. No F1 or team logos, no driver photos.

---

**Live site: <https://pitwall-ai.bharatchallakonda.workers.dev>**

## What it does

- **Race forecasts:** pole, win, podium, points and retirement chances for every driver,
  from 10,000 lap-by-lap simulations of the next race, updated before the weekend, after
  practice and after qualifying
- **Championship:** title odds and the likely range of final points, from simulated seasons
- **Weather-aware:** wet chances from 25 years of local climate, moved by the forecast in
  the last week; wet sessions simulated; track temperature from the forecast
- **Driver traits since 2001:** a Bayesian teammate-network model (qualifying and race pace,
  wet skill, starts, tyre management, consistency, error rate)
- **Labs that run in your browser:** what-if (rain, penalties, safety cars, upgrades...),
  watch a simulated race lap by lap, and a rules lab with a physics lap simulator on 26
  calibrated tracks
- **AI on top, kept honest:** race briefs, reviews, commentary, a what-if and rules
  translator and a chat, all written from the model's own numbers and checked twice
- **Honest validation:** every past race predicted again with only what was known before
  it, compared with simple rules

## Architecture

```
 Sources: Jolpica, FastF1, OpenF1, Open-Meteo, FIA documents, news feeds, pre-season testing
        │  GitHub Actions (scheduled): download once, land as immutable files
        ▼
 ┌──────────── Databricks Free Edition (Unity Catalog) ────────────┐
 │ BRONZE  raw, as received (Auto Loader, each file read once)     │
 │ SILVER  clean, typed, deduplicated, quality-checked             │
 │ GOLD    features, model fits, backtests, versioned predictions  │
 └─────────────────────────────────────────────────────────────────┘
        │  Forecast workflow (daily 10:30 UTC): simulate, write small JSON files
        ▼
 site_data/*.json on the `data` branch
        │  Deploy site workflow (after every forecast)
        ▼
 ┌──────────── Cloudflare Worker (free plan) ──────────────────────┐
 │ React site (static files) + the forecast JSON                   │
 │ /api/*   AI endpoints: key kept here, daily limits + spend cap  │
 └─────────────────────────────────────────────────────────────────┘
        ▼
 Visitor's browser: pages + the Python race simulator (Pyodide, in a web worker)
```

Pipelines are incremental and idempotent: downloads never repeat, bronze loads exactly
once, and silver and gold are rebuilt deterministically with data quality and known-F1-fact
checks that fail the build. Every prediction is stored with its model version, data cutoff
and the weather it assumed. The site needs no server of its own: the labs run the same
Python simulator as the forecast, compiled for the browser. See
[docs/site.md](docs/site.md) for how the site works.

**Data:** 2001 → latest race results, qualifying and ~880k laps; 2018+ telemetry and car
positions (~880M rows, FastF1 + OpenF1); hourly weather per circuit since 2001; FIA
documents and news since 2019; pre-season testing since 2022. See
[docs/data_dictionary.md](docs/data_dictionary.md) for every table and
[docs/methodology.md](docs/methodology.md) for how each feature is measured and validated.

**How good is it?** (backtest, model `sim_v11`, settings tuned on 2025 only; 2026 is the
fair test, 22 races)

| Before qualifying | Model | Best simple rule |
|---|---|---|
| Winner log loss (lower is better), before the weekend | **1.64** | 1.83 (championship order) |
| Winner log loss, after practice | **1.61** | 1.83 |
| Podium finishers picked, before the weekend | **58%** | 52% (previous race) |
| Pole log loss, after practice | **1.92** | 2.07 (championship order) |

| After qualifying | Model | Grid order |
|---|---|---|
| Winner log loss | **1.12** | 1.28 |
| Winner picked | 68% | 68% |

Probabilities are well calibrated. The weak spot is the model's single favourite in 2026:
before qualifying it won 5 of 22 races, against 8 for the championship leader. In 2025 it
did better than the simple rules. See [docs/backtest_report.md](docs/backtest_report.md).

## Phase checklist

- [x] **0. Setup:** repo, tooling, CI, Databricks catalog/schemas, hello Delta job
- [x] **1. Data pipeline:** Jolpica (2001+), OpenF1 (2023+), FastF1 (2018–22), Open-Meteo history, 2027 calendar, circuit facts; bronze → silver; DQ checks; idempotency proven
- [x] **2. Features:** Bayesian driver traits (7, since 2001), car profiles incl. telemetry corner speeds, tyre models, safety-car / incident rates, pace trends; known-fact and quality checks
- [x] **3. Simulator:** qualifying model, vectorised lap-by-lap race sim (strategies, safety cars, overtaking calibrated per circuit), season and championship odds, joint car / driver / track model, after-practice update, leak-free backtests tuned on 2025 and tested on 2026
- [x] **4. MVP launch:** Streamlit app, daily forecast workflow publishing to the `data` branch
- [x] **5. Weather pipeline:** daily forecasts + past forecasts (2024+), wet chance from climate and forecast, track temperature from the forecast, wet sessions simulated, weather stored with every prediction
- [x] **6. Constructors + news:** FIA documents (upgrade lists, stewards' decisions) and F1 news read by AI; known grid penalties in the forecast (sim_v9); winter carry-over and new-team start (sim_v10); upgrades tested and shown for context only
- [x] **7. Rules lab:** car fingerprints from telemetry, physics lap simulator on 26 calibrated tracks, rules lab (sliders, rule packages, AI free text), tested on the 2026 rules; pre-season testing in the forecast after rule changes and for new teams (sim_v11; first-race car error roughly halved in 2022 and 2026)
- [x] **8. Polish + launch:** Pitwall AI, a React site on Cloudflare; the simulator runs in the browser; AI endpoints in a Worker with daily limits and a spend cap; automatic deploy after every forecast; docs
- [ ] **9. Run it:** ✅ live track record of published forecasts, ✅ weekend refresh after practice and qualifying, ✅ Beat the model (fan podium game); next: first race weekend running on its own

## The site

Five tabs, and an **Ask the model** chat button on every page (a chat that looks answers up
in the forecast data).

| Tab | What it shows |
|---|---|
| **Race** | *Forecast:* every driver's chances, likely tyre strategies, weather, news, how the forecast changed over the weekend, an AI race brief. *Simulate the race:* one simulated race lap by lap (position chart, running order, commentary) |
| **Season** | title odds and the likely range of final points for drivers and constructors, with AI summaries; each driver's traits as the model rates them, with an AI scouting card |
| **Play** | Beat the model: pick the podium before each race under a nickname; scored against the result like the model's own pick, with a season leaderboard |
| **Lab** | *Change this race:* weather, safety cars, grid penalties, driver or team pace, or ask in your own words; 2,000 races with and without the change, then an AI explanation. *Change the rules:* every car's downforce, drag, power, grip, weight, DRS, overtaking, tyre wear, a rule package or your own idea; lap times at 26 tracks, which teams gain, the next race re-run |
| **Trust** | the live record of every published forecast with an AI review of every race, the backtest against simple rules, and how it all works |

**AI features, kept honest.** The model's numbers never come from the AI. Every text is
written from facts the pipeline computed. Then every number in it must match those facts,
and a second, cheaper model checks every claim, including who a number belongs to. A text
that still fails after one retry is dropped, so the site shows no text rather than a wrong
one. The published texts are written by the daily forecast run (`src/f1_forecast/ai/`); the
interactive ones by the Worker (`web/worker/ai/`, the same prompts and checks). Each visitor
and the whole site have daily limits, and AI spending stops at $0.30 a day.

**Run the site locally**

```powershell
cd web
npm install
npm run data        # copy the latest published forecast (data branch) into public/data
npm run dev         # the site at http://localhost:5173 (labs work; AI needs the Worker)
# with the AI Worker: put ANTHROPIC_API_KEY in web/.dev.vars (gitignored), then
npm run build; npx wrangler dev   # http://localhost:8787
```

**Deploy:** the `Deploy site` workflow builds and deploys after every `Forecast` run and on
site changes. It needs the repository secrets `CLOUDFLARE_API_TOKEN` (an "Edit Cloudflare
Workers" token) and `CLOUDFLARE_ACCOUNT_ID`, and passes `ANTHROPIC_API_KEY` to the Worker.

**Forecast data:** the `Forecast` workflow runs daily at 10:30 UTC, after the 09:00 data
build, forecasts the next race at every stage the data allows plus the championship, saves
the results to `gold.predictions` and publishes `site_data/` on the `data` branch.
`python -m f1_forecast.predict.live` does the same locally (needs the Databricks config).
The original Streamlit app (`app/`) still runs from that branch.

## Repo layout

```
configs/                  sources.yaml (endpoints, limits), calendar_2027.csv, circuits_seed.csv
src/f1_forecast/ingest/   downloaders: jolpica, openf1, fastf1_ingest, openmeteo, weather_forecast, fia_docs, news, testing
src/f1_forecast/features/ Bayesian trait models + joint field model (PyMC), corners, fingerprints, tracks, rain + track temperature models
src/f1_forecast/sim/      event inputs, qualifying, race engine, strategies, season odds, lap simulator, rules lab, web.py (browser API)
src/f1_forecast/backtest/ season backtest, metrics, tuning, testing evaluation
src/f1_forecast/predict/  live forecasts for the next race + championship, JSON for the site
src/f1_forecast/ai/       AI texts and news reading, with the number and claim checks
src/f1_forecast/ops/      run_job (trigger Databricks jobs), run_sql (run layered SQL locally)
web/                      Pitwall AI: React site (src/), Cloudflare Worker with the AI endpoints (worker/)
app/                      the original Streamlit app
databricks/               notebooks, sql (silver, gold, quality checks), resources (Asset Bundle jobs)
.github/workflows/        CI, ingestion, data build, feature fits, forecast, site deploy
docs/                     methodology, data dictionary, backtest report, site
tests/                    pytest suite (web/worker/*.test.ts for the Worker)
```

## Local setup

Requires Python 3.11+.

```powershell
py -3.12 -m venv .venv
.venv\Scripts\Activate.ps1
pip install -e ".[dev]"
pre-commit install
pytest
```

### Databricks (project-local, isolated from any other profiles)

Everything Databricks-related stays inside this repo folder; `~/.databrickscfg` is never read or written.

1. Download the Databricks CLI (Windows zip from the
   [databricks/cli releases](https://github.com/databricks/cli/releases)) and put `databricks.exe` in `.tools/` (gitignored).
2. Create `.databrickscfg` in the repo root (gitignored):

   ```ini
   [f1forecast]
   host  = https://<your-workspace>.cloud.databricks.com
   token = <personal access token>
   ```

3. Run through the wrapper, which pins the config file and profile:

   ```powershell
   scripts\dbx.cmd current-user me
   scripts\dbx.cmd bundle validate
   scripts\dbx.cmd bundle deploy
   scripts\dbx.cmd bundle run hello_delta
   ```

   If the workspace can't create catalogs, add `--var catalog=workspace` to `deploy` and `run`.

## Data sources and attribution

- [Jolpica-F1](https://github.com/jolpica/jolpica-f1): results, qualifying, laps, pit stops since 2001 (free non-commercial CSV dump + API)
- [OpenF1](https://openf1.org/): 2023+ telemetry, positions, laps, tyres, weather (CC BY-NC-SA 4.0)
- [FastF1](https://docs.fastf1.dev/): 2018–2022 detail; since Oct 2026 F1's timing archive needs an F1 TV subscription, used once for the backfill. Raw F1 timing data is never republished; the app shows only derived results.
- [Open-Meteo](https://open-meteo.com/): weather history and forecasts (CC BY 4.0, non-commercial)
- RSS/GDELT (Phase 6): headlines and links only

See [configs/sources.yaml](configs/sources.yaml) for endpoints and rate limits.

## Disclaimer

Unofficial fan project, not affiliated with Formula 1, the FIA, or any team. F1 and related marks belong to their owners.
