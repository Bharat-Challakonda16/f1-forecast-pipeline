# Methodology: features and model inputs

How every feature in the `gold` layer is measured, how it was validated, and what it can't do.
Tables and row counts are in [data_dictionary.md](data_dictionary.md); the code is in
`databricks/sql/gold/` (SQL features) and `src/f1_forecast/features/` (models).

## Principles

- **No look-ahead.** Car features are stored "as of" every round, using only rounds up to
  then. Driver traits are stored per `data_cutoff` and fitted only on races before it. A
  backtest at any past date sees exactly what was knowable then.
- **Every estimate carries its uncertainty.** Traits have a standard error and a 90%
  interval; rates are shrunk toward a sensible average when data is thin. The simulator
  samples from these ranges rather than using single numbers.
- **Measure, then check against what F1 people know.** 13 "known fact" checks (Monaco is
  the hardest place to overtake, Soft wears faster than Hard, Alonso is good in the wet, ...)
  run after every build and fail it if a code change breaks one.
- **Inferences are validated where the truth is known.** Several inputs are missing for
  older seasons. Each inferred value is tested on the seasons where the real value exists,
  and the scores are reported below.

## Driver traits

### Teammate comparisons

Teammates drive the same car, so the gap between them is mostly the driver. Chaining
teammates across seasons (A vs B, B vs C, ...) puts every driver since 2001 on one scale.
Only race entries count as teammates, not reserve drivers who ran a practice session.

| Trait | Observation per session (teammates *a*, *b*) | Years |
|---|---|---|
| Qualifying pace | 100 × ln(time_a / time_b) in the deepest part both reached (Q3 > Q2 > Q1) | 2001+ (sparse 2001–02) |
| Race pace | median of 100 × ln(t_a / t_b) over laps **both** ran clean | 2001+ |
| Consistency | 100 × ln(spread_a / spread_b); spread = median absolute deviation from the 5-lap local mean | 2001+ |
| Tyre management | difference in fuel-corrected wear slope on the same compound | 2018+ |
| Starts | lap-1 places lost vs the norm for that grid slot and era, a minus b | 2001+ |
| Wet skill | wet gap minus the gap the dry traits predict | 2001+ (see wet detection) |

A **clean race lap** is not lap 1, not under a safety car / VSC / red flag, not a pit in- or
out-lap, at least 1.5 s behind the car ahead, and within 107% of the driver's typical lap.
61% of race laps qualify.

### Model (PyMC, Bayesian hierarchical)

For each observation *i* of teammates *a*, *b* in season *s*:

```
gap_i        ~ StudentT(nu, skill[a, s] - skill[b, s], sigma_obs)
skill[d, s]  = skill[d, previous season] + sigma_walk * sqrt(years apart) * z
skill[d, first season] ~ Normal(0, sigma_driver)
```

- The **random walk** lets form change over a career (Alonso's skill rises to a 2010 peak and
  declines gently with age) and makes recent seasons count most for current estimates,
  while older seasons still stabilise them.
- **Rookies** start from the population average with wide uncertainty and move as data
  arrives (hierarchical shrinkage).
- The **Student-t** likelihood means a crash or a failure in one session can't drag an
  estimate.
- Implementation: non-centred parameterisation, career walk as one segmented cumulative sum;
  sampled with nutpie (4 chains). Fits take 15–30 s; all fits have 0 divergences and
  r-hat ≤ 1.013.

**Error rate** uses a count version of the same idea: `errors ~ Poisson(starts × rate)`,
`log rate = season level + career random walk`. The season level absorbs what changes for
everyone (safer cars and circuits, how completely a season's causes are recorded).

**Why PyMC rather than ridge regression?** Both put drivers on one scale. The Bayesian model
gives proper per-driver uncertainty, which the simulator needs, handles drivers with little
data through the prior instead of ad-hoc penalties, and models change over a career
directly. The cost is more complex code and slower fitting, but at 15–30 s per fit that cost
is small.

### Validation

- **Synthetic recovery:** on simulated teammate data with known true skills, the model ranks
  drivers with correlation 0.99; the rate model separates careful / average / crash-prone
  drivers and keeps a 3-race rookie near the field average (unit tests).
- **Known cases** (automated checks): Verstappen has a top-3 race pace in 2023; Alonso,
  Hamilton and Verstappen come out better than average in the wet; Alonso makes fewer
  errors than the median driver; rookies are more uncertain than veterans.
- **Face validity:** Pérez is stronger in races than in qualifying; Alonso, Albon and
  Hülkenberg are the gentlest on tyres; Magnussen, Leclerc and Alonso are the best
  starters, Bottas and Norris the weakest. Qualifying and race pace correlate at 0.79:
  related, but distinct skills.

## Inferences validated against known truth

| What is missing | Inference | Validation (seasons with the truth) |
|---|---|---|
| Retirement causes 2023+ (source records only "Retired") | Driver error if a race-control incident message names the car within -1..+3 laps, it retired on lap 1, or a safety car / red flag followed within 2 laps | 2018–22: precision **0.79**, recall **0.76** |
| Safety cars / red flags before 2018 | Runs of laps where the whole field is >10% slow; a lap >2.5× normal = red flag | 2018+: any neutralisation **96%** agreement, starting on lap 1–2 **95%**; red flags 17/20 |
| Wet races before 2018 | Broad: race laps ≥14% slower than pole **or** ≥0.8 mm rain in the first two hours (F1 0.55). Strict (for wet skill): laps ≥14% slower than pole | 2018+ (truth = wet tyres on ≥10% of laps): strict rule 6/6 correct, 0 false alarms; hourly rain alone F1 0.52 |

## Circuit and car features

- **Event rates** (safety car, VSC, red flag, lap-1 incident): per circuit, recency-weighted
  (×0.85 per year back) and shrunk toward the all-circuit rate with 6 pseudo-races; beta
  posterior s.d. reported.
- **Pit-stop loss:** in-lap + out-lap minus two of the driver's typical laps, green-flag stops
  2018+, median per circuit.
- **Overtaking difficulty:** on-track passes per green lap, net of places handed over by cars
  that pitted or retired (which would otherwise look like overtakes), as quintiles 1–5.
- **Car profiles** (as of every round): qualifying "supertime" and race-pace gap to the best
  team with a 5-race trend; strength at high/medium/low-speed tracks relative to the team's
  own average; speed-trap p90 vs field; tyre wear vs field; mechanical-failure rate shrunk
  toward the season's field rate with 20 pseudo-starts; pit stationary time (2023+).
- **Corner speeds** (telemetry, 2018+): on each driver's fastest qualifying lap, distance is
  integrated from speed; apexes are speed minima ≥15 km/h below the preceding 4 s; corners
  are apex clusters found by at least half the field; corners are classed low (<130 km/h),
  medium (<210) or high by the field's median apex speed; each team's best apex speed is
  compared with the field.

## Joint field model: car form vs driver, and driver ability at each track

A result at a track only tells you about the driver once you know how good the car was **at
that point of the season**. Cars change through a year: in 2026 the Red Bull started slow
and was upgraded, so early-season results say more about the car than about Verstappen. The
teammate models above cancel the car out but use only two drivers per comparison and ignore
how fast the car itself was. The joint field model (`features/field_model.py`, 2010+, fitted
separately for qualifying and for race pace) uses the whole field every weekend.

One observation is one driver's pace in one dry session, relative to the session median
(qualifying: best lap; race: median clean lap, ≥10 laps), table `gold.driver_session_pace`.
It is split into:

| Part | Meaning | Prior / structure |
|---|---|---|
| session | how the field ran that day | Normal(0, 0.5) |
| **car[team, round]** | the car's pace *at that round* | random walk through each season, so upgrades show up as steps; the spread per round is learned (qualifying ≈0.17%, race ≈0.10%) |
| car × track type | this car on high/medium/low/mixed-speed tracks, per season | Normal(0, learned σ) |
| skill[driver, season] | the driver | career random walk; the steps into the 2nd and 3rd season have their own learned spread and mean (young drivers develop fast: 0.22% vs 0.10% per year in qualifying) |
| driver × track type | e.g. a driver who is strong on street-like slow tracks | Student-t(3), learned σ |
| **driver × circuit** | e.g. Pérez in Baku, Alonso in Singapore | Student-t(3), learned σ |

Teammates share the car terms in every session, so a driver's numbers are always net of the
car he had that weekend. Drivers who change teams tie the car scales together.

**Shrinkage.** Every bonus starts at zero and has a learned spread. A track bonus grows only
when a driver beats what his car *and* his general level predict at that circuit again and
again, over seasons and against different teammates. The heavy-tailed prior keeps most
bonuses near zero without flattening a genuine specialist. On synthetic data (a known 1.0%
mid-season upgrade, one driver 0.4% faster at one circuit) the model recovers both.
Number of visits is stored with every track bonus (`n_samples`).

**What came out (cutoff 2026-11-19):** Verstappen is the best qualifier and racer net of the
car; Mercedes was the fastest 2026 car, Red Bull improved from −0.26% (round 1) to −0.76%
(round 8) in qualifying. Largest qualifying track bonuses: Pérez/Baku, Bottas/Hungary,
Albon/Monaco, Alonso/Singapore; race: Hamilton/Barcelona, Vettel/Singapore,
Räikkönen/Hungary.

**In the simulator** (`sim/field_inputs.py`): car pace = the car at its latest round (+ one
round of upgrade uncertainty; a new season starts from last year's final car ± 0.6%), plus
its car × track-type strength; driver pace = skill + track-type bonus + this-circuit bonus.
Weekend form left over on top: 0.28% (qualifying) / 0.22% (race), from the shared deviation
of teammates (0.34% / 0.28% before removing upgrades and track type).

Stored per cutoff in `gold.field_effects` (one row per effect, `effect = hyper:<name>` rows
hold the learned spreads, `effect = debut` the first season). Version `field_rw_v2`; a fit
takes ~40 s per kind. A per-round driver-form walk within a season was also tried: it
learned ~0.01% per round and was removed.

## After practice

Practice shows this car, this driver, this track, this weekend, but fuel loads and
programmes are unknown. `gold.driver_practice_pace` (2018+) measures per practice session:

- **Best lap** relative to the session median.
- **Long runs**: stints of ≥5 consecutive valid laps, compared with other drivers' long runs
  on the same compound.

On its own, the mean best-lap pace over the practice sessions correlates 0.81 with
qualifying pace and 0.71 with race pace (dry, 2018–24). Last race's pace scores 0.74 and
0.66.

The model turns practice into a **surprise**: practice pace minus the pace the model
expected. That surprise is split into the team part (the car) and the driver-vs-teammate
part. A share of each shifts car and driver pace (`sim/practice.py`). The shares were learned
on 2025 by regressing what happened in qualifying and the race, beyond the model's
expectation, on the practice surprise (210 team-weekends):

| | Team (car) | Driver vs teammate | Weekend spread left |
|---|---|---|---|
| Qualifying | 0.55 × best-lap surprise | 0.18 | 84% |
| Race | 0.11 × best-lap + 0.27 × long-run surprise | 0.20 | 96% |

Practice says a lot about qualifying and a little about the race.

## From simulation to final probabilities

The simulator makes races more open than they are. The pole sitter has won 55% of races
since 2014, and the simulation gives less. So final race probabilities blend the
simulation with how often each grid slot produced the outcome in the four previous seasons
(`sim/blend.py`). After qualifying the weight of the grid history is 0.85. Before the
weekend and after practice it is 0, because there it didn't help. Pole probabilities blend
the model with last qualifying order and championship order: 0.40 / 0.25 before the
weekend, 0.30 / 0.25 after practice. All weights were learned on 2025 and tested on 2026. Results are in [backtest_report.md](backtest_report.md).

## Weather (Phase 5)

**Data.** Hourly weather history at every circuit since 2001 (Open-Meteo reanalysis);
past forecasts for every race weekend since March 2024 (what the forecast issued 1–7 days
before each hour said); and, daily, the forecast and the 51-member ECMWF ensemble for races
in the next 16 days.

**What counts as wet.** A session (qualifying, sprint, race) is wet if wet or intermediate
tyres were used on at least 10% of its laps (2018+). 2018–2025: about 8% of sessions.

**Chance of a wet session** (`features/rain.py`), as known on the forecast day:

1. *Measured rain → wet.* Rain in the session window (one hour before the start to the
   typical end) in the hourly history, fitted on 2018–2025 sessions. No measured rain: 2.6%
   wet; any rain at all: 13% or more (the history is coarse and misses many showers).
2. *Climate.* The same window on days −7..+7 around the date in every earlier year at the
   circuit, through the curve above. Qatar comes out at 3%, Brazil in November about 20%.
3. *Forecast.* In the last 7 days, the forecast rain in the window moves the climate chance,
   less the further ahead it was issued. Fitted on 2024–2025 with a strong prior because
   there are few wet sessions. Held out on 2026, log loss: flat rate 0.225, climate 0.189,
   with a forecast one day ahead 0.186. Forecasts 1–7 days ahead added little: showers are
   hard to time to a 3-hour window. The daily ensemble forecasts are stored so this can be
   revisited.

Backtests use past forecasts at least one day old (the latest run can be issued after the
session started), so nothing from the session itself leaks in.

**Track temperature** (`features/track_temp.py`): track = 4.4 + 0.92 × air + 0.021 ×
sunshine (W/m²), fitted on dry races 2018–2024 from trackside sensors. From the forecast
3 days ahead it is off by 3.8 °C on average (2025–26), against 6.8 °C for the median of
earlier races at the circuit, which is still used further out. It sets tyre wear.

**Wet sessions in the simulator.** Each of the 10,000 simulated weekends draws its
qualifying and race as wet or dry from these chances. Wet effects, measured on 2014–2026
races (24 wet, 249 dry):

| Effect in the wet | Measured | In the simulator |
|---|---|---|
| Driver's wet skill | trait (`wet_skill`) | added to pace |
| Teammate gap variation, qualifying | 1.57% vs 0.70% dry | +0.99% per driver |
| Teammate gap variation, race | 1.26% vs 0.71% dry | +0.74% per driver |
| Safety car | 71% vs 55% of races | ×1.3 |
| Red flag | 33% vs 7% | ×4.7 |
| First-lap incident | 58% vs 37% | ×1.6 |
| Accidents | 8.7% vs 4.2% of starters | driver error rate ×2.1 |
| Tyres | wet → dry (or back) once | one stop for all around a common lap (±3), no dry wear |

A wet qualifying's surprise (who was faster than expected) is not carried into the race.
With a zero wet chance the simulator gives exactly the weather-blind result.

**Effect on accuracy** (sim_v8 vs sim_v7): within ±0.01 log loss at every stage in both
2025 and 2026; see [backtest_report.md](backtest_report.md#weather-sim_v8). These seasons
had only 3 wet races and no strongly forecast wet weekend, which is where weather matters.

## News and FIA documents (Phase 6)

**Sources** (all free; headlines and links only, never article text):

- **FIA documents** (2019+): every document of every weekend, with its publish time. The
  text of the ones that can change a forecast is kept: the upgrade lists ("Car
  Presentation Submissions", 2024+), power unit elements, entry lists, stewards' decisions.
- **GDELT** (2018+): headlines from six specialist F1 sites for each race weekend window,
  with the time GDELT first saw them.
- **News feeds** (formula1.com, motorsport.com, autosport.com, the-race.com): saved every
  6 hours from 2026-11-30 (no history).

**The AI news reader** (fast model) turns them into facts: each team's new parts (car area,
reason), grid penalties (driver, places, which start), and headline tags (injury/illness,
driver change, upgrade, penalty, reliability, team change). Every answer is checked in
code: part names must appear in the document, drivers/teams must be on that season's grid,
grid places must appear in the decision; otherwise one retry, then nothing is kept.
Stewards' decisions that don't mention the grid are skipped without AI.

**Timing.** Every fact has the time it became public (the FIA's "Published on" time,
shown in Paris time; a headline's first-seen time). A grid penalty applies to the first
race start after its publication; a headline belongs to the first race starting after it.
Backtests use only facts published before each stage's cutoff.

**In the forecast (sim_v9).** Grid penalties known before the race move the driver back in every
simulated grid and in the after-qualifying grid (the qualifying order, so far without
penalties; the backtest always used the real starting grid). Upgrades and headlines are
shown on the site only: upgrades did not predict beating the model (see the backtest report).

## Constructor development (Phase 6)

Within a season the field model's car is a random walk per round (upgrades show up as
steps). Between seasons the forecast needs a starting point for each car before the first
race; measured on the 2010–2026 field-model fits (car relative to the field, first round
vs last season's final round, 166 team-seasons, renamed teams linked to their
predecessor):

- **Normal winters** keep about **71%** (race pace) / **78%** (qualifying pace) of a
  team's gap to the field: the field closes up. Learned on 2011–2019 and checked on the
  2020–2026 season starts, this cuts the starting-car error from 0.40% to 0.35% of lap
  time (race) and 0.46% to 0.42% (qualifying) compared with carrying the full gap over.
- **After a big regulation change** (2014, 2017, 2022, 2026) the order carries over about
  as much (~90%) but the swings are twice as large (error 0.8% vs 0.4%): more
  uncertainty, not more bunching.
- **Late-season momentum doesn't carry over**: a team's change over its last six races
  adds nothing (qualifying) or even reverses (race pace) beyond its final level, and the
  average of the last races predicts no better than the final one.
- **In-season catch-up is small**: in qualifying, slower cars recover ~9% of their gap
  over a season (p = 0.003); the spread at season end is the same as at the start. Not
  modelled.
- **Brand-new teams** start slower than the field: all five since 2010 (+0.2% to +3.7%),
  so a new team starts 2.0% slower than the field average with ±1.2% uncertainty (was:
  field average ±1.0%, which gave Cadillac 2026 a 10% chance of winning its first race).

So a new season's car = field level + carry-over × last season's final gap, with the
measured winter uncertainty (`sim/field_inputs.py`). The field model itself still starts
each season's car afresh once the first race is in; linking seasons inside the fit is a
possible later improvement.

## Car fingerprints (Phase 7)

What each car is good at, from every driver's fastest qualifying lap (speed, throttle,
brake, DRS at ~4 Hz, 2018+), per team, compared with the field in the same session so the
venue, wind and weather cancel out (kph above / below the field):

| Measure | From | Repeats first → second half (2023, r) |
|---|---|---|
| Slow / medium / fast corners | apex speeds (`corners.py`) | 0.88 / 0.85 / 0.86 |
| Straight-line efficiency | mean speed at full throttle | 0.90 |
| Top speed with DRS closed | 99th percentile at full throttle, flap closed | 0.78 |
| Top speed | 99th percentile of the lap | 0.68 |
| Braking | mean speed while braking | 0.63 |
| DRS gain | top speed gained with DRS vs the field's gain | 0.32 (weak) |

**What can't be measured:** engine power and drag separately. Fitting acceleration =
power / (mass × speed) − drag × speed² per car gave numbers that didn't repeat even over a
whole season (split-half r = 0.08 power, 0.24 drag; teams with the same engine didn't look
alike): the real differences are small and ERS deployment changes lap to lap. So
straight-line efficiency stays one number; the rules lab's power and drag sliders act on
the whole field through physics.

**Known-fact checks** (daily, `gold_checks.sql`): Ferrari 2019 best straight-line speed,
Mercedes 2020 fastest in medium corners, Williams top-2 on the straights in 2023 and 2024,
Red Bull 2023 top-2 DRS gain; all pass. 2026 has no DRS (active aero), so no DRS measures.

## Lap simulator (Phase 7)

**Track shapes** (`sim/track.py`, 26 circuits, each from its latest qualifying session with
OpenF1 positions, 2023+): one lap's positions are ~20 m apart at speed, but ~20 drivers'
fastest laps sample the lap at different points. Every point is placed on a reference lap,
averaged in 5 m slots and smoothed; curvature = change of heading per metre. Lengths come
within ~1% of the official ones and every track turns one full circle. FastF1's 2018–22
positions are less precise, so the latest OpenF1 season is used for every circuit.

**Physics** (`sim/lapsim.py`, quasi-steady-state): the car is a point mass with tyre grip,
downforce (grows with v²), drag, engine power, and a traction and a braking share of the
grip. Corner limit m v² k = mu (m g + ½ ρ ClA v²); a forward pass accelerates (power, grip
left over from cornering, minus drag and rolling resistance), a backward pass brakes; DRS
(2018–25) or the 2026 straight mode lowers drag where the drivers use it. ~10 ms per lap.

**Calibration** (`sim/calibrate.py`): curvature from positions is noisy (too gentle in
short chicanes, too tight in fast bends), so the real speed trace (median of the drivers'
fastest laps) is aligned with the track and every corner gets an *effective tightness*
that lets the field-average car reach the real apex speed (this also absorbs banking,
kerbs and the racing line). Drag, power, traction, braking and the DRS effect of that car
are then fitted to the straights. Result (`gold.track_calibration`): speed trace r =
0.93–0.99 (median 0.974), median error 11 kph (2025 sessions 7–8 kph), apex speeds mostly
within 2–9 kph, lap times within ±1.3 s (Interlagos −2.6 s).

**Limits.** The 2026 cars manage battery energy along each straight (power fades toward
the end), which a constant-power model can't reproduce: 2026 top speeds come out 10–20 kph
low and the fitted power / drag are *effective* values, not physical ones. The lab works
with changes against this calibrated baseline.

**Team cars** (`sim/team_cars.py`): the field-average car at a track, changed by a team's
fingerprint: grip and downforce move so the car's corner limit at typical slow / medium /
fast apex speeds shifts by the team's measured kph (least squares with a gentle pull
towards small changes, since grip and downforce act alike and three noisy numbers can't
pin both down); straight-line efficiency moves power and drag together.

**Does it know which tracks suit which car? No, not usefully.** Out of sample (2022–26,
1,050 team-races, fingerprints from earlier rounds only): predicting each team's
qualifying gap as its average gap so far gives an error of 1.35% of lap time; adding the
simulator's track effect makes it 1.42%. The simulator's "better / worse here than
usual" correlates with what happened at r = −0.04. The physics points the right way (a
straight-line advantage is worth 3× more at Monza than at Monaco), but a typical team's
profile moves its gap by ~0.3% between track types while real gaps swing ±1.35% from race
to race (driver laps, conditions, upgrades, tyres). Even the plainest check (straight-line
heavy cars at power tracks) finds only r = −0.16. So the rules lab shows team-by-team
effects as illustrations from each car's fingerprint, not as predictions; the forecast
keeps using its own car × track-type effects (field model).

## Rules lab (Phase 7)

Every track is calibrated on the same cars, **2025** (the last DRS season and the best fit:
speed trace r median 0.983, 7 kph; Miami from 2024, Madrid from 2026). A rule change
(`sim/rules_lab.py`) scales every car: downforce, drag, power, tyre grip (%), weight (kg),
DRS strength, plus two race knobs (overtaking ease, tyre wear) that go to the race
simulator. The page shows the field-average car's lap time at all 26 tracks, an
illustration of which teams gain (team cars from fingerprints, see above: not a
prediction), and the next race re-simulated with the change.

**Tested on the 2026 rules.** The FIA's targets (about −30% downforce, much less drag,
−30 kg) applied to the 2025 cars, against the real 2025 → 2026 change in the median
qualifying lap (17 dry sessions): predicted +2.6% slower on average, real +3.5%; the
track-by-track pattern r = 0.14, wrong above all on long straights (Monza +0.5% vs +4.0%,
Spa, Silverstone, Melbourne). Making the straights slower (less power or less drag saved)
lifts the pattern to r ≈ 0.5, consistent with the 2026 battery running short on long
straights, which the physics doesn't model. The best fit (−15% downforce, −10% drag, −15%
power, −30 kg: +3.4% average, r = 0.50, 1.0% error per track vs 1.8% for the FIA version)
is offered as "2026 cars as they turned out", labelled as fitted, not a prediction.

**Free text** (`ai/rules.py`): a fast model maps an idea to the knobs with one assumption
per number, uses a medium size and asks small / medium / large when the idea has none, and
says what it can't represent (a budget cap, contracts, calendar). Values are clipped to the
lab's limits. Checked by hand on five ideas (DRS ban, refuelling, "more downforce", budget
cap, narrower and lighter cars): all mapped sensibly, the budget cap refused.

## Pre-season testing (Phase 7)

Before a season's first race the forecast only knows last season (see
[constructor development](#constructor-development-phase-6)). After a big rule change that
is a poor guide, so testing is added.

**Measure** (`gold.testing_pace`, from every testing lap: OpenF1 2023+, FastF1 2022; 2020
and 2021 are not in FastF1's archive so far): per team, the mean of its 5 fastest laps and
the median lap of its long runs (stints of 8+ laps, within 108% of its best), each as %
behind the median team, averaged. Fuel loads and engine modes are unknown, so this is
noisy: it misses the first-race car by about 0.5% of lap time, every winter alike.

**How it is used** (`sim/field_inputs.add_testing`): last season's carried-over car and
testing are combined by their measured accuracy (weight on testing =
sd_last² / (sd_last² + sd_testing²); about 0.6 after a rule change). Only the order and
gaps move, never the field's level.

**Tested season by season** (`backtest/testing_eval.py`). Each season's first-race car
(field model, relative to the field) is predicted with error sizes measured on the other
seasons only. Mean error, % of lap time:

| Season | Last season only | Testing only | Combined |
|---|---|---|---|
| 2022 (new rules), qualifying | 0.55 | 0.32 | **0.19** |
| 2022 (new rules), race pace | 0.51 | 0.48 | **0.29** |
| 2026 (new rules), qualifying | 0.65 | 0.36 | **0.31** |
| 2026 (new rules), race pace | 0.65 | 0.33 | **0.39** |
| 2023–2025 (normal), qualifying | **0.27** | 0.46 | 0.33 |
| 2023–2025 (normal), race pace | **0.23** | 0.44 | 0.26 |

After both rule changes testing roughly halved the error. In normal winters the
carry-over alone was better: in the budget-cap era teams change little over winter, and
testing's fuel noise is bigger than that change (2023 especially, where testing
misled). So testing is used **after a big rule change and for brand-new teams** (a new
team has no last season: its +2.0% ± 1.2% start is pulled toward its testing pace), not in
normal winters. A single least-squares blend for all seasons did worse than either
(it mixed the two situations). In 2026 the combined start ranked Mercedes and Ferrari
first and Aston Martin and Cadillac last, as the first race did; the gaps were still
smaller than reality.

Pre-season news is shown on the site for the first race but not used in the model: there
is not yet a way to test it.

## Tyre models (2019+)

- Per stint (≥8 clean laps), lap time is fuel-corrected (`100·ln t + 0.035·lap`) and
  regressed on tyre age; the slope is the wear rate.
- **Temperature:** pooled over all stints, Medium and Hard wear ~0.005% more per lap for
  every +10 °C of track temperature.
- **Per circuit:** a circuit's wear level is measured from all compounds pooled, then
  multiplied by the global compound wear (Soft 0.061, Medium 0.045, Hard 0.037 %/lap at
  35 °C). Per-compound measurements at a single circuit were too noisy: at 10 of 27
  circuits Medium seemed to wear more slowly than Hard. They are kept as
  `raw_wear_pct_per_lap_35c` for reference.
- **Fresh-tyre pace** between compounds comes from teammates on the same lap on different
  compounds, adjusted for tyre age. Comparing stint intercepts instead made fresh Hards look
  faster, because Hards usually run late, on a faster, rubbered-in track.
- **Stint lengths:** typical (median) and p90 (a proxy for the "cliff": teams pit before it).

## Known limitations

- **Fuel effect is assumed** at 0.035% per lap. Within a stint, tyre age and fuel burn both
  increase by one per lap, so the data alone can't separate them; wear values inherit this
  assumption.
- **Lusail** comes out as the lowest-wear circuit, which is almost certainly wrong. Its 2023
  race had a mandatory 18-lap stint limit, and those forced short stints probably distort the
  measurement.
- **Weather:** wet effects are averages over 24 wet races; a race that starts dry and turns
  wet late is simulated like any wet race (one tyre change at a random common lap).
- **Wet skill is weakly identified:** about 300 wet comparisons in total, so most drivers'
  uncertainty (±0.2%) is as large as their estimate. Races where qualifying was also wet
  (e.g. Monza 2008) can't be confidently detected before 2018.
- **Qualifying 2001–2002** is mostly missing at the source.
- **Corner detection** finds braking corners only; flat-out kinks have no speed minimum.
  Fast sweepers are covered by the straight-line and high-speed-track measures instead.
- **Track status per lap** for 2023+ is reconstructed from race-control messages, not
  recorded directly.

## Ensemble (sim_v12)

The published chances blend three models (`src/f1_forecast/ensemble/`):

| Model | What it is |
|---|---|
| Simulator (sim_v11) | The Bayesian models plus the lap-by-lap race simulation above |
| Gradient boosting | LightGBM on recent form, standings, circuit history, Elo ratings, practice pace (tyre-corrected) and, after qualifying, the grid and qualifying gap; trained only on earlier seasons |
| Elo | Driver and team ratings from results, faster after rule changes and early in a season |

- **Confidence dials.** Each model's win chances are sharpened or softened (p^a) before
  blending. The simulator turned out too cautious about clear favourites (a ~1.9 before
  the weekend).
- **Weights per stage.** Before the weekend: 60% simulator and 40% gradient boosting
  (geometric average of win chances). After practice: 30/70. After qualifying: 35/40/25
  with Elo. Podium and points chances lean on the simulator (70/50/60%).
- **Pole.** Simulator and gradient boosting mixed (about 50/50) before the weekend and
  after practice, where practice pace matters most.
- **How they were chosen.** Each season 2022-2026 predicted with the settings learned on
  the other four. Averaged per race over all five seasons:

| | Before the weekend | After practice | After qualifying |
|---|---|---|---|
| Winner log loss, sim_v11 -> sim_v12 | 1.64 -> 1.48 | 1.66 -> 1.46 | 1.30 -> 1.17 |
| Favourite won | 41% -> 48% | 44% -> 52% | 58% -> 59% |
| Pole log loss after practice | | 1.74 -> 1.62 | |

- **Honest caveats.** The settings were chosen on all five seasons, so there is no untouched
  season left to test them on: live races are the confirmation. A fixed blend learned on
  2025 alone did worse than the simulator in 2026 (Elo was misled by the rule change).
- **Safety.** The simulator still runs every time. Its chances are stored as a shadow
  (`shadow:` snapshots in `gold.predictions`), and if the ensemble fails the simulator's
  chances are published instead. The labs and race replays still use the simulator alone.

### One story across the site

The labs and the race replays run the simulator in the visitor's browser, but they start
from the published chances (`sim_inputs.json` carries them; `sim/web.py`):

- **What-if and rules lab:** "before" is the published chance; "after" is the published
  chance multiplied by the simulator's own change (with / without, same random draws),
  rescaled so win chances add up to 100%, podium to 300% and points to 1000%.
- **Replays:** the simulated races are resampled so their winners follow the published win
  chances (a driver who never won a simulated race can't appear).

### Models in the background

Two forecasts are made before every race but not published: the simulator alone (sim_v11)
and an AI forecaster (ai_v1, `ai/forecaster.py`: Claude reads the same plain facts as the
models, never their chances). Both are scored on the live record head-to-head with the
published forecast. The AI can't be backtested (it may remember past results), so it gets
a say in the forecast only if it keeps beating the published one on races it hasn't seen.

The backtest of the ensemble itself (`ensemble/backtest.py`) predicts each of 2022-2026 with
the confidence dial and weights tuned on the other four seasons.
