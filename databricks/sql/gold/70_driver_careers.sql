-- Driver careers for the Driver profiles page: one row per driver and season since 1950, with
-- starts, wins, podiums, poles, sprint wins, the teams driven for, and the official final
-- championship position and points. Seasons before 2001 come straight from the Jolpica dump;
-- 2001 onwards from silver (which adds API pages for rounds newer than the dump).
-- Final positions use the official standings table (it applies each era's dropped-score
-- rules), never a sum of points.

CREATE OR REPLACE TABLE ${catalog}.gold.driver_career_races
COMMENT 'Every championship race and sprint entry since 1950 (driver_id = Jolpica reference)'
AS
WITH old AS (
  SELECT
    int(y.year) AS season, int(r.number) AS round,
    CASE s.type WHEN 'R' THEN 'R' ELSE 'S' END AS session_code,
    d.reference AS driver_id, t.name AS team_name,
    int(se.grid) AS grid, int(se.position) AS position,
    se.is_classified = 't' AS is_classified, int(se.laps_completed) AS laps_completed,
    se.detail AS status_detail
  FROM ${catalog}.bronze.jolpica_dump_sessionentry se
  JOIN ${catalog}.bronze.jolpica_dump_session s ON se.session_id = s.id
  JOIN ${catalog}.bronze.jolpica_dump_round r ON s.round_id = r.id
  JOIN ${catalog}.bronze.jolpica_dump_season y ON r.season_id = y.id
  JOIN ${catalog}.bronze.jolpica_dump_roundentry re ON se.round_entry_id = re.id
  JOIN ${catalog}.bronze.jolpica_dump_teamdriver td ON re.team_driver_id = td.id
  JOIN ${catalog}.bronze.jolpica_dump_driver d ON td.driver_id = d.id
  JOIN ${catalog}.bronze.jolpica_dump_team t ON td.team_id = t.id
  WHERE s.type IN ('R', 'SR') AND int(y.year) < 2001 AND r.number IS NOT NULL
),
recent AS (
  SELECT
    r.season, r.round, r.session_code, r.driver_id, coalesce(c.name, r.constructor_id) AS team_name,
    r.grid, r.position, r.is_classified, r.laps_completed, r.status_detail
  FROM ${catalog}.silver.results r
  LEFT JOIN ${catalog}.silver.constructors c ON c.constructor_id = r.constructor_id
  WHERE r.session_code IN ('R', 'S')
),
quali AS (  -- pole = fastest in qualifying where we have it (2001+), else the race grid
  SELECT season, round, max_by(driver_id, -position) AS pole_driver
  FROM ${catalog}.silver.qualifying
  WHERE session_code = 'Q' AND position IS NOT NULL
  GROUP BY season, round
),
a AS (SELECT * FROM old UNION ALL SELECT * FROM recent)
SELECT
  a.*,
  -- a start: on the grid or completed a lap (pit-lane starters have grid 0)
  -- (and didn't fail to take the start: "Did not start", "Withdrew")
  a.session_code = 'R' AND (coalesce(a.grid, 0) > 0 OR coalesce(a.laps_completed, 0) > 0)
    AND NOT coalesce(lower(a.status_detail) RLIKE 'did not start|withdr|not started', false) AS started,
  a.session_code = 'R' AND a.position = 1 AND a.is_classified AS won,
  a.session_code = 'R' AND a.position <= 3 AND a.is_classified AS podium,
  a.session_code = 'S' AND a.position = 1 AND a.is_classified AS sprint_won,
  a.session_code = 'R' AND coalesce(q.pole_driver = a.driver_id, a.grid = 1) AS pole
FROM a
LEFT JOIN quali q ON q.season = a.season AND q.round = a.round;

CREATE OR REPLACE TABLE ${catalog}.gold.driver_career_seasons
COMMENT 'Per driver and season since 1950: starts, wins, podiums, poles, sprint wins, teams, official final position and points (the current season: standings after the latest round in the dump)'
AS
WITH races AS (
  SELECT
    driver_id, season,
    count_if(started) AS starts,
    count_if(won) AS wins,
    count_if(podium) AS podiums,
    count_if(pole) AS poles,
    count_if(sprint_won) AS sprint_wins,
    array_sort(collect_set(team_name)) AS teams,
    -- the team of the latest race that season, for the career table
    max_by(team_name, round * 10 + CASE session_code WHEN 'R' THEN 1 ELSE 0 END) AS last_team
  FROM ${catalog}.gold.driver_career_races
  GROUP BY driver_id, season
),
standings AS (
  SELECT
    d.reference AS driver_id, int(dc.year) AS season,
    max_by(int(dc.position), int(dc.round_number) * 100 + coalesce(int(dc.session_number), 0)) AS final_position,
    max_by(double(dc.points), int(dc.round_number) * 100 + coalesce(int(dc.session_number), 0)) AS final_points,
    max(int(dc.round_number)) AS standings_round
  FROM ${catalog}.bronze.jolpica_dump_driverchampionship dc
  JOIN ${catalog}.bronze.jolpica_dump_driver d ON dc.driver_id = d.id
  WHERE dc.is_eligible = 't'
  GROUP BY d.reference, int(dc.year)
)
SELECT r.*, s.final_position, s.final_points, s.standings_round
FROM races r
LEFT JOIN standings s USING (driver_id, season);

CREATE OR REPLACE TABLE ${catalog}.gold.driver_bio
COMMENT 'Name, nationality, ISO country code and permanent number of every driver since 1950'
AS
SELECT
  d.reference AS driver_id,
  concat_ws(' ', d.forename, d.surname) AS full_name,
  d.nationality,
  d.country_code,
  int(d.permanent_car_number) AS permanent_number,
  to_date(d.date_of_birth) AS date_of_birth
FROM ${catalog}.bronze.jolpica_dump_driver d;
