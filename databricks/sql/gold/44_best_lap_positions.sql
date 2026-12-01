-- Car positions (x, y, z in tenths of a metre, ~4 Hz) on every driver's fastest qualifying
-- lap, 2023+ (OpenF1; FastF1's 2018-22 positions are less precise): input for the track
-- shapes of the lap simulator (sim/track.py, features/run_tracks.py). Extracted once per
-- build so downstream jobs never scan the full position tables.

CREATE OR REPLACE TABLE ${catalog}.gold.quali_best_lap_positions
COMMENT 'x / y / z positions (tenths of a metre, ~4 Hz) of each driver''s fastest qualifying lap per session, 2023+; t_s = seconds from lap start'
CLUSTER BY (session_id)
AS
WITH best AS (
  SELECT
    l.session_id, l.season, l.round, l.driver_id, l.car_number, l.lap_time_ms, l.lap_start_utc,
    l.lap_start_utc + make_interval(0, 0, 0, 0, 0, 0, l.lap_time_ms / 1000.0) AS lap_end_utc
  FROM ${catalog}.silver.laps l
  WHERE l.session_code = 'Q' AND l.season >= 2023
    AND l.lap_time_ms IS NOT NULL AND l.lap_start_utc IS NOT NULL
    AND NOT coalesce(l.is_deleted, false) AND l.lap_time_flag IS NULL
  QUALIFY row_number() OVER (PARTITION BY l.session_id, l.driver_id ORDER BY l.lap_time_ms) = 1
)
SELECT
  b.session_id, b.season, b.round, b.driver_id, b.lap_time_ms,
  (unix_millis(p.sample_utc) - unix_millis(b.lap_start_utc)) / 1000.0 AS t_s,
  p.x, p.y, p.z
FROM best b
JOIN ${catalog}.silver.car_positions p
  ON p.session_id = b.session_id AND p.car_number = b.car_number
 AND p.sample_utc BETWEEN b.lap_start_utc AND b.lap_end_utc
WHERE p.x IS NOT NULL AND p.y IS NOT NULL;
