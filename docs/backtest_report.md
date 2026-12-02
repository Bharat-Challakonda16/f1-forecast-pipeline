# Backtest report (Phases 3, 5, 6 and 7)

How well the simulator predicts real races, and how that compares with simple rules anyone
could apply. Model version **`sim_v11`** (field model `field_rw_v2`); the tables below are
`sim_v7` (weather-blind); weather is compared in [Weather](#weather-sim_v8), grid penalties
and car upgrades in [News](#news-sim_v9). Numbers are stored in
`gold.backtest_results` (per-season averages), `gold.backtest_events` (per race),
`gold.backtest_calibration` and `gold.predictions`.

## Summary

- **Before the weekend**, the model's probabilities beat every simple baseline on the
  held-out 2026 season: winner log loss **1.65** vs 1.88 (championship order), win Brier
  0.771 vs 0.831, podium Brier 0.571 vs 0.619, and more podium finishers picked (54% vs 52%).
- **After practice** they improve again: winner log loss **1.58**, win Brier 0.757,
  finishing-order correlation 0.674 vs 0.637. Qualifying after practice beats every baseline
  on probabilities: pole log loss **1.93** vs 2.05, qualifying-order correlation 0.869 vs
  0.805, and 52% of the top 3 picked vs 51%.
- **After qualifying**, it matches "the grid order" on picking the winner (71%) and gives
  better-calibrated chances: winner log loss **1.10** vs 1.27, podium Brier 0.473 vs 0.488,
  finishing-order correlation 0.69 vs 0.64.
- **Qualifying before the weekend**: best qualifying-order correlation (0.835 vs 0.805) and
  pole Brier (0.833 vs 0.856). Pole log loss ties the championship order (2.05 each).
- **Weak spot:** in 2026, the model's *single favourite* is right less often than the
  simplest rule. Before the weekend its favourite won 5 of 21 races and after practice 4,
  against 7 for the championship leader. Its favourite took pole 5 times, against 6. In
  2025 it was the other way round: after practice, the model's favourite won 38% of races,
  against 33% (previous race) and 21% (championship leader). With ~20 races a season, this
  measure moves by luck.

## Method

**No look-ahead.** For each completed race, the cutoff is race day minus 3 days, before the
weekend starts. Every model input is fitted on data before the cutoff only: driver traits,
the joint car/driver/track model, circuit rates and tyre models. That means one fit per
cutoff, stored with its `data_cutoff`.

**Five predictions per race**, each from 10,000 simulations:

| Stage | Known | Predicts |
|---|---|---|
| `qualifying` | nothing from the weekend | pole, top 3, grid order |
| `pre_weekend` | nothing from the weekend; the grid is simulated | win, podium, points |
| `qualifying_post_practice` | practice lap times | pole, top 3, grid order |
| `post_practice` | practice lap times; the grid is simulated | win, podium, points |
| `post_quali` | the actual starting grid and qualifying times | win, podium, points |

**Baselines** turn a simple ranking into probabilities, using how often each rank produced
the outcome in the four seasons before. For example, the championship leader won x% of
races in 2022–25.

- `championship`: standings before the race.
- `previous_race`: last race's finishing order.
- `grid`: the actual starting grid (post-qualifying only).
- `previous_quali`: last qualifying order (qualifying only).

**Metrics** (per race, averaged over the season):

- **Log loss of the winner:** −ln(probability given to the driver who won). Lower is
  better, and it punishes confident misses.
- **Brier score:** squared error of the win (or podium) probabilities over all drivers.
- **Hit rates:** did the favourite win? How many of the predicted top 3 were on the podium?
- **Spearman correlation** of expected and actual finishing order.

**Tuning and testing.** Simulator settings and blend weights were chosen on **2025** only
(`backtest/tune.py`), and 2026 was then run once as the test. One caveat: versions v1–v4
were developed while looking at 2026 results. 2026 is therefore not a perfectly untouched
season for the model's structure, only for the tuned numbers.

## Results: 2026 (21 races, held out for tuning)

| Stage | Metric | **Model** | Championship | Previous race | Grid / prev. quali |
|---|---|---|---|---|---|
| Pre-weekend | Winner log loss ↓ | **1.646** | 1.880 | 2.276 | – |
| | Win Brier ↓ | **0.771** | 0.831 | 0.812 | – |
| | Podium Brier ↓ | **0.571** | 0.632 | 0.619 | – |
| | Podium hits ↑ | **54%** | 46% | 52% | – |
| | Points hits ↑ | 73% | **76%** | 68% | – |
| | Spearman ↑ | **0.657** | 0.637 | 0.482 | – |
| | Winner hit ↑ | 24% | **33%** | **33%** | – |
| After practice | Winner log loss ↓ | **1.575** | 1.880 | 2.276 | – |
| | Win Brier ↓ | **0.757** | 0.831 | 0.812 | – |
| | Podium Brier ↓ | **0.564** | 0.632 | 0.619 | – |
| | Podium hits ↑ | **54%** | 46% | 52% | – |
| | Spearman ↑ | **0.674** | 0.637 | 0.482 | – |
| | Winner hit ↑ | 19% | **33%** | **33%** | – |
| Post-qualifying | Winner log loss ↓ | **1.103** | 1.880 | 2.276 | 1.266 |
| | Win Brier ↓ | 0.497 | 0.831 | 0.812 | **0.493** |
| | Podium Brier ↓ | **0.473** | 0.632 | 0.619 | 0.488 |
| | Podium hits ↑ | **60%** | 46% | 52% | **60%** |
| | Spearman ↑ | **0.686** | 0.637 | 0.482 | 0.635 |
| | Winner hit ↑ | **71%** | 33% | 33% | **71%** |
| Qualifying | Pole log loss ↓ | 2.047 | **2.045** | – | 2.463 |
| | Pole Brier ↓ | **0.833** | 0.856 | – | 0.894 |
| | Spearman ↑ | **0.835** | 0.805 | – | 0.746 |
| | Pole hit ↑ | 24% | **29%** | – | **29%** |
| | Top-3 hits ↑ | 46% | **51%** | – | 37% |
| Qualifying after practice | Pole log loss ↓ | **1.927** | 2.045 | – | 2.463 |
| | Pole Brier ↓ | **0.814** | 0.856 | – | 0.894 |
| | Spearman ↑ | **0.869** | 0.805 | – | 0.746 |
| | Pole hit ↑ | 24% | **29%** | – | **29%** |
| | Top-3 hits ↑ | **52%** | 51% | – | 37% |

## Results: 2025 (24 races, the tuning season)

| Stage | Metric | **Model** | Championship | Previous race | Grid / prev. quali |
|---|---|---|---|---|---|
| Pre-weekend | Winner log loss ↓ | **1.807** | 1.988 | 1.827 | – |
| | Win Brier ↓ | 0.798 | 0.904 | **0.785** | – |
| | Podium hits ↑ | 61% | **67%** | 56% | – |
| | Spearman ↑ | **0.573** | 0.534 | 0.436 | – |
| | Winner hit ↑ | **33%** | 21% | **33%** | – |
| After practice | Winner log loss ↓ | **1.726** | 1.988 | 1.827 | – |
| | Win Brier ↓ | **0.770** | 0.904 | 0.785 | – |
| | Spearman ↑ | **0.598** | 0.534 | 0.436 | – |
| | Winner hit ↑ | **38%** | 21% | 33% | – |
| Post-qualifying | Winner log loss ↓ | **1.106** | 1.988 | 1.827 | 1.116 |
| | Podium Brier ↓ | **0.386** | 0.522 | 0.593 | 0.388 |
| | Winner hit ↑ | **67%** | 21% | 33% | **67%** |
| Qualifying | Pole log loss ↓ | **1.894** | 2.311 | – | 1.993 |
| | Spearman ↑ | **0.678** | 0.592 | – | 0.603 |
| | Pole hit ↑ | **21%** | **21%** | – | **21%** |
| Qualifying after practice | Pole log loss ↓ | **1.850** | 2.311 | – | 1.993 |
| | Spearman ↑ | **0.699** | 0.592 | – | 0.604 |
| | Pole hit ↑ | **25%** | 21% | – | 21% |

2025 was harder for the model before the weekend. There, the "previous race" baseline is
about as good on win probabilities (log loss 1.827 vs 1.807, Brier slightly better).

## How the model got here (2026, model only)

| Version | Change | Pre-weekend winner log loss | Post-quali winner log loss | Post-quali winner hit |
|---|---|---|---|---|
| sim_v1 | first full simulator | 1.750 | 1.490 | 52% |
| sim_v2 | shared estimate draws, qualifying surprise carried into the race, strategy consensus, undercut cover | 1.808 | 1.441 | 52% |
| sim_v3 | joint field model: car per round (upgrades), driver × track | 1.701 | 1.359 | 52% |
| sim_v4 | lap-1 spread growing down the grid, retirements scaled to the field rate | 1.698 | 1.306 | 57% |
| sim_v5 | race-pace spread ×0.7, blend with grid-slot history (tuned on 2025) | 1.685 | 1.098 | 71% |
| sim_v6 | young drivers' faster development, pole blend (tuned on 2025) | **1.646** | 1.103 | 71% |
| sim_v7 | + after-practice stage (same numbers for the stages above; after practice: 1.575) | 1.646 | 1.103 | 71% |
| sim_v8 | + weather: wet chances, wet sessions simulated, forecast track temperature | 1.661 | 1.106 | 71% |
| sim_v9 | + grid penalties known before each stage (AI-read stewards' decisions) | 1.661 | 1.106 | 71% |
| sim_v10 | + winter carry-over and a slower start for brand-new teams (season openers only) | 1.655 | 1.106 | 71% |
| sim_v11 | + pre-season testing after a big rule change and for new teams (2026 opener only) | 1.642 | 1.105 | 71% |

## Weather (sim_v8)

sim_v8 adds the weather ([methodology](methodology.md#weather-phase-5)). Model only, per
race averages, lower is better:

| Season | Stage | Winner log loss v7 | v8 | Pole log loss v7 | v8 |
|---|---|---|---|---|---|
| 2026 | Before the weekend | 1.646 | 1.661 | 2.047 | 2.050 |
| 2026 | After practice | 1.575 | 1.587 | 1.927 | 1.934 |
| 2026 | After qualifying | 1.103 | 1.106 | – | – |
| 2025 | Before the weekend | 1.807 | 1.816 | 1.894 | 1.899 |
| 2025 | After practice | 1.726 | 1.727 | 1.850 | 1.859 |
| 2025 | After qualifying | 1.106 | **1.098** | – | – |

Every difference is 0.015 or less, well inside race-to-race luck: **no measurable gain or
loss.** The 3 wet races (2025: 2, 2026: 1) got wet chances of 10–20% days ahead, which
cannot move much; in dry races the small wet chance costs a little. Weather was kept
because it does the sensible thing on a weekend with a strong rain forecast (which these
two seasons didn't have) and gives a better track temperature (3.8 °C vs 6.8 °C off).
Hit rates were unchanged.

## News (sim_v9)

Phase 6 reads the FIA documents with AI ([methodology](methodology.md#news-and-fia-documents-phase-6))
and tested two ideas on 2025 and 2026.

**Grid penalties: kept (sim_v9).** Each stage uses only the penalties published before its
cutoff (first session; qualifying). Most are engine penalties announced during the weekend,
so the after-practice stage is where they matter: 5 races in 2025, 9 in 2026. After
qualifying nothing changes (the backtest always used the real starting grid; the live
forecast used the qualifying order and now applies the penalties). Same races, same
random draws, model only:

| After practice, 14 races with a penalty known | sim_v8 | sim_v9 |
|---|---|---|
| Winner log loss | 1.562 | 1.639 |
| ... without Monza 2026 | 1.525 | **1.473** |
| Winner Brier, without Monza | 0.734 | **0.716** |
| Podium Brier, without Monza | 0.524 | **0.515** |

Penalties improved the winner forecast in 11 of the 14 races (Wilcoxon p = 0.049). The
exception is Monza 2026: Antonelli took a grid penalty, started 19th and won. sim_v9 gave
him 2.3% (in 2014–2026, 2 of 274 races were won from 15th or lower); sim_v8, unaware of
the penalty, gave 13%. One 1-in-50 result outweighs the other 13 races in the average.
Season averages (same races): 2025 after practice 1.727 → 1.724, before the weekend
1.816 → 1.814; 2026 after practice 1.587 → 1.643 (Monza), before the weekend unchanged.
Races without a known penalty are identical to sim_v8 (checked), so sim_v9's season tables
reuse sim_v8's scores for them.

**Car upgrades: not used in the model.** Do teams that bring performance parts (FIA upgrade
lists, 2024+) beat the model's expectation that weekend? Per team and race, actual minus
expected qualifying and finishing position, compared with the team's own season average
(441 team-races, first race of each season left out):

| Test | Qualifying | Race |
|---|---|---|
| Same race: with performance parts vs none | +0.07 places (p = 0.78) | −0.50 places (p = 0.12) |
| Upgrade at the previous race | −0.32 (p = 0.21) | −0.39 (p = 0.23) |
| Placebo: next race's upgrade | −0.29 (p = 0.26) | −0.15 (p = 0.64) |

The placebo (an upgrade that hasn't happened yet) "predicts" as much as the real thing, and
every difference is small next to a team's usual ±3 places per race: **no reliable effect.**
Real gains already show up in practice times and results, which the model uses. Upgrades
are shown on the site for context.

## Constructor development (sim_v10)

Only each season's first race changes (from round 2 the season's own data takes over), so
two backtest races; the main evidence is the out-of-sample test on 70 season starts in the
[methodology](methodology.md#constructor-development-phase-6). Model only:

| Opener | Stage | Winner log loss v9 | v10 | Order (Spearman) v9 | v10 |
|---|---|---|---|---|---|
| 2025 Australia | Before the weekend | 1.668 | 1.804 | 0.535 | 0.581 |
| 2025 Australia | After practice | 1.663 | 1.768 | 0.550 | 0.552 |
| 2026 Australia | Before the weekend | 2.382 | **2.259** | 0.325 | **0.465** |
| 2026 Australia | After practice | 1.643 | 1.611 | 0.516 | 0.536 |

The running order improved at both openers; the 2025 winner forecast got worse (Norris
won, and McLaren's end-of-2024 advantage is now partly shrunk). In 2026 most of the gain
comes from Cadillac (10.5% → 0.4% to win, it qualified last); Cadillac is one of the five
new teams the new-team rule was learned from, so that part is not an independent test.
Season averages move by less than 0.01.

## Pre-season testing (sim_v11)

Testing is only used after a big rule change and for brand-new teams
([methodology](methodology.md#pre-season-testing-phase-7)), so in these two backtest
seasons only the 2026 opener changes (2025 was a normal winter: identical to sim_v10).
The main evidence is the season-by-season test of first-race car pace in the methodology
(2022 and 2026 both predicted with weights that never saw them). Model only:

| 2026 Australia | sim_v10 | sim_v11 |
|---|---|---|
| Winner log loss, before the weekend | 2.259 | **1.978** |
| Podium finishers picked, before the weekend | 0 of 3 | **2 of 3** |
| Running order (Spearman), before the weekend | 0.465 | **0.596** |
| Winner log loss, after practice | 1.611 | **1.566** |
| Pole log loss, before the weekend | 2.536 | **2.291** |
| Winner log loss, after qualifying | 0.651 | **0.643** |

Every measure improved. It is one race, so this supports rather than proves the change.
2026 season averages: winner log loss before the weekend 1.650 → 1.637, podium finishers
picked 54.5% → 57.6%.

## Calibration (2026, before the weekend)

When the model gives a driver a given chance of winning, how often does he win?

| Predicted | Drivers | Mean predicted | Observed |
|---|---|---|---|
| 0–10% | 380 | 1.2% | 0.5% |
| 10–20% | 40 | 14.2% | 15.0% |
| 20–30% | 34 | 24.0% | 32.4% |
| 30–40% | 8 | 31.7% | 25.0% |

Win probabilities are well calibrated. Podium probabilities follow the same pattern, with a
slight under-confidence at 40–50% (45% predicted, 59% observed). The full tables, including
post-qualifying, are in `gold.backtest_calibration`.

## What we learned

- **The starting grid carries most of the information once it's known.** From pole, a
  driver won 55% of races in 2014–26. The lap-by-lap simulation made races too open: the
  pole sitter got 25–30%. Tuning the simulator (less spread in race pace, a 0.3 link
  between qualifying and race pace) closed only part of that gap. What worked was blending:
  after qualifying the final chance is **85% grid-slot history + 15% simulation**. The
  simulation still adds something: log loss 1.105 for the blend vs 1.116 for the grid alone
  on 2025, and 1.10 vs 1.27 on 2026.
- **Before the weekend the simulation does the work.** Once young drivers' development was
  modelled, mixing in grid-slot history no longer helped, so its weight is 0.
- **Young drivers change fast; veterans don't.** On the misses, the model often backed the
  right car but the wrong driver. Antonelli outqualified Russell early in 2026 after
  trailing him by ~0.4% in 2025. The field model now learns a separate year-to-year spread
  for a driver's 2nd and 3rd season: 0.22% vs 0.10% for veterans in qualifying.
- **Form within a season barely moves.** A per-round driver-form walk was tried first. It
  learned ~0.01% per round, made no difference, and was removed.
- **Pole chances improve with simple priors.** Blending the model with last qualifying order
  (40%) and championship order (25%) lowered pole log loss on 2025 from 1.97 to 1.89.
- **Practice is worth most for qualifying.** Of a team's practice surprise (faster or slower
  than the model expected), 55% carries into qualifying. For the race it is about 11% from
  best laps plus 27% from long runs. After practice, pole log loss drops from 2.05 to 1.93
  and race winner log loss from 1.65 to 1.58 (2026). The method is in
  [methodology.md](methodology.md#after-practice).

## Limitations and next steps

- **The single favourite is right less often than simple rules in 2026.** The model spreads
  chances across the front-runners rather than backing one driver. That is good for
  calibration but costs top-pick hits. Practice data improved every probability score,
  but not this one in 2026 (it did in 2025).
- **Small samples.** 21–24 races per season; differences of one or two races in hit rates
  are within luck.
- **Dry-weather pace only** in the field model; wet sessions add the wet-skill trait and
  measured wet effects, but too few wet races to show an accuracy gain yet.
- **2026 is not perfectly clean for the model's structure** (see Method).

## Reproduce

```powershell
# backtest a season (fits any missing traits / field model per cutoff; ~1.5 min per race)
python -m f1_forecast.backtest.race_backtest --season 2026 --sims 10000
python -m f1_forecast.backtest.race_backtest --season 2026 --no-weather   # sim_v7

# weather models: refit and score on held-out seasons
python -m f1_forecast.features.rain --choose-prior
python -m f1_forecast.features.track_temp

# tuning on one season
python -m f1_forecast.backtest.tune --season 2025            # simulator settings
python -m f1_forecast.backtest.tune --season 2025 --blend    # race blend weights
python -m f1_forecast.backtest.tune --season 2025 --practice # after-practice shares
python -m f1_forecast.backtest.tune --season 2025 --quali sim_v7 [--stage post_practice]  # pole blend
```

The `Backtest` GitHub Actions workflow runs the first command on demand.
