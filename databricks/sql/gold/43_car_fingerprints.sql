-- Car fingerprints (Phase 7), season to date per constructor and round: what each car is
-- good at, from qualifying telemetry, in kph above (+) / below (-) the field:
--   slow / medium / fast corners   apex speed (gold.car_corner_profiles)
--   straight_kph                   mean speed at full throttle: straight-line efficiency
--                                  (engine power and drag together; they can't be separated)
--   top_kph, top_nodrs_kph         top speed, with / without DRS
--   drs_gain_kph                   top speed gained with DRS vs the field's gain
--   brake_kph                      mean speed while braking
-- Each measure repeats from the first half of a season to the second (2023: r = 0.63-0.90).
-- The per-session table is written by features/run_fingerprint.py (created empty here).

CREATE TABLE IF NOT EXISTS ${catalog}.gold.car_fingerprint_sessions (
  session_id STRING, season INT, round INT, constructor_id STRING, straight_kph DOUBLE,
  top_kph DOUBLE, top_nodrs_kph DOUBLE, drs_gain_kph DOUBLE, brake_kph DOUBLE, drivers INT,
  computed_at TIMESTAMP
) COMMENT 'Per quali session and team: straight-line, top speed, DRS gain and braking vs the field (kph), from best-lap telemetry';

CREATE OR REPLACE TABLE ${catalog}.gold.car_fingerprints
COMMENT 'Car fingerprint per constructor, season and round (season to date): corner speeds by type, straight-line efficiency, top speed, DRS gain, braking, all kph vs the field'
AS
WITH s2d AS (
  SELECT
    constructor_id, season, round AS as_of_round,
    avg(straight_kph) OVER w AS straight_kph,
    avg(top_kph) OVER w AS top_kph,
    avg(top_nodrs_kph) OVER w AS top_nodrs_kph,
    avg(drs_gain_kph) OVER w AS drs_gain_kph,
    avg(brake_kph) OVER w AS brake_kph,
    count(*) OVER w AS sessions
  FROM ${catalog}.gold.car_fingerprint_sessions
  WINDOW w AS (PARTITION BY constructor_id, season ORDER BY round ROWS UNBOUNDED PRECEDING)
)
SELECT
  s.constructor_id, s.season, s.as_of_round,
  c.low_speed_corner_kph, c.medium_speed_corner_kph, c.high_speed_corner_kph,
  s.straight_kph, s.top_kph, s.top_nodrs_kph, s.drs_gain_kph, s.brake_kph, s.sessions
FROM s2d s
LEFT JOIN ${catalog}.gold.car_corner_profiles c
  ON c.constructor_id = s.constructor_id AND c.season = s.season AND c.as_of_round = s.as_of_round;
