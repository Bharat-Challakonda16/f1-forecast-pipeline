-- Pre-season testing laps (Phase 7): OpenF1 2023+ and FastF1 2020-2022 in one shape.
-- Kept apart from silver.laps so testing never enters the race models.

-- Empty bronze tables until the first testing files land (Auto Loader appends later).
CREATE TABLE IF NOT EXISTS ${catalog}.bronze.testing_openf1_sessions (
  session_key STRING, year STRING, date_start STRING, date_end STRING, session_name STRING,
  location STRING, _source_file STRING, _ingested_at TIMESTAMP, _source STRING);

CREATE TABLE IF NOT EXISTS ${catalog}.bronze.testing_openf1_drivers (
  session_key STRING, driver_number STRING, name_acronym STRING, team_name STRING,
  _source_file STRING, _ingested_at TIMESTAMP, _source STRING);

CREATE TABLE IF NOT EXISTS ${catalog}.bronze.testing_openf1_laps (
  session_key STRING, driver_number STRING, lap_number STRING, date_start STRING,
  lap_duration STRING, is_pit_out_lap STRING, st_speed STRING,
  _source_file STRING, _ingested_at TIMESTAMP, _source STRING);

CREATE TABLE IF NOT EXISTS ${catalog}.bronze.testing_openf1_stints (
  session_key STRING, driver_number STRING, stint_number STRING, lap_start STRING,
  lap_end STRING, compound STRING, _source_file STRING, _ingested_at TIMESTAMP, _source STRING);

CREATE TABLE IF NOT EXISTS ${catalog}.bronze.testing_fastf1_laps (
  Driver STRING, DriverNumber STRING, Team STRING, LapTime STRING, LapNumber STRING,
  Stint STRING, PitOutTime STRING, PitInTime STRING, Compound STRING, SpeedST STRING,
  _year STRING, _test STRING, _day STRING, _date STRING,
  _source_file STRING, _ingested_at TIMESTAMP, _source STRING);

CREATE OR REPLACE TABLE ${catalog}.silver.testing_laps
COMMENT 'Pre-season testing laps (2020+): lap time, tyre, stint length, speed trap, team. Pit-out and in-laps removed.'
AS
WITH o_sess AS (
  SELECT DISTINCT int(session_key) AS session_key, int(year) AS season,
    to_date(left(date_start, 10)) AS test_date, session_name
  FROM ${catalog}.bronze.testing_openf1_sessions
),
o_drv AS (
  SELECT int(session_key) AS session_key, int(driver_number) AS driver_number,
    max(name_acronym) AS code, max(team_name) AS team_name
  FROM ${catalog}.bronze.testing_openf1_drivers GROUP BY ALL
),
o_stint AS (
  SELECT int(session_key) AS session_key, int(driver_number) AS driver_number,
    int(stint_number) AS stint, int(lap_start) AS lap_start, int(lap_end) AS lap_end,
    nullif(compound, 'null') AS compound
  FROM ${catalog}.bronze.testing_openf1_stints
  WHERE lap_start IS NOT NULL AND lap_end IS NOT NULL
),
o_laps AS (
  SELECT DISTINCT int(session_key) AS session_key, int(driver_number) AS driver_number,
    int(lap_number) AS lap_number, try_cast(lap_duration AS DOUBLE) AS lap_time_s,
    lower(is_pit_out_lap) = 'true' AS pit_out, try_cast(st_speed AS DOUBLE) AS st_kph
  FROM ${catalog}.bronze.testing_openf1_laps
),
openf1 AS (
  SELECT
    'openf1' AS source, s.season, s.test_date, concat('openf1_', l.session_key) AS day_id,
    l.driver_number, d.code, d.team_name, l.lap_number, l.lap_time_s, st.compound,
    st.stint, st.lap_end - st.lap_start + 1 AS stint_laps,
    -- the next lap starts a new stint: this one ended in the pit lane
    l.pit_out OR coalesce(l.lap_number = st.lap_start, false) AS pit_out,
    coalesce(l.lap_number = st.lap_end, false) AS pit_in, l.st_kph
  FROM o_laps l
  JOIN o_sess s ON s.session_key = l.session_key
  LEFT JOIN o_drv d ON d.session_key = l.session_key AND d.driver_number = l.driver_number
  LEFT JOIN o_stint st ON st.session_key = l.session_key AND st.driver_number = l.driver_number
    AND l.lap_number BETWEEN st.lap_start AND st.lap_end
),
f AS (
  SELECT DISTINCT
    int(_year) AS season, to_date(_date) AS test_date,
    concat('fastf1_', _year, '_T', _test, '_D', _day) AS day_id,
    int(DriverNumber) AS driver_number, nullif(Driver, '') AS code, nullif(Team, '') AS team_name,
    int(float(LapNumber)) AS lap_number, try_cast(LapTime AS DOUBLE) AS lap_time_s,
    nullif(nullif(Compound, ''), 'nan') AS compound, int(float(Stint)) AS stint,
    nullif(nullif(PitOutTime, ''), 'nan') IS NOT NULL AS pit_out,
    nullif(nullif(PitInTime, ''), 'nan') IS NOT NULL AS pit_in,
    try_cast(SpeedST AS DOUBLE) AS st_kph
  FROM ${catalog}.bronze.testing_fastf1_laps
),
fastf1 AS (
  SELECT 'fastf1' AS source, season, test_date, day_id, driver_number, code, team_name,
    lap_number, lap_time_s, compound, stint,
    count(*) OVER (PARTITION BY day_id, driver_number, stint) AS stint_laps,
    pit_out, pit_in, st_kph
  FROM f
),
all_laps AS (
  SELECT * FROM openf1 UNION ALL SELECT * FROM fastf1
),
race_names AS (
  SELECT d.season, d.round, d.team_name, d.code, e.constructor_id
  FROM ${catalog}.silver.session_drivers d
  JOIN ${catalog}.silver.entries e
    ON e.season = d.season AND e.round = d.round AND e.driver_id = d.driver_id
),
-- team name as written -> constructor id, from the same season's race sessions (the most
-- common match: a reserve driver's practice outing can't override a team's name)
team_ids AS (
  SELECT season, team_name, mode(constructor_id) AS constructor_id
  FROM race_names WHERE team_name IS NOT NULL GROUP BY ALL
),
-- some FastF1 testing laps have no team name: the driver's team at the season's first race
code_ids AS (
  SELECT season, code, min_by(constructor_id, round) AS constructor_id
  FROM race_names WHERE code IS NOT NULL GROUP BY ALL
)
SELECT a.source, a.season, a.test_date, a.day_id, a.driver_number, a.code, a.team_name,
  coalesce(t.constructor_id, c.constructor_id) AS constructor_id, a.lap_number, a.lap_time_s,
  a.compound, a.stint, a.stint_laps, a.st_kph
FROM all_laps a
LEFT JOIN team_ids t ON t.season = a.season AND t.team_name = a.team_name
LEFT JOIN code_ids c ON c.season = a.season AND c.code = a.code
WHERE a.lap_time_s BETWEEN 60 AND 200 AND NOT a.pit_out AND NOT a.pit_in;
