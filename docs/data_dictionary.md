# Data dictionary

Unity Catalog: `f1_forecast` · schemas `bronze` → `silver` → `gold`. How gold features are measured: [methodology.md](methodology.md).
Row counts as of **2026-11-24** (data through the 2026 Las Vegas GP, round 21).

## How data flows

| Step | Where | How |
|---|---|---|
| Download | GitHub Actions (`ingest_*.yml`) | Polite, rate-limited, never re-downloads; writes straight to the landing Volume |
| Landing | `/Volumes/f1_forecast/bronze/landing/<source>/…` | Raw files, immutable once written |
| Bronze | `bronze.*` | Values exactly as received (text). Jolpica dump = full snapshot per dump; API pages merged on file path; OpenF1/FastF1/Open-Meteo via Auto Loader (exactly once) |
| Silver | `silver.*` | Typed, conformed IDs, rebuilt in full from bronze on every run (`build_silver.yml`, daily). Proven idempotent: identical content hash across runs |
| Quality | `silver.dq_results` | 37 checks after every build; `error` checks fail the job |

**Conformed keys**

| Key | Format | Example |
|---|---|---|
| `driver_id` | Jolpica driver reference (generated `first_last` for practice-only drivers Jolpica doesn't know) | `alonso`, `mick_schumacher`, `sean_gelael` |
| `constructor_id` | Jolpica team reference | `red_bull` |
| `circuit_id` | Jolpica circuit reference | `monza` |
| `session_code` | `FP1` `FP2` `FP3` `SQ` (sprint qualifying/shootout) `S` (sprint) `Q` `R` | `Q` |
| `session_id` | `<season>_<round>_<session_code>` | `2025_17_Q` |

## Silver

| Table | Key | Rows | What it holds |
|---|---|---:|---|
| `seasons` | season | 27 | 2001–2027 with `regulation_era` (v10 → active_aero_2026) and `is_major_rule_change` |
| `circuits` | circuit_id | 39 | Every circuit raced since 2001 + 2027 venues; location (Jolpica) + hand-curated facts (`configs/circuits_seed.csv`) |
| `events` | season, round | 533 | Every round 2001–2027; `status` completed / scheduled / cancelled; 2027 from the announced calendar until Jolpica publishes it |
| `sessions` | session_id | 2,284 | Every session with keys into each source (`openf1_session_key`, `has_fastf1`) |
| `drivers` | driver_id | 159 | Everyone who raced since 2001 (+ 11 practice-only test drivers); DOB, debut season |
| `constructors` | constructor_id | 40 | Teams since 2001 with `color_hex` |
| `entries` | season, round, car_number | 10,737 | Who drove which car for which team; `is_race_entry` separates reserve (FP-only) drivers |
| `driver_seasons` | season, driver_id, constructor_id | 641 | Race entries per season with `teammate_ids`: basis of the teammate network |
| `session_drivers` | session_id, car_number | 19,565 | Car number → driver for FastF1/OpenF1 sessions (`mapped_via`: entry / FastF1 id / name / generated) |
| `results` | session_id, driver_id | 11,251 | Race + sprint classification; `status_class` finished / accident / mechanical / other / disqualified / did_not_start |
| `qualifying` | session_id, driver_id | 10,417 | Q + SQ: final position, best time per part (`q1_ms` `q2_ms` `q3_ms`), `format` |
| `laps` | session_id, driver_id, lap | 879,340 | Every lap: official time/position (Jolpica, 2001+) + sectors, speed traps, tyres, stint, pit flags, track status (FastF1 2018–22, OpenF1 2023+); `lap_time_flag` marks outliers (never deleted) |
| `pit_stops` | session_id, driver_id, stop_number | 34,502 | Total pit time (Jolpica 2011+) + lane / stationary time (OpenF1 2023+) |
| `session_weather` | session_id, sample_utc | 95,083 | Trackside air/track temp, humidity, rain, wind (~1/min), 2018+ |
| `weather_hourly` | circuit_id, time_utc | 8,831,160 | Hourly history per circuit since 2001 (Open-Meteo reanalysis), 39 circuits |
| `weather_forecasts` | season, round, source, issued, lead_days, time_utc | 39,504 | Hourly forecasts for race weekends: `previous_runs` = what the forecast issued 0-7 days before said (2024+), `live` = daily snapshots (Phase 5) |
| `weather_ensemble` | season, round, issued_utc, time_utc, member | 7,344 | ECMWF ensemble (51 members) rain and temperature for upcoming weekends, daily snapshots (kept for later calibration) |
| `car_telemetry` (view) | — | ~442M | Speed, RPM, gear, throttle, brake, DRS at ~4 Hz, 2018+ (view over bronze) |
| `car_positions` (view) | — | ~438M | x/y/z position at ~4 Hz, 2018+ (view over bronze) |
| `dq_results` | run_id, check_name | 37/run | History of every quality check run |

### Data era coverage

| | 2001–2010 | 2011–2017 | 2018–2022 | 2023 → |
|---|---|---|---|---|
| Results, qualifying, race lap times | ✅ | ✅ | ✅ | ✅ |
| Pit stops | — | ✅ | ✅ | ✅ (+ lane/stationary time) |
| Tyres, sectors, practice laps, telemetry, positions, trackside weather | — | — | ✅ FastF1 | ✅ OpenF1 |
| Track status per lap (green/SC/VSC/red) | — | — | ✅ | Phase 2 (from race control) |
| Hourly weather at the circuit | ✅ | ✅ | ✅ | ✅ |

### Known gaps (documented, not hidden)

- 2001–2002 qualifying is mostly missing at the source; full from 2003.
- Sessions that never ran: 2019 Japan FP3 (typhoon), 2020 Styria FP3 (rain), 2020 Eifel FP1+FP2 (fog), 2021 Russia FP3 (rain).
- 2018 Monza race: Ricciardo's tyre compounds missing (FastF1 tyre-data bug; lap times complete).
- 2025 Baku qualifying laps come from FastF1 (OpenF1 has none).
- OpenF1 feeds occasionally include non-F1 cars (2023 Hungary FP1); they are excluded in silver.

## Silver: news (Phase 6)

| Table | Grain | Notes |
|---|---|---|
| `fia_documents` | one row per FIA document | `published_utc` (fia.com shows Paris time), round matched by name, else by date |
| `car_upgrades` | team × round × part | AI-read upgrade lists; `n_parts` 0 = no updates declared |
| `grid_penalties` | penalty × driver | `places` (99 = back / pit lane), `season`/`round`/`target_session` = the first start after `published_utc` |
| `news_headlines` | headline (earliest copy) | AI tag `kind`, `driver_id`/`constructor_id`, `seen_utc`, round = first race starting after it |

`gold.team_upgrades`: per team and round, counts of parts by reason and `n_major_aero`
(performance parts on floor/diffuser/sidepods/engine cover/bodywork), `published_utc`,
`season_first_round` (new cars, not upgrades).

## Silver: pre-season testing (Phase 7)

`testing_laps`: one row per testing lap (OpenF1 2023+, FastF1 2022; FastF1 found no
timing for 2020–2021 and the private 2022 Barcelona test, retried up to 3 times): season,
date, day, driver number and code, team as written and `constructor_id` (matched by name to
the same season's race entries), lap time, tyre compound, stint and stint length, speed
trap. Pit-out and in-laps removed. Kept apart from `silver.laps`, so testing never enters
the race models.

`gold.testing_pace`: per season and team, laps run, best lap, mean of the 5 fastest laps,
median long-run lap (stints of 8+ laps, within 108% of the team's best), each as % gap to
the median team, and `test_gap_pct` (their average), `last_test_date`.

## Gold (features)

- `car_fingerprint_sessions` (per quali session × team) and `car_fingerprints` (season to
  date per team and round): slow / medium / fast corner speed, straight-line efficiency,
  top speed with and without DRS, DRS gain, braking; all kph vs the field (Phase 7).
- `quali_best_lap_telemetry` now also has throttle, brake, DRS, gear and rpm.
- `quali_best_lap_positions`: x / y / z of every driver's fastest qualifying lap, 2023+.
- `track_models` (per circuit, every 5 m: distance, x, y, curvature measured and effective,
  DRS / straight-mode share, real median speed) and `track_calibration` (per circuit: the
  field-average car and how well the simulated lap matches the real one), from
  `features/run_tracks.py` (Phase 7 lap simulator).


| Table | Grain | What it holds |
|---|---|---|
| `driver_traits` | trait, model_version, data_cutoff, driver, season | 7 Bayesian traits with std error and 90% interval: quali_pace, race_pace, consistency, tyre_wear, starts, error_rate, wet_skill |
| `quali_teammate_gaps`, `race_teammate_gaps`, `consistency_teammate_gaps`, `tyre_wear_teammate_gaps`, `start_teammate_gaps`, `wet_teammate_gaps` | session, teammate pair | model inputs |
| `race_laps` | session, driver, lap | every race lap with clean / exclusion reason |
| `race_conditions` | race | wet flags (broad + confident), pole ratio, rain |
| `retirement_causes`, `driver_season_errors` | race x driver / season x driver | retirement cause (Jolpica or inferred), error counts |
| `race_neutralisations` | race | safety car / VSC / red flag / lap-1 incident (official or inferred) |
| `track_event_rates` | circuit | event probabilities per race |
| `circuit_measures` | circuit | pit-stop loss, passes per green lap, overtaking difficulty 1-5 |
| `team_event_pace` | team x event | gap to fastest, 5-race trend |
| `car_profiles` | team x season x round | pace, track-type strengths, speed trap, tyre wear, reliability, pit stops (season-to-date) |
| `quali_best_lap_telemetry`, `corner_speeds`, `car_corner_profiles` | lap samples / session x team / team x round | telemetry corner speeds by class |
| `tyre_stints`, `tyre_temp_sensitivity`, `tyre_models` | stint / compound / circuit x compound | wear, temperature effect, fresh-tyre pace, stint lengths |
| `driver_session_pace` | kind (quali / race), season, round, driver | pace vs the session median (best qualifying lap / median clean race lap), wet and outlier flags; input of the field model |
| `driver_practice_pace` | season, round, practice session, driver | 2018+: best-lap pace vs the session median, long-run pace vs other long runs on the same compound; input of the after-practice stage |
| `session_rain` | session (Q, SQ, S, R; 2001+ incl. upcoming) | time window (1 h before the start to the typical end), wet flag (2018+: wet tyres on >= 10% of laps), rain in the hourly history |
| `session_rain_climate` | session, earlier year, day offset (-7..+7) | rain, air temperature and sunshine in the same window on nearby days of earlier years: the climate behind the wet chance |
| `session_rain_forecast` | session, source, issue, lead_days | forecast rain, air temperature and sunshine in the session window |

## Gold (Phase 3 model outputs and backtests)

| Table | Grain | What it holds |
|---|---|---|
| `field_effects` | kind, model_version, data_cutoff, effect, keys | joint field model per cutoff: car per team per round, car x track type, driver skill per season, driver x track type, driver x circuit, debut season, learned spreads (`hyper:*`) |
| `predictions` | snapshot (stage, season, round, cutoff, model_version), driver | pole / grid and win / podium / points / DNF probabilities, expected position and points; from sim_v8 also the weather assumed (`p_wet_quali`, `p_wet_race`, `track_temp_c`) |
| `backtest_events` | model_version, season, round, stage, method, metric | score of every race for the model and each baseline |
| `backtest_results` | model_version, season, stage, method, metric | season averages of the above |
| `backtest_calibration` | model_version, season, stage, prediction, probability bin | mean predicted vs observed frequency |

## Bronze

| Source | Tables | Largest |
|---|---|---|
| Jolpica dump (snapshot) | `jolpica_dump_*` (18 tables) | `jolpica_dump_lap` 746,897 · `jolpica_dump_sessionentry` 52,256 |
| Jolpica API | `jolpica_api_pages`, `jolpica_schedule_snapshots` | rounds newer than the dump |
| FastF1 (2018–22) | `fastf1_*` (9 tables) | `fastf1_car_data` 242.5M · `fastf1_position` 234.3M · `fastf1_laps` 283,642 |
| OpenF1 (2023+) | `openf1_*` (13 tables) | `openf1_location` 203.9M · `openf1_car_data` 199.9M · `openf1_intervals` 2.4M |
| Open-Meteo | `openmeteo_archive` | backfilling |
| FIA documents (2019+) | `fia_documents` (every document listed: title, link, publish time as shown on fia.com), `fia_doc_text` (text of kept PDFs, one row per page: upgrade lists, PU elements, entry lists, stewards' decisions, parc fermé changes) | backfilling |
| GDELT (2018+) | `gdelt_headlines`: headline, link, site, `seendate` (first seen, UTC) for each race weekend window (10 days before to 1 after), 6 specialist F1 sites | backfilling slowly (rate limits) |
| News feeds (2026-11-30+) | `rss_items`: headline, link, published time, categories, summary cut to 300 chars (formula1.com, motorsport.com, autosport.com, the-race.com) | every 6 h |
| AI news reader (`ai/news_reader.py`) | `ai_upgrades` (one row per new car part from the FIA upgrade lists: team, component as written, car area, reason; teams without parts get one row with `n_parts` 0), `ai_penalties` (one row per stewards' decision: grid penalties read by AI; decisions that don't mention the grid are `kind = not_read`), `ai_news_tags` (headlines tagged injury/illness, driver change, car upgrade, grid penalty, reliability problem or team change, with driver/team; `kind = none` marks a file read with nothing to tag). Every row has `extract_version` and `model`. | grows with the backfills |
| Pre-season testing (2020+, `ingest/testing.py`) | `testing_openf1_sessions`, `testing_openf1_drivers`, `testing_openf1_laps`, `testing_openf1_stints` (2023+), `testing_fastf1_laps` (2020–2022): lap times, sectors, speed traps, tyres; no telemetry | every 6 h (one minute when nothing is new) |
| Manual seeds | `seed_calendar_2027` (24), `seed_circuits` (28) | |

Every bronze row carries `_source`, `_source_file` and `_ingested_at`.
