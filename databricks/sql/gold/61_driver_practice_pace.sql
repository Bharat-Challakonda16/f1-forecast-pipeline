-- Practice pace (2018+), one row per driver per practice session, relative to the field in
-- that session (lower = faster):
--   best_pct: best lap (a "qualifying simulation" if the driver did one)
--   long_pct: long runs (stints of >= 5 consecutive valid laps), each stint's median lap
--             compared with other drivers' long runs on the same compound in the session,
--             averaged over the driver's stints weighted by laps
-- Valid lap: timed, not deleted, not an in/out lap, dry tyres, not under yellow/red/SC/VSC
-- (where known), within 107% of the driver's best in the session. Team: the driver's race
-- entry that weekend, or before the race (live forecasts) their latest race entry this or
-- last season; drivers with none (one-off practice drivers) are left out. Fuel loads are
-- unknown, so both measures are noisy:
-- the after-practice stage learns how much to trust them.

CREATE OR REPLACE TABLE ${catalog}.gold.driver_practice_pace
COMMENT 'Per driver per practice session (2018+): best_pct = best lap as a soft-tyre equivalent (medium -0.5%, hard -1.0%) vs the session median, in percent (best_pct_raw: without the compound correction), long_pct = long-run pace vs other long runs on the same compound; lower = faster'
AS
WITH laps AS (
  SELECT l.season, l.round, l.session_id, l.session_code, l.driver_id, l.stint, l.lap,
         l.compound, l.lap_time_ms
  FROM ${catalog}.silver.laps l
  WHERE l.session_code IN ('FP1', 'FP2', 'FP3')
    AND l.lap_time_ms IS NOT NULL
    AND NOT coalesce(l.is_deleted, false)
    AND NOT coalesce(l.is_pit_in, false) AND NOT coalesce(l.is_pit_out, false)
    AND NOT coalesce(l.is_wet_tyre, false)
    AND coalesce(l.compound, 'UNKNOWN') NOT IN ('INTERMEDIATE', 'WET')
    AND coalesce(l.track_status, 'green') = 'green'
),
valid AS (
  SELECT *, min(lap_time_ms) OVER (PARTITION BY session_id, driver_id) AS best_ms
  FROM laps
),
v AS (SELECT * FROM valid WHERE lap_time_ms <= 1.07 * best_ms),
-- Tyre compound: a best lap on mediums or hards is worth more than the same time on softs.
-- Typical gaps are used (medium 0.5%, hard 1.0% slower than soft): measuring them inside a
-- practice session doesn't work, because teams run the compounds on different fuel loads.
by_compound AS (
  SELECT session_id, driver_id, coalesce(compound, 'UNKNOWN') AS compound,
         min(lap_time_ms) AS best_c
  FROM v GROUP BY ALL
),
best_adj AS (
  SELECT session_id, driver_id, compound, best_c,
         100 * ln(best_c) - CASE compound WHEN 'MEDIUM' THEN 0.5 WHEN 'HARD' THEN 1.0 ELSE 0 END
           AS adj_log
  FROM by_compound
),
best AS (
  SELECT v.season, v.round, v.session_id, v.session_code, v.driver_id,
         min(v.lap_time_ms) AS best_ms, count(*) AS n_laps
  FROM v GROUP BY ALL
),
best_one AS (  -- each driver's best soft-equivalent lap
  SELECT session_id, driver_id, min_by(compound, adj_log) AS best_compound, min(adj_log) AS adj_log
  FROM best_adj GROUP BY ALL
),
best_rel AS (
  SELECT b.*, o.best_compound,
         o.adj_log - percentile(o.adj_log, 0.5) OVER (PARTITION BY b.session_id) AS best_pct,
         100 * ln(b.best_ms / percentile(b.best_ms, 0.5) OVER (PARTITION BY b.session_id)) AS best_pct_raw
  FROM best b JOIN best_one o ON o.session_id = b.session_id AND o.driver_id = b.driver_id
),
-- consecutive valid laps within a stint form a run
runs AS (
  SELECT *, lap - row_number() OVER (PARTITION BY session_id, driver_id, stint ORDER BY lap) AS grp
  FROM v WHERE compound IS NOT NULL AND stint IS NOT NULL
),
stints AS (
  SELECT season, round, session_id, driver_id, compound, stint, grp,
         percentile(lap_time_ms, 0.5) AS med_ms, count(*) AS laps
  FROM runs GROUP BY ALL
  HAVING count(*) >= 5
),
stint_rel AS (
  SELECT *,
    100 * ln(med_ms / percentile(med_ms, 0.5) OVER (PARTITION BY session_id, compound)) AS rel,
    size(collect_set(driver_id) OVER (PARTITION BY session_id, compound)) AS drivers_on_compound
  FROM stints
),
long AS (
  SELECT session_id, driver_id, sum(rel * laps) / sum(laps) AS long_pct, sum(laps) AS long_laps
  FROM stint_rel WHERE drivers_on_compound >= 4
  GROUP BY ALL
),
team AS (
  SELECT b.session_id, b.driver_id, e.constructor_id
  FROM best_rel b
  JOIN ${catalog}.silver.entries e
    ON e.driver_id = b.driver_id AND e.is_race_entry
   AND e.season * 100 + e.round <= b.season * 100 + b.round AND e.season >= b.season - 1
  QUALIFY row_number() OVER (
    PARTITION BY b.session_id, b.driver_id ORDER BY e.season DESC, e.round DESC) = 1
)
SELECT b.season, b.round, b.session_code, b.driver_id, t.constructor_id,
       b.best_pct, b.best_pct_raw, b.best_compound, b.n_laps, l.long_pct,
       coalesce(l.long_laps, 0) AS long_laps,
       abs(b.best_pct) > 5 AS is_outlier
FROM best_rel b
JOIN team t ON t.session_id = b.session_id AND t.driver_id = b.driver_id
LEFT JOIN long l ON l.session_id = b.session_id AND l.driver_id = b.driver_id;
