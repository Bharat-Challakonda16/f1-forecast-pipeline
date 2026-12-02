-- Pre-season testing pace per team (Phase 7), % of lap time vs the season's median team
-- (lower = faster), on the same scale as the field model's car.
--   quick_gap_pct: mean of the team's 5 fastest laps of the whole test
--   long_gap_pct:  median lap of long runs (stints of 8+ laps, laps within 108% of the
--                  team's best, which drops cool-down and traffic laps)
--   test_gap_pct:  the average of the two (the measure the forecast uses)
-- Fuel loads and engine modes are unknown, which is why the forecast blends this with the
-- carry-over from last season instead of trusting it alone (docs/methodology.md).

CREATE OR REPLACE TABLE ${catalog}.gold.testing_pace
COMMENT 'Pre-season testing pace per team and season (2020+), % gap to the median team; fuel unknown, use blended with last season'
AS
WITH l AS (
  SELECT * FROM ${catalog}.silver.testing_laps WHERE constructor_id IS NOT NULL
),
best AS (
  SELECT season, constructor_id, min(lap_time_s) AS best_s, count(*) AS laps,
    max(test_date) AS last_test_date, count(DISTINCT test_date) AS days
  FROM l GROUP BY ALL
),
quick AS (
  SELECT season, constructor_id, avg(lap_time_s) AS quick_s
  FROM (
    SELECT season, constructor_id, lap_time_s,
      row_number() OVER (PARTITION BY season, constructor_id ORDER BY lap_time_s) AS k
    FROM l
  ) WHERE k <= 5
  GROUP BY ALL
),
long AS (
  SELECT l.season, l.constructor_id, median(l.lap_time_s) AS long_s, count(*) AS long_laps
  FROM l JOIN best b USING (season, constructor_id)
  WHERE l.stint_laps >= 8 AND l.lap_time_s <= 1.08 * b.best_s
  GROUP BY ALL
),
t AS (
  SELECT b.*, q.quick_s, g.long_s, coalesce(g.long_laps, 0) AS long_laps
  FROM best b JOIN quick q USING (season, constructor_id)
  LEFT JOIN long g USING (season, constructor_id)
),
gaps AS (
  SELECT *,
    100 * (quick_s / median(quick_s) OVER (PARTITION BY season) - 1) AS quick_gap_pct,
    100 * (long_s / median(long_s) OVER (PARTITION BY season) - 1) AS long_gap_pct
  FROM t
)
SELECT season, constructor_id, laps, days, last_test_date, best_s, quick_s, long_s, long_laps,
  quick_gap_pct, long_gap_pct,
  CASE WHEN long_gap_pct IS NULL THEN quick_gap_pct
       ELSE (quick_gap_pct + long_gap_pct) / 2 END AS test_gap_pct
FROM gaps;
