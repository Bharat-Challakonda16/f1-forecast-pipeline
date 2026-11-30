-- Car upgrades per team and round (2024+, from the FIA upgrade lists read by AI), as model
-- features. One row per team named in that round's list; a team with no new parts has
-- n_parts = 0. published_utc: when the list came out (before first practice), so a
-- forecast made earlier must not use it.
--   n_performance       parts brought for performance ("Performance - ...")
--   n_circuit_specific  parts for this circuit only (cooling, drag level, balance...)
--   n_reliability       parts for reliability
--   n_major_aero        performance parts on the floor, diffuser, sidepods, engine cover or
--                       bodywork: the areas where big packages usually are
--   season_first_round  the first race of the season, when every team lists its new car
--                       (not an upgrade in the usual sense)

CREATE OR REPLACE TABLE ${catalog}.gold.team_upgrades
COMMENT 'Car upgrades per team and round (FIA upgrade lists, AI-read), with publication time'
AS
WITH first_round AS (
  SELECT season, min(round) AS round FROM ${catalog}.silver.car_upgrades GROUP BY season
)
SELECT
  u.season, u.round, u.constructor_id,
  coalesce(max(u.n_parts), 0) AS n_parts,
  count_if(u.reason = 'performance') AS n_performance,
  count_if(u.reason = 'circuit_specific') AS n_circuit_specific,
  count_if(u.reason = 'reliability') AS n_reliability,
  count_if(u.reason = 'performance'
           AND u.area IN ('floor', 'diffuser', 'sidepods', 'engine_cover', 'bodywork')) AS n_major_aero,
  array_sort(collect_set(u.area)) AS areas,
  min(u.published_utc) AS published_utc,
  (u.season, u.round) IN (SELECT season, round FROM first_round) AS season_first_round
FROM ${catalog}.silver.car_upgrades u
GROUP BY u.season, u.round, u.constructor_id;
