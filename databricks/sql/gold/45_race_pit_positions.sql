-- Car positions (x, y in tenths of a metre, ~4 Hz) around every race pit stop, 2023+
-- (OpenF1): from 40 s before to 50 s after the end of the in-lap. Input for the pit lane
-- drawn on the site's track maps (predict/careers.py pit_lane): samples well off the
-- racing line are the pit lane. Extracted once per build so the forecast never scans the
-- full position table.

CREATE OR REPLACE TABLE ${catalog}.gold.race_pit_positions
COMMENT 'x / y positions (tenths of a metre, ~4 Hz) around each race pit stop, 2023+; dt = seconds from the end of the in-lap'
CLUSTER BY (circuit_id, season)
AS
WITH pit_in AS (
  SELECT l.session_id, l.season, l.round, e.circuit_id, l.car_number, l.lap,
         l.lap_start_utc + make_interval(0, 0, 0, 0, 0, 0, l.lap_time_ms / 1000.0) AS t_end
  FROM ${catalog}.silver.laps l
  JOIN ${catalog}.silver.events e ON e.season = l.season AND e.round = l.round
  WHERE l.session_code = 'R' AND l.season >= 2023 AND l.is_pit_in
    AND l.lap_time_ms IS NOT NULL AND l.lap_start_utc IS NOT NULL
)
SELECT
  b.season, b.round, b.circuit_id, b.session_id, b.car_number, b.lap,
  (unix_millis(p.sample_utc) - unix_millis(b.t_end)) / 1000.0 AS dt,
  p.x, p.y
FROM pit_in b
JOIN ${catalog}.silver.car_positions p
  ON p.session_id = b.session_id AND p.car_number = b.car_number
 AND p.sample_utc BETWEEN b.t_end - INTERVAL 40 SECONDS AND b.t_end + INTERVAL 50 SECONDS
WHERE p.x IS NOT NULL AND p.y IS NOT NULL;
